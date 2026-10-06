import os
import sys
import json
import asyncio

# Ensure python_parser is in sys.path
sys.path.append(os.getcwd())

from pipeline import UniversalParserPipeline

print("================ STANDALONE CCSL CLIMBER TIMING AUDIT ================")

path = r"C:\Users\Dhaval\Downloads\The_Shield_Episode_101_.docx"

async def main():
    try:
        result, del_dupes, del_inv = await UniversalParserPipeline.parse(path, target_language="Hindi")
        print(f"\nIngestion Succeeded! Extracted dialogues: {len(result.dialogues)}")
        
        for idx, d in enumerate(result.dialogues[:5]):
            print(f"  Row {idx:02d} | Start: {d.start_time}s | End: {d.end_time}s | {d.character_name}: {d.text}")
            
    except Exception as e:
        print("\nIngestion Failed!")
        import traceback
        traceback.print_exc()

asyncio.run(main())

print("======================================================================")
