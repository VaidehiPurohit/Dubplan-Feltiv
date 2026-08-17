from pydantic import BaseModel, Field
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
    character_name: str
    text: str
    scene_number: Optional[str] = None
    timestamp: Optional[str] = None
    emotion: Optional[str] = None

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
