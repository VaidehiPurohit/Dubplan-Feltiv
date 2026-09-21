import os
import sys
import django
import asyncio
import glob
import openpyxl
import pandas as pd

# Setup django environment
sys.path.append(r"D:\DubPlan-updated-claude\Dubplan-Feltiv-updated\DubPlan-Feltiv\dubplan-backend")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from core.models import JobAsset
from dubbing.models import Dialogue, Character

latest_asset = JobAsset.objects.filter(source_scripts_file__icontains="Man Dhaaga").order_by("-modified").first()
print(f"Asset ID: {latest_asset.id if latest_asset else 'None'}")

if latest_asset:
    from dubbing.services.uploads import local_file_context
    with local_file_context(latest_asset.source_scripts_asset_id) as temp_local_path:
        xl = pd.ExcelFile(temp_local_path, engine='openpyxl')
        df_sheet = pd.read_excel(xl, sheet_name='Sheet3', header=1)
        
        print("\n=== Excel Occurrences of 'Smile.' ===")
        for idx, row in df_sheet.iterrows():
            text = str(row['Dialogue']).strip()
            if "Smile" in text:
                print(f"Excel Row {idx+3:03d} | Start: {row['Start Time']} | End: {row['End Time']} | Speaker: {row['Speaker']} | Dialogue: '{text}'")
                
        print("\n=== DB Dialogue Records matching 'Smile.' ===")
        db_dialogues = Dialogue.objects.filter(character__job_asset=latest_asset, content__icontains="Smile").order_by("script_order", "line_number")
        for idx, d in enumerate(db_dialogues):
            print(f"DB Row {idx+1:02d} | ID: {d.id} | Start: {d.start_time}s | End: {d.end_time}s | Character: {d.character.name} | Content: '{d.content}'")
            
else:
    print("No JobAsset found!")
