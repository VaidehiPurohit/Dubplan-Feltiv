from typing import List, Dict, Tuple
from models import ChunkParseResult, UnifiedScript, Character, Dialogue, Scene, CastingSuggestion, ScriptMetadata, ScriptStatistics
import uuid
import re

def normalize_name(name: str) -> str:
    if not name:
        return ""
    # Normalize punctuation and spaces
    name = re.sub(r'[\.\-\s]+', ' ', name)
    # Trim whitespace and uppercase
    return ' '.join(name.upper().split())

def merge_results(results: List[ChunkParseResult]) -> Tuple[UnifiedScript, int, int]:
    merged_metadata = ScriptMetadata()
    
    char_dict: Dict[str, Character] = {}
    dialogues: List[Dialogue] = []
    scenes: List[Scene] = []
    casting_dict: Dict[str, CastingSuggestion] = {}
    
    total_words = 0
    invalid_count = 0
    
    for idx, res in enumerate(results):
        if idx == 0 and res.metadata:
            merged_metadata = res.metadata
            
        for char in res.characters:
            norm = normalize_name(char.name)
            if norm not in char_dict:
                char_dict[norm] = Character(
                    name=char.name.upper(),
                    aliases=char.aliases,
                    description=char.description,
                    gender=char.gender,
                    age_range=char.age_range,
                    importance=char.importance
                )
            else:
                existing = char_dict[norm]
                aliases_set = set(existing.aliases)
                for a in char.aliases:
                    if a not in aliases_set:
                        existing.aliases.append(a)
                        aliases_set.add(a)
                        
                if not existing.description and char.description:
                    existing.description = char.description
                    
        for diag in res.dialogues:
            # Filter garbage dialogues
            text = diag.text.strip()
            if not text or text in ["-", "--", "...", "***"]:
                invalid_count += 1
                continue

            diag.id = str(uuid.uuid4())
            norm_name = normalize_name(diag.character_name)
            if norm_name in char_dict:
                diag.character_name = char_dict[norm_name].name
            dialogues.append(diag)
            total_words += len(diag.text.split())
            
        for scene in res.scenes:
            scenes.append(scene)
            
        for cast in res.casting:
            norm = normalize_name(cast.character_name)
            if norm not in casting_dict:
                casting_dict[norm] = cast
                
    # Remove duplicates based on speaker/text/scene
    unique_dialogues = []
    seen = set()
    removed_count = 0

    for diag in dialogues:
        key = (diag.character_name, diag.text.strip(), diag.scene_number)
        if key in seen:
            removed_count += 1
            continue
        seen.add(key)
        unique_dialogues.append(diag)

    print(f"[Merge] Removed duplicate dialogues: {removed_count}")
    print(f"[Parser] Removed invalid dialogues: {invalid_count}")

    stats = ScriptStatistics(
        dialogue_count=len(unique_dialogues),
        word_count=total_words,
        character_totals=len(char_dict),
        estimated_duration_minutes=len(unique_dialogues) * 0.1,
        estimated_cost_inr=len(unique_dialogues) * 5.0
    )
    
    return UnifiedScript(
        metadata=merged_metadata,
        characters=list(char_dict.values()),
        dialogues=unique_dialogues,
        scenes=scenes,
        casting=list(casting_dict.values()),
        statistics=stats
    ), removed_count, invalid_count

