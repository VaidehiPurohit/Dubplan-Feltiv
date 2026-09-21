import os
import re
import uuid
import hashlib
import pandas as pd
from typing import List, Dict, Tuple, Optional
from models import UnifiedScript, ScriptMetadata, Character, Dialogue, ScriptStatistics

timestamp_regex = re.compile(
    r'(\d{1,2}:\d{2}:\d{2}[:;.,]\d{2,3}|\d{2}:\d{2}[;.,:]\d{2,3}|\d{1,2}:\d{2}:\d{2}|\d{2}:\d{2})'
)

def extract_timestamps_from_cell(cell_val) -> tuple:
    if cell_val is None or pd.isna(cell_val):
        return None, None
    cell_val_str = str(cell_val).strip()
    if not cell_val_str:
        return None, None
        
    matches = timestamp_regex.findall(cell_val_str)
    if len(matches) >= 2:
        return matches[0], matches[1]
    elif len(matches) == 1:
        return matches[0], None
        
    try:
        float(cell_val_str)
        return cell_val_str, None
    except ValueError:
        return None, None

def parse_srt_vtt_deterministic(file_path: str, is_vtt: bool = False) -> UnifiedScript:
    with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
        content = f.read()

    # Normalize line endings
    content = content.replace("\r\n", "\n").replace("\r", "\n")

    # Pattern for SRT or VTT timecodes: HH:MM:SS[,.]mmm --> HH:MM:SS[,.]mmm
    pattern = re.compile(
        r'(\d{1,2}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}[,.]\d{3})'
    )

    lines = content.split("\n")
    dialogues = []
    char_dict = {}
    global_dialogue_idx = 0

    i = 0
    while i < len(lines):
        line = lines[i].strip()
        match = pattern.search(line)
        if match:
            start_t = match.group(1).replace('.', ',')
            end_t = match.group(2).replace('.', ',')

            text_lines = []
            i += 1
            while i < len(lines):
                next_line = lines[i].strip()
                if not next_line:
                    break
                if next_line.isdigit() and i + 1 < len(lines) and pattern.search(lines[i+1]):
                    break
                if pattern.search(next_line):
                    break
                text_lines.append(next_line)
                i += 1
            text_str = " ".join(text_lines).strip()
            if text_str:
                # Strip HTML tags
                text_clean = re.sub(r'<[^>]*>', '', text_str).strip()
                speaker = None
                
                # Check for "SPEAKER: text" or "[SPEAKER]: text" or "(SPEAKER): text"
                speaker_match = re.match(r'^\[?([A-Za-z0-9\s\.\-\(\)]+)\]?\s*:\s*(.*)$', text_clean)
                if speaker_match:
                    raw_speaker = speaker_match.group(1).strip()
                    # Strip parentheticals from character name
                    speaker = re.sub(r'\(.*?\)', '', raw_speaker).strip().upper()
                    text_content = speaker_match.group(2).strip()
                else:
                    text_content = text_clean

                # Generate deterministic UUID for Dialogue
                hasher = hashlib.md5()
                hasher.update(f"{speaker}-{text_content}-{start_t}-{end_t}-{global_dialogue_idx}".encode('utf-8'))
                diag_id = str(uuid.UUID(hasher.hexdigest()))
                global_dialogue_idx += 1

                dialogues.append(Dialogue(
                    id=diag_id,
                    character_name=speaker or "",
                    text=text_content,
                    start_time=start_t,
                    end_time=end_t
                ))

                if speaker:
                    char_dict[speaker] = Character(
                        name=speaker,
                        aliases=[],
                        importance="main"
                    )
        else:
            i += 1

    stats = ScriptStatistics(
        dialogue_count=len(dialogues),
        word_count=sum(len(d.text.split()) for d in dialogues),
        character_totals=len(char_dict),
        estimated_duration_minutes=len(dialogues) * 0.1,
        estimated_cost_inr=len(dialogues) * 5.0
    )

    return UnifiedScript(
        metadata=ScriptMetadata(format="SRT" if not is_vtt else "VTT"),
        characters=list(char_dict.values()),
        dialogues=dialogues,
        scenes=[],
        casting=[],
        statistics=stats
    )

def parse_table_deterministic(file_path: str, ext: str) -> UnifiedScript:
    if ext == ".xlsx" or ext == ".xls":
        df = pd.read_excel(file_path)
        # Normalize all datetime.time objects to strings before JSON serialization
        import datetime
        def normalize_time_cell(val):
            if isinstance(val, datetime.time):
                if val.microsecond > 0:
                    ms = val.microsecond // 1000
                    return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}:{ms:03d}"
                return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}"
            return val
            
        for col in df.columns:
            df[col] = df[col].apply(normalize_time_cell)
    else:
        df = pd.read_csv(file_path)

    cols = [str(c).lower().replace("_", " ").strip() for c in df.columns]
    char_col = next((df.columns[i] for i, c in enumerate(cols) if c in ("character", "speaker", "char", "name", "character name")), None)
    line_col = next((df.columns[i] for i, c in enumerate(cols) if c in ("line", "dialogue", "text", "content", "script")), None)
    
    # Start columns
    start_col = next((df.columns[i] for i, c in enumerate(cols) if c in (
        "start time", "start_time", "start", "tc in", "tc_in", "in", "timecode in", "timecode_in", "time in"
    )), None)
    
    # End columns
    end_col = next((df.columns[i] for i, c in enumerate(cols) if c in (
        "end time", "end_time", "end", "tc out", "tc_out", "out", "timecode out", "timecode_out", "time out"
    )), None)
    
    # Single timing columns
    single_timing_col = None
    if not (start_col and end_col):
        single_timing_col = next((df.columns[i] for i, c in enumerate(cols) if c in (
            "timecode", "timestamp", "time", "tc", "timing", "timestamps", "timecodes"
        )), None)

    dialogues = []
    char_dict = {}
    global_dialogue_idx = 0

    # Default matching if not found
    if not char_col and len(df.columns) >= 1:
        char_col = df.columns[0]
    if not line_col and len(df.columns) >= 2:
        line_col = df.columns[1]

    if char_col and line_col:
        import datetime
        def normalize_cell_value(val):
            if pd.isna(val) or val is None:
                return None
            if isinstance(val, datetime.time) or type(val).__name__ == 'time':
                if val.microsecond > 0:
                    ms = val.microsecond // 1000
                    return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}:{ms:03d}"
                return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}"
            return val

        for _, row in df.iterrows():
            speaker_raw = normalize_cell_value(row[char_col])
            speaker_raw = str(speaker_raw).strip() if speaker_raw is not None else ""
            
            line_raw = normalize_cell_value(row[line_col])
            line_raw = str(line_raw).strip() if line_raw is not None else ""

            if not line_raw:
                continue

            # Strip parentheticals from character name
            speaker = re.sub(r'\(.*?\)', '', speaker_raw).strip().upper() if speaker_raw else None

            start_val, end_val = None, None
            if start_col or end_col:
                s_cell = normalize_cell_value(row[start_col]) if start_col and pd.notna(row[start_col]) else None
                e_cell = normalize_cell_value(row[end_col]) if end_col and pd.notna(row[end_col]) else None
                
                if s_cell is not None:
                    s_matches = timestamp_regex.findall(str(s_cell).strip())
                    if s_matches:
                        start_val = s_matches[0]
                    else:
                        try:
                            float(str(s_cell).strip())
                            start_val = str(s_cell).strip()
                        except ValueError:
                            pass
                if e_cell is not None:
                    e_matches = timestamp_regex.findall(str(e_cell).strip())
                    if e_matches:
                        end_val = e_matches[0]
                    else:
                        try:
                            float(str(e_cell).strip())
                            end_val = str(e_cell).strip()
                        except ValueError:
                            pass
            elif single_timing_col:
                st_cell = normalize_cell_value(row[single_timing_col]) if pd.notna(row[single_timing_col]) else None
                start_val, end_val = extract_timestamps_from_cell(st_cell)

            # Generate deterministic UUID for Dialogue
            hasher = hashlib.md5()
            hasher.update(f"{speaker}-{line_raw}-{start_val}-{end_val}-{global_dialogue_idx}".encode('utf-8'))
            diag_id = str(uuid.UUID(hasher.hexdigest()))
            global_dialogue_idx += 1

            dialogues.append(Dialogue(
                id=diag_id,
                character_name=speaker or "",
                text=line_raw,
                start_time=start_val,
                end_time=end_val
            ))

            if speaker:
                char_dict[speaker] = Character(
                    name=speaker,
                    aliases=[],
                    importance="main"
                )

    stats = ScriptStatistics(
        dialogue_count=len(dialogues),
        word_count=sum(len(d.text.split()) for d in dialogues),
        character_totals=len(char_dict),
        estimated_duration_minutes=len(dialogues) * 0.1,
        estimated_cost_inr=len(dialogues) * 5.0
    )

    return UnifiedScript(
        metadata=ScriptMetadata(format=ext[1:].upper()),
        characters=list(char_dict.values()),
        dialogues=dialogues,
        scenes=[],
        casting=[],
        statistics=stats
    )
