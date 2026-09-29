"""
Job-scoped casting logic: auto-suggesting actors from the character
continuity registry's actor-history, assigning an actor to a character
(job-scoped, per the plan's "Job as Abstraction Layer" decision — casting is
shared by all assets/episodes under one Job), reporting reuse status, and
automatic casting inheritance from prior episodes (mirrors the old DubPlan
app's silent auto-inherit-on-first-visit behavior).
"""

from django.db import transaction

from dubbing.models import Actor, Character, JobCasting, LanguageCharacterActorHistory


def characters_for_job(job):
    return Character.objects.filter(job_asset__job=job).select_related("master_character")


def _actor_warning(actor: Actor) -> dict:
    return {
        "status": actor.status,
        "is_warning": actor.status in Actor.WARNING_STATUSES,
    }


def _current_history_for(master_character):
    if master_character is None:
        return None
    return (
        LanguageCharacterActorHistory.objects.filter(master_character=master_character, is_current=True)
        .select_related("actor")
        .order_by("-modified")
        .first()
    )


def actor_history_for_character(master_character):
    """
    Every actor who has ever played this master character, most recent
    first — the old app's "History (N assignments)" hover tooltip.
    """
    if master_character is None:
        return []
    rows = (
        LanguageCharacterActorHistory.objects.filter(master_character=master_character)
        .select_related("actor")
        .order_by("-is_current", "-modified")
    )
    return [
        {
            "actor_id": str(h.actor_id),
            "actor_name": h.actor.name,
            "start_episode": str(h.start_episode) if h.start_episode else None,
            "end_episode": str(h.end_episode) if h.end_episode else None,
            "is_current": h.is_current,
            "cost_per_line": h.cost_per_line,
        }
        for h in rows
    ]


def auto_suggest_casting(job):
    """
    For every character in this job, suggest the actor currently marked
    `is_current=True` in that character's master-character history (i.e. the
    actor who played them most recently in another episode/job). Characters
    with no continuity history yet (new characters) get no suggestion —
    that's a legitimate "propose a new actor" case, not an error.
    """
    suggestions = []
    for character in characters_for_job(job):
        history = _current_history_for(character.master_character)
        if character.master_character_id is None:
            reason = "no_master_character_match"
        elif history is None:
            reason = "no_prior_casting"
        else:
            reason = f"reused_from_{history.start_episode}" if history.start_episode else "reused"

        row = {
            "character_id": str(character.id),
            "character_name": character.name,
            "suggested_actor_id": str(history.actor_id) if history else None,
            "confidence": 0.9 if history else None,
            "reason": reason,
            "history_count": LanguageCharacterActorHistory.objects.filter(
                master_character=character.master_character
            ).count()
            if character.master_character_id
            else 0,
        }
        if history:
            row["suggested_actor_name"] = history.actor.name
            row["cost_per_line"] = history.cost_per_line
            row["suggested_actor_warning"] = _actor_warning(history.actor)
        suggestions.append(row)
    return suggestions


@transaction.atomic
def assign_casting(job, character, actor, cost_per_line=None, estimated_lines=None):
    """
    Assign `actor` to `character` for `job`. If this actor is already the
    current continuity actor for the character's master character, marks
    `is_reused=True` and just extends the history's end_episode; otherwise
    supersedes any prior current actor and starts a fresh history entry.
    """
    episode = None
    episode_map = getattr(job, "episode_map", None)
    if episode_map is not None:
        episode = episode_map.episode

    is_reused = False
    if character.master_character_id is not None:
        # Retrieve the current active history using select_for_update to lock it
        current = LanguageCharacterActorHistory.objects.filter(
            master_character=character.master_character, is_current=True
        ).select_for_update().first()

        if current is not None and current.actor_id == actor.id:
            is_reused = True
            current.end_episode = episode or current.end_episode
            current.job = job
            current.cost_per_line = cost_per_line if cost_per_line is not None else current.cost_per_line
            current.save(update_fields=["end_episode", "job", "cost_per_line", "modified"])
        else:
            # Strictly retire any existing active histories for this master character
            LanguageCharacterActorHistory.objects.filter(
                master_character=character.master_character, is_current=True
            ).select_for_update().update(is_current=False)

            LanguageCharacterActorHistory.objects.create(
                master_character=character.master_character,
                actor=actor,
                job=job,
                start_episode=episode,
                end_episode=episode,
                cost_per_line=cost_per_line,
                is_current=True,
            )

    casting, _ = JobCasting.objects.update_or_create(
        job=job,
        character=character,
        defaults={
            "actor": actor,
            "is_reused": is_reused,
            "negotiated_rate": cost_per_line,
            "status": "assigned",
        },
    )
    return casting


def reuse_status(job):
    """
    Per-character summary: is there a continuity actor at all, and has this
    job already cast this character. Includes the continuity actor's
    availability status so the UI can render a warning badge (retired,
    deceased, unavailable, contract ended) exactly where a cast assignment
    is shown, matching the old app's casting-card warning badges.
    """
    existing_castings = {c.character_id: c for c in JobCasting.objects.filter(job=job).select_related("actor")}
    rows = []
    for character in characters_for_job(job):
        current_history = _current_history_for(character.master_character)
        casting = existing_castings.get(character.id)
        row = {
            "character_id": str(character.id),
            "character_name": character.name,
            "has_continuity_actor": current_history is not None,
            "continuity_actor_id": str(current_history.actor_id) if current_history else None,
            "continuity_actor_name": current_history.actor.name if current_history else None,
            "already_cast": casting is not None,
            "casting_id": str(casting.id) if casting else None,
            "cast_actor_id": str(casting.actor_id) if casting else None,
            "cast_actor_name": casting.actor.name if casting else None,
            "is_reused": casting.is_reused if casting else False,
            "negotiated_rate": float(casting.negotiated_rate) if (casting and casting.negotiated_rate is not None) else None,
            "history_count": LanguageCharacterActorHistory.objects.filter(
                master_character=character.master_character
            ).count()
            if character.master_character_id
            else 0,
        }
        warning_source = casting.actor if casting else (current_history.actor if current_history else None)
        row["actor_warning"] = _actor_warning(warning_source) if warning_source else None
        rows.append(row)
    return rows


@transaction.atomic
def auto_inherit_casting(job):
    """
    Mirrors the old app's silent auto-casting: the first time this is called
    for a job (JobEpisodeMap.casting_initialized is False), every character
    with a continuity actor available gets that actor assigned automatically
    — no suggestion, no manual "Apply" click. Calling it again on an already-
    initialized job is a no-op. Returns a summary the frontend can toast,
    matching "N characters automatically cast from previous episodes."
    """
    episode_map = getattr(job, "episode_map", None)
    if episode_map is None or episode_map.casting_initialized:
        return {"already_initialized": True, "auto_cast_count": 0, "total_characters": 0}

    characters = list(characters_for_job(job))
    auto_cast_count = 0
    for character in characters:
        history = _current_history_for(character.master_character)
        if history is not None:
            assign_casting(job, character, history.actor, cost_per_line=history.cost_per_line)
            auto_cast_count += 1

    episode_map.casting_initialized = True
    episode_map.save(update_fields=["casting_initialized", "modified"])

    return {
        "already_initialized": False,
        "auto_cast_count": auto_cast_count,
        "total_characters": len(characters),
    }
