import os
import sys
import json
import asyncio

# Ensure python_parser is in sys.path
sys.path.append(os.getcwd())

from pipeline import UniversalParserPipeline

print("================ STANDALONE CCSL CLIMBER TIMING AUDIT ================")

path = "../FALL II CCSL 24 FPS CONTINUOUS CAPSTONE BK changes updated.docx"

async def main():
    try:
        result, del_dupes, del_inv = await UniversalParserPipeline.parse(path)
        print(f"\nIngestion Succeeded!")
        
        dialogues = sorted(result.dialogues, key=lambda d: float(d.start_time) if d.start_time is not None else 0.0)
        
        climber_dialogues = [d for d in dialogues if "CLIMBER" in d.character_name]
        print(f"\nTotal Climber Dialogues: {len(climber_dialogues)}")
        for idx, d in enumerate(climber_dialogues[:10]):
            print(f"  Row {idx:02d} | Start: {d.start_time}s | End: {d.end_time}s | {d.character_name}: {d.text}...")
            
    except Exception as e:
        print("\nIngestion Failed!")
        import traceback
        traceback.print_exc()

asyncio.run(main())

print("======================================================================")
