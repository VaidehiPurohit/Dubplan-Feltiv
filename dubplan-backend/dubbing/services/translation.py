import os
from google import genai
from google.genai import types

def translate_dialogue_text(text: str, source_lang: str, target_lang: str) -> str:
    api_key = os.environ.get("GEMINI_API_KEY")

    if not api_key:
        raise ValueError("GEMINI_API_KEY environment variable is not set")

    client = genai.Client(api_key=api_key)

    prompt = f"""You are an expert translator specializing in dubbing scripts.
Translate the following dialogue text from {source_lang} to {target_lang}.
Maintain the same dramatic tone, emotional intensity, character voice, and conversational timing as the original.
Ensure it is natural spoken dialogue suitable for dubbing and avoid dry literal/robotic translation.

Only output the translated dialogue text itself. 
Do NOT include any notes, explanations, quotes, or preamble.
Do NOT wrap the translation in quotation marks.

Dialogue to translate:
{text}"""

    response = client.models.generate_content(
        model="gemini-3.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            thinking_config=types.ThinkingConfig(thinking_level="low"),
        ),
    )
    return (response.text or "").strip()
