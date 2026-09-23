import os
import asyncio
from dotenv import load_dotenv
from typing import Optional
from models import DocumentSchema

load_dotenv()

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
AI_PROVIDER = os.getenv("AI_PROVIDER", "gemini")

class SchemaDetector:
    @staticmethod
    async def detect_schema(sample_text: str, provider: Optional[str] = None) -> DocumentSchema:
        """
        Feeds a sample of the script/document to the LLM (Gemini or OpenAI)
        to identify the layout structure, columns, timecode format, and language.
        Constrained by DocumentSchema Pydantic schema so it returns ONLY layout/metadata.
        """
        selected_provider = provider or AI_PROVIDER
        
        print(f"\n[SchemaDetector] Analyzing document sample using {selected_provider}...")
        print(f"[SchemaDetector] Sample size: {len(sample_text)} characters")
        
        system_prompt = (
            "You are an expert script analyzer. Your job is to analyze the structural layout of a Combined Continuity and Subtitle List (CCSL) table.\n"
            "The columns are labelled col_0, col_1, ... col_n for reference.\n"
            "Analyze the actual text and timecode values in each column across these rows to determine their semantic roles.\n"
            "Identify which column represents:\n"
            "  - speaker_column: the column name containing character/speaker names (sometimes combined with dialogue/timecodes, e.g. col_5 or col_2)\n"
            "  - dialogue_column: the column containing spoken dialogue text (sometimes combined with speakers/timecodes, e.g. col_5 or col_2)\n"
            "  - start_column: the column containing the default shot/subtitle start timecode (usually col_1)\n"
            "  - end_column: the column containing the default shot/subtitle end timecode (optional)\n"
            "  - scene_column: the column containing visual descriptions or setting actions (optional, usually col_2)\n"
            "\n"
            "Return ONLY the schema map structure. Do NOT extract dialogue blocks or translate any content."
        )
        
        import time
        import traceback
        try:
            if selected_provider == "openai" and OPENAI_API_KEY:
                from openai import AsyncOpenAI
                client = AsyncOpenAI(api_key=OPENAI_API_KEY)
                
                print(f"[SchemaDetector] Sending OpenAI request to gpt-4o-mini...", flush=True)
                start_time = time.time()
                response = await client.beta.chat.completions.parse(
                    model="gpt-4o-mini",
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": f"Analyze this sample and return the DocumentSchema JSON:\n\n{sample_text}"}
                    ],
                    response_format=DocumentSchema,
                    temperature=0.0,
                    seed=42,
                )
                duration = time.time() - start_time
                print(f"[SchemaDetector] OpenAI response received in {duration:.3f} seconds. Parsing JSON...", flush=True)
                
                result = response.choices[0].message.parsed
                print(f"[SchemaDetector] Column mapping parsed successfully. Result: {result}", flush=True)
                return result
                
            elif selected_provider == "gemini" and GEMINI_API_KEY:
                from google import genai
                from google.genai import types
                
                def run_gemini():
                    client = genai.Client(api_key=GEMINI_API_KEY)
                    print(f"[SchemaDetector] Sending Gemini request to gemini-3.5-flash (retries=0)...", flush=True)
                    start_time = time.time()
                    try:
                        response = client.models.generate_content(
                            model='gemini-3.5-flash',
                            contents=f"{system_prompt}\n\nDocument Sample:\n{sample_text}",
                            config=types.GenerateContentConfig(
                                response_mime_type="application/json",
                                response_schema=DocumentSchema,
                                temperature=0.0,
                                thinking_config=types.ThinkingConfig(thinking_level="low"),
                            ),
                        )
                        duration = time.time() - start_time
                        body_len = len(response.text) if response.text else 0
                        print(f"[SchemaDetector] Gemini response received in {duration:.3f} seconds. Body length: {body_len} chars. Parsing JSON...", flush=True)
                        print(f"[SchemaDetector] Raw Response Text:\n{response.text}", flush=True)
                        
                        result = DocumentSchema.model_validate_json(response.text)
                        print(f"[SchemaDetector] Column mapping parsed successfully. Result: {result}", flush=True)
                        return result
                    except Exception as inner_e:
                        print(f"[SchemaDetector] Exception inside Gemini execution thread!", flush=True)
                        traceback.print_exc()
                        raise inner_e
                    
                return await asyncio.to_thread(run_gemini)
                
            else:
                # Mock fallback if no keys configured
                print("[SchemaDetector] WARNING: No API key found. Using mock fallback schema.")
                return DocumentSchema(
                    document_type="Transcript PDF",
                    layout="blocks",
                    speaker_column="Character",
                    dialogue_column="Dialogue",
                    start_column=None,
                    end_column=None,
                    timecode_format=None,
                    fps=24.0,
                    language="en"
                )
                
        except Exception as e:
            print(f"[SchemaDetector] Error during schema detection!", flush=True)
            traceback.print_exc()
            # Safe default fallback
            return DocumentSchema(
                document_type="Unknown",
                layout="blocks",
                fps=24.0,
                language="en"
            )
