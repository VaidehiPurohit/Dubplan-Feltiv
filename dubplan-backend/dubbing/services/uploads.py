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
        job_asset.source_media_file = uploaded_file.name
        job_asset.source_media_link = full_url
        job_asset.source_media_asset_id = actual_path
        job_asset.save(
            update_fields=["source_media_file", "source_media_link", "source_media_asset_id", "modified"]
        )

    return job_asset


@contextmanager
def local_file_context(asset_id: str):
    """
    Given a storage asset_id (e.g. path in Azure Blob Storage or local storage),
    downloads the file content to a local temporary file, yields its path,
    and guarantees its deletion when exiting the context.

    If asset_id is not set, yields None.
    """
    if not asset_id:
        yield None
        return

    _, ext = os.path.splitext(asset_id)
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp_file:
        tmp_path = tmp_file.name
        try:
            with default_storage.open(asset_id, "rb") as src:
                if hasattr(src, "chunks"):
                    for chunk in src.chunks():
                        tmp_file.write(chunk)
                else:
                    while True:
                        chunk = src.read(1024 * 1024)  # 1MB chunks
                        if not chunk:
                            break
                        tmp_file.write(chunk)
            tmp_file.flush()
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except Exception:
                    pass
            raise

    try:
        yield tmp_path
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass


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
    return job_asset
