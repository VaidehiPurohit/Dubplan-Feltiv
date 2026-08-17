import re
from typing import List

def fallback_chunk(text: str, max_size: int = 2500, overlap: int = 150) -> List[str]:
    if not text:
        return []
        
    if len(text) <= max_size:
        return [text]
        
    chunks = []
    start = 0
    text_len = len(text)
    
    while start < text_len:
        end = start + max_size
        
        # Try to find a good breaking point (newline or sentence end)
        if end < text_len:
            # Look backwards for a double newline
            break_point = text.rfind('\n\n', start, end)
            if break_point == -1 or break_point < start + max_size // 2:
                # Look for single newline
                break_point = text.rfind('\n', start, end)
                
            if break_point != -1 and break_point > start + max_size // 2:
                end = break_point
                
        chunks.append(text[start:end].strip())
        
        # Advance with overlap
        if end >= text_len:
            break
            
        start = end - overlap
        # Adjust start to a word boundary if possible
        while start > 0 and text[start-1] not in [' ', '\n', '\t']:
            start -= 1
            if end - start > overlap + 50: # don't backtrack too much
                break
                
    return chunks

def chunk_text(text: str) -> List[str]:
    # Step 2: Normalize
    # Remove excessive newlines
    text = re.sub(r'\n{3,}', '\n\n', text)
    
    # Step 3: Chunk by scenes first
    # This is a naive regex for scenes: lines starting with INT., EXT., SCENE
    scene_pattern = re.compile(r'^\s*(?:INT\.|EXT\.|SCENE\s+\d+).*$', re.MULTILINE | re.IGNORECASE)
    
    matches = list(scene_pattern.finditer(text))
    
    chunks = []
    
    if not matches:
        # No clear scenes found, fallback to pure length chunking
        return fallback_chunk(text)
    
    for i in range(len(matches)):
        start = matches[i].start()
        end = matches[i+1].start() if i + 1 < len(matches) else len(text)
        
        # We append any preceding text (like title page) to the first chunk if small, or as its own chunk
        if i == 0 and start > 0:
            pre_text = text[0:start].strip()
            if pre_text:
                if len(pre_text) < 1000:
                    pass # We'll just include it with the first scene
                else:
                    chunks.extend(fallback_chunk(pre_text))
        
        # Include pre-text in first scene if it was small
        actual_start = 0 if (i == 0 and start < 1000) else start
        
        scene_text = text[actual_start:end].strip()
        if scene_text:
            if len(scene_text) > 3000:
                chunks.extend(fallback_chunk(scene_text))
            else:
                chunks.append(scene_text)
                
    return chunks
