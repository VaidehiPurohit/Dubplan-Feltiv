import pytest
from chunking import chunk_text
from merger import merge_results, normalize_name
from models import ChunkParseResult, Character, Dialogue, Scene

def test_chunking():
    text = "SCENE 1\nHello world!\n" * 50 # Make it long enough
    chunks = chunk_text(text)
    assert len(chunks) > 0

def test_merger_normalizes_names():
    assert normalize_name("COL. NICHOLSON") == "COL NICHOLSON"
    assert normalize_name("Nicholson ") == "NICHOLSON"
    assert normalize_name("NICHOLSON (V.O.)") == "NICHOLSON"
    assert normalize_name("NICHOLSON (O.S.)") == "NICHOLSON"
    assert normalize_name("NICHOLSON (CONT'D)") == "NICHOLSON"
    assert normalize_name("COL. NICHOLSON (OFF-SCREEN)") == "COL NICHOLSON"

def test_merger_synthesizes_missing_characters():
    res = ChunkParseResult(
        characters=[],
        dialogues=[Dialogue(id="1", character_name="NICHOLSON (V.O.)", text="This is Nicholson.")]
    )
    merged, _, _ = merge_results([res])
    assert len(merged.characters) == 1
    assert merged.characters[0].name == "NICHOLSON"
    assert merged.dialogues[0].character_name == "NICHOLSON"

def test_merger_combines_characters():
    res1 = ChunkParseResult(characters=[Character(name="John", aliases=["Johnny"])])
    res2 = ChunkParseResult(characters=[Character(name="JOHN", aliases=["Johnathan"])])
    
    merged, _, _ = merge_results([res1, res2])
    assert len(merged.characters) == 1
    assert "Johnny" in merged.characters[0].aliases
    assert "Johnathan" in merged.characters[0].aliases

def test_merger_preserves_dialogue_order():
    res1 = ChunkParseResult(dialogues=[Dialogue(id="1", character_name="John", text="Hi")])
    res2 = ChunkParseResult(dialogues=[Dialogue(id="2", character_name="Jane", text="Hello")])
    
    merged, _, _ = merge_results([res1, res2])
    assert len(merged.dialogues) == 2
    assert merged.dialogues[0].text == "Hi"
    assert merged.dialogues[1].text == "Hello"
    
def test_merger_aggregates_statistics():
    res1 = ChunkParseResult(dialogues=[Dialogue(id="1", character_name="John", text="Hi")])
    res2 = ChunkParseResult(dialogues=[Dialogue(id="2", character_name="Jane", text="Hello there")])
    
    merged, _, _ = merge_results([res1, res2])
    assert merged.statistics.dialogue_count == 2
    assert merged.statistics.word_count == 3

def test_pdf_path_extraction():
    from pathlib import Path
    from extractors import _extract_by_ext
    import fitz
    
    # Create a small dummy PDF file
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 50), "Hello PDF Path!")
    
    temp_path = Path("temp_test.pdf")
    doc.save(str(temp_path))
    doc.close()
    
    try:
        # Run extraction using Path object (reproducing pathlib.WindowsPath scenario)
        extracted = _extract_by_ext(temp_path, ".pdf", open_mode="path")
        assert "Hello PDF Path!" in extracted
    finally:
        if temp_path.exists():
            temp_path.unlink()
