import pytest
import os
from unittest.mock import MagicMock, patch
from pipeline import UniversalParserPipeline
from models import UnifiedScript, DocumentSchema, ChunkParseResult, Dialogue, Character, ScriptMetadata, ScriptStatistics

@pytest.mark.asyncio
@patch("pipeline.DocumentReader.read")
@patch("pipeline.SchemaDetector.detect_schema")
@patch("pipeline.merge_results")
async def test_pipeline_success_flow(mock_merge_results, mock_detect_schema, mock_read):
    # Mock DocumentReader to return table raw data
    mock_read.return_value = {
        "type": "table",
        "headers": ["Speaker", "Text"],
        "rows": [{"Speaker": "JOHN", "Text": "Lines"}]
    }
    
    # Mock SchemaDetector to return standard schema
    mock_detect_schema.return_value = DocumentSchema(
        document_type="Excel",
        layout="table",
        speaker_column="Speaker",
        dialogue_column="Text",
        fps=24.0,
        language="en"
    )
    
    # Return a real UnifiedScript model so the ValidationReport doesn't crash on mocked attributes
    mock_script = UnifiedScript(
        metadata=ScriptMetadata(),
        characters=[],
        dialogues=[Dialogue(id="1", character_name="JOHN", text="Lines")],
        scenes=[],
        casting=[],
        statistics=ScriptStatistics(dialogue_count=1)
    )
    mock_merge_results.return_value = (mock_script, 0, 0)
    
    result, del_dupes, del_inv = await UniversalParserPipeline.parse("dummy_path.csv")
    
    assert result.dialogues == mock_script.dialogues
    assert del_dupes == 0
    assert del_inv == 0
    
    mock_read.assert_called_once_with("dummy_path.csv")
    mock_detect_schema.assert_called_once()
    mock_merge_results.assert_called_once()

@pytest.mark.asyncio
@patch("pipeline.DocumentReader.read")
@patch("pipeline.extract_text_from_file")
@patch("pipeline.chunk_text")
@patch("pipeline.parse_all_chunks")
@patch("pipeline.merge_results")
async def test_pipeline_fallback_flow(mock_merge_results, mock_parse_all_chunks, mock_chunk_text, mock_extract_text, mock_read):
    # Enable legacy fallback specifically for this test case
    with patch.dict(os.environ, {"ENABLE_LEGACY_FALLBACK": "true"}):
        # Mock DocumentReader to raise an exception to force fallback
        mock_read.side_effect = Exception("Reading failed!")
        
        # Mock fallback pipeline return values
        mock_extract_text.return_value = "raw flattened text content"
        mock_chunk_text.return_value = ["chunk 1"]
        
        mock_chunk_parse = ChunkParseResult(
            metadata=ScriptMetadata(),
            characters=[],
            dialogues=[],
            scenes=[],
            casting=[]
        )
        mock_parse_all_chunks.return_value = [mock_chunk_parse]
        
        mock_script = MagicMock(spec=UnifiedScript)
        mock_merge_results.return_value = (mock_script, 10, 5)
        
        result, del_dupes, del_inv = await UniversalParserPipeline.parse("dummy_path.csv")
        
        assert result == mock_script
        assert del_dupes == 10
        assert del_inv == 5
        
        # Verify fallback calls were executed
        mock_read.assert_called_once_with("dummy_path.csv")
        mock_extract_text.assert_called_once_with("dummy_path.csv")
        mock_chunk_text.assert_called_once_with("raw flattened text content")
        mock_parse_all_chunks.assert_called_once_with(["chunk 1"], provider=None)
        mock_merge_results.assert_called_once_with([mock_chunk_parse])
