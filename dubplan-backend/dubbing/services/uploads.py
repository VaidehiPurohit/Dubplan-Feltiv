"""
Real file upload for scripts and reference media, saved to Azure Blob Storage
using default_storage, matching the extension allowlist the old DubPlan app enforced
client-side.
"""

import os
import uuid
import tempfile
from contextlib import contextmanager

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.files.storage import default_storage
from django.core.files.base import ContentFile

SCRIPT_EXTENSIONS = {".txt", ".pdf", ".srt", ".docx", ".doc", ".rtf", ".xlsx", ".csv", ".zip", ".fdx", ".fountain"}
MEDIA_EXTENSIONS = {".mp4", ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".webm", ".mov"}


def _validate_extension(filename: str, file_type: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    allowed = SCRIPT_EXTENSIONS if file_type == "script" else MEDIA_EXTENSIONS
    if ext not in allowed:
        raise ValidationError(
            f"'{ext}' is not an accepted {file_type} file type. Allowed: {', '.join(sorted(allowed))}"
        )
    return ext


def save_upload(job_asset, uploaded_file, file_type: str):
    """
    file_type is "script" or "media". Writes the file to default_storage (Azure Blob Storage),
    and updates the matching JobAsset fields (source_scripts_* for script, source_media_*
    for media) with the stored filename and a full URL back to it.
    """
    ext = _validate_extension(uploaded_file.name, file_type)
    subdir = "scripts" if file_type == "script" else "media"
    stored_name = f"{uuid.uuid4().hex}{ext}"

    # Save to storage (Azure Blob Storage or FileSystemStorage) with tenant-isolated subfolder
    entity_code = job_asset.entity.code.lower() if (job_asset.entity and job_asset.entity.code) else "default"
    relative_path = f"uploads/{entity_code}/{subdir}/{stored_name}"
    actual_path = default_storage.save(relative_path, uploaded_file)

    import logging
    logger = logging.getLogger(__name__)
    logger.info("[UPLOAD] File saved. path=%s", actual_path)
    print(f"[UPLOAD] File saved. path={actual_path}", flush=True)

    # Resolve URL
    raw_url = default_storage.url(actual_path)
    if raw_url.startswith("http://") or raw_url.startswith("https://"):
        full_url = raw_url
    else:
        full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"

    if file_type == "script":
        job_asset.source_scripts_file = uploaded_file.name
        job_asset.source_scripts_link = full_url
        job_asset.source_scripts_asset_id = actual_path
        job_asset.source_scripts_status = "U"
        job_asset.save(
            update_fields=[
                "source_scripts_file",
                "source_scripts_link",
                "source_scripts_asset_id",
                "source_scripts_status",
                "modified",
            ]
        )
    else:
        # Check if Feltiv integration is active and this is reference media
        # REMOVED: Feltiv project creation and file upload during save_upload are completely removed
        # to strictly follow Feltiv's workflow of initializing transcription before uploading files.

        job_asset.source_media_file = uploaded_file.name
        job_asset.source_media_link = full_url
        job_asset.source_media_asset_id = actual_path
        job_asset.save(
            update_fields=["source_media_file", "source_media_link", "source_media_asset_id", "azure_data", "modified"]
        )
        job_asset.refresh_from_db()
        print("source_media_asset_id =", job_asset.source_media_asset_id, flush=True)
        print("azure_data =", job_asset.azure_data, flush=True)

    return job_asset


@contextmanager
def local_file_context(asset_id: str):
    """
    Given a storage asset_id (e.g. path in Azure Blob Storage or local storage),
    downloads the file content to a local temporary file, yields its path,
    and guarantees its deletion when exiting the context.

    If asset_id is not set, yields None.
    """
    print("--- ENTERING local_file_context ---", flush=True)
    print(f"  storage backend class: {default_storage.__class__}", flush=True)
    print(f"  input path: {asset_id}", flush=True)

    if not asset_id:
        print("  input path is None/empty, yielding None", flush=True)
        yield None
        return

    # Check existence
    print("  calling default_storage.exists()...", flush=True)
    exists_result = default_storage.exists(asset_id)
    print(f"  default_storage.exists() returned: {exists_result}", flush=True)

    _, ext = os.path.splitext(asset_id)
    print(f"  creating NamedTemporaryFile with suffix: {ext}", flush=True)
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp_file:
        tmp_path = tmp_file.name
        print(f"  the temp filename: {tmp_path}", flush=True)
        try:
            print("  calling default_storage.open()...", flush=True)
            print("  attempting download from storage backend...", flush=True)
            with default_storage.open(asset_id, "rb") as src:
                print("  successfully opened default_storage file, starting read loop...", flush=True)
                if hasattr(src, "chunks"):
                    print("  src has chunks, downloading via chunks...", flush=True)
                    chunk_idx = 0
                    for chunk in src.chunks():
                        chunk_idx += 1
                        print(f"    writing chunk {chunk_idx} of size {len(chunk)} bytes", flush=True)
                        tmp_file.write(chunk)
                else:
                    print("  src does not have chunks, downloading via read()...", flush=True)
                    chunk_idx = 0
                    while True:
                        chunk_idx += 1
                        print(f"    reading chunk {chunk_idx}...", flush=True)
                        chunk = src.read(1024 * 1024)  # 1MB chunks
                        print(f"    read chunk {chunk_idx} returned {len(chunk) if chunk else 0} bytes", flush=True)
                        if not chunk:
                            break
                        tmp_file.write(chunk)
            print("  completed reading from default_storage", flush=True)
            print("  flushing temp file...", flush=True)
            tmp_file.flush()
            print("  temp file successfully flushed and closed", flush=True)
        except Exception as exc:
            print(f"  EXCEPTION during storage download/write: {exc}", flush=True)
            import traceback
            traceback.print_exc()
            if os.path.exists(tmp_path):
                try:
                    print(f"  cleaning up temp file: {tmp_path}", flush=True)
                    os.remove(tmp_path)
                except Exception as cleanup_exc:
                    print(f"    error cleaning up temp file: {cleanup_exc}", flush=True)
            raise

    try:
        print(f"  immediately before yield of: {tmp_path}", flush=True)
        yield tmp_path
    finally:
        print("  entering local_file_context finally cleanup block", flush=True)
        if os.path.exists(tmp_path):
            try:
                print(f"  cleaning up temp file in finally: {tmp_path}", flush=True)
                os.remove(tmp_path)
                print("  temp file successfully removed", flush=True)
            except Exception as cleanup_exc:
                print(f"    error cleaning up temp file in finally: {cleanup_exc}", flush=True)


def resolve_local_path(asset_id: str) -> str:
    """
    Deprecated: Use local_file_context context manager instead to safely download
    and clean up the local file after use.
    If forced, downloads to a persistent temporary file and returns its path,
    but this does NOT guarantee cleanup.
    """
    if not asset_id:
        return ""
    _, ext = os.path.splitext(asset_id)
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp_file:
        tmp_path = tmp_file.name
        with default_storage.open(asset_id, "rb") as src:
            if hasattr(src, "chunks"):
                for chunk in src.chunks():
                    tmp_file.write(chunk)
            else:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    tmp_file.write(chunk)
    return tmp_path


def save_pasted_text(job_asset, raw_text: str):
    """
    "Paste Text" flow (no file upload) — python_parser only accepts a file
    path, so pasted text is written to storage using default_storage
    and treated exactly like an uploaded script from that point on.
    """
    stored_name = f"{uuid.uuid4().hex}.txt"
    entity_code = job_asset.entity.code.lower() if (job_asset.entity and job_asset.entity.code) else "default"
    relative_path = f"uploads/{entity_code}/scripts/{stored_name}"

    # Save to storage using ContentFile
    actual_path = default_storage.save(relative_path, ContentFile(raw_text.encode("utf-8")))

    # Resolve URL
    raw_url = default_storage.url(actual_path)
    if raw_url.startswith("http://") or raw_url.startswith("https://"):
        full_url = raw_url
    else:
        full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"

    job_asset.source_scripts_file = "Pasted script.txt"
    job_asset.source_scripts_link = full_url
    job_asset.source_scripts_asset_id = actual_path
    job_asset.source_scripts_status = "U"
    job_asset.save(
        update_fields=[
            "source_scripts_file",
            "source_scripts_link",
            "source_scripts_asset_id",
            "source_scripts_status",
            "modified",
        ]
    )

    from core.services import advance_stage
    advance_stage(job_asset, "U001", status="completed", remarks="Pasted text or transcription materialized")

    return job_asset


def save_json_transcript(job_asset, transcript_json: dict):
    """
    Saves the complete downloaded Feltiv/Google STT JSON transcript to default_storage.
    Allows downstream python_parser to consume the JSON response structure directly.
    """
    import json
    import uuid
    from django.core.files.base import ContentFile
    from django.core.files.storage import default_storage
    from django.conf import settings

    stored_name = f"{uuid.uuid4().hex}.json"
    entity_code = job_asset.entity.code.lower() if (job_asset.entity and job_asset.entity.code) else "default"
    relative_path = f"uploads/{entity_code}/scripts/{stored_name}"

    # Serialize JSON
    serialized_json = json.dumps(transcript_json, indent=2)

    # Save to storage using ContentFile
    actual_path = default_storage.save(relative_path, ContentFile(serialized_json.encode("utf-8")))

    # Resolve URL
    raw_url = default_storage.url(actual_path)
    if raw_url.startswith("http://") or raw_url.startswith("https://"):
        full_url = raw_url
    else:
        full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"

    job_asset.source_scripts_file = "Google Transcript.json"
    job_asset.source_scripts_link = full_url
    job_asset.source_scripts_asset_id = actual_path
    job_asset.source_scripts_status = "U"
    job_asset.save(
        update_fields=[
            "source_scripts_file",
            "source_scripts_link",
            "source_scripts_asset_id",
            "source_scripts_status",
            "modified",
        ]
    )

    from core.services import advance_stage
    advance_stage(job_asset, "U001", status="completed", remarks="Google STT JSON transcript materialized")

    return job_asset
