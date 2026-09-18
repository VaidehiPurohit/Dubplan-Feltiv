#!/usr/bin/env python3
"""
convert_azure_json.py

A production-quality standalone Python utility to convert Azure Speech transcription JSON 
into a highly optimized, clean, timestamped VTT-like text format for Gemini multimodal processing.

Usage:
    python convert_azure_json.py <path_to_azure_json>

Output:
    Generates 'transcript.txt' in the same folder as the input JSON.
"""

import os
import sys
import json
import re
import traceback

def parse_iso_duration(duration_str: str) -> float:
    """
    Parses an ISO 8601 duration string (e.g. 'PT1.23S', 'PT1M5S', 'PT1H2M3.4S') into seconds.
    """
    if not duration_str or not isinstance(duration_str, str):
        return 0.0
    
    match = re.match(r'^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$', duration_str)
    if not match:
        try:
            # Fallback float extraction
            return float(re.sub(r'[^\d\.]', '', duration_str))
        except ValueError:
            return 0.0
            
    hours = float(match.group(1) or 0)
    minutes = float(match.group(2) or 0)
    seconds = float(match.group(3) or 0)
    
    return hours * 3600.0 + minutes * 60.0 + seconds


def parse_time_string(time_str: str) -> float:
    """
    Tries to parse various time string formats (HH:MM:SS.xxx, MM:SS.xxx, PT...S, float) into seconds.
    """
    if not time_str:
        return 0.0
    
    time_str = str(time_str).strip()
    
    if time_str.startswith("PT"):
        return parse_iso_duration(time_str)
        
    time_str = time_str.replace(',', '.')
    parts = time_str.split(':')
    try:
        if len(parts) == 3:
            h = float(parts[0])
            m = float(parts[1])
            s = float(parts[2])
            return h * 3600.0 + m * 60.0 + s
        elif len(parts) == 2:
            m = float(parts[0])
            s = float(parts[1])
            return m * 60.0 + s
        else:
            return float(time_str)
    except ValueError:
        clean_str = re.sub(r'[^\d\.\:]', '', time_str)
        if clean_str != time_str and clean_str:
            return parse_time_string(clean_str)
        return 0.0


def format_seconds_to_timestamp(seconds_float: float) -> str:
    """
    Formats float seconds into 'HH:MM:SS.cc' (centiseconds).
    """
    if seconds_float is None or seconds_float < 0:
        seconds_float = 0.0
        
    hours = int(seconds_float // 3600)
    minutes = int((seconds_float % 3600) // 60)
    seconds = int(seconds_float % 60)
    centiseconds = int(round((seconds_float - int(seconds_float)) * 100))
    
    if centiseconds >= 100:
        seconds += 1
        centiseconds -= 100
        if seconds >= 60:
            minutes += 1
            seconds -= 60
            if minutes >= 60:
                hours += 1
                minutes -= 60
                
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}.{centiseconds:02d}"


def find_phrases_list(data) -> list:
    """
    Locates the list of recognized phrases inside the JSON structure flexibly.
    """
    if isinstance(data, list):
        return data
        
    if not isinstance(data, dict):
        return []
        
    # Search for matching keys case-insensitively
    for k, v in data.items():
        k_normalized = k.lower().replace(" ", "").replace("_", "")
        if "recognizedphrase" in k_normalized or "segment" in k_normalized or "utterance" in k_normalized or "phrase" in k_normalized:
            if isinstance(v, list):
                return v
                
    # If not found directly, scan all top level keys for list structures
    for k, v in data.items():
        if isinstance(v, list):
            return v
            
    return []


def extract_phrase_fields(phrase: dict):
    """
    Extracts start_time, end_time, speaker, and transcript from a phrase dictionary.
    Supports native Azure v3 format, custom CSV/XLSX mapped formats, and various casing.
    """
    normalized_phrase = {k.lower().replace(" ", "").replace("_", ""): (k, v) for k, v in phrase.items()}
    
    # 1. Start Time / Offset
    start_time = None
    for alias in ["starttime", "offset", "offsetinticks", "start"]:
        if alias in normalized_phrase:
            original_key, val = normalized_phrase[alias]
            if alias == "offsetinticks":
                try:
                    start_time = float(val) / 10000000.0
                except (ValueError, TypeError):
                    pass
            else:
                start_time = parse_time_string(val)
            break
            
    # 2. Duration / End Time
    end_time = None
    duration = None
    for alias in ["endtime", "end"]:
        if alias in normalized_phrase:
            original_key, val = normalized_phrase[alias]
            end_time = parse_time_string(val)
            break
            
    if end_time is None:
        for alias in ["duration", "durationinticks"]:
            if alias in normalized_phrase:
                original_key, val = normalized_phrase[alias]
                if alias == "durationinticks":
                    try:
                        duration = float(val) / 10000000.0
                    except (ValueError, TypeError):
                        pass
                else:
                    duration = parse_time_string(val)
                break
        if start_time is not None and duration is not None:
            end_time = start_time + duration
            
    if start_time is None:
        start_time = 0.0
    if end_time is None:
        end_time = start_time
        
    # 3. Speaker
    speaker = None
    for alias in ["speaker", "speakerid", "speaker_id", "channel"]:
        if alias in normalized_phrase:
            original_key, val = normalized_phrase[alias]
            speaker = str(val).strip()
            break
    if not speaker:
        speaker = "UNKNOWN"
        
    # Format speaker uniformly as SPEAKER_X
    if speaker.isdigit():
        speaker = f"SPEAKER_{speaker}"
    else:
        speaker = speaker.upper()
        if not speaker.startswith("SPEAKER"):
            cleaned_spk = re.sub(r'[^A-Z0-9]', '', speaker)
            if cleaned_spk.isdigit():
                speaker = f"SPEAKER_{cleaned_spk}"
            else:
                speaker = f"SPEAKER_{cleaned_spk}" if cleaned_spk else "SPEAKER_UNKNOWN"

    # 4. Transcript / Display Text
    transcript = ""
    for alias in ["transcript", "text", "display", "displaytext"]:
        if alias in normalized_phrase:
            original_key, val = normalized_phrase[alias]
            transcript = str(val).strip()
            break
            
    # If transcript is empty, check nBest array (native Azure format)
    if not transcript:
        for alias in ["nbest"]:
            if alias in normalized_phrase:
                original_key, val = normalized_phrase[alias]
                if isinstance(val, list) and len(val) > 0:
                    best = val[0]
                    if isinstance(best, dict):
                        for bk, bv in best.items():
                            bk_norm = bk.lower()
                            if bk_norm in ["display", "lexical", "text", "itn"]:
                                transcript = str(bv).strip()
                                if bk_norm == "display" and transcript:
                                    break
                break
                
    return start_time, end_time, speaker, transcript


def main():
    if len(sys.argv) < 2:
        print("\n[Usage Error] Missing arguments.")
        print("Usage: python convert_azure_json.py <path_to_azure_json>")
        sys.exit(1)

    input_path = sys.argv[1]
    
    if not os.path.exists(input_path):
        print(f"\n[File Error] Input file not found: '{input_path}'")
        sys.exit(1)

    print(f"[{format_seconds_to_timestamp(0.0)}] Loading Azure JSON file: '{input_path}'...")
    
    try:
        with open(input_path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except json.JSONDecodeError as exc:
        print(f"\n[Parse Error] Failed to decode valid JSON content: {exc}")
        sys.exit(1)
    except Exception as exc:
        print(f"\n[System Error] Failed reading file: {exc}")
        traceback.print_exc()
        sys.exit(1)

    phrases = find_phrases_list(data)
    
    if not phrases:
        print("\n[Warning] No phrases list or recognized phrases container could be located in this JSON.")
        print("Please check that the JSON contains an array of recognized segments/phrases.")
        sys.exit(1)

    print(f"Located {len(phrases)} segments inside JSON. Processing lines...")

    lines_written = 0
    skipped_empty = 0
    
    # Define output path beside input JSON
    parent_dir = os.path.dirname(os.path.abspath(input_path))
    output_path = os.path.join(parent_dir, "transcript.txt")
    
    try:
        with open(output_path, "w", encoding="utf-8") as out:
            for phrase in phrases:
                if not isinstance(phrase, dict):
                    continue
                
                start_time, end_time, speaker, transcript = extract_phrase_fields(phrase)
                
                if not transcript:
                    skipped_empty += 1
                    continue
                
                # Format start and end timestamps into [HH:MM:SS.cc]
                start_ts = format_seconds_to_timestamp(start_time)
                end_ts = format_seconds_to_timestamp(end_time)
                
                # Write to file conforming exactly to requested format
                out.write(f"[{start_ts} - {end_ts}] {speaker}: {transcript}\n")
                lines_written += 1
                
    except Exception as exc:
        print(f"\n[Write Error] Failed writing the converted output file: {exc}")
        traceback.print_exc()
        sys.exit(1)

    print(f"\n[Processing Complete]")
    print(f"- Target File Saved: '{output_path}'")
    print(f"- Dialogue Lines Extracted: {lines_written}")
    print(f"- Empty/Silent Lines Skipped: {skipped_empty}")
    print("====================================================\n")


if __name__ == "__main__":
    main()
