import pytest
from timecode_normalizer import TimecodeNormalizer

def test_smpte_timecodes():
    # HH:MM:SS:FF at 24fps (12 frames = 0.5s)
    assert TimecodeNormalizer.to_seconds("01:02:03:12", fps=24.0) == 3723.5
    # HH:MM:SS;FF (semi-colon drop frame representation)
    assert TimecodeNormalizer.to_seconds("01:02:03;12", fps=24.0) == 3723.5
    # 0 frames
    assert TimecodeNormalizer.to_seconds("00:00:00:00", fps=24.0) == 0.0
    # Different FPS (12 frames at 30fps = 0.4s)
    assert TimecodeNormalizer.to_seconds("01:02:03:12", fps=30.0) == 3723.4

def test_decimal_timecodes():
    # HH:MM:SS.mmm
    assert TimecodeNormalizer.to_seconds("01:02:03.500") == 3723.5
    # HH:MM:SS,mmm
    assert TimecodeNormalizer.to_seconds("01:02:03,500") == 3723.5
    # MM:SS.mmm
    assert TimecodeNormalizer.to_seconds("02:03.250") == 123.25

def test_short_timecodes():
    # MM:SS
    assert TimecodeNormalizer.to_seconds("02:03") == 123.0
    assert TimecodeNormalizer.to_seconds("00:00") == 0.0

def test_frame_numbers():
    # String of digits as frames (format_hint="frames")
    assert TimecodeNormalizer.to_seconds("1200", fps=24.0, format_hint="frames") == 50.0
    # Huge integers auto-detected as frames
    assert TimecodeNormalizer.to_seconds("120000", fps=24.0) == 5000.0
    # Int as frames
    assert TimecodeNormalizer.to_seconds(1200, fps=24.0, format_hint="frames") == 50.0

def test_space_delimited():
    # Space delimited standard SMPTE
    assert TimecodeNormalizer.to_seconds("01 02 03 12", fps=24.0) == 3723.5
    assert TimecodeNormalizer.to_seconds("01   02   03   12", fps=24.0) == 3723.5

def test_mixed_prefixes():
    # Strip prefixes
    assert TimecodeNormalizer.to_seconds("Spot In: 01:02:03:12", fps=24.0) == 3723.5
    assert TimecodeNormalizer.to_seconds("TC: 01:02:03:12", fps=24.0) == 3723.5
    assert TimecodeNormalizer.to_seconds("In: 02:03") == 123.0

def test_invalid_fallbacks():
    assert TimecodeNormalizer.to_seconds(None) is None
    assert TimecodeNormalizer.to_seconds("") is None
    assert TimecodeNormalizer.to_seconds("not a timecode") is None
