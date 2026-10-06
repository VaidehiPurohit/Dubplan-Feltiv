import os
import json
import time
import re
from typing import Optional, Tuple, List, Dict, Any
from models import UnifiedScript, ChunkParseResult, ScriptMetadata, DebugInfo, DocumentSchema
from document_reader import DocumentReader
from schema_detector import SchemaDetector
from deterministic_extractor import DeterministicExtractor
from merger import merge_results
from validator import ValidationReport

# Original AI parser import for fallback
from extractors import extract_text_from_file
from chunking import chunk_text
from ai_parser import parse_all_chunks

class UniversalParserPipeline:
    @staticmethod
    def _filter_metadata_rows(rows: List[Dict[str, Any]], headers: List[str]) -> Tuple[List[Dict[str, Any]], int]:
        """
        Identifies and filters out obvious document metadata rows from the beginning of a table.
        Returns the cleaned rows and the count of skipped metadata rows.
        """
        metadata_keywords = {
            "asset name", "file type", "source language", "content duration", 
            "version", "notes", "project", "date", "client", "episode", 
            "translator", "spotted by", "spotter", "recorded on", "author", "static field"
        }
        
        skipped_count = 0
        cleaned_rows = []
        stop_filtering = False
        
        for idx, row in enumerate(rows):
            if stop_filtering:
                cleaned_rows.append(row)
                continue
                
            # Count non-empty values in the row dictionary
            non_empty_values = [
                str(val).strip() for val in row.values() 
                if val is not None and str(val).strip() != "" and str(val).strip().lower() != "nan"
            ]
            
            # Heuristic 1: If row is completely empty, skip it
            if len(non_empty_values) == 0:
                skipped_count += 1
                continue
                
            # Heuristic 2: Check if any cell matches a metadata keyword or ends in colon
            has_metadata_keyword = False
            for val in non_empty_values:
                val_lower = val.lower()
                if any(val_lower.startswith(keyword) for keyword in metadata_keywords) or val_lower.endswith(":"):
                    has_metadata_keyword = True
                    break
                    
            # A row is a metadata row ONLY if it has metadata keywords/colons, or is completely empty.
            # We never skip a sparse row as metadata unless it actually looks like document info!
            if has_metadata_keyword:
                print(f"[Parser Filter] Skipping metadata row {idx}: {row}", flush=True)
                skipped_count += 1
            else:
                # We found the first real row (header or first screenplay dialogue)
                stop_filtering = True
                cleaned_rows.append(row)
                
        return cleaned_rows, skipped_count

    @staticmethod
    def _validate_schema(schema: DocumentSchema, raw_data: Dict[str, Any]) -> bool:
        """
        Validates that the AI-selected columns actually contain dialogue and screenplay data.
        """
        if raw_data["type"] != "table":
            return True # Unstructured layouts do not use table columns
            
        rows = raw_data["rows"]
        if not rows:
            return True
            
        dialogue_col = schema.dialogue_column
        if not dialogue_col:
            return False
            
        # Sample first 15 rows
        sample_rows = rows[:15]
        null_count = 0
        filename_count = 0
        metadata_value_count = 0
        valid_text_count = 0
        
        for row in sample_rows:
            val = DeterministicExtractor._get_field_by_alias(row, dialogue_col)
            if val is None or str(val).strip() == "" or str(val).strip().lower() == "nan":
                null_count += 1
                continue
                
            val_str = str(val).strip()
            val_lower = val_str.lower()
            
            # Check for filenames
            if any(val_lower.endswith(ext) for ext in [".mp4", ".wav", ".avi", ".mov", ".mkv", ".xlsx", ".docx", ".pdf"]):
                filename_count += 1
            # Check for standard static metadata values
            elif val_lower in ["reference video", "english", "hindi", "marathi", "transcription"]:
                metadata_value_count += 1
            else:
                valid_text_count += 1
                
        total_sampled = len(sample_rows)
        if total_sampled == 0:
            return True
            
        null_ratio = null_count / total_sampled
        if null_ratio > 0.70:
            print(f"[Schema Validation] FAILED: Dialogue column '{dialogue_col}' is mostly null (ratio: {null_ratio:.2f})", flush=True)
            return False
            
        if filename_count + metadata_value_count > valid_text_count:
            print(f"[Schema Validation] FAILED: Dialogue column '{dialogue_col}' contains mostly filenames or metadata values (filenames={filename_count}, metadata={metadata_value_count}, valid={valid_text_count})", flush=True)
            return False
            
        print(f"[Schema Validation] PASSED: Dialogue column '{dialogue_col}' is validated.", flush=True)
        return True

    @staticmethod
    def _resolve_dynamic_fallback_columns(schema: DocumentSchema, raw_data: Dict[str, Any]) -> bool:
        """
        Dynamically scans table headers to resolve correct column mappings if validation failed.
        """
        headers = raw_data.get("headers", [])
        if not headers:
            return False
            
        print(f"[Parser Fallback] Initiating self-healing columns search over headers: {headers}", flush=True)
        
        dialogue_keywords = ["transcript", "dialogue", "dailouge", "text", "content", "lines"]
        speaker_keywords = ["character", "speaker", "role", "cast", "character name", "char name", "speaker name"]
        start_keywords = ["start", "time in", "tc in", "timestamp", "timecode", "time_in"]
        end_keywords = ["end", "time out", "tc out", "time_out"]
        
        resolved_dialogue = None
        resolved_speaker = None
        resolved_start = None
        resolved_end = None
        
        for header in headers:
            header_lower = str(header).lower().strip()
            if not resolved_dialogue and any(k in header_lower for k in dialogue_keywords):
                resolved_dialogue = header
            if not resolved_speaker and any(k in header_lower for k in speaker_keywords):
                resolved_speaker = header
            if not resolved_start and any(k in header_lower for k in start_keywords):
                resolved_start = header
            if not resolved_end and any(k in header_lower for k in end_keywords):
                resolved_end = header
                
        fallback_activated = False
        if resolved_dialogue and resolved_dialogue != schema.dialogue_column:
            print(f"[Parser Fallback] Dialogue column switched from '{schema.dialogue_column}' to '{resolved_dialogue}'", flush=True)
            schema.dialogue_column = resolved_dialogue
            fallback_activated = True
        if resolved_speaker and resolved_speaker != schema.speaker_column:
            print(f"[Parser Fallback] Speaker column switched from '{schema.speaker_column}' to '{resolved_speaker}'", flush=True)
            schema.speaker_column = resolved_speaker
            fallback_activated = True
        if resolved_start and resolved_start != schema.start_column:
            schema.start_column = resolved_start
        if resolved_end and resolved_end != schema.end_column:
            schema.end_column = resolved_end
            
        return fallback_activated

    @staticmethod
    def _find_representative_dialogue_sample(rows: List[Dict[str, Any]], headers: List[str]) -> Tuple[List[Dict[str, Any]], int, int]:
        """
        Locates the first region in the table containing actual structured dialogue/subtitle patterns,
        skipping logo/action/title-only rows.
        """
        candidate_start = -1
        tc_regex = re.compile(r'\d{2}[:\s;]\d{2}[:\s;]\d{2}')
        exclude_keywords = ["int.", "ext.", "scene", "act ", "productions", "pictures", "presents", "written by", "copyright", "directed by", "fades", "cut to:"]

        for idx, row in enumerate(rows):
            non_empty_values = [
                str(val).strip() for val in row.values() 
                if val is not None and str(val).strip() != "" and str(val).strip().lower() != "nan"
            ]
            
            row_str = " ".join(non_empty_values).lower()
            if any(kw in row_str for kw in exclude_keywords):
                continue
                
            # Check if there is an actual dialogue/subtitle pattern:
            # - At least 4 columns are populated (shot #, timecode, action, and dialogue/speech columns)
            # - OR there is a cell containing inline timecodes (excluding col_0 and col_1 default columns)
            has_inline_tc = False
            for col_name, val in row.items():
                if col_name not in ("col_0", "col_1") and val:
                    if tc_regex.search(str(val)):
                        has_inline_tc = True
                        break
            has_speech_indicator = len(non_empty_values) >= 4
            
            if has_inline_tc or has_speech_indicator:
                candidate_start = idx
                break

        # Fallback if no row is matched
        if candidate_start == -1:
            for idx, row in enumerate(rows):
                non_empty_values = [
                    str(val).strip() for val in row.values() 
                    if val is not None and str(val).strip() != "" and str(val).strip().lower() != "nan"
                ]
                if len(non_empty_values) >= 2:
                    candidate_start = idx
                    break

        if candidate_start == -1:
            return [], -1, -1

        candidate_end = min(candidate_start + 15, len(rows))
        sample_rows = rows[candidate_start:candidate_end]
        return sample_rows, candidate_start, candidate_end

    @staticmethod
    async def parse(file_path: str, provider: Optional[str] = None, target_language: Optional[str] = None, script_type: Optional[str] = None) -> Tuple[UnifiedScript, int, int]:
        """
        Streamlined CCSL-only Schema-driven Deterministic Parser.
        1. Reads file using DocumentReader.
        2. Detects columns using SchemaDetector once (on first 10 rows sample).
        3. Loops through all rows and parses speaker, dialogue, start_time, end_time deterministically.
        4. Validates each row, skipping invalid ones.
        5. Merges characters and dialogues into standard UnifiedScript.
        """
        import uuid
        import time
        import asyncio
        from document_reader import DocumentReader
        from schema_detector import SchemaDetector
        from timecode_normalizer import TimecodeNormalizer
        from models import ChunkParseResult, ScriptMetadata, Dialogue, Character, DebugInfo
        from validator import ValidationReport
        
        total_start = time.time()
        print(f"\n[CCSL Pipeline] Starting CCSL Ingestion for: {os.path.basename(file_path)}")
        
        try:
            # 1. Read document raw data (Excel / CSV / DOCX)
            raw_data = DocumentReader.read(file_path)
            if raw_data["type"] != "table":
                raise ValueError("CCSL files must be in tabular (CSV, Excel or Table DOCX) format.")

            headers = raw_data.get("headers", [])
            rows = raw_data.get("rows", [])
            print(f"[CCSL Pipeline] Table loaded successfully with {len(headers)} columns and {len(rows)} total rows.")

            # LOG exact headers and first 10 rows before calling the AI (Step 1 requirement)
            print("\n" + "="*80)
            print("STAGE 1 - DOCUMENTREADER EXTRACTED RAW HEADERS & ROWS")
            print("="*80)
            print(f"Headers: {headers}")
            print("First 10 Rows:")
            for r_idx, r in enumerate(rows[:10]):
                print(f"  Row {r_idx:02d}: {r}")
            print("="*80 + "\n", flush=True)

            # 2. Build representative sample for AI Schema Detection (Task 3 requirement)
            sample_rows, start_idx, end_idx = UniversalParserPipeline._find_representative_dialogue_sample(rows, headers)
            if start_idx == -1:
                print("[CCSL Pipeline] !!! CRITICAL ERROR: No structured dialogue region found inside the table !!!")
                # Fallback to first 15 rows if sample not found
                sample_rows = rows[:15]
                start_idx = 0
                end_idx = min(15, len(rows))
                
            print(f"[CCSL Pipeline] Selected representative dialogue sample from rows {start_idx} to {end_idx} for AI mapping.")
            sample_text = json.dumps(sample_rows, indent=2)
            
            # 3. AI Column Role Mapping via standard SchemaDetector
            schema = await SchemaDetector.detect_schema(sample_text, provider=provider)
            
            # Map index-based column names (col_0, col_1, ... col_n) back to the actual header names
            def map_col_index_to_header(col_name: Optional[str]) -> Optional[str]:
                if not col_name:
                    return col_name
                col_name_clean = str(col_name).strip().lower()
                match = re.match(r'^col_(\d+)$', col_name_clean)
                if match:
                    idx = int(match.group(1))
                    if 0 <= idx < len(headers):
                        print(f"[CCSL Pipeline] Mapping column index '{col_name}' to actual header '{headers[idx]}'", flush=True)
                        return headers[idx]
                return col_name

            schema.speaker_column = map_col_index_to_header(schema.speaker_column)
            schema.dialogue_column = map_col_index_to_header(schema.dialogue_column)
            schema.start_column = map_col_index_to_header(schema.start_column)
            schema.end_column = map_col_index_to_header(schema.end_column)
            
            # 4. Resolve Content/Dialogue Column from dialogue_column, continuity_column, or scene_column
            content_col = (
                schema.dialogue_column
                or schema.continuity_column
                or schema.scene_column
            )
            tc_in_col = schema.start_column
            tc_out_col = schema.end_column
            
            # Fallback Resolver: Self-healing lookup if AI returns None or invalid columns not present in headers
            needs_fallback = False
            if not content_col or (headers and content_col not in headers):
                needs_fallback = True
            if schema.speaker_column and headers and schema.speaker_column not in headers:
                needs_fallback = True
                
            if needs_fallback:
                print(f"[CCSL Pipeline] AI returned columns not found in headers or missing. Engaging fallback self-healing...", flush=True)
                UniversalParserPipeline._resolve_dynamic_fallback_columns(schema, raw_data)
                content_col = (
                    schema.dialogue_column
                    or schema.continuity_column
                    or schema.scene_column
                )
                tc_in_col = schema.start_column
                tc_out_col = schema.end_column

            # Support target language specification for dub scripts
            if target_language:
                target_lang_lower = target_language.strip().lower()
                matching_col = next((h for h in headers if target_lang_lower in h.lower() and "dialogue" in h.lower()), None)
                if matching_col:
                    print(f"[CCSL Pipeline] Target language '{target_language}' requested. Mapping dialogue column to '{matching_col}'", flush=True)
                    schema.dialogue_column = matching_col
                    content_col = matching_col
                else:
                    raise ValueError(f"Target language dialogue column for '{target_language}' (e.g. '{target_language} Dialogue') not found in document headers: {headers}")
            elif script_type and script_type.lower() in ["dub script", "dubbing script"]:
                dub_col = next((h for h in headers if "dialogue" in h.lower() and h.lower() != "english dialogue"), None)
                if dub_col:
                    schema.dialogue_column = dub_col
                    content_col = dub_col

            # Ensure speaker column and start column are mapped correctly if missing or invalid
            if not schema.speaker_column or schema.speaker_column not in headers:
                char_header = next((h for h in headers if any(k in h.lower() for k in ["character", "speaker", "role"])), None)
                if char_header:
                    schema.speaker_column = char_header
            if not schema.start_column or schema.start_column not in headers:
                tcr_header = next((h for h in headers if any(k in h.lower() for k in ["tcr", "start", "time in", "tc in", "timecode"])), None)
                if tcr_header:
                    schema.start_column = tcr_header

            if not content_col:
                raise ValueError("Could not automatically resolve Content (Dialogue) column. Mapped keys: Dialogue_Col=None, Continuity_Col=None, Scene_Col=None")
                
            print(f"[CCSL Pipeline] AI Resolved Column Roles:")
            print(f"  - Content Column : '{content_col}'")
            print(f"  - TC IN Column   : '{tc_in_col or 'N/A'}'")
            print(f"  - TC OUT Column  : '{tc_out_col or 'N/A'}'")
            print(f"  - Speaker Column : '{schema.speaker_column or 'N/A'}'")
            
            # Canonically extract all unique speakers present in the resolved speaker column
            canonical_excel_speakers = set()
            discarded_speakers = []
            if schema.speaker_column:
                for r_idx, r in enumerate(rows):
                    s = r.get(schema.speaker_column)
                    if s is not None and str(s).strip() and str(s).strip().lower() != "nan":
                        name_clean = str(s).strip().upper()
                        # Strip parentheticals from character name
                        name_clean = re.sub(r'\(.*?\)', '', name_clean).strip()
                        if name_clean:
                            if DeterministicExtractor.is_valid_speaker_name(name_clean):
                                canonical_excel_speakers.add(name_clean)
                            else:
                                discarded_speakers.append((str(s), f"Row {r_idx}: Matches exclusion list or has invalid format"))
            
            print(f"[CCSL Pipeline] Total unique speaker names found in Excel: {len(canonical_excel_speakers)}")
            print(f"[CCSL Pipeline] Excel Canonical Speakers: {list(canonical_excel_speakers)}")
            if discarded_speakers:
                print(f"[CCSL Pipeline] Discarded Speaker Names: {discarded_speakers}")
            
            dialogues_extracted = []
            characters_set = set(canonical_excel_speakers)
            characters_list = []
            
            fps = 25.0 # Standard 25 FPS default
            print(f"[CCSL Pipeline] Running deterministic row parsing on all {len(rows)} rows at {fps} FPS...")
            skipped_count = 0
            
            # Regex to find timecodes like 01 01 33 04 or 01:01:33:04
            # Supports spaces, colons, semicolons, decimals
            tc_regex = re.compile(
                r'(\d{1,2}[:\s;]\d{2}[:\s;]\d{2}(?:[:\s;\.,]\d{2,3})?)'
            )
            
            last_speaker = "UNKNOWN"
            
            # 5. Deterministic Row-by-Row parsing with embedded subtitle extraction from content column
            for idx, row in enumerate(rows):
                # Extract raw cell values
                raw_dialogue_cell = row.get(content_col) if content_col else None
                raw_tc_in = row.get(tc_in_col) if tc_in_col else None
                
                # Fetch row-level speaker name if present in the spreadsheet
                row_speaker = row.get(schema.speaker_column) if schema.speaker_column else None
                row_speaker_str = ""
                if row_speaker:
                    row_speaker_str = str(row_speaker).strip().upper()
                    # Strip parentheticals from character name
                    row_speaker_str = re.sub(r'\(.*?\)', '', row_speaker_str).strip()
                    if row_speaker_str:
                        last_speaker = row_speaker_str
                
                # Row default shot start and end timecode
                row_start_seconds = 0.0
                if raw_tc_in:
                    parsed_start = TimecodeNormalizer.to_seconds(raw_tc_in, fps=fps, format_hint="excel_ms")
                    if parsed_start is not None:
                        row_start_seconds = parsed_start
                        
                raw_tc_out = row.get(tc_out_col) if tc_out_col else None
                row_end_seconds = None
                if raw_tc_out:
                    parsed_end = TimecodeNormalizer.to_seconds(raw_tc_out, fps=fps, format_hint="excel_ms")
                    if parsed_end is not None:
                        row_end_seconds = parsed_end
                    
                # If the dialogue column contains multiple lines, parse them line-by-line
                cell_text = str(raw_dialogue_cell or "").strip()
                if not cell_text:
                    continue
                    
                lines = cell_text.split("\n")
                
                current_speaker = row_speaker_str if row_speaker_str else last_speaker
                current_start_seconds = row_start_seconds
                current_end_seconds = row_end_seconds
                
                for line in lines:
                    line_clean = line.strip()
                    if not line_clean:
                        continue
                        
                    # 1. Check if line contains inline timecodes (e.g. "01 01 33 04\t01 01 34 09")
                    found_tcs = tc_regex.findall(line_clean)
                    if len(found_tcs) >= 2:
                        # Parse start and end timecode from this line
                        t_in = TimecodeNormalizer.to_seconds(found_tcs[0], fps=fps, format_hint="excel_ms")
                        t_out = TimecodeNormalizer.to_seconds(found_tcs[1], fps=fps, format_hint="excel_ms")
                        if t_in is not None and t_out is not None:
                            current_start_seconds = t_in
                            current_end_seconds = t_out
                        continue # Skip timecode descriptor lines from dialogue text
                        
                    # 2. Check if line is a speaker name (Only for non-spreadsheet text layouts!)
                    if not row_speaker_str:
                        no_paren_line = re.sub(r'\(.*?\)', '', line_clean).strip()
                        no_paren_line = re.sub(
                            r'(?:ENGLISH\s+SUBTITLE|CALLING\s+OUT|TO\s+CAMERA|TO\s+OTHER)', 
                            '', no_paren_line, flags=re.IGNORECASE
                        ).strip()
                        
                        is_all_caps = no_paren_line.isupper()
                        word_count = len(no_paren_line.split())
                        
                        # Check if it meets speaker name criteria
                        if is_all_caps and 0 < word_count <= 4 and not no_paren_line.endswith((".", "?", "!")):
                            possible_speaker = no_paren_line.upper()
                            if DeterministicExtractor.is_valid_speaker_name(possible_speaker):
                                current_speaker = possible_speaker
                                last_speaker = possible_speaker
                                continue # Skip speaker label from dialogue text
                            
                    # 3. Else, treat as dialogue text associated with current_speaker (ignore action-only blocks)
                    dialogue_text = line_clean
                    if dialogue_text in ["-", "--", "...", "***"]:
                        continue
                        
                    # Strict row validation (Step 6):
                    # - Missing speaker fallback to UNKNOWN
                    if not current_speaker:
                        current_speaker = "UNKNOWN"
                        
                    # - Missing dialogue
                    if not dialogue_text:
                        skipped_count += 1
                        continue
                        
                    # - Invalid timecode (default to row_start_seconds if no inline timecode)
                    diag_start = current_start_seconds if current_start_seconds is not None else row_start_seconds
                    diag_end = current_end_seconds
                    
                    if diag_start is None:
                        # Skip if no start time could be resolved
                        skipped_count += 1
                        continue
                        
                    if diag_end is None:
                        # Default end time to start + 2 seconds if none is specified
                        diag_end = diag_start + 2.0
                        
                    # - tc_out <= tc_in (Ensure a default 2.0s duration is assigned instead of skipping when end_time is identical to start_time)
                    if diag_end <= diag_start:
                        diag_end = diag_start + 2.0
                        
                    # Dynamically detect bilingual dialogue columns (Source + Dub)
                    dialogue_cols = [h for h in headers if any(k in h.lower() for k in ["dialogue", "line", "text"])]
                    original_txt = None
                    if len(dialogue_cols) >= 2:
                        source_col = next((h for h in dialogue_cols if h != content_col), dialogue_cols[0])
                        original_txt = row.get(source_col) if source_col else None

                    # Valid line! Extract
                    characters_set.add(current_speaker)
                    dialogues_extracted.append(Dialogue(
                        id=str(uuid.uuid4()),
                        character_name=current_speaker,
                        text=original_txt if original_txt else dialogue_text,
                        original_text=original_txt if original_txt else None,
                        translated_text=dialogue_text if original_txt else None,
                        start_time=f"{diag_start:.3f}",
                        end_time=f"{diag_end:.3f}"
                    ))
                
            print(f"[CCSL Pipeline] Loop complete. Extracted: {len(dialogues_extracted)} dialogues, {len(characters_set)} unique characters. Skipped: {skipped_count} rows.")
            
            # CCSL Timeline Normalization (Step 3 requirement)
            if dialogues_extracted:
                # Only apply 1-hour broadcast alignment offset subtraction if script starts at or above 1 hour (3600s)
                first_start_sec = 0.0
                if dialogues_extracted[0].start_time is not None:
                    try:
                        first_start_sec = float(dialogues_extracted[0].start_time)
                    except ValueError:
                        pass
                
                if first_start_sec >= 3600.0:
                    offset = float(os.getenv("FELTIV_SCRIPT_ALIGNMENT_OFFSET", "3600.0"))
                    print(f"[CCSL Pipeline] Normalizing timeline. Subtracting alignment offset ({offset:.3f}s) from all dialogues...", flush=True)
                    for d in dialogues_extracted:
                        if d.start_time is not None:
                            norm_start = float(d.start_time) - offset
                            if norm_start < 0:
                                norm_start = 0.0
                            d.start_time = f"{norm_start:.3f}"
                        if d.end_time is not None:
                            norm_end = float(d.end_time) - offset
                            if norm_end < 0:
                                norm_end = 0.0
                            d.end_time = f"{norm_end:.3f}"
                else:
                    print(f"[CCSL Pipeline] Dialogue timeline starts below 1 hour ({first_start_sec:.3f}s). Skipping timeline alignment offset normalization.", flush=True)

            for name in characters_set:
                characters_list.append(Character(name=name, aliases=[], importance="main"))
                
            # 6. Build standard ChunkParseResult & merge results using existing merge_results
            chunk_res = ChunkParseResult(
                characters=characters_list,
                dialogues=dialogues_extracted,
                scenes=[],
                casting=[],
                metadata=ScriptMetadata(
                    title=os.path.splitext(os.path.basename(file_path))[0],
                    format="CCSL",
                    language="en"
                )
            )
            
            # Existing merger handles ID generation and metadata initialization
            unified_script, removed_duplicates, removed_invalid = merge_results([chunk_res])
            
            total_time = time.time() - total_start
            print(f"[CCSL Pipeline] Completed successfully in {total_time:.3f} seconds!")
            
            # Populate metrics
            unified_script.debug_info = DebugInfo(
                extraction_time_sec=total_time,
                chunk_count=1,
                ai_parse_time_sec=0.0,
                merge_time_sec=0.1,
                total_duration_sec=total_time
            )
            
            return unified_script, removed_duplicates, removed_invalid
            
        except Exception as exc:
            print(f"\n[Pipeline] !!! DETERMINISTIC PARSER FAILED: {exc} !!!")
            
            enable_legacy_fallback = os.getenv("ENABLE_LEGACY_FALLBACK", "false").lower() == "true"
            if not enable_legacy_fallback:
                print(f"[Pipeline] ENABLE_LEGACY_FALLBACK is FALSE. Raising original error.")
                raise exc
                
            print(f"[Pipeline] Safely falling back to legacy unstructured AI parser flow...")
            
            fallback_start = time.time()
            text = extract_text_from_file(file_path)
            chunks = chunk_text(text)
            parsed_chunks = await parse_all_chunks(chunks, provider=provider)
            unified_script, removed_duplicates, removed_invalid = merge_results(parsed_chunks)
            
            total_time = time.time() - total_start
            unified_script.debug_info = DebugInfo(
                extraction_time_sec=time.time() - fallback_start,
                chunk_count=len(chunks),
                ai_parse_time_sec=total_time,
                merge_time_sec=0.1,
                total_duration_sec=total_time
            )
            
            print(f"[Pipeline] Legacy fallback pipeline complete.")
            return unified_script, removed_duplicates, removed_invalid
