import pytest
from models import DocumentSchema
from document_reader import DocumentReader
from deterministic_extractor import DeterministicExtractor

def test_deterministic_extraction_from_table():
    # Mock table raw data structure
    raw_data = {
        "type": "table",
        "headers": ["Speaker", "Dialogue Text", "TC IN", "TC OUT"],
        "rows": [
            {"Speaker": "NICHOLSON", "Dialogue Text": "Hello world!", "TC IN": "01:02:03:12", "TC OUT": "01:02:05:00"},
            {"Speaker": "CLYDE (V.O.)", "Dialogue Text": "Hi there.", "TC IN": "01:02:06.250", "TC OUT": None}
        ]
    }
    
    schema = DocumentSchema(
        document_type="CCSL",
        layout="table",
        speaker_column="Speaker",
        dialogue_column="Dialogue Text",
        start_column="TC IN",
        end_column="TC OUT",
        timecode_format="HH:MM:SS:FF",
        fps=24.0,
        language="en"
    )
    
    dialogues, characters, scenes, metrics = DeterministicExtractor.extract(raw_data, schema)
    
    assert len(dialogues) == 2
    assert len(characters) == 2
    
    # NICHOLSON row checks
    assert dialogues[0].character_name == "NICHOLSON"
    assert dialogues[0].text == "Hello world!"
    assert dialogues[0].start_time == "00:02:03.500" # 12 frames = 500ms
    assert dialogues[0].end_time == "00:02:05.000"
    assert dialogues[0].timestamp == "01:02:03:12 --> 01:02:05:00"
    
    # CLYDE row checks
    assert dialogues[1].character_name == "CLYDE" # normalized (removed V.O.)
    assert dialogues[1].text == "Hi there."
    assert dialogues[1].start_time == "00:02:06.250"
    # End time defaulted to start + 2.0s
    assert dialogues[1].end_time == "00:02:08.250"

def test_deterministic_extraction_from_blocks_colon_separated():
    # Mock block raw data structure
    raw_data = {
        "type": "blocks",
        "blocks": [
            {"text": "SCENE 1 - INT. CABIN", "metadata": {}},
            {"text": "NICHOLSON: We must leave now.", "metadata": {}},
            {"text": "CLYDE: Agreed.", "metadata": {}}
        ]
    }
    
    schema = DocumentSchema(
        document_type="Transcript PDF",
        layout="blocks",
        text_format="ColonSeparated",
        fps=24.0,
        language="en"
    )
    
    dialogues, characters, scenes, metrics = DeterministicExtractor.extract(raw_data, schema)
    
    assert len(scenes) == 1
    assert scenes[0].heading == "SCENE 1 - INT. CABIN"
    
    assert len(dialogues) == 2
    assert dialogues[0].character_name == "NICHOLSON"
    assert dialogues[0].text == "We must leave now."
    assert dialogues[0].scene_number == "SCENE 1 - INT. CABIN"
    
    assert dialogues[1].character_name == "CLYDE"
    assert dialogues[1].text == "Agreed."

def test_deterministic_extraction_from_blocks_screenplay():
    raw_data = {
        "type": "blocks",
        "blocks": [
            {"text": "INT. OFFICE - DAY", "metadata": {}},
            {"text": "NICHOLSON", "metadata": {}},
            {"text": "This is screenplay format.", "metadata": {}},
            {"text": "CLYDE", "metadata": {}},
            {"text": "I see that.", "metadata": {}}
        ]
    }
    
    schema = DocumentSchema(
        document_type="Script DOCX",
        layout="blocks",
        text_format="Screenplay",
        fps=24.0,
        language="en"
    )
    
    dialogues, characters, scenes, metrics = DeterministicExtractor.extract(raw_data, schema)
    
    assert len(scenes) == 1
    assert len(dialogues) == 2
    assert dialogues[0].character_name == "NICHOLSON"
    assert dialogues[0].text == "This is screenplay format."
    assert dialogues[1].character_name == "CLYDE"
    assert dialogues[1].text == "I see that."
