"""
Real file upload for scripts and reference media, saved to local disk
(MEDIA_ROOT), matching the extension allowlist the old DubPlan app enforced
client-side. Local disk is a deliberate choice for this pass (see plan doc) —
swapping to cloud storage later means changing this module only, not the
upload view's contract or the frontend.
"""

import os
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError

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
    file_type is "script" or "media". Writes the file under
    MEDIA_ROOT/uploads/{script,media}/<uuid>_<original-name>, and updates the
    matching JobAsset fields (source_scripts_* for script, source_media_*
    for media) with the stored filename and a full URL back to it.
    """
    ext = _validate_extension(uploaded_file.name, file_type)
    subdir = "scripts" if file_type == "script" else "media"
    stored_name = f"{uuid.uuid4().hex}{ext}"

    target_dir = os.path.join(settings.MEDIA_ROOT, "uploads", subdir)
    os.makedirs(target_dir, exist_ok=True)
    target_path = os.path.join(target_dir, stored_name)

    with open(target_path, "wb") as dest:
        for chunk in uploaded_file.chunks():
            dest.write(chunk)

    relative_url = f"{settings.MEDIA_URL}uploads/{subdir}/{stored_name}"
    full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{relative_url.lstrip('/')}"
    relative_path = os.path.join("uploads", subdir, stored_name)

    if file_type == "script":
        job_asset.source_scripts_file = uploaded_file.name
        job_asset.source_scripts_link = full_url
        job_asset.source_scripts_asset_id = relative_path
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
        job_asset.source_media_asset_id = relative_path
        job_asset.save(
            update_fields=["source_media_file", "source_media_link", "source_media_asset_id", "modified"]
        )

    return job_asset


def resolve_local_path(asset_id: str) -> str:
    """MEDIA_ROOT-relative asset_id -> absolute filesystem path, for handing
    to python_parser (which needs a real path, not a URL)."""
    return os.path.join(settings.MEDIA_ROOT, asset_id)


def save_pasted_text(job_asset, raw_text: str):
    """
    "Paste Text" flow (no file upload) — python_parser only accepts a file
    path, so pasted text is written to a real .txt file and treated exactly
    like an uploaded script from that point on.
    """
    target_dir = os.path.join(settings.MEDIA_ROOT, "uploads", "scripts")
    os.makedirs(target_dir, exist_ok=True)
    stored_name = f"{uuid.uuid4().hex}.txt"
    target_path = os.path.join(target_dir, stored_name)
    with open(target_path, "w", encoding="utf-8") as dest:
        dest.write(raw_text)

    relative_path = os.path.join("uploads", "scripts", stored_name)
    relative_url = f"{settings.MEDIA_URL}uploads/scripts/{stored_name}"
    full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{relative_url.lstrip('/')}"

    job_asset.source_scripts_file = "Pasted script.txt"
    job_asset.source_scripts_link = full_url
    job_asset.source_scripts_asset_id = relative_path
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
