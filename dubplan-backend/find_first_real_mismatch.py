import datetime
import pandas as pd
import os
import sys

# Setup django environment
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\Dubplan-Feltiv\dubplan-backend")
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\Dubplan-Feltiv\python_parser")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
import django
django.setup()

from django.core.files.storage import default_storage
from dubbing.models import JobAsset, Dialogue
from timecode_normalizer import TimecodeNormalizer

def excel_time_to_seconds(val):
    if val is None or pd.isna(val):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    if isinstance(val, datetime.time) or type(val).__name__ == 'time':
        return val.hour * 3600.0 + val.minute * 60.0 + val.second + val.microsecond / 1000000.0
    return TimecodeNormalizer.to_seconds(str(val), format_hint='excel_ms')

f = default_storage.open('uploads/native_ninja/scripts/ca6e3fde113b49c4b0b538c604f6aa9d.xlsx')
df = pd.read_excel(f, sheet_name='Sheet3', header=1, engine='openpyxl')

# Clean rows that have no Dialogue or Start Time or Speaker to match pipeline
valid_rows = []
for idx, row in df.iterrows():
    speaker = str(row.get('Speaker') or '').strip()
    text = str(row.get('Dialogue') or '').strip()
    start = row.get('Start Time')
    
    # Mirror exact deterministic row cleanup of pipeline.py
    if not text or text in ['-', '--', '...', '***']:
        continue
    if not speaker or speaker.upper() == 'UNKNOWN':
        continue
    if start is None or pd.isna(start):
        continue
    valid_rows.append((idx + 3, row))

asset = JobAsset.objects.get(id='k0D18KR')
db_dialogues = list(Dialogue.objects.filter(character__job_asset=asset).order_by('script_order'))

print(f"Checking {len(valid_rows)} rows...")

found_mismatch = False
for i, (excel_row_num, row) in enumerate(valid_rows):
    if i >= len(db_dialogues):
        print(f"Stopped checking because DB has only {len(db_dialogues)} rows")
        break
        
    db_d = db_dialogues[i]
    
    excel_in = excel_time_to_seconds(row['Start Time'])
    excel_out = excel_time_to_seconds(row['End Time'])
    
    # Skip rows that trigger the <= fallback
    if excel_in is None or excel_out is None or excel_out <= excel_in:
        continue
        
    db_in = db_d.start_time
    db_out = db_d.end_time
    
    if excel_in != db_in or excel_out != db_out:
        print(f"FIRST REAL NON-FALLBACK MISMATCH AT:")
        print(f"Excel Row: {excel_row_num}")
        print(f"Dialogue Text: {row['Dialogue']}")
        print(f"Excel In: {excel_in} | Excel Out: {excel_out}")
        print(f"DB In: {db_in} | DB Out: {db_out}")
        found_mismatch = True
        break

if not found_mismatch:
    print("No mismatch found where Excel Out > Excel In!")
