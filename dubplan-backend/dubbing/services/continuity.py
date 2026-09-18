"""
Matches materialized Character rows against the series-wide character
continuity registry (LanguageMasterCharacter / SeriesMasterCharacter), so the
same character reuses the same master record — and eventually the same
actor — across episodes.

Matching has two tiers, mirroring the old DubPlan app's Match column
(Exact / Fuzzy / New):
  1. Exact normalized-name match (confidence 1.0).
  2. Fuzzy match against existing masters in the same dub language, using
     difflib's SequenceMatcher (stdlib, no new dependency) — a ratio above
     FUZZY_MATCH_THRESHOLD auto-links to the best candidate; a ratio between
     DUPLICATE_THRESHOLD and FUZZY_MATCH_THRESHOLD doesn't auto-link (a new
     master is created) but IS surfaced by find_duplicate_candidates() below
     for a human to review and merge, same as the old app's
     "possible duplicate" indicator.
"""

import re
from difflib import SequenceMatcher

from django.db import models, transaction, IntegrityError
from django.db.models import Sum, Count
from django.db.models.functions import Coalesce

from dubbing.models import (
    LanguageMasterCharacter,
    SeriesMasterCharacter,
    SeriesMasterCharacterLink,
    Character,
)

FUZZY_MATCH_THRESHOLD = 0.90
DUPLICATE_THRESHOLD = 0.6


def normalize_name(name: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "", name.upper())


def _similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b).ratio()


def _find_fuzzy_match(normalized: str, dub_language):
    """Best-scoring existing master in this dub language, if any, above
    FUZZY_MATCH_THRESHOLD. Returns (master, score) or (None, 0.0)."""
    best_master, best_score = None, 0.0
    for candidate in LanguageMasterCharacter.objects.filter(series_dub_language=dub_language).order_by("id"):
        score = _similarity(normalized, candidate.normalized_name)
        if score > best_score:
            best_master, best_score = candidate, score
    if best_master is not None and best_score >= FUZZY_MATCH_THRESHOLD:
        return best_master, best_score
    return None, 0.0


def match_characters(job_asset, characters: list) -> list:
    """
    For each Character, find-or-create its LanguageMasterCharacter (scoped to
    the job's dub language via JobAsset -> JobHeader -> JobEpisodeMap ->
    SeriesDubLanguage) and its cross-language SeriesMasterCharacter, linking
    them via SeriesMasterCharacterLink. Updates aggregate dialogue/word
    counts on the master record. Returns the list of characters that were
    matched (i.e. had a resolvable dub-language context) — callers should
    treat unmatched characters (e.g. no JobEpisodeMap yet) as a soft no-op,
    not an error.
    """
    episode_map = getattr(job_asset.job, "episode_map", None)
    if episode_map is None:
        return []

    dub_language = episode_map.dub_language
    series = dub_language.series

    matched = []
    for character in characters:
        normalized = normalize_name(character.name)
        if not normalized:
            continue

        master = None
        created = False
        match_method, match_confidence = "exact_normalized_name", 1.0

        try:
            with transaction.atomic():
                master = LanguageMasterCharacter.objects.filter(
                    series_dub_language=dub_language, normalized_name=normalized
                ).order_by("id").select_for_update().first()

                if master is None:
                    master, fuzzy_score = _find_fuzzy_match(normalized, dub_language)
                    if master is not None:
                        match_method, match_confidence = "fuzzy_match", round(fuzzy_score, 2)
                        master = LanguageMasterCharacter.objects.select_for_update().get(pk=master.pk)

                if master is None:
                    master = LanguageMasterCharacter.objects.create(
                        series_dub_language=dub_language,
                        normalized_name=normalized,
                        canonical_name=character.name,
                        gender=character.gender,
                        age_range=character.age_range,
                        personality=character.personality,
                        role_type=character.role_type,
                        first_seen_episode=episode_map.episode,
                    )
                    created = True
                    match_method, match_confidence = "new_registry_entry", None
        except IntegrityError:
            # Under heavy concurrency, handle graceful fallback and retry retrieval
            master = LanguageMasterCharacter.objects.filter(
                series_dub_language=dub_language, normalized_name=normalized
            ).order_by("id").first()
            created = False
            match_method, match_confidence = "exact_normalized_name", 1.0

        if not created and master is not None:
            master.last_seen_episode = episode_map.episode
            master.save(update_fields=["last_seen_episode", "modified"])

        # Safely find-or-create SeriesMasterCharacter
        try:
            with transaction.atomic():
                series_master, sm_created = SeriesMasterCharacter.objects.select_for_update().get_or_create(
                    series=series,
                    canonical_name=master.canonical_name,
                    defaults={
                        "role_type": master.role_type,
                        "creation_source": "auto",
                        "created_from_job": job_asset.job,
                    },
                )
        except IntegrityError:
            series_master = SeriesMasterCharacter.objects.get(
                series=series,
                canonical_name=master.canonical_name
            )

        # Safely find-or-create SeriesMasterCharacterLink
        try:
            with transaction.atomic():
                SeriesMasterCharacterLink.objects.select_for_update().get_or_create(
                    series_master_character=series_master,
                    language_master_character=master,
                    defaults={"language": dub_language.language},
                )
        except IntegrityError:
            pass

        character.master_character = master
        character.master_match_method = match_method
        character.master_match_confidence = match_confidence
        character.save(update_fields=["master_character", "master_match_method", "master_match_confidence"])
        matched.append(character)

    # After matching all characters, dynamically and atomically recalculate aggregates 
    # directly from character appearances to ensure 100% idempotence on re-parsing
    unique_masters = {c.master_character for c in matched if c.master_character}
    unique_series_masters = set()

    with transaction.atomic():
        for master in unique_masters:
            stats = master.characters.aggregate(
                total_dialogues=Coalesce(Sum("dialogue_count"), 0, output_field=models.IntegerField()),
                total_words=Coalesce(Sum("word_count"), 0, output_field=models.IntegerField()),
            )
            master.total_dialogue_count = stats["total_dialogues"]
            master.total_word_count = stats["total_words"]
            master.save(update_fields=["total_dialogue_count", "total_word_count", "modified"])

            # Prefetch / fetch linked series master characters
            for link in master.series_links.all().select_related("series_master_character"):
                unique_series_masters.add(link.series_master_character)

        for series_master in unique_series_masters:
            linked_lms = LanguageMasterCharacter.objects.filter(
                series_links__series_master_character=series_master
            )
            stats = Character.objects.filter(master_character__in=linked_lms).aggregate(
                total_dialogues=Coalesce(Sum("dialogue_count"), 0, output_field=models.IntegerField()),
                total_words=Coalesce(Sum("word_count"), 0, output_field=models.IntegerField()),
                total_appearances=Count("id"),
            )
            series_master.dialogue_count = stats["total_dialogues"]
            series_master.word_count = stats["total_words"]
            series_master.appearance_count = stats["total_appearances"]
            series_master.save(update_fields=["dialogue_count", "word_count", "appearance_count", "modified"])

    return matched


def find_duplicate_candidates(dub_language):
    """
    Every pair of LanguageMasterCharacter rows in this dub language whose
    normalized names are similar enough to plausibly be the same character
    but weren't auto-merged (below FUZZY_MATCH_THRESHOLD) — the "possible
    duplicate" signal the old app's registry page surfaced per-character.
    Returns [{character: LanguageMasterCharacter, candidate: LanguageMasterCharacter, score: float}, ...],
    highest score first, deduplicated (each unordered pair appears once).
    """
    masters = list(LanguageMasterCharacter.objects.filter(series_dub_language=dub_language).order_by("id"))
    pairs = []
    for i, a in enumerate(masters):
        for b in masters[i + 1 :]:
            score = _similarity(a.normalized_name, b.normalized_name)
            if DUPLICATE_THRESHOLD <= score < FUZZY_MATCH_THRESHOLD:
                pairs.append({"character": a, "candidate": b, "score": round(score, 2)})
    pairs.sort(key=lambda p: p["score"], reverse=True)
    return pairs


def merge_master_characters(keep: LanguageMasterCharacter, discard: LanguageMasterCharacter):
    """
    Folds `discard` into `keep`: repoints every Character row, every
    LanguageCharacterActorHistory row, and every SeriesMasterCharacterLink
    from `discard` to `keep`, sums aggregate counts, then deletes `discard`.
    Mirrors the old app's Characters-page "Merge" dialog contract (move
    episode appearances into the target identity record).
    """
    from dubbing.models import Character, LanguageCharacterActorHistory

    Character.objects.filter(master_character=discard).update(master_character=keep)

    # Ensure LanguageCharacterActorHistory consistency before updating master_character
    # Retrieve active histories for keep and discard safely, ensuring strict uniqueness
    keep_actives = list(LanguageCharacterActorHistory.objects.filter(master_character=keep, is_current=True))
    if len(keep_actives) > 1:
        keep_actives.sort(key=lambda h: h.modified, reverse=True)
        keep_active = keep_actives[0]
        for extra in keep_actives[1:]:
            extra.is_current = False
            extra.save(update_fields=["is_current", "modified"])
    else:
        keep_active = keep_actives[0] if keep_actives else None

    discard_actives = list(LanguageCharacterActorHistory.objects.filter(master_character=discard, is_current=True))
    if len(discard_actives) > 1:
        discard_actives.sort(key=lambda h: h.modified, reverse=True)
        discard_active = discard_actives[0]
        for extra in discard_actives[1:]:
            extra.is_current = False
            extra.save(update_fields=["is_current", "modified"])
    else:
        discard_active = discard_actives[0] if discard_actives else None

    if keep_active and discard_active:
        if keep_active.actor_id == discard_active.actor_id:
            # Same actor: keep keep_active, delete duplicate discard_active
            discard_active.delete()
        else:
            # Different actors: keep_active remains the preferred current actor, retire discard_active
            discard_active.is_current = False
            discard_active.save(update_fields=["is_current", "modified"])

    LanguageCharacterActorHistory.objects.filter(master_character=discard).update(master_character=keep)
    SeriesMasterCharacterLink.objects.filter(language_master_character=discard).update(language_master_character=keep)

    keep.total_dialogue_count = (keep.total_dialogue_count or 0) + (discard.total_dialogue_count or 0)
    keep.total_word_count = (keep.total_word_count or 0) + (discard.total_word_count or 0)

    keep.gender = keep.gender or discard.gender
    keep.age_range = keep.age_range or discard.age_range
    keep.tone = keep.tone or discard.tone
    keep.personality = keep.personality or discard.personality
    keep.role_type = keep.role_type or discard.role_type or "supporting"
    keep.preferred_actor = keep.preferred_actor or discard.preferred_actor
    keep.first_seen_episode = keep.first_seen_episode or discard.first_seen_episode
    keep.last_seen_episode = discard.last_seen_episode or keep.last_seen_episode

    keep.save(update_fields=[
        "total_dialogue_count", "total_word_count", "modified",
        "gender", "age_range", "tone", "personality", "role_type",
        "preferred_actor", "first_seen_episode", "last_seen_episode"
    ])

    discard.delete()
    return keep
