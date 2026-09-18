import re
import uuid
import hashlib
from typing import Any, Dict, List, Tuple, Optional
from models import Dialogue, Character, Scene, DocumentSchema
from timecode_normalizer import TimecodeNormalizer

class DeterministicExtractor:
    @staticmethod
    def is_valid_speaker_name(name: str) -> bool:
        """
        Validates character name to reject noise, descriptions, action cues, and page headers.
        """
        if not name:
            return False
        name_clean = name.strip()
        # Legitimate character names are rarely longer than 60 characters
        if len(name_clean) > 60 or len(name_clean) < 1:
            return False
            
        # Reject common screenplay cues, camera instructions, action descriptions, page headers, or document metadata
        reject_keywords = [
            "INT. ", "EXT. ", ">>", "FADE UP", "FADE IN", "FADE OUT", "FADE DOWN", "FADE TO",
            "PULL BACK", "WMS PROFILE", "HA TRACK", "HAND HOOKS", "RAIN POURS", "FAST ACTION",
            "TITLE BEGINS", "TITLE ENDS", "OST BEGINS", "OST ENDS", "CAMERA", "SEQUENCE",
            "SOUND EFFECT", "SFX", "MUSIC", "PRODUCTIONS", "PICTURES", "CAPSTONE", "GLOBAL",
            "COPYRIGHT", "ALL RIGHTS", "RESERVED", "CREDITS", "WRITTEN BY", "DIRECTED BY",
            "PRODUCED BY", "DEPARTMENT", "CREW", "DISSOLVE", "WIPE", "PAGE ", "DIALOGUE TEXT",
            "START TIME", "TC IN", "TC OUT", "NARRATION", "PRESENTS", "FADE UP FROM BLACK",
            "HAND HOOKS ROPE", "SCENE ", "ACT ", "ASSET NAME", "FILE TYPE", "SOURCE LANGUAGE",
            "CONTENT DURATION", "DURATION", "VERSION", "NOTES", "PROJECT", "DATE", "CLIENT",
            "EPISODE", "TRANSLATOR", "SPOTTED BY", "SPOTTER", "RECORDED ON", "AUTHOR", "STATIC FIELD"
        ]
        
        name_upper = name_clean.upper()
        if any(keyword in name_upper for keyword in reject_keywords):
            return False
            
        # Must contain at least one alphabet letter (not just row numbers, timestamps, etc.)
        if not re.search(r'[A-Za-z]', name_clean):
            return False
            
        return True

    @staticmethod
    def extract(raw_data: Dict[str, Any], schema: DocumentSchema) -> Tuple[List[Dialogue], List[Character], List[Scene], Dict[str, Any]]:
        """
        Parses raw read data (either table rows or text blocks) deterministically 
        using the DocumentSchema. Returns standard Dialogue, Character, and Scene Pydantic models
        along with parsing metrics.
        """
        dialogues: List[Dialogue] = []
        characters: List[Character] = []
        scenes: List[Scene] = []
        
        metrics = {
            "rows_read": 0,
            "dialogue_cells": 0,
            "nested_dialogue_blocks_found": 0,
            "inline_timestamps_found": 0,
            "fallback_shot_timestamps_used": 0,
            "characters_extracted": 0,
            "dialogues_extracted": 0,
            "rows_skipped": 0,
            "rows_with_parse_errors": 0
        }
        
        char_set = set()
        global_dialogue_idx = 0
        fps = schema.fps or 24.0

        if raw_data["type"] == "table":
            rows = raw_data["rows"]
            metrics["rows_read"] = len(rows)
            
            rows_processed_count = 0
            rows_skipped_count = 0
            
            for idx, row in enumerate(rows):
                rows_processed_count += 1
                decision = "accepted"
                skip_reason = None
                
                try:
                    # Retrieve raw times and duration
                    raw_start = DeterministicExtractor._get_field_by_alias(row, schema.start_column)
                    raw_end = DeterministicExtractor._get_field_by_alias(row, schema.end_column)
                    raw_duration = DeterministicExtractor._get_field_by_alias(row, schema.duration_column)
                    
                    start_seconds = TimecodeNormalizer.to_seconds(raw_start, fps=fps, format_hint=schema.timecode_format)
                    end_seconds = TimecodeNormalizer.to_seconds(raw_end, fps=fps, format_hint=schema.timecode_format)
                    duration_seconds = TimecodeNormalizer.to_seconds(raw_duration, fps=fps)
                    
                    if start_seconds is not None and end_seconds is None and duration_seconds is not None:
                        end_seconds = start_seconds + duration_seconds
                    elif start_seconds is not None and end_seconds is None:
                        end_seconds = start_seconds + 2.0
                        
                    raw_scene = DeterministicExtractor._get_field_by_alias(row, schema.scene_column)
                    scene_num = str(raw_scene).strip() if raw_scene else None
                    
                    # Extract speaker and dialogue fields
                    raw_speaker = DeterministicExtractor._get_field_by_alias(row, schema.speaker_column)
                    raw_dialogue_cell = DeterministicExtractor._get_field_by_alias(row, schema.dialogue_column)
                    
                    # Check if dialogue cell exists and has content
                    if raw_dialogue_cell is None:
                        decision = "skipped"
                        skip_reason = "dialogue is None"
                    else:
                        cell_text = str(raw_dialogue_cell).strip()
                        if not cell_text:
                            decision = "skipped"
                            skip_reason = "dialogue empty"
                            
                    # --- INSTRUMENTATION Stage 4 - DeterministicExtractor ---
                    if idx < 20:
                        print("\n" + "-"*40)
                        print(f"ROW NUMBER {idx:02d}")
                        print(f"Raw row: {row}")
                        print(f"Resolved speaker: {repr(raw_speaker)}")
                        print(f"Resolved dialogue: {repr(raw_dialogue_cell)}")
                        print(f"Resolved start: {repr(raw_start)}")
                        print(f"Resolved end: {repr(raw_end)}")
                        print(f"Decision: {decision}")
                        if decision == "skipped":
                            print(f"Skip Reason: {skip_reason}")
                        print("-"*40 + "\n", flush=True)
                        
                    if decision == "skipped":
                        rows_skipped_count += 1
                        metrics["rows_skipped"] += 1
                        continue
                        
                    metrics["dialogue_cells"] += 1
                    
                    # Set up fallback speaker from row if available
                    default_speaker = "Unknown"
                    if raw_speaker is not None:
                        clean_speaker = re.sub(r'\(.*?\)', '', str(raw_speaker)).strip().upper()
                        if DeterministicExtractor.is_valid_speaker_name(clean_speaker):
                            default_speaker = clean_speaker
                            if default_speaker not in char_set:
                                char_set.add(default_speaker)
                                characters.append(Character(name=default_speaker, aliases=[], importance="main"))
                    
                    # State-machine for parsing dialogue cells line-by-line
                    # Supports embedded speakers, inline timecodes, and separate speakers
                    nested_lines = cell_text.split("\n")
                    current_speaker = default_speaker if default_speaker != "Unknown" else "Unknown"
                    current_start_sec = start_seconds
                    current_end_sec = end_seconds
                    current_original_tc = f"{raw_start}" if raw_start else None
                    if raw_start and raw_end:
                        current_original_tc += f" --> {raw_end}"
                        
                    timecode_pair_regex = re.compile(
                        r'(\d{2}[:\s]\d{2}[:\s]\d{2}(?:[:\s\.,]\d{2,3})?)\s+(\d{2}[:\s]\d{2}[:\s]\d{2}(?:[:\s\.,]\d{2,3})?)'
                    )
                    
                    for line in nested_lines:
                        line_clean = line.strip()
                        if not line_clean:
                            continue
                            
                        # 1. Detect inline timecode pair (high priority)
                        tc_match = timecode_pair_regex.search(line_clean)
                        if tc_match:
                            sub_start = tc_match.group(1).strip()
                            sub_end = tc_match.group(2).strip()
                            sub_start_sec = TimecodeNormalizer.to_seconds(sub_start, fps=fps)
                            sub_end_sec = TimecodeNormalizer.to_seconds(sub_end, fps=fps)
                            
                            if sub_start_sec is not None:
                                current_start_sec = sub_start_sec
                                current_end_sec = sub_end_sec if sub_end_sec is not None else sub_start_sec + 2.0
                                current_original_tc = f"{sub_start} --> {sub_end}"
                                metrics["inline_timestamps_found"] += 1
                            continue
                            
                        # 2. Detect speaker tag
                        no_parenthesis_line = re.sub(r'\(.*?\)', '', line_clean).strip()
                        no_parenthesis_line = re.sub(r'(?:ENGLISH\s+SUBTITLE|CALLING\s+OUT|TO\s+CAMERA|TO\s+OTHER)', '', no_parenthesis_line, flags=re.IGNORECASE).strip()
                        
                        is_all_caps = no_parenthesis_line.isupper()
                        word_count = len(no_parenthesis_line.split())
                        
                        # Only interpret as speaker if it fits character name format:
                        # All uppercase, non-empty, short, and doesn't end in sentence punctuation
                        if is_all_caps and 0 < word_count <= 4 and not no_parenthesis_line.endswith((".", "?", "!")):
                            possible_speaker = no_parenthesis_line.upper()
                            if DeterministicExtractor.is_valid_speaker_name(possible_speaker):
                                current_speaker = possible_speaker
                                if current_speaker not in char_set:
                                    char_set.add(current_speaker)
                                    characters.append(Character(
                                        name=current_speaker,
                                        aliases=[],
                                        importance="main"
                                    ))
                                continue
                            
                        # 3. Detect dialogue lines
                        dialogue_text = line_clean
                        if dialogue_text in ["-", "--", "...", "***"]:
                            continue
                            
                        final_start_str = DeterministicExtractor._format_seconds_to_standard(current_start_sec)
                        final_end_str = DeterministicExtractor._format_seconds_to_standard(current_end_sec)
                        
                        if current_start_sec == start_seconds and start_seconds is not None:
                            metrics["fallback_shot_timestamps_used"] += 1
                            
                        hasher = hashlib.md5()
                        hasher.update(f"{current_speaker}-{dialogue_text}-{scene_num or ''}-{final_start_str or ''}-{final_end_str or ''}-{global_dialogue_idx}".encode('utf-8'))
                        diag_id = str(uuid.UUID(hasher.hexdigest()))
                        global_dialogue_idx += 1
                        
                        dialogues.append(Dialogue(
                            id=diag_id,
                            character_name=current_speaker,
                            text=dialogue_text,
                            scene_number=scene_num,
                            timestamp=current_original_tc,
                            start_time=final_start_str,
                            end_time=final_end_str
                        ))
                        metrics["nested_dialogue_blocks_found"] += 1
                        
                        # Reset sub-timing to row default for following lines
                        current_start_sec = start_seconds
                        current_end_sec = end_seconds
                        current_original_tc = f"{raw_start}" if raw_start else None
                        if raw_start and raw_end:
                            current_original_tc += f" --> {raw_end}"
                            
                except Exception as row_exc:
                    print(f"[DeterministicExtractor] Error parsing table row {idx+1}: {row_exc}")
                    metrics["rows_with_parse_errors"] += 1
                    
        elif raw_data["type"] == "blocks":
            print("[DeterministicExtractor] Executing BLOCK/TEXT extractor path...", flush=True)
            blocks = raw_data["blocks"]
            metrics["rows_read"] = len(blocks)
            
            current_speaker = "Unknown"
            current_scene = None
            fmt = schema.text_format or "ColonSeparated"
            
            colon_pattern = re.compile(r'^([^:]+)\s*:\s*(.*)$')
            bracket_pattern = re.compile(r'^\[([^\]]+)\]\s*(.*)$')
            inline_tc_pattern = re.compile(
                r'^\[?(\d{1,2}[:\s]\d{2}[:\s]\d{2}(?:[:\s\.,]\d{2,3})?)\]?\s*([^:]+)\s*:\s*(.*)$'
            )
            
            blocks_processed_count = 0
            blocks_skipped_count = 0
            
            for idx, b in enumerate(blocks):
                blocks_processed_count += 1
                decision = "accepted"
                skip_reason = None
                
                try:
                    text = b["text"].strip()
                    if not text:
                        decision = "skipped"
                        skip_reason = "dialogue empty"
                        
                    # Check for Scene Headings
                    elif re.match(r'^\s*(?:INT\.|EXT\.|SCENE\s+\d+|ACT\s+\d+)', text, re.IGNORECASE):
                        current_scene = text
                        scenes.append(Scene(scene_number=str(len(scenes) + 1), heading=text))
                        decision = "skipped"
                        skip_reason = "scene heading"
                        
                    if decision == "skipped":
                        # --- INSTRUMENTATION Stage 4 - DeterministicExtractor (Blocks) ---
                        if idx < 20:
                            print("\n" + "-"*40)
                            print(f"ROW NUMBER {idx:02d} (BLOCK)")
                            print(f"Raw block text: {repr(text)}")
                            print(f"Decision: {decision}")
                            print(f"Skip Reason: {skip_reason}")
                            print("-"*40 + "\n", flush=True)
                        blocks_skipped_count += 1
                        metrics["rows_skipped"] += 1
                        continue
                        
                    speaker = None
                    diag_text = None
                    start_str = None
                    end_str = None
                    original_tc = None
                    
                    if fmt == "InlineTimecode":
                        tc_match = inline_tc_pattern.match(text)
                        if tc_match:
                            original_tc = tc_match.group(1).strip()
                            speaker = tc_match.group(2).strip()
                            diag_text = tc_match.group(3).strip()
                            
                            start_sec = TimecodeNormalizer.to_seconds(original_tc, fps=fps)
                            if start_sec is not None:
                                start_str = DeterministicExtractor._format_seconds_to_standard(start_sec)
                                end_str = DeterministicExtractor._format_seconds_to_standard(start_sec + 2.0)
                                metrics["inline_timestamps_found"] += 1
                                
                    elif fmt == "ColonSeparated":
                        colon_match = colon_pattern.match(text)
                        if colon_match:
                            speaker = colon_match.group(1).strip()
                            diag_text = colon_match.group(2).strip()
                            
                    elif fmt == "BracketSeparated":
                        bracket_match = bracket_pattern.match(text)
                        if bracket_match:
                            speaker = bracket_match.group(1).strip()
                            diag_text = bracket_match.group(2).strip()
                            
                    elif fmt == "Screenplay":
                        is_all_caps = text.isupper()
                        word_count = len(text.split())
                        
                        if is_all_caps and word_count <= 4 and not text.endswith((".", "?", "!")):
                            possible_speaker = re.sub(r'\(.*?\)', '', text).strip().upper()
                            if DeterministicExtractor.is_valid_speaker_name(possible_speaker):
                                current_speaker = possible_speaker
                                if current_speaker not in char_set:
                                    char_set.add(current_speaker)
                                    characters.append(Character(name=current_speaker, aliases=[], importance="main"))
                                decision = "skipped"
                                skip_reason = "speaker header block"
                        else:
                            speaker = current_speaker
                            diag_text = text
                    
                    if schema.regex_speaker and schema.regex_dialogue:
                        try:
                            s_m = re.search(schema.regex_speaker, text)
                            d_m = re.search(schema.regex_dialogue, text)
                            if s_m and d_m:
                                speaker = s_m.group(1).strip() if s_m.groups() else s_m.group(0).strip()
                                diag_text = d_m.group(1).strip() if d_m.groups() else d_m.group(0).strip()
                        except Exception:
                            pass
                            
                    if speaker and diag_text:
                        speaker_norm = re.sub(r'\(.*?\)', '', speaker).strip().upper()
                        if not speaker_norm or not DeterministicExtractor.is_valid_speaker_name(speaker_norm):
                            metrics["rows_skipped"] += 1
                            continue
                            
                        hasher = hashlib.md5()
                        hasher.update(f"{speaker_norm}-{diag_text}-{current_scene or ''}-{start_str or ''}-{end_str or ''}-{global_dialogue_idx}".encode('utf-8'))
                        diag_id = str(uuid.UUID(hasher.hexdigest()))
                        global_dialogue_idx += 1
                        
                        dialogues.append(Dialogue(
                            id=diag_id,
                            character_name=speaker_norm,
                            text=diag_text,
                            scene_number=current_scene,
                            timestamp=original_tc,
                            start_time=start_str,
                            end_time=end_str
                        ))
                        metrics["nested_dialogue_blocks_found"] += 1
                        
                        if speaker_norm not in char_set:
                            char_set.add(speaker_norm)
                            characters.append(Character(name=speaker_norm, aliases=[], importance="main"))
                    else:
                        metrics["rows_skipped"] += 1
                        
                except Exception as block_exc:
                    print(f"[DeterministicExtractor] Error parsing block {idx+1}: {block_exc}")
                    metrics["rows_with_parse_errors"] += 1
                    
        # Automatic Timecode Offset Correction:
        # If the first dialogue's start time begins at or above 1 hour (3600.0s),
        # it indicates a production-reel timeline offset (typically 01:00:00:00).
        # We automatically subtract 3600s from all dialogues to align with media starting at 00:00:00.
        if dialogues:
            # Find the first dialogue that has a valid start_time
            first_valid_start = next((d.start_time for d in dialogues if d.start_time is not None), None)
            if first_valid_start:
                first_start_sec = TimecodeNormalizer.to_seconds(first_valid_start, fps=fps)
                if first_start_sec is not None and first_start_sec >= 3600.0:
                    offset = 3600.0
                    print(f"[DeterministicExtractor] Auto-detected production timeline offset of {first_start_sec:.3f}s (>= 3600s).", flush=True)
                    print(f"[DeterministicExtractor] Applying -3600s offset correction to all {len(dialogues)} dialogues to align with media track.", flush=True)
                    for d in dialogues:
                        if d.start_time:
                            s_sec = TimecodeNormalizer.to_seconds(d.start_time, fps=fps) - offset
                            d.start_time = DeterministicExtractor._format_seconds_to_standard(s_sec)
                        if d.end_time:
                            e_sec = TimecodeNormalizer.to_seconds(d.end_time, fps=fps) - offset
                            d.end_time = DeterministicExtractor._format_seconds_to_standard(e_sec)

        metrics["characters_extracted"] = len(characters)
        metrics["dialogues_extracted"] = len(dialogues)
        
        # --- INSTRUMENTATION Stage 5 - Summary ---
        if raw_data["type"] == "table":
            print("\n" + "="*80)
            print("STAGE 5 - SUMMARY INSTRUMENTATION LOGS")
            print("="*80)
            print(f"Rows processed: {rows_processed_count}")
            print(f"Rows skipped: {rows_skipped_count}")
            print(f"Accepted dialogues: {len(dialogues)}")
            print("="*80 + "\n", flush=True)
        
        return dialogues, characters, scenes, metrics

    @staticmethod
    def _get_field_by_alias(row: Dict[str, Any], column_alias: Optional[str]) -> Any:
        """
        Safely retrieves cell value from row dict supporting case-insensitive key aliases.
        """
        if not column_alias:
            return None
            
        col_lower = column_alias.lower().strip()
        # Direct lookup
        if column_alias in row:
            return row[column_alias]
            
        # Case insensitive lookup
        for k, v in row.items():
            if str(k).lower().strip() == col_lower:
                return v
        return None

    @staticmethod
    def _format_seconds_to_standard(seconds: Optional[float]) -> Optional[str]:
        """
        Formats float seconds to HH:MM:SS.mmm format.
        """
        if seconds is None:
            return None
        try:
            hh = int(seconds // 3600)
            mm = int((seconds % 3600) // 60)
            ss = int(seconds % 60)
            mmm = int(round((seconds % 1) * 1000))
            if mmm == 1000:
                ss += 1
                mmm = 0
            return f"{hh:02d}:{mm:02d}:{ss:02d}.{mmm:03d}"
        except Exception:
            return None
