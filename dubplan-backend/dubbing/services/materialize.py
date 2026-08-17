"""
Turns a JobAsset.process_data AI-parse result (the python_parser microservice's
UnifiedScript shape — characters[]/dialogues[]/scenes[]/casting[]/metadata/
statistics, see python_parser/models.py) into first-class Character/Dialogue
rows, per the plan doc's "scripts.parsedData destination" decision: raw
output stays in process_data, but character/dialogue rows are materialized
because they need FK joins, filtering, and per-row state.
"""

from dubbing.models import Character, Dialogue

IMPORTANCE_TO_ROLE_TYPE = {
    "main": "lead",
    "supporting": "supporting",
    "minor": "minor",
}

NARRATOR_NAMES = {"narrator", "voiceover", "vo", "narration"}


def _word_count(text: str) -> int:
    return len(text.split()) if text else 0


def materialize_script(job_asset, process_data: dict) -> list:
    """
    Replaces any previously-materialized Character/Dialogue rows for this
    asset (idempotent re-parse) and creates fresh ones from process_data.
    Returns the list of created Character instances.
    """
    parsed_characters = process_data.get("characters") or []
    parsed_dialogues = process_data.get("dialogues") or []

    # Idempotent: a re-parse (e.g. after a script edit) shouldn't accumulate
    # duplicate rows.
    Character.objects.filter(job_asset=job_asset).delete()

    dialogues_by_character = {}
    for d in parsed_dialogues:
        dialogues_by_character.setdefault(d.get("character_name", "").strip(), []).append(d)

    created_characters = []
    for pc in parsed_characters:
        name = (pc.get("name") or "").strip()
        if not name:
            continue
        char_dialogues = dialogues_by_character.get(name, [])
        dialogue_count = len(char_dialogues)
        word_count = sum(_word_count(d.get("text", "")) for d in char_dialogues)
        has_songs = any((d.get("emotion") or "").lower() == "song" for d in char_dialogues)

        character = Character.objects.create(
            job_asset=job_asset,
            name=name,
            gender=pc.get("gender"),
            age_range=pc.get("age_range"),
            personality=pc.get("description"),
            role_type=IMPORTANCE_TO_ROLE_TYPE.get((pc.get("importance") or "").lower(), pc.get("importance")),
            is_narrator=name.lower() in NARRATOR_NAMES,
            has_songs=has_songs,
            dialogue_count=dialogue_count,
            word_count=word_count,
        )
        created_characters.append(character)

        Dialogue.objects.bulk_create(
            [
                Dialogue(
                    character=character,
                    line_number=idx + 1,
                    content=d.get("text", ""),
                    word_count=_word_count(d.get("text", "")),
                    is_song=(d.get("emotion") or "").lower() == "song",
                    emotional_tag=d.get("emotion"),
                )
                for idx, d in enumerate(char_dialogues)
            ]
        )

    return created_characters
