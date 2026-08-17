import os
import re
from typing import List, Dict
from models import UnifiedScript

# Configurable thresholds
MIN_NAME_LENGTH = int(os.getenv("VAL_MIN_NAME_LENGTH", 3))
SMALL_CHARACTER_THRESHOLD = int(os.getenv("VAL_SMALL_CHARACTER_THRESHOLD", 2))
CONFIDENCE_THRESHOLD = float(os.getenv("VAL_CONFIDENCE_THRESHOLD", 0.7))

# Configurable lists
PLACEHOLDER_KEYWORDS = [
    "UNKNOWN", "VOICE", "VOICEOVER", "EXTRA", "MAN", "WOMAN", 
    "BOY", "GIRL", "CHILD", "NARRATOR", "ANNOUNCER", "SPEAKER"
]

class ValidationReport:
    def __init__(self, script: UnifiedScript):
        self.script = script
        self.report = {
            "total_characters": len(script.characters),
            "total_dialogues": len(script.dialogues),
            "duplicate_character_names": [],
            "possible_aliases": [],
            "unknown_speakers": [],
            "duplicate_dialogues": [],
            "missing_speaker_names": [],
            "placeholder_names": [],
            "small_characters": [],
            "orphan_dialogues": [],
            "warnings": []
        }

    def run(self):
        self._analyze_characters()
        self._analyze_dialogues()
        return self.report

    def _is_placeholder(self, name: str) -> bool:
        name_upper = name.upper()
        if any(keyword in name_upper for keyword in PLACEHOLDER_KEYWORDS):
            return True
        if re.search(r'(MALE|FEMALE|VOICE|CHAR)\s*\d+', name_upper):
            return True
        if len(name) < MIN_NAME_LENGTH:
            return True
        return False

    def _analyze_characters(self):
        name_counts = {}
        for char in self.script.characters:
            name = char.name.upper()
            name_counts[name] = name_counts.get(name, 0) + 1
            
            if self._is_placeholder(name):
                self.report["placeholder_names"].append(name)

        # Duplicates/Aliases
        names = list(name_counts.keys())
        for i in range(len(names)):
            for j in range(i + 1, len(names)):
                n1, n2 = names[i], names[j]
                # Similarity check (e.g., SOLDIER vs SOLDIERS)
                if n1 in n2 or n2 in n1 or (abs(len(n1) - len(n2)) <= 1 and n1[:3] == n2[:3]):
                    self.report["possible_aliases"].append((n1, n2))

        # Small characters
        char_diag_counts = {}
        for d in self.script.dialogues:
            char_diag_counts[d.character_name] = char_diag_counts.get(d.character_name, 0) + 1
            
        for char in self.script.characters:
            if char_diag_counts.get(char.name, 0) <= SMALL_CHARACTER_THRESHOLD:
                self.report["small_characters"].append(char.name)

    def _analyze_dialogues(self):
        seen_texts = {}
        for diag in self.script.dialogues:
            if not diag.character_name or diag.character_name.strip() == "":
                self.report["missing_speaker_names"].append(diag.id)
            
            # Placeholder checking in dialogue speakers
            if diag.character_name and self._is_placeholder(diag.character_name):
                # Print speaker name instead of ID
                self.report["unknown_speakers"].append(diag.character_name)

            # Orphan check: assume orphan if no character associated or flagged
            if not diag.character_name:
                self.report["orphan_dialogues"].append(diag.id)

            # Duplicate text
            text_clean = diag.text.strip().lower()
            key = (diag.character_name, text_clean)
            if key in seen_texts:
                self.report["duplicate_dialogues"].append((diag.id, seen_texts[key]))
            else:
                seen_texts[key] = diag.id

