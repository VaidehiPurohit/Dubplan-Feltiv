import logging
import re
from typing import List, Dict, Any, Tuple
from django.db import transaction
from dubbing.models import Character, Dialogue, JobAsset
from dubbing.services.materialize import text_similarity, normalize_text

logger = logging.getLogger(__name__)

def align_script_with_transcript(script_asset: JobAsset, transcript_json: Any) -> None:
    """
    Chronological Semantic Alignment Engine.
    Aligns the spelling-perfect parsed script dialogues against the time-perfect Feltiv audio transcript.
    - Updates timings of matched script dialogues.
    - Detects text_mismatch (similarity between 0.45 and 0.85).
    - Detects script_omission (spoken line not in script) by creating new lines for review.
    - Detects media_omission (written script line not spoken).
    - Derives Character speaking roles based on successfully aligned speaking lines.
    """
    print(f"\n[AlignmentEngine] === Starting Semantic Alignment for Script Asset ID: {script_asset.id} ===", flush=True)
    logger.info("[AlignmentEngine] Starting script-video alignment...")

    # Standardize transcript data format
    if isinstance(transcript_json, dict) and "rows" in transcript_json:
        transcript_segments = transcript_json["rows"]
    elif isinstance(transcript_json, list):
        transcript_segments = transcript_json
    else:
        print("[AlignmentEngine] WARNING: Invalid transcript JSON format. Skipping alignment.", flush=True)
        return

    # Fetch all non-deleted script dialogues
    script_dialogues = list(Dialogue.objects.filter(character__job_asset=script_asset, is_deleted=False).order_by("script_order", "line_number"))
    if not script_dialogues:
        print("[AlignmentEngine] WARNING: No script dialogues found to align. Skipping alignment.", flush=True)
        return

    print(f"[AlignmentEngine] Script Dialogues: {len(script_dialogues)} | Transcript Segments: {len(transcript_segments)}", flush=True)

    matched_script_ids = set()
    aligned_count = 0
    mismatch_count = 0
    script_omissions_count = 0
    
    # State tracking for sliding look-ahead window
    curr_script_idx = 0
    look_ahead_window = 15

    # Retrieve or create a global 'UNKNOWN' character for script omissions
    unknown_char, _ = Character.objects.get_or_create(
        job_asset=script_asset,
        name="UNKNOWN",
        defaults={"personality": "System placeholder for unscripted spoken dialogue", "role_type": "background"}
    )

    with transaction.atomic():
        # Iterate over timed spoken segments from Feltiv
        for seg_idx, seg in enumerate(transcript_segments):
            spoken_text = str(seg.get("text", "")).strip()
            if not spoken_text:
                continue

            seg_start = seg.get("start_time")
            seg_end = seg.get("end_time")
            
            # If segment times are strings, normalize them first
            from python_parser.timecode_normalizer import TimecodeNormalizer
            if isinstance(seg_start, str):
                seg_start = TimecodeNormalizer.to_seconds(seg_start)
            if isinstance(seg_end, str):
                seg_end = TimecodeNormalizer.to_seconds(seg_end)

            if seg_start is None:
                continue

            # Slide search window
            best_match = None
            best_match_idx = -1
            best_score = 0.0

            search_limit = min(curr_script_idx + look_ahead_window, len(script_dialogues))
            for s_idx in range(curr_script_idx, search_limit):
                diag = script_dialogues[s_idx]
                if diag.id in matched_script_ids:
                    continue

                score = text_similarity(diag.content, spoken_text)
                if score > best_score:
                    best_score = score
                    best_match = diag
                    best_match_idx = s_idx

            # Thresholds:
            # - score >= 0.45: Accept as semantic match
            # - score >= 0.85: Perfect Text Match
            # - 0.45 <= score < 0.85: Text Mismatch (Ad-lib / Paraphrase)
            if best_match and best_score >= 0.45:
                matched_script_ids.add(best_match.id)
                aligned_count += 1
                
                # Preserve existing valid start_time and end_time (e.g. from Excel import)
                has_valid_timing = (
                    best_match.start_time is not None 
                    and best_match.end_time is not None 
                    and not (best_match.start_time == 0.0 and best_match.end_time == 0.0)
                )
                if not has_valid_timing:
                    best_match.start_time = seg_start
                    best_match.end_time = seg_end if seg_end is not None else seg_start + 2.0
                
                best_match.transcript_text = spoken_text
                best_match.confidence = best_score
                
                if best_score >= 0.85:
                    best_match.mismatch_status = "match"
                else:
                    best_match.mismatch_status = "text_mismatch"
                    mismatch_count += 1
                    
                best_match.save()
                
                # Advance look-ahead pointer sequentially
                curr_script_idx = best_match_idx + 1
            else:
                # Script Omission: Spoken text exists in audio but is NOT written in script
                script_omissions_count += 1
                Dialogue.objects.create(
                    character=unknown_char,
                    line_number=len(script_dialogues) + script_omissions_count,
                    script_order=None, # Out of original script order
                    content="", # Blank in script
                    transcript_text=spoken_text,
                    mismatch_status="script_omission",
                    confidence=0.0,
                    start_time=seg_start,
                    end_time=seg_end if seg_end is not None else seg_start + 2.0
                )

        # Media Omission: Written script lines that were never spoken / matched
        media_omissions_count = 0
        for diag in script_dialogues:
            if diag.id not in matched_script_ids:
                media_omissions_count += 1
                diag.mismatch_status = "media_omission"
                diag.transcript_text = None
                diag.confidence = 0.0
                # Do NOT delete the line, preserve it as media_omission for human review
                diag.save()

        # Step 5: Derive speaking Characters and prune non-speaking candidates
        # We only keep Character records that have at least one successfully matched speaking line.
        all_chars = list(Character.objects.filter(job_asset=script_asset))
        for char in all_chars:
            if char.name == "UNKNOWN":
                continue
            has_lines = Dialogue.objects.filter(character=char, is_deleted=False).exclude(mismatch_status="media_omission").exists()
            if not has_lines:
                # Discard non-speaking characters (credits, page headers, etc.)
                print(f"[AlignmentEngine] Pruning non-speaking character: '{char.name}' (0 aligned lines)", flush=True)
                Dialogue.objects.filter(character=char).delete()
                char.delete()

    print("\n" + "="*45)
    print("  ALIGNMENT COMPLETED SUCCESSFULLY")
    print("="*45)
    print(f"  Successfully Aligned Lines : {aligned_count}")
    print(f"  Text Mismatches Flagged    : {mismatch_count}")
    print(f"  Script Omissions Created   : {script_omissions_count}")
    print(f"  Media Omissions (Skipped)  : {media_omissions_count}")
    print("="*45 + "\n")
