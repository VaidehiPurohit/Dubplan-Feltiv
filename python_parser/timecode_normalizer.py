import re
from typing import Any, Optional

class TimecodeNormalizer:
    @staticmethod
    def to_seconds(value: Any, fps: float = 24.0, format_hint: Optional[str] = None) -> Optional[float]:
        """
        Safely converts any time representation to float seconds.
        Supports:
          - HH:MM:SS:FF (SMPTE with frame number)
          - HH:MM:SS;FF (SMPTE drop-frame)
          - HH:MM:SS.mmm or HH:MM:SS,mmm (Decimal/Millisecond precision)
          - MM:SS.mmm or MM:SS,mmm
          - MM:SS
          - Frame numbers (pure digits, e.g. "1200")
          - Space-delimited timecodes (e.g. "01 02 03 12")
          - Mixed prefixes (e.g. "Spot In: 01:02:03:12") -> strips text prefixes
        """
        if value is None:
            return None
            
        # If already a float/int, assume it's seconds unless format_hint is 'frames'
        if isinstance(value, (int, float)):
            if format_hint == "frames":
                return float(value) / fps
            return float(value)
            
        time_str = str(value).strip()
        if not time_str:
            return None
            
        try:
            # 1. Strip common prefixes like "Spot In:", "TC:", "In:", etc.
            time_str = re.sub(r'^(?:spot\s*(?:in|out)|tc|in|out|duration)\s*:\s*', '', time_str, flags=re.IGNORECASE).strip()
            
            # 2. Standardize commas to dots for decimal seconds
            time_str = time_str.replace(",", ".")
            
            # 3. Handle pure frames / digit strings
            if time_str.isdigit():
                # If format hint says frames, or value is huge (e.g. > 3600*24), treat as frame count
                val_int = int(time_str)
                if format_hint == "frames" or (format_hint != "seconds" and val_int > 100000):
                    return float(val_int) / fps
                return float(val_int)
                
            # If a float represented as a string "123.456"
            if re.match(r'^\d+\.\d+$', time_str):
                val_float = float(time_str)
                if format_hint == "frames":
                    return val_float / fps
                return val_float

            # 4. Handle space-delimited timecodes (e.g., "01 02 03 12")
            # Replace spaces with colons if it matches the timecode pattern
            if re.match(r'^\d{1,2}\s+\d{2}\s+\d{2}(?:\s+\d{2})?$', time_str):
                time_str = re.sub(r'\s+', ':', time_str)

            # 5. Handle SMPTE timecodes with semi-colons or colons (HH:MM:SS:FF or HH:MM:SS;FF)
            # SMPTE regex: 4 parts separated by colons/semicolons
            parts = re.split(r'[:;]', time_str)
            
            if len(parts) == 4:
                # Interpret the 4th segment as milliseconds directly if format_hint is 'excel_ms'
                if format_hint == "excel_ms":
                    hh, mm, ss, ms = map(float, parts)
                    return hh * 3600.0 + mm * 60.0 + ss + (ms / 1000.0)
                # Otherwise default to standard CCSL frame-based parsing using FPS
                hh, mm, ss, ff = map(float, parts)
                return hh * 3600.0 + mm * 60.0 + ss + (ff / fps)
                
            elif len(parts) == 3:
                # HH:MM:SS.mmm or HH:MM:SS
                hh, mm, ss = map(float, parts)
                return hh * 3600.0 + mm * 60.0 + ss
                
            elif len(parts) == 2:
                # MM:SS.mmm or MM:SS
                mm, ss = map(float, parts)
                return mm * 60.0 + ss
                
            else:
                return float(time_str)
                
        except Exception:
            # Fallback to float conversion if possible, or return None
            try:
                return float(time_str)
            except Exception:
                return None
