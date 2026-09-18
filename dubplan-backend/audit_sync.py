import os
import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from dubbing.models import JobAsset, Dialogue, Character
from dubbing.serializers import DialogueSerializer

print("================ TIMELINE SYNCHRONIZATION AUDIT ================")

# 1. Inspect JobAsset
asset = JobAsset.objects.last()
if not asset:
    print("No JobAsset found.")
    exit(1)

print(f"1. JobAsset ID: {asset.id}")
print(f"   - Source Media File    : {asset.source_media_file}")
print(f"   - Source Media Path    : {asset.source_media_asset_id}")
print(f"   - Source Scripts File  : {asset.source_scripts_file}")
print(f"   - Source Scripts Path  : {asset.source_scripts_asset_id}")

# 2. Extract Video Metadata if possible
video_path = asset.source_media_asset_id
video_duration = "N/A"
video_fps = "N/A"
if video_path and os.path.exists(os.path.join("media", video_path)):
    full_video_path = os.path.join("media", video_path)
    try:
        import subprocess
        import json
        cmd = f'ffprobe -v error -show_entries format=duration -show_entries stream=r_frame_rate -of json "{full_video_path}"'
        res = subprocess.check_output(cmd, shell=True).decode("utf-8")
        probe_data = json.loads(res)
        
        # Duration
        video_duration = float(probe_data.get("format", {}).get("duration", 0.0))
        
        # FPS
        streams = probe_data.get("streams", [])
        if streams:
            fps_str = streams[0].get("r_frame_rate", "30/1")
            if "/" in fps_str:
                num, den = map(float, fps_str.split("/"))
                video_fps = num / den if den > 0 else 30.0
            else:
                video_fps = float(fps_str)
    except Exception as e:
        print(f"   - Failed to run FFprobe: {e}")

print(f"   - Video Duration (FFprobe) : {video_duration} seconds")
print(f"   - Video FPS (FFprobe)      : {video_fps}")

# 3. Direct DB Inspection (Task requirement: SELECT ... LIMIT 10)
print("\n2. Stored DB Timelines (First 10 Dialogues in DB):")
dialogues_db = Dialogue.objects.filter(character__job_asset=asset).order_by("line_number")
print(f"   - Total Dialogues in DB: {dialogues_db.count()}")
for idx, d in enumerate(dialogues_db[:10]):
    print(f"     Row {idx:02d} | Line {d.line_number:03d} | [{d.start_time}s -> {d.end_time}s] | {d.character.name}: {d.content[:40]}...")

# 4. API Serializer Inspection
print("\n3. Review API Serialized Responses (First 5 Dialogues):")
for idx, d in enumerate(dialogues_db[:5]):
    ser = DialogueSerializer(d)
    data = ser.data
    print(f"     Row {idx:02d} | Serializer Data: start_time={data.get('start_time')}, end_time={data.get('end_time')}, content={data.get('content')[:30]}...")

# 5. Comparing First CCSL Timecodes
print("\n4. CCSL Document Alignment Details:")
print("   - first_ccsl_timecode (Row 20) : '01 01 30 05'")
print("   - converted_to_seconds (at 25 fps) : 3690.200 seconds")
if dialogues_db.exists():
    first_db_dialogue = dialogues_db.first()
    print(f"   - first_dialogue_stored_start_time : {first_db_dialogue.start_time} seconds")
    print(f"   - expected_video_speech_time (0.0s offset check) : 0.000 seconds")

print("=================================================================")
