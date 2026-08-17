import asyncio
from ai_parser import parse_chunk

async def main():
    chunk = """
SCENE 1 - INT. OFFICE - DAY
JOHN (30s) walks in.
JOHN
Hello world!
JANE
Hi John.
    """
    res = await parse_chunk(chunk, 0, "gemini")
    print(res)

if __name__ == "__main__":
    asyncio.run(main())
