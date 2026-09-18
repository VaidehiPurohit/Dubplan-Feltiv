import pytest
from unittest.mock import MagicMock, patch
from schema_detector import SchemaDetector
from models import DocumentSchema

@pytest.mark.asyncio
async def test_schema_detector_mock_fallback():
    # Test fallback behavior when no API keys are present
    with patch("schema_detector.OPENAI_API_KEY", None), patch("schema_detector.GEMINI_API_KEY", None):
        schema = await SchemaDetector.detect_schema("Hello world")
        assert schema.document_type == "Transcript PDF"
        assert schema.layout == "blocks"
        assert schema.speaker_column == "Character"
        assert schema.dialogue_column == "Dialogue"

@pytest.mark.asyncio
@patch("schema_detector.GEMINI_API_KEY", "mock_gemini_key")
@patch("schema_detector.AI_PROVIDER", "gemini")
async def test_schema_detector_gemini_mock():
    # Mock genai client and return value
    mock_response = MagicMock()
    mock_response.text = (
        '{"document_type": "CCSL", "layout": "table", '
        '"speaker_column": "CHAR", "dialogue_column": "DIAL", '
        '"start_column": "IN", "end_column": "OUT", '
        '"timecode_format": "HH:MM:SS:FF", "fps": 24.0, "language": "en"}'
    )
    
    mock_client = MagicMock()
    mock_client.models.generate_content.return_value = mock_response
    
    with patch("google.genai.Client", return_value=mock_client):
        schema = await SchemaDetector.detect_schema("some text sample", provider="gemini")
        assert schema.document_type == "CCSL"
        assert schema.layout == "table"
        assert schema.speaker_column == "CHAR"
        assert schema.dialogue_column == "DIAL"
        assert schema.start_column == "IN"
        assert schema.end_column == "OUT"
        assert schema.timecode_format == "HH:MM:SS:FF"
        assert schema.fps == 24.0
