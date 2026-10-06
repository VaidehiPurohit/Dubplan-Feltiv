from pydantic import BaseModel, Field, validator
from typing import List, Dict, Optional, Any

class ScriptMetadata(BaseModel):
    title: Optional[str] = None
    author: Optional[str] = None
    format: Optional[str] = None
    language: Optional[str] = None

class Character(BaseModel):
    name: str
    aliases: List[str] = Field(default_factory=list)
    description: Optional[str] = None
    gender: Optional[str] = None
    age_range: Optional[str] = None
    importance: Optional[str] = None # main, supporting, minor

class Dialogue(BaseModel):
    id: str
    character_name: Optional[str] = None
    text: str
    original_text: Optional[str] = None
    translated_text: Optional[str] = None
    scene_number: Optional[str] = None
    timestamp: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    emotion: Optional[str] = None
    modifier: Optional[str] = None

    @validator('start_time', 'end_time', pre=True, allow_reuse=True, check_fields=False)
    def normalize_time(cls, val):
        if val is None:
            return None
        import datetime
        if isinstance(val, datetime.time) or type(val).__name__ == 'time':
            if val.microsecond > 0:
                ms = val.microsecond // 1000
                return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}:{ms:03d}"
            return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}"
        return str(val).strip()

class Scene(BaseModel):
    scene_number: str
    heading: Optional[str] = None
    setting: Optional[str] = None # INT, EXT
    time_of_day: Optional[str] = None # DAY, NIGHT
    summary: Optional[str] = None

class CastingSuggestion(BaseModel):
    character_name: str
    suggested_actor_type: Optional[str] = None
    vocal_characteristics: Optional[str] = None
    confidence_score: Optional[float] = None

class ScriptStatistics(BaseModel):
    dialogue_count: int = 0
    word_count: int = 0
    character_totals: int = 0
    estimated_duration_minutes: float = 0.0
    estimated_cost_inr: float = 0.0

class ChunkParseResult(BaseModel):
    characters: List[Character] = Field(default_factory=list)
    dialogues: List[Dialogue] = Field(default_factory=list)
    scenes: List[Scene] = Field(default_factory=list)
    casting: List[CastingSuggestion] = Field(default_factory=list)
    metadata: Optional[ScriptMetadata] = None

class DebugInfo(BaseModel):
    extraction_time_sec: float
    chunk_count: int
    ai_parse_time_sec: float
    merge_time_sec: float
    total_duration_sec: float
    validation_report: Optional[Dict[str, Any]] = None

class UnifiedScript(BaseModel):
    metadata: ScriptMetadata
    characters: List[Character]
    dialogues: List[Dialogue]
    scenes: List[Scene]
    casting: List[CastingSuggestion]
    statistics: ScriptStatistics
    debug_info: Optional[DebugInfo] = None

class DocumentSchema(BaseModel):
    document_type: str = Field(description="Detected type of document, e.g. 'CCSL', 'Spotting List', 'Transcript PDF', 'Subtitle', 'Excel', etc.")
    layout: str = Field(description="Layout structure, e.g., 'table' for spreadsheets/structured tables, 'blocks' for script text, 'subtitle' for SRT/VTT, 'json'")
    speaker_column: Optional[str] = Field(None, description="The name or label of the column representing the speaker/character.")
    dialogue_column: Optional[str] = Field(None, description="The name or label of the column representing the dialogue text.")
    start_column: Optional[str] = Field(None, description="The name or label of the column representing the start timecode/timestamp.")
    end_column: Optional[str] = Field(None, description="The name or label of the column representing the end timecode/timestamp.")
    duration_column: Optional[str] = Field(None, description="The name or label of the column representing duration (if present).")
    scene_column: Optional[str] = Field(None, description="The name or label of the column representing scene number or scene heading.")
    continuity_column: Optional[str] = Field(None, description="The name or label of the column representing continuity, action, or camera cues (if present).")
    metadata_columns: List[str] = Field(default_factory=list, description="A list of any other columns holding valuable metadata (e.g., page, episode, notes).")
    timecode_format: Optional[str] = Field(None, description="The detected timecode format, e.g., 'HH:MM:SS:FF', 'HH:MM:SS.mmm', 'MM:SS', 'frames', 'Spot In/Out', etc.")
    fps: Optional[float] = Field(24.0, description="The detected or assumed frame rate for frame-to-second calculations (default: 24.0).")
    language: Optional[str] = Field("en", description="The main language of the document content.")
    text_format: Optional[str] = Field(None, description="For 'blocks' layouts: the text style pattern, e.g., 'ColonSeparated' (SPEAKER: text), 'Screenplay' (indented/uppercase name on new line, dialogue below), 'InlineTimecode' ([TC] SPEAKER: Text), 'BracketSeparated' ([SPEAKER] Text)")
    regex_speaker: Optional[str] = Field(None, description="For 'blocks' layouts: python-compatible regex pattern to capture speaker group (if applicable).")
    regex_dialogue: Optional[str] = Field(None, description="For 'blocks' layouts: python-compatible regex pattern to capture dialogue group (if applicable).")

class CCSLSchema(BaseModel):
    shot_column: Optional[str] = Field(None, description="Column representing shot/scene number")
    vision_column: Optional[str] = Field(None, description="Column representing vision/description")
    spot_column: Optional[str] = Field(None, description="Column representing subtitle/spot number")
    dialogue_column: Optional[str] = Field(None, description="Column representing dialogue text/subtitle text")
    start_tc_column: Optional[str] = Field(None, description="Column representing shot start timecode")
    end_tc_column: Optional[str] = Field(None, description="Column representing shot end timecode (if any)")
    duration_column: Optional[str] = Field(None, description="Column representing shot duration (if any)")
    speaker_location: Optional[str] = Field("embedded", description="Where the speaker is located, e.g. 'embedded', 'column'")
    timecode_format: Optional[str] = Field("HH MM SS FF", description="The timecode format, e.g. 'HH MM SS FF'")

