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

def derive_role_type(dialogue_count: int, parsed_importance: str = None) -> str:
    """Derives character role_type dynamically based on dialogue frequency statistics, falling back to parsed importance if specific."""
    if parsed_importance:
        norm_imp = parsed_importance.strip().lower()
        if norm_imp in ["supporting", "minor", "background"]:
            return norm_imp
            
    # Dialogue Frequency Heuristic
    if dialogue_count >= 50:
        return "lead"
    elif dialogue_count >= 15:
        return "supporting"
    elif dialogue_count >= 2:
        return "minor"
    else:
        return "background"

NARRATOR_NAMES = {"narrator", "voiceover", "vo", "narration"}


def _word_count(text: str) -> int:
    return len(text.split()) if text else 0


def normalize_text(t: str) -> str:
    if not t:
        return ""
    return re.sub(r"[^A-Z0-9]+", "", t.upper())


def parse_time_to_seconds(time_str) -> float:
    if not time_str:
        return None
    time_str = str(time_str).strip()
    try:
        # Standardize comma to dot for decimal seconds
        time_str = time_str.replace(",", ".")
        parts = time_str.split(":")
        if len(parts) == 4:
            # HH:MM:SS:ms (last part is milliseconds, per Pilot MVP Excel spec)
            return float(parts[0]) * 3600.0 + float(parts[1]) * 60.0 + float(parts[2]) + (float(parts[3]) / 1000.0)
        elif len(parts) == 3:
            # HH:MM:SS.mmm
            return float(parts[0]) * 3600.0 + float(parts[1]) * 60.0 + float(parts[2])
        elif len(parts) == 2:
            # MM:SS.mmm
            return float(parts[0]) * 60.0 + float(parts[1])
        else:
            return float(time_str)
    except Exception:
        return None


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
    import logging
    import traceback
    logger = logging.getLogger(__name__)

    print(f"\n[DIAG_MATERIALIZE] Entering materialize_script() for JobAsset ID: {job_asset.id}", flush=True)

    try:
        parsed_characters = process_data.get("characters") or []
        parsed_dialogues = process_data.get("dialogues") or []

        # Map each parsed dialogue to its global 1-based chronological index to preserve sequence order
        for idx, d in enumerate(parsed_dialogues):
            d["_script_order"] = idx + 1

        # Metric 1: Parser character count
        parser_char_count = len(parsed_characters)

        # Metric 2: Number of Character records before materialization
        char_count_before = Character.objects.filter(job_asset=job_asset).count()

        logger.info("[Character Pipeline Audit] --- START MATERIALIZATION ---")
        logger.info("[Character Pipeline Audit] (1) Parser character count: %d", parser_char_count)
        logger.info("[Character Pipeline Audit] (2) Character records before materialization: %d", char_count_before)

        # Map parsed dialogues by normalized character name
        dialogues_by_character = {}
        for d in parsed_dialogues:
            name = d.get("character_name", "").strip()
            dialogues_by_character.setdefault(name, []).append(d)

        # Load existing characters for this job asset
        existing_chars = list(Character.objects.filter(job_asset=job_asset).order_by("id"))
        existing_chars_by_name = {c.name.strip(): c for c in existing_chars}

        active_characters = []
        parsed_char_names = set()
        created_count = 0
        updated_count = 0

        print(f"[DIAG_MATERIALIZE] Total parsed characters to process: {len(parsed_characters)}", flush=True)
        print(f"[DIAG_MATERIALIZE] Starting character loops...", flush=True)
    except Exception as setup_exc:
        print("[DIAG_MATERIALIZE] CRITICAL ERROR during materialize_script setup!", flush=True)
        traceback.print_exc()
        raise setup_exc

    for pc in parsed_characters:
        name = (pc.get("name") or "").strip()
        if not name:
            continue
            
        # Pre-materialization validation: Raise descriptive exception if name exceeds postgres VARCHAR(200) limit
        if len(name) > 200:
            raise ValueError(
                f"[Materialize Validation Error] Legitimate character name length limit exceeded (Max 200 chars). "
                f"Offending character record: Name='{name}' (length={len(name)}) | Record JSON: {pc}"
            )
            
        parsed_char_names.add(name)

        char_dialogues = dialogues_by_character.get(name, [])
        dialogue_count = len(char_dialogues)
        role_type = derive_role_type(dialogue_count, pc.get("importance"))
        is_narrator = name.lower() in NARRATOR_NAMES
        word_count = sum(_word_count(d.get("text", "")) for d in char_dialogues)
        has_songs = any((d.get("emotion") or "").lower() == "song" for d in char_dialogues)

        # Diagnostic logging for CharField length constraints
        field_limits = {
            "name": 200,
            "gender": 20,
            "age_range": 20,
            "role_type": 50,
        }
        
        insert_values = {
            "name": name,
            "gender": pc.get("gender"),
            "age_range": pc.get("age_range"),
            "role_type": role_type,
        }
        
        for field, value in insert_values.items():
            if value and len(str(value)) > field_limits[field]:
                print(f"\n[DIAGNOSTIC] [FIELD LENGTH EXCEEDED] Field: {repr(field)} | Max Length: {field_limits[field]} | Actual Length: {len(str(value))} | Value: {repr(value)}", flush=True)
                logger.error(f"[DIAGNOSTIC] Field length exceeded on {field}: max={field_limits[field]}, actual={len(str(value))}, value={repr(value)}")

        try:
            print(f"[DIAG_MATERIALIZE] processing pc '{name}' (dialogue count = {dialogue_count})", flush=True)
            if name in existing_chars_by_name:
                # Reuse existing Character
                character = existing_chars_by_name[name]
                print(f"[DIAG_MATERIALIZE] Reusing existing Character ID: {character.id} for '{name}'...", flush=True)
                character.gender = pc.get("gender")
                character.age_range = pc.get("age_range")
                character.personality = pc.get("description")
                character.tone = pc.get("tone")
                character.role_type = role_type
                character.is_narrator = is_narrator
                character.has_songs = has_songs
                character.dialogue_count = dialogue_count
                character.word_count = word_count
                character.save()
                print(f"[DIAG_MATERIALIZE] Character '{name}' saved successfully.", flush=True)
                updated_count += 1
            else:
                # Create new Character
                print(f"\n[DIAG_CHAR_CREATE] Character Fields immediately before creation:", flush=True)
                print(f"  name: len={len(str(name))} | value={repr(name)}", flush=True)
                print(f"  gender: len={len(str(pc.get('gender') or ''))} | value={repr(pc.get('gender'))}", flush=True)
                print(f"  age_range: len={len(str(pc.get('age_range') or ''))} | value={repr(pc.get('age_range'))}", flush=True)
                print(f"  personality: len={len(str(pc.get('description') or ''))} | value={repr(pc.get('description'))}", flush=True)
                print(f"  tone: len={len(str(pc.get('tone') or ''))} | value={repr(pc.get('tone'))}", flush=True)
                print(f"  role_type: len={len(str(role_type or ''))} | value={repr(role_type)}", flush=True)
                
                character = Character.objects.create(
                    job_asset=job_asset,
                    name=name,
                    gender=pc.get("gender"),
                    age_range=pc.get("age_range"),
                    personality=pc.get("description"),
                    tone=pc.get("tone"),
                    role_type=role_type,
                    is_narrator=is_narrator,
                    has_songs=has_songs,
                    dialogue_count=dialogue_count,
                    word_count=word_count,
                )
                print(f"[DIAG_MATERIALIZE] New Character '{name}' created with ID: {character.id}", flush=True)
                created_count += 1
            active_characters.append(character)
        except Exception as char_exc:
            print(f"[DIAG_MATERIALIZE] CRITICAL ERROR on character '{name}' creation/reuse!", flush=True)
            traceback.print_exc()
            raise char_exc

        # Load existing dialogues for this character (including soft-deleted ones)
        try:
            print(f"[DIAG_MATERIALIZE] Loading existing dialogues for '{name}'...", flush=True)
            existing_dialogues = list(Dialogue.objects.filter(character=character).order_by("line_number", "id"))
            print(f"[DIAG_MATERIALIZE] Loaded {len(existing_dialogues)} existing dialogues for '{name}'.", flush=True)
            
            # Build dictionaries and lookups to avoid nested O(n^2) comparisons
            dialogues_by_line_number = {d.line_number: d for d in existing_dialogues}
            dialogues_by_script_order = {d.script_order: d for d in existing_dialogues if d.script_order is not None}
            
            # Keep track of matched dialogue IDs in this re-parse run
            matched_existing_ids = set()
        except Exception as dial_load_exc:
            print(f"[DIAG_MATERIALIZE] CRITICAL ERROR loading existing dialogues for '{name}'!", flush=True)
            traceback.print_exc()
            raise dial_load_exc

        print(f"[DIAG_MATERIALIZE] Starting dialogue iteration for '{name}' (total to match: {len(char_dialogues)})...", flush=True)
        for idx, pd in enumerate(char_dialogues):
            try:
                target_line_number = idx + 1
                target_script_order = pd.get("_script_order")
                pd_text = pd.get("text", "")
                norm_pd = normalize_text(pd_text)
                pd_start = parse_time_to_seconds(pd.get("start_time"))
                pd_end = parse_time_to_seconds(pd.get("end_time"))
                pd_emotion = pd.get("emotion")
                is_song = (pd_emotion or "").lower() == "song"

                best_match = None
                
                if idx % 100 == 0 or idx == len(char_dialogues) - 1:
                    print(f"  [DIAG_MATERIALIZE] [CHAR '{name}'] Matching dialogue {idx+1}/{len(char_dialogues)}: '{pd_text[:30]}...'...", flush=True)

                # Pass 1: Match by script_order (preferred)
                if target_script_order is not None:
                    cand_by_order = dialogues_by_script_order.get(target_script_order)
                    if cand_by_order and cand_by_order.id not in matched_existing_ids:
                        best_match = cand_by_order

                # Pass 2: Match by line_number
                if not best_match:
                    cand_by_line = dialogues_by_line_number.get(target_line_number)
                    if cand_by_line and cand_by_line.id not in matched_existing_ids:
                        best_match = cand_by_line

                # Pass 3: Match by TCR / timecode (start_time within 0.05s tolerance)
                if not best_match and pd_start is not None:
                    for d in existing_dialogues:
                        if d.id in matched_existing_ids:
                            continue
                        if d.start_time is not None and abs(d.start_time - pd_start) < 0.05:
                            best_match = d
                            break

                # Pass 4 (Fallback): Text similarity / exact content match only when none of structural identifiers matched
                if not best_match:
                    # Pass 4a: Exact normalized content match anywhere
                    for d in existing_dialogues:
                        if d.id in matched_existing_ids:
                            continue
                        if normalize_text(d.content) == norm_pd or (d.original_text and normalize_text(d.original_text) == norm_pd):
                            best_match = d
                            break

                    # Pass 4b: General fuzzy text similarity >= 0.60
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
                    best_match.script_order = target_script_order
                    best_match.word_count = _word_count(pd_text)
                    if pd.get("original_text"):
                        best_match.original_text = pd.get("original_text")
                        best_match.content = pd.get("original_text")
                        best_match.translated_text = pd_text
                    else:
                        best_match.content = pd_text
                        best_match.original_text = None
                        best_match.translated_text = None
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
                    pd_orig = pd.get("original_text")
                    create_data = {
                        "character": character,
                        "line_number": target_line_number,
                        "script_order": target_script_order,
                        "content": pd_orig if pd_orig else pd_text,
                        "original_text": pd_orig if pd_orig else None,
                        "translated_text": pd_text if pd_orig else None,
                        "word_count": _word_count(pd_text),
                        "is_song": is_song,
                        "emotional_tag": pd_emotion,
                        "start_time": pd_start,
                        "end_time": pd_end,
                    }
                    new_diag = Dialogue.objects.create(**create_data)
            except Exception as item_exc:
                print(f"[DIAG_MATERIALIZE] CRITICAL ERROR on dialogue index {idx} under character '{name}'!", flush=True)
                traceback.print_exc()
                raise item_exc

        # Soft-delete existing dialogues that were NOT matched
        try:
            print(f"[DIAG_MATERIALIZE] Soft-deleting unmatched dialogues for '{name}'...", flush=True)
            for d in existing_dialogues:
                if d.id not in matched_existing_ids:
                    d.is_deleted = True
                    d.save(update_fields=["is_deleted", "modified"])
            print(f"[DIAG_MATERIALIZE] Completed dialogue matching loop for '{name}'.", flush=True)
        except Exception as soft_del_exc:
            print(f"[DIAG_MATERIALIZE] CRITICAL ERROR on soft-deleting dialogues for character '{name}'!", flush=True)
            traceback.print_exc()
            raise soft_del_exc

    # For obsolete characters (whose names no longer appear in the script),
    # delete them from the database since they are no longer part of this script run.
    try:
        print("[DIAG_MATERIALIZE] Cleaning up obsolete characters...", flush=True)
        obsolete_chars = [c for name, c in existing_chars_by_name.items() if name not in parsed_char_names]
        if obsolete_chars:
            obsolete_char_ids = [oc.id for oc in obsolete_chars]
            print(f"[DIAG_MATERIALIZE] Deleting {len(obsolete_chars)} obsolete characters: {obsolete_char_ids}", flush=True)
            Dialogue.objects.filter(character_id__in=obsolete_char_ids).delete()
            Character.objects.filter(id__in=obsolete_char_ids).delete()
            logger.info("[Character Pipeline Audit] Deleted %d obsolete characters from database.", len(obsolete_chars))
        print("[DIAG_MATERIALIZE] Completed obsolete character cleanup.", flush=True)
    except Exception as obs_exc:
        print("[DIAG_MATERIALIZE] CRITICAL ERROR on cleaning up obsolete characters!", flush=True)
        traceback.print_exc()
        raise obs_exc

    # Metric 3: Number created during materialization
    # Metric 4: Final database count
    try:
        print("[DIAG_MATERIALIZE] Gathering final database metrics...", flush=True)
        char_count_after = Character.objects.filter(job_asset=job_asset).count()

        logger.info("[Character Pipeline Audit] (3) Characters created during materialization: %d", created_count)
        logger.info("[Character Pipeline Audit] (3b) Characters updated/reused during materialization: %d", updated_count)
        logger.info("[Character Pipeline Audit] (4) Final database character count: %d", char_count_after)
        logger.info("[Character Pipeline Audit] (5) Source used by the pages:")
        logger.info("   - Dashboard: Character database table query (CharacterViewSet API)")
        logger.info("   - Characters Page: Character database table query (CharacterViewSet API)")
        logger.info("   - Script Extraction Summary (Script Page): process_data.characters field (raw parser JSON)")
        logger.info("[Character Pipeline Audit] --- END MATERIALIZATION ---")
        
        print(f"[DIAG_MATERIALIZE] Returning active_characters count: {len(active_characters)}", flush=True)
        print("[DIAG_MATERIALIZE] === SUCCESSFUL COMPLETE MATERIALIZATION ===", flush=True)
        
        return active_characters
    except Exception as final_exc:
        print("[DIAG_MATERIALIZE] CRITICAL ERROR on final metrics logging!", flush=True)
        traceback.print_exc()
        raise final_exc
        
    except Exception as outer_exc:
        print("[DIAG_MATERIALIZE] CRITICAL OUTER EXCEPTION caught in materialize_script!", flush=True)
        traceback.print_exc()
        raise outer_exc
