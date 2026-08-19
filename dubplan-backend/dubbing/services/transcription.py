"""
Media (audio/video) transcription pipeline — the old DubPlan app's
media-only-upload path (real-time SSE clip-by-clip progress). This runs the
Django-side equivalent: split the media into fixed-length clips with ffmpeg,
transcribe each with Gemini's native audio understanding, write progress to
JobAsset.process_data after every clip (polled via the existing
parse-status endpoint — see plan doc's streaming/async UX decision, pull
instead of push), then feed the merged transcript through the normal
text-parsing pipeline (python_parser + character materialization).

Runs in a background thread (no Celery/task queue in this pass — a thread is
enough for local/single-instance use; swap for a real task queue at
production scale without changing the HTTP contract).
"""

import os
import subprocess
import threading

from django.conf import settings

CHUNK_SECONDS = 60
GEMINI_MODEL = "gemini-2.5-flash"

TRANSCRIBE_PROMPT = (
    "Transcribe this audio clip verbatim. Label each distinct speaker turn as "
    "'SPEAKER_N: <text>' where N increments per distinct voice you can tell apart "
    "(reuse the same N for the same voice within this clip). If you can't distinguish "
    "speakers, use a single SPEAKER_1 for everything. Output only the transcript, "
    "nothing else — no preamble, no notes."
)


def _ffprobe_duration(path: str) -> float:
    result = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            path,
        ],
        capture_output=True, text=True, check=True,
    )
    return float(result.stdout.strip())


def _extract_clip(path: str, start_sec: float, duration_sec: float, out_path: str):
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-i", path,
            "-ss", str(start_sec),
            "-t", str(duration_sec),
            "-ac", "1", "-ar", "16000", "-vn",
            out_path,
        ],
        capture_output=True, check=True,
    )


def _transcribe_clip_gemini(clip_path: str) -> str:
    from google import genai
    from google.genai import types

    api_key = os.environ.get("GEMINI_API_KEY")
    client = genai.Client(api_key=api_key)
    with open(clip_path, "rb") as f:
        audio_bytes = f.read()
    response = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=[TRANSCRIBE_PROMPT, types.Part.from_bytes(data=audio_bytes, mime_type="audio/wav")],
    )
    return (response.text or "").strip()


def _save_progress(asset, process_data):
    asset.process_data = process_data
    asset.save(update_fields=["process_data", "modified"])


def run_transcription_job(job_asset_id: str):
    # Imported here, not at module load, so this file can be imported from
    # core/views.py without a circular-import at app-loading time.
    from core.models import JobAsset
    from core.services import advance_stage, process_parse_result
    from dubbing.services.uploads import local_file_context, save_pasted_text
    from dubbing.services.parser_client import parse_script

    asset = JobAsset.objects.get(pk=job_asset_id)

    with local_file_context(asset.source_media_asset_id) as media_path:
        if not media_path:
            asset.delivery_scripts_status = "E"
            asset.error_log = {"stage": "transcription", "message": "No media file found."}
            asset.process_data = {"phase": "error"}
            asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
            return

        try:
            duration = _ffprobe_duration(media_path)
        except Exception as exc:
            asset.delivery_scripts_status = "E"
            asset.error_log = {"stage": "transcription", "message": f"Could not read media duration: {exc}"}
            asset.process_data = {"phase": "error"}
            asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
            return

        total_clips = max(1, int(duration // CHUNK_SECONDS) + (1 if duration % CHUNK_SECONDS else 0))
        clips = [
            {
                "status": "pending",
                "start_sec": i * CHUNK_SECONDS,
                "end_sec": min((i + 1) * CHUNK_SECONDS, duration),
            }
            for i in range(total_clips)
        ]
        process_data = {"phase": "transcribing", "total": total_clips, "clips": clips}
        _save_progress(asset, process_data)

        tmp_dir = os.path.join(settings.MEDIA_ROOT, "tmp_transcription", str(asset.id))
        os.makedirs(tmp_dir, exist_ok=True)

        transcript_parts = []
        for i, clip in enumerate(clips):
            clip["status"] = "processing"
            _save_progress(asset, process_data)

            clip_path = os.path.join(tmp_dir, f"clip_{i}.wav")
            try:
                _extract_clip(media_path, clip["start_sec"], clip["end_sec"] - clip["start_sec"], clip_path)
                text = _transcribe_clip_gemini(clip_path)
                transcript_parts.append(text)
                clip["status"] = "done"
            except Exception as exc:
                clip["status"] = "error"
                clip["error"] = str(exc)
            finally:
                if os.path.exists(clip_path):
                    os.remove(clip_path)
            _save_progress(asset, process_data)

        try:
            os.rmdir(tmp_dir)
        except OSError:
            pass  # non-empty (a clip failed to clean up) — harmless, not worth failing the job over

    full_transcript = "\n".join(part for part in transcript_parts if part)
    if not full_transcript.strip():
        asset.delivery_scripts_status = "E"
        asset.error_log = {"stage": "transcription", "message": "No speech could be transcribed from this media."}
        asset.process_data = {"phase": "error"}
        asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
        return

    process_data["phase"] = "parsing"
    _save_progress(asset, process_data)

    asset = save_pasted_text(asset, full_transcript)
    advance_stage(asset, "C001", status="initiated", remarks="Transcription complete, AI parse triggered")
    try:
        with local_file_context(asset.source_scripts_asset_id) as script_path:
            result = parse_script(
                file_path=script_path,
                job_asset_id=str(asset.id),
                provider="gemini",
            )
    except Exception as exc:
        asset.delivery_scripts_status = "E"
        asset.error_log = {"stage": "C001", "message": str(exc)}
        asset.process_data = {"phase": "error"}
        asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
        advance_stage(asset, "C001", status="failed", remarks=str(exc))
        return

    process_parse_result(asset, result)


def start_transcription_job(job_asset):
    thread = threading.Thread(target=run_transcription_job, args=(job_asset.id,), daemon=True)
    thread.start()
