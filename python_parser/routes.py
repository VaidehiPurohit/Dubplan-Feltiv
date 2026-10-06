from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
import os
import time

from extractors import extract_text_from_file
from chunking import chunk_text
from ai_parser import parse_all_chunks
from merger import merge_results
from validator import ValidationReport
from models import UnifiedScript, DebugInfo

router = APIRouter()
from typing import Optional

class ParseRequest(BaseModel):
    path: str
    projectId: Optional[int] = None
    provider: Optional[str] = None
    target_language: Optional[str] = None
    script_type: Optional[str] = None

@router.post("/parse", response_model=UnifiedScript)
async def parse_script(request: ParseRequest):
    file_path = request.path
    temp_file_path = None
    try:
        is_url = file_path.startswith("http://") or file_path.startswith("https://")
        if is_url:
            import requests as http_requests
            import tempfile
            try:
                print(f"[Parser] Downloading remote script: {file_path}", flush=True)
                response = http_requests.get(file_path, timeout=60)
                response.raise_for_status()
                # Get extension from path
                ext = os.path.splitext(file_path.split("?")[0])[1].lower()
                if not ext:
                    ext = ".txt"
                temp_f = tempfile.NamedTemporaryFile(suffix=ext, delete=False)
                temp_f.write(response.content)
                temp_f.close()
                file_path = temp_f.name
                temp_file_path = temp_f.name
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Failed to download remote file: {e}")
        else:
            if not os.path.isabs(file_path):
                base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
                file_path = os.path.join(base_dir, file_path)
                
            if not os.path.exists(file_path):
                raise HTTPException(status_code=404, detail=f"File not found: {file_path}")
                
        total_start = time.time()
        
        # Run our schema-driven universal parser pipeline (with automatic unstructured fallback)
        from pipeline import UniversalParserPipeline
        unified_script, removed_duplicates, removed_invalid = await UniversalParserPipeline.parse(
            file_path, 
            provider=request.provider,
            target_language=request.target_language,
            script_type=request.script_type
        )
        
        # Step 6: Validator
        val_report = ValidationReport(unified_script).run()

        # Calculate invalid dialogues removed
        print(f"\n========== CLEANUP ==========")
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
        
        # Approximate scenes based on our merged output
        print(f"\nSCENES DETECTED:")
        print(f"{len(unified_script.scenes)}")
            
        print(f"\nMERGED:")
        print(f"Characters: {len(unified_script.characters)}")
        print(f"Dialogues: {len(unified_script.dialogues)}")
        print(f"Scenes: {len(unified_script.scenes)}")
        print(f"Casting: {len(unified_script.casting)}")
        print(f"")
        
        # Populate metrics
        if unified_script.debug_info:
            # Append validation report to existing debug info
            unified_script.debug_info.validation_report = val_report
        else:
            unified_script.debug_info = DebugInfo(
                extraction_time_sec=0.1,
                chunk_count=1,
                ai_parse_time_sec=total_time,
                merge_time_sec=0.1,
                total_duration_sec=total_time,
                validation_report=val_report
            )
        
        return unified_script
        
    except Exception as e:
        if isinstance(e, HTTPException):
            raise e
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if temp_file_path and os.path.exists(temp_file_path):
            try:
                os.remove(temp_file_path)
                print(f"[Parser] Cleaned up temporary remote file download: {temp_file_path}", flush=True)
            except Exception as cleanup_exc:
                print(f"[Parser] Failed to clean up temp file {temp_file_path}: {cleanup_exc}", flush=True)

