import pytest
from python_parser.chunking import chunk_text
from python_parser.merger import merge_results, normalize_name
from python_parser.models import ChunkParseResult, Character, Dialogue, Scene

def test_chunking():
    text = "SCENE 1\nHello world!\n" * 50 # Make it long enough
    chunks = chunk_text(text)
    assert len(chunks) > 0

def test_merger_normalizes_names():
    assert normalize_name("COL. NICHOLSON") == "COL NICHOLSON"
    assert normalize_name("Nicholson ") == "NICHOLSON"

def test_merger_combines_characters():
    res1 = ChunkParseResult(characters=[Character(name="John", aliases=["Johnny"])])
    res2 = ChunkParseResult(characters=[Character(name="JOHN", aliases=["Johnathan"])])
    
    merged = merge_results([res1, res2])
    assert len(merged.characters) == 1
    assert "Johnny" in merged.characters[0].aliases
    assert "Johnathan" in merged.characters[0].aliases

def test_merger_preserves_dialogue_order():
    res1 = ChunkParseResult(dialogues=[Dialogue(id="1", character_name="John", text="Hi")])
    res2 = ChunkParseResult(dialogues=[Dialogue(id="2", character_name="Jane", text="Hello")])
    
    merged = merge_results([res1, res2])
    assert len(merged.dialogues) == 2
    assert merged.dialogues[0].text == "Hi"
    assert merged.dialogues[1].text == "Hello"
    
def test_merger_aggregates_statistics():
    res1 = ChunkParseResult(dialogues=[Dialogue(id="1", character_name="John", text="Hi")])
    res2 = ChunkParseResult(dialogues=[Dialogue(id="2", character_name="Jane", text="Hello there")])
    
    merged = merge_results([res1, res2])
    assert merged.statistics.dialogue_count == 2
    assert merged.statistics.word_count == 3
