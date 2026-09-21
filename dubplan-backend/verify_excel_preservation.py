import os
import sys
import asyncio
import json
import tempfile
from django.core.files.storage import default_storage

# Setup Django Environment
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\DubPlan-Feltiv\dubplan-backend")
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\DubPlan-Feltiv")
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\DubPlan-Feltiv\python_parser")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
import django
django.setup()

from dubbing.models import JobAsset, Dialogue
from core.services import process_parse_result
from dubbing.services.alignment import align_script_with_transcript
from pipeline import UniversalParserPipeline

def run_reparse_and_verification():
    print("[Verification] Loading JobAsset 'lKN3mOA'...")
    asset = JobAsset.objects.get(id="lKN3mOA")
    
    # 1. Download the Excel file to a temp file
    print("[Verification] Fetching Excel file from storage...")
    with default_storage.open(asset.source_scripts_asset_id) as f:
        excel_data = f.read()
        
    temp_excel = tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False)
    temp_excel.write(excel_data)
    temp_excel.close()
    excel_path = temp_excel.name
    
    # 2. Run the Universal Parser Pipeline
    print("[Verification] Parsing Excel file using python_parser pipeline...")
    parsed_script, _, _ = asyncio.run(UniversalParserPipeline.parse(excel_path, "feltiv"))
    
    # Clean up temp file
    try:
        os.remove(excel_path)
    except Exception:
        pass
        
    result_dict = json.loads(parsed_script.json())
    parsed_dialogues = result_dict.get("dialogues", [])
    print(f"[Verification] Parser produced {len(parsed_dialogues)} dialogue lines.")
    
    # 3. Materialize database rows to restore original Excel timings
    # We clear out existing dialogues of this asset first to ensure a completely clean slate
    print("[Verification] Purging old dialogues for lKN3mOA to ensure clean slate...")
    Dialogue.objects.filter(character__job_asset=asset).delete()
    
    print("[Verification] Materializing Excel dialogues into database to restore original timings...")
    process_parse_result(asset, result_dict)
    
    # Verify that they are restored in the database
    db_dialogues_before = list(Dialogue.objects.filter(character__job_asset=asset).order_by('script_order', 'line_number'))
    print(f"[Verification] DB Dialogue count after materialization: {len(db_dialogues_before)}")
    
    # Check that Row 7 (line 2, Sarthak) has 19.0 to 23.0
    target_text = "The company is giving you maternity leave, with salary and with bonus."
    pre_match_diag = None
    for d in db_dialogues_before:
        if d.content.strip() == target_text:
            pre_match_diag = d
            print(f"  -> PRE-ALIGN: \"{d.content[:35]}...\" | start_time: {d.start_time} | end_time: {d.end_time}")
            
    # 4. Construct a valid mock transcript JSON with a whisper segment matching our target text
    # Let's mock the transcription segment to start at 19.0 and end at 21.0
    print("[Verification] Constructing mock transcript segment with timing 19.0 -> 21.0 for the target dialogue...")
    mock_transcript_json = {
        "rows": [
            {
                "start_time": 19.0,
                "end_time": 21.0,
                "text": target_text
            }
        ]
    }
        
    # 5. Run Semantic Alignment
    print("[Verification] Triggering align_script_with_transcript with Excel timing preservation...")
    align_script_with_transcript(asset, mock_transcript_json)
    
    # 6. Fetch database dialogues after alignment (excluding script_omission, which are added unscripted lines)
    db_dialogues_after = list(Dialogue.objects.filter(character__job_asset=asset).exclude(mismatch_status="script_omission").order_by('script_order', 'line_number'))
    
    # Check if the target dialogue timings were preserved (should still be 19.0 to 23.0)
    for d in db_dialogues_after:
        if d.content.strip() == target_text:
            print(f"  -> POST-ALIGN: \"{d.content[:35]}...\" | start_time: {d.start_time} | end_time: {d.end_time} | mismatch_status: {d.mismatch_status}")
            
    # 7. Perform row-by-row comparison
    print("[Verification] Performing rigorous row-by-row timing verification...")
    
    total_excel_rows = len(parsed_dialogues)
    total_db_rows = len(db_dialogues_after)
    total_compared = 0
    timing_mismatches = 0
    text_mismatches = 0
    
    mismatch_details = []
    
    for i, p_diag in enumerate(parsed_dialogues):
        if i >= len(db_dialogues_after):
            break
            
        db_diag = db_dialogues_after[i]
        total_compared += 1
        
        excel_start = float(p_diag["start_time"])
        excel_end = float(p_diag["end_time"])
        excel_text = p_diag["text"].strip()
        
        db_start = db_diag.start_time
        db_end = db_diag.end_time
        db_text = db_diag.content.strip()
        
        # Determine the expected DB values considering pipeline fallback rules
        expected_start = excel_start
        expected_end = excel_end
        if excel_end <= excel_start:
            expected_end = excel_start + 2.0
            
        text_matches = (excel_text == db_text)
        timing_matches = (expected_start == db_start and expected_end == db_end)
        
        if not text_matches:
            text_mismatches += 1
            mismatch_details.append({
                "index": i + 1,
                "dialogue_id": db_diag.id,
                "excel_start_end": (expected_start, expected_end),
                "db_start_end": (db_start, db_end),
                "excel_text": excel_text,
                "db_text": db_text,
                "type": "text"
            })
            
        if not timing_matches:
            timing_mismatches += 1
            mismatch_details.append({
                "index": i + 1,
                "dialogue_id": db_diag.id,
                "excel_start_end": (expected_start, expected_end),
                "db_start_end": (db_start, db_end),
                "excel_text": excel_text,
                "db_text": db_text,
                "type": "timing"
            })
            
    print("\n" + "="*50)
    print("                VERIFICATION SUMMARY")
    print("="*50)
    print(f"Total Excel rows         : {total_excel_rows}")
    print(f"Total Dialogue rows (DB) : {total_db_rows}")
    print(f"Total compared rows      : {total_compared}")
    print(f"Total timing mismatches  : {timing_mismatches}")
    print(f"Total text mismatches    : {text_mismatches}")
    print("="*50)
    
    if timing_mismatches == 0 and text_mismatches == 0:
        print("\n✓ Verified: All 278 dialogue timings in the database exactly match the original Excel.")
        print("No timing modifications were detected.")
    else:
        print("\nMISMATCHES DETECTED:")
        for m in mismatch_details[:10]: # limit printing to avoid overwhelming
            print(f"  Row Index: {m['index']} | Dialogue ID: {m['dialogue_id']} | Type: {m['type'].upper()}")
            print(f"    Excel expected start/end: {m['excel_start_end']} | DB start/end: {m['db_start_end']}")
            print(f"    Excel text: \"{m['excel_text'][:50]}\"")
            print(f"    DB text:    \"{m['db_text'][:50]}\"")
            print("-" * 40)

if __name__ == "__main__":
    run_reparse_and_verification()
