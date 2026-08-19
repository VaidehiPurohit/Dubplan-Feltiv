"""
Reconciles incoming parsed characters and dialogues with existing database
records to preserve manual translations, custom original_text edits, and
DialogueTranslationVersion history during idempotent script re-parsing.
"""

import re
from difflib import SequenceMatcher
from dubbing.models import Character, Dialogue

IMPORTANCE_TO_ROLE_TYPE = {
    "main": "lead",
    "supporting": "supporting",
    "minor": "minor",
}

NARRATOR_NAMES = {"narrator", "voiceover", "vo", "narration"}


def _word_count(text: str) -> int:
    return len(text.split()) if text else 0


def normalize_text(t: str) -> str:
    if not t:
        return ""
    return re.sub(r"[^A-Z0-9]+", "", t.upper())


def text_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    return SequenceMatcher(None, a, b).ratio()


def materialize_script(job_asset, process_data: dict) -> list:
    """
    Reconciles incoming parsed characters and dialogues with existing database
    records to preserve manual translations, custom original_text edits, and
    DialogueTranslationVersion history.
    """
    parsed_characters = process_data.get("characters") or []
    parsed_dialogues = process_data.get("dialogues") or []

    # Map parsed dialogues by normalized character name
    dialogues_by_character = {}
    for d in parsed_dialogues:
        name = d.get("character_name", "").strip()
        dialogues_by_character.setdefault(name, []).append(d)

    # Load existing characters for this job asset
    existing_chars = list(Character.objects.filter(job_asset=job_asset))
    existing_chars_by_name = {c.name.strip(): c for c in existing_chars}

    active_characters = []
    parsed_char_names = set()

    for pc in parsed_characters:
        name = (pc.get("name") or "").strip()
        if not name:
            continue
        parsed_char_names.add(name)

        role_type = IMPORTANCE_TO_ROLE_TYPE.get((pc.get("importance") or "").lower(), pc.get("importance"))
        is_narrator = name.lower() in NARRATOR_NAMES
        char_dialogues = dialogues_by_character.get(name, [])
        dialogue_count = len(char_dialogues)
        word_count = sum(_word_count(d.get("text", "")) for d in char_dialogues)
        has_songs = any((d.get("emotion") or "").lower() == "song" for d in char_dialogues)

        if name in existing_chars_by_name:
            # Reuse existing Character
            character = existing_chars_by_name[name]
            character.gender = pc.get("gender")
            character.age_range = pc.get("age_range")
            character.personality = pc.get("description")
            character.role_type = role_type
            character.is_narrator = is_narrator
            character.has_songs = has_songs
            character.dialogue_count = dialogue_count
            character.word_count = word_count
            character.save()
        else:
            # Create new Character
            character = Character.objects.create(
                job_asset=job_asset,
                name=name,
                gender=pc.get("gender"),
                age_range=pc.get("age_range"),
                personality=pc.get("description"),
                role_type=role_type,
                is_narrator=is_narrator,
                has_songs=has_songs,
                dialogue_count=dialogue_count,
                word_count=word_count,
            )
        active_characters.append(character)

        # Load existing dialogues for this character (including soft-deleted ones)
        existing_dialogues = list(Dialogue.objects.filter(character=character))
        
        # Build dictionaries to avoid nested O(n^2) comparisons
        dialogues_by_line_number = {d.line_number: d for d in existing_dialogues}
        
        # Keep track of matched dialogue IDs in this re-parse run
        matched_existing_ids = set()

        for idx, pd in enumerate(char_dialogues):
            target_line_number = idx + 1
            pd_text = pd.get("text", "")
            norm_pd = normalize_text(pd_text)
            pd_start = pd.get("start_time")
            pd_end = pd.get("end_time")
            pd_emotion = pd.get("emotion")
            is_song = (pd_emotion or "").lower() == "song"

            best_match = None

            # Pass 1: Try exact line_number and normalized text match
            cand_by_line = dialogues_by_line_number.get(target_line_number)
            if cand_by_line and cand_by_line.id not in matched_existing_ids:
                if normalize_text(cand_by_line.content) == norm_pd:
                    best_match = cand_by_line

            # Pass 2: Try exact normalized content match anywhere
            if not best_match:
                for d in existing_dialogues:
                    if d.id in matched_existing_ids:
                        continue
                    if normalize_text(d.content) == norm_pd:
                        best_match = d
                        break

            # Pass 3: Try timestamp match within small tolerance (if timestamps available)
            if not best_match and pd_start is not None and pd_end is not None:
                for d in existing_dialogues:
                    if d.id in matched_existing_ids:
                        continue
                    if d.start_time is not None and d.end_time is not None:
                        if abs(d.start_time - pd_start) < 0.05 and abs(d.end_time - pd_end) < 0.05:
                            best_match = d
                            break

            # Pass 4: Try candidate at same line_number with fuzzy text similarity >= 0.60
            if not best_match and cand_by_line and cand_by_line.id not in matched_existing_ids:
                if text_similarity(cand_by_line.content, pd_text) >= 0.60:
                    best_match = cand_by_line

            # Pass 5: Try general fuzzy match with best score >= 0.60
            if not best_match:
                best_score = 0.0
                best_candidate = None
                for d in existing_dialogues:
                    if d.id in matched_existing_ids:
                        continue
                    score = text_similarity(d.content, pd_text)
                    if score > best_score and score >= 0.60:
                        best_score = score
                        best_candidate = d
                if best_candidate:
                    best_match = best_candidate

            if best_match:
                matched_existing_ids.add(best_match.id)
                # Update parser-owned metadata
                best_match.line_number = target_line_number
                best_match.word_count = _word_count(pd_text)
                if pd_start is not None:
                    best_match.start_time = pd_start
                if pd_end is not None:
                    best_match.end_time = pd_end
                best_match.is_song = is_song
                best_match.emotional_tag = pd_emotion
                best_match.is_deleted = False  # Ensure it is active/restored
                best_match.save()
            else:
                # Create a brand-new Dialogue row
                Dialogue.objects.create(
                    character=character,
                    line_number=target_line_number,
                    content=pd_text,
                    word_count=_word_count(pd_text),
                    is_song=is_song,
                    emotional_tag=pd_emotion,
                    start_time=pd_start,
                    end_time=pd_end,
                )

        # Soft-delete existing dialogues that were NOT matched
        for d in existing_dialogues:
            if d.id not in matched_existing_ids:
                d.is_deleted = True
                d.save(update_fields=["is_deleted", "modified"])

    # For obsolete characters (whose names no longer appear in the script),
    # soft-delete all their dialogue records to preserve historical work.
    obsolete_chars = [c for name, c in existing_chars_by_name.items() if name not in parsed_char_names]
    for oc in obsolete_chars:
        Dialogue.objects.filter(character=oc).update(is_deleted=True)

    return active_characters
