import tempfile
import requests
from urllib.parse import urlparse
from extractors import extract_text_from_file
from chunking import chunk_text
from ai_parser import parse_all_chunks
from merger import merge_results
from validator import ValidationReport
from models import UnifiedScript, DebugInfo
import os
import time
from fastapi import HTTPException
async def parse_script(request):
    import traceback
    import logging
    
    logger = logging.getLogger(__name__)
    logger.info(f"[Parser Service] Starting parse_script for path: {request.path}, provider: {request.provider}")
    print(f"[Parser Service] Starting parse_script for path: {request.path}, provider: {request.provider}")

    try:
        file_path = request.path

        # Blob/HTTP URL
        if file_path.startswith("http://") or file_path.startswith("https://"):
            logger.info(f"[Parser Service] Downloading file from URL: {file_path}")
            print(f"[Parser Service] Downloading file from URL: {file_path}")
            response = requests.get(file_path)
            response.raise_for_status()

            suffix = os.path.splitext(urlparse(file_path).path)[1]

            temp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
            temp.write(response.content)
            temp.close()

            file_path = temp.name

        # Local file
        elif not os.path.isabs(file_path):
            base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            file_path = os.path.join(base_dir, file_path)

        logger.info(f"[Parser Service] Resolved file path: {file_path}")
        print(f"[Parser Service] Resolved file path: {file_path}")

        if not os.path.exists(file_path):
            raise HTTPException(status_code=404, detail=f"File not found: {file_path}")
        
        total_start = time.time()
        
        # Step 1: Extract Text
        ext_start = time.time()
        text = extract_text_from_file(file_path)
        ext_time = time.time() - ext_start
        
        # Step 2 & 3: Normalize & Chunk
        chunks = chunk_text(text)
        
        # Step 4: AI Parsing
        ai_start = time.time()
        parsed_chunks = await parse_all_chunks(chunks, provider=request.provider)
        ai_time = time.time() - ai_start
        
        # Step 5: Merge
        merge_start = time.time()
        unified_script, removed_duplicates, removed_invalid = merge_results(parsed_chunks)
        merge_time = time.time() - merge_start
        
        # Step 6: Validator
        val_report = ValidationReport(unified_script).run()

        # Calculate invalid dialogues removed
        # (Assuming the logic for filtering is in merger.py, we might want to capture these counts there)
        # For now, let's print the requested summary
        print(f"\n========== CLEANUP ==========")
        # Note: You may want to capture counts from merger.py
        # For simplicity, here are placeholders; replace with captured state if preferred
        print(f"Duplicate Dialogues Removed : {removed_duplicates}")
        print(f"Invalid Dialogues Removed   : {removed_invalid}")
        print(f"Characters Normalized       : {len(unified_script.characters)}")
        print(f"=============================")

        print(f"\n========== VALIDATION ==========")
        print(f"Characters: {val_report['total_characters']} | Dialogues: {val_report['total_dialogues']}")

        # Display actual items
        if val_report['placeholder_names']:
            print(f"Placeholder Characters (first 10):")
            for name in val_report['placeholder_names'][:10]:
                print(f" - {name}")

        if val_report['possible_aliases']:
            print(f"Duplicate/Alias Candidates (first 10):")
            for p in val_report['possible_aliases'][:10]:
                print(f" - {p[0]} / {p[1]}")

        if val_report['unknown_speakers']:
            print(f"Unknown Speakers (first 10):")
            for s in val_report['unknown_speakers'][:10]:
                print(f" - {s}")

        if val_report['duplicate_dialogues']:
            print(f"Duplicate Dialogues (first 10):")
            # Logic: Grouping duplicates and showing Speaker/Text
            # We need to map back to unified_script dialogues
            diag_map = {d.id: d for d in unified_script.dialogues}
            for d_id, original_id in val_report['duplicate_dialogues'][:10]:
                d = diag_map.get(d_id)
                if d:
                    print(f"Speaker: {d.character_name}")
                    print(f"Text: \"{d.text[:50]}{'...' if len(d.text)>50 else ''}\"")
        if val_report['orphan_dialogues']:
            print(f"Orphan Dialogues (first 10):")
            for o in val_report['orphan_dialogues'][:10]:
                print(f" - ID: {o}")
        print(f"Confidence: {val_report.get('parser_confidence_score', 'N/A')}")
        print(f"================================")

        total_time = time.time() - total_start
        
        # Debug Output
        print(f"\nFILE:")
        print(f"{os.path.basename(file_path)}")
        print(f"\nTOTAL CHARS:")
        print(f"{len(text)}")
        
        # Approximate scenes based on our merged output
        print(f"\nSCENES DETECTED:")
        print(f"{len(unified_script.scenes)}")
        
        print(f"\nCHUNKS CREATED:")
        print(f"{len(chunks)}")
        
        print(f"\nCHUNK DETAILS:")
        for i, chunk in enumerate(chunks):
            # A rough guess of scene presence for debug text
            scene_name = f"scene{i+1}"
            print(f"Chunk {i+1}: {scene_name} chars={len(chunk)}")
            
        print(f"\nMERGED:")
        print(f"Characters: {len(unified_script.characters)}")
        print(f"Dialogues: {len(unified_script.dialogues)}")
        print(f"Scenes: {len(unified_script.scenes)}")
        print(f"Casting: {len(unified_script.casting)}")
        print(f"")
        
        unified_script.debug_info = DebugInfo(
            extraction_time_sec=ext_time,
            chunk_count=len(chunks),
            ai_parse_time_sec=ai_time,
            merge_time_sec=merge_time,
            total_duration_sec=total_time,
            validation_report=val_report
        )
        
        return unified_script

    except Exception as e:
        logger.error("[Parser Service] Exception in parse_script:")
        logger.error(traceback.format_exc())
        traceback.print_exc()
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(status_code=500, detail=str(e))