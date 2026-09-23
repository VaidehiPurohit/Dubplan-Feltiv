import os
import asyncio
import json
from dotenv import load_dotenv
from typing import List
from models import ChunkParseResult

load_dotenv()

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
AI_PROVIDER = os.getenv("AI_PROVIDER", "gemini")

async def parse_chunk(chunk_text: str, chunk_index: int, provider: str = None) -> ChunkParseResult:
    system_prompt = """
    You are an expert script parser. Your task is to extract characters, dialogues, scenes, and casting suggestions 
    from the provided script chunk and return them in the requested JSON structure.
    Do NOT miss any dialogue. Do NOT simplify to character-only output. 
    Preserve scene assignments and order.
    """
    
    selected_provider = provider or AI_PROVIDER
    
    print(f"\n==================================")
    print(f"CHUNK INPUT")
    print(f"==================================")
    print(f"chunk_id: {chunk_index + 1}")
    print(f"provider: {selected_provider}")
    print(f"character count: {len(chunk_text)}")
    print(f"raw text:\n{chunk_text[:200]}... (truncated)")
    print(f"Gemini Key Loaded: {bool(GEMINI_API_KEY)}")
    print(f"OpenAI Key Loaded: {bool(OPENAI_API_KEY)}")
    
    raw_response_text = ""
    parsed_result = None
    
    try:
        if selected_provider == "openai" and OPENAI_API_KEY:
            from openai import AsyncOpenAI
            client = AsyncOpenAI(api_key=OPENAI_API_KEY)
            response = await client.beta.chat.completions.parse(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": chunk_text}
                ],
                response_format=ChunkParseResult,
                temperature=0.0,
                seed=42,
            )
            raw_response_text = str(response.choices[0].message)
            parsed_result = response.choices[0].message.parsed
            
        elif selected_provider == "gemini" and GEMINI_API_KEY:
            from google import genai
            from google.genai import types
            
            def run_gemini():
                client = genai.Client(api_key=GEMINI_API_KEY)
                response = client.models.generate_content(
                    model='gemini-3.5-flash',
                    contents=f"{system_prompt}\n\n{chunk_text}",
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=ChunkParseResult,
                        temperature=0.0,
                        thinking_config=types.ThinkingConfig(thinking_level="low"),
                    ),
                )
                return response.text, ChunkParseResult.model_validate_json(response.text)
                
            raw_response_text, parsed_result = await asyncio.to_thread(run_gemini)
            
        else:
            print("WARNING: Using mock fallback parser! Check API keys and provider.")
            raw_response_text = "MOCK FALLBACK"
            await asyncio.sleep(0.5)
            parsed_result = ChunkParseResult(
                metadata=None,
                characters=[],
                dialogues=[],
                scenes=[],
                casting=[]
            )
            
    except Exception as e:
        print(f"ERROR during AI parsing: {e}")
        raw_response_text = f"ERROR: {e}"
        parsed_result = ChunkParseResult()
        
    print(f"\n==================================")
    print(f"RAW AI RESPONSE")
    print(f"==================================")
    print(raw_response_text)
    
    print(f"\n==================================")
    print(f"PARSED JSON")
    print(f"==================================")
    if parsed_result:
        print(parsed_result.model_dump_json(indent=2))
    else:
        print("None")
        
    print(f"\n==================================")
    print(f"CHUNK SUMMARY")
    print(f"==================================")
    if parsed_result:
        print(f"characters found: {len(parsed_result.characters)}")
        print(f"dialogues found: {len(parsed_result.dialogues)}")
        print(f"casting found: {len(parsed_result.casting)}")
    else:
        print("characters found: 0\ndialogues found: 0\ncasting found: 0")

    return parsed_result or ChunkParseResult()

async def parse_all_chunks(chunks: List[str], provider: str = None) -> List[ChunkParseResult]:
    tasks = [parse_chunk(chunk, i, provider) for i, chunk in enumerate(chunks)]
    results = await asyncio.gather(*tasks)
    return list(results)
