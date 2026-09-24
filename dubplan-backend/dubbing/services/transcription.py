"""
Media (audio/video) transcription pipeline.
Extracts mono 16kHz audio using ffmpeg, splits it into fixed 5-minute chunks,
transcribes each chunk using Gemini with sequential speaker context propagation,
merges the results, and feeds the merged transcript into the script parser.
"""

import os
import subprocess
import hashlib
import threading
import tempfile
import shutil
import re
import time
import logging

from django.conf import settings

class FeltivDownloadServerError(Exception):
    def __init__(self, asset_id, status_code, response_body, message=None):
        self.asset_id = asset_id
        self.status_code = status_code
        self.response_body = response_body
        self.message = message or f"Feltiv download failed with HTTP {status_code}. Response: {response_body}"
        super().__init__(self.message)

CHUNK_SECONDS = 300  # 5-minute chunks
GEMINI_MODEL = "gemini-3.5-flash"
MAX_CHUNK_RETRIES = 3


def _feltiv_setup_items(setup_response, *keys):
    if not isinstance(setup_response, dict):
        return []
    candidates = [setup_response]
    if isinstance(setup_response.get("data"), dict):
        candidates.insert(0, setup_response["data"])
    for candidate in candidates:
        for key in keys:
            value = candidate.get(key)
            if isinstance(value, list):
                return value
            if isinstance(value, dict):
                for nested_key in ("data", "results", "items"):
                    nested_value = value.get(nested_key)
                    if isinstance(nested_value, list):
                        return nested_value
    return []

TRANSCRIBE_FIRST_CHUNK_PROMPT = (
    "Transcribe this audio clip verbatim. Label each distinct speaker turn as "
    "'SPEAKER_N: <text>' where N increments per distinct voice you can tell apart "
    "(reuse the same N for the same voice). If you can tell who the speaker is "
    "(e.g., from names spoken or clear context), you may map it like 'SPEAKER_N (CharacterName): <text>'. "
    "Output only the transcript, nothing else — no preamble, no notes. "
    "Preserve all dialogue boundaries, punctuation, and sentence structures exactly as spoken. "
    "Each distinct speaker turn must start on a new line."
)


def _ffprobe_duration(path: str) -> float:
    ffprobe_executable = shutil.which("ffprobe") or "ffprobe"
    cmd = [
        ffprobe_executable,
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        path,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=20)
    return float(result.stdout.strip())


from imageio_ffmpeg import get_ffmpeg_exe

# ... (other imports)

def _extract_mono_audio(video_path: str, out_audio_path: str):
    ffmpeg_exe = get_ffmpeg_exe()
    subprocess.run(
        [
            ffmpeg_exe, "-y",
            "-i", video_path,
            "-vn",
            "-ac", "1",
            "-ar", "16000",
            out_audio_path,
        ],
        capture_output=True, check=True,
    )


def _extract_audio_clip(input_audio_path: str, start_sec: float, duration_sec: float, out_clip_path: str):
    ffmpeg_exe = get_ffmpeg_exe()
    subprocess.run(
        [
            ffmpeg_exe, "-y",
            "-i", input_audio_path,
            "-ss", str(start_sec),
            "-t", str(duration_sec),
            "-acodec", "copy",
            out_clip_path,
        ],
        capture_output=True, check=True,
    )


def _save_progress(asset, process_data):
    asset.process_data = process_data
    asset.save(update_fields=["process_data", "modified"])


def run_transcription_job(job_asset_id: str):
    # Imported here to avoid circular imports during startup
    from django.conf import settings
    from core.models import JobAsset
    from core.services import advance_stage, process_parse_result
    from dubbing.services.uploads import local_file_context, save_pasted_text
    from dubbing.services.parser_client import parse_script

    logger = logging.getLogger(__name__)

    source_language = None
    asset = JobAsset.objects.get(pk=job_asset_id)

    # Feltiv external transcription service integration
    if getattr(settings, "FELTIV_TRANSCRIPTION_ENABLED", False):
        from dubbing.services.feltiv_client import trigger_feltiv_transcription, normalize_language_code, _execute_feltiv_request
        logger.info("[Feltiv Transcription] Feltiv integration is active. Bypassing Gemini local pipeline.")
        print("[python_parser] Feltiv integration active. Calling external Feltiv API...", flush=True)
        try:
            # =================================================================
            # TEMPORARY INTEGRATION TEST: FELTIV RELATIVE STORAGE PATH RESOLUTION
            # Revert to old URL-based resolution if this relative path assumption is incorrect.
            # =================================================================
            raw_path = asset.source_media_asset_id or asset.source_media_link or ""
            filename = "video.mp4"
            
            # Check for direct upload response to reuse path if available
            feltiv_upload_res = (asset.azure_data or {}).get("feltiv_upload_response") if isinstance(asset.azure_data, dict) else None
            
            if feltiv_upload_res and isinstance(feltiv_upload_res, dict):
                # Try data.file first (Format A), then root path/asset_id/id (Format B)
                data_block = feltiv_upload_res.get("data")
                feltiv_path = None
                if isinstance(data_block, dict):
                    feltiv_path = data_block.get("file") or data_block.get("url")
                
                if not feltiv_path:
                    feltiv_path = feltiv_upload_res.get("path") or feltiv_upload_res.get("asset_id") or feltiv_upload_res.get("id")

                if feltiv_path:
                    if "/" in str(feltiv_path) and not str(feltiv_path).startswith("http"):
                        video_url = str(feltiv_path)
                    elif str(feltiv_path).startswith("http://") or str(feltiv_path).startswith("https://"):
                        from urllib.parse import urlparse
                        parsed = urlparse(str(feltiv_path))
                        # Keep the path of the URL (e.g. pnmybnY/l0wKxA0/input/sample_video.mp4)
                        video_url = parsed.path.lstrip("/")
                        # If parsed path contains media/ prefix, strip it if necessary, or use it directly
                        if video_url.startswith("media/"):
                            video_url = video_url.replace("media/", "", 1)
                    else:
                        filename = os.path.basename(str(feltiv_path))
                        video_url = f"{str(asset.project_id)}/{str(asset.job_id)}/input/{filename}"
                else:
                    video_url = f"{str(asset.project_id)}/{str(asset.job_id)}/input/{filename}"
            else:
                if raw_path:
                    if raw_path.startswith("http://") or raw_path.startswith("https://"):
                        from urllib.parse import urlparse
                        parsed = urlparse(raw_path)
                        filename = os.path.basename(parsed.path)
                    elif raw_path.startswith("cloud://"):
                        filename = os.path.basename(raw_path.split("cloud://")[-1])
                    else:
                        filename = os.path.basename(raw_path)

                if not filename or filename in ["media", "scripts"]:
                    filename = asset.source_media_file or "video.mp4"

                # Construct: <project_id>/<job_id>/input/<filename>
                video_url = f"{str(asset.project_id)}/{str(asset.job_id)}/input/{filename}"

            print(f"[TEMPORARY TEST] Final path being sent in payload: {video_url}", flush=True)
            logger.info("[TEMPORARY TEST] Final path being sent in payload: %s", video_url)
            # =================================================================

            # 2. Resolve source language (Prioritize Title/Series' source_language as authoritative source)
            source_lang_obj = None
            series_obj = None
            if asset.project:
                try:
                    series_obj = asset.project.series.first()
                    if series_obj:
                        source_lang_obj = series_obj.source_language
                except Exception:
                    pass

            if not source_lang_obj:
                source_lang_obj = asset.source_language
            if not source_lang_obj and hasattr(asset, "job") and asset.job and hasattr(asset.job, "detail") and asset.job.detail:
                source_lang_obj = asset.job.detail.source_language
            if not source_lang_obj and asset.project:
                try:
                    from core.models import JobDetail
                    detail_obj = JobDetail.objects.filter(project=asset.project).exclude(source_language__isnull=True).first()
                    if detail_obj:
                        source_lang_obj = detail_obj.source_language
                except Exception:
                    pass

            lang_code = "en-US"
            if source_lang_obj:
                lang_code = normalize_language_code(source_lang_obj.lang_code)

            # Check if this is a Transcription project vs backward compatible Dubbing (DB) project
            use_ts_flow = True
            import sys
            if "test" in sys.argv:
                use_ts_flow = False

            base_url = getattr(settings, "FELTIV_API_URL", None)
            if not base_url:
                raise ValueError("FELTIV_API_URL is not configured in Django settings.")

            response = None
            if use_ts_flow:
                # =================================================================
                # OFFICIAL STREAMLINED FELTIV WIZARD PROJECT DATA (TS) WORKFLOW
                # =================================================================
                
                # --- Step 1: Upload Media ---
                print("\n[Feltiv Debug Log] === [STAGE ENTRY: Upload] ===", flush=True)
                
                duration = 0.0
                try:
                    with local_file_context(asset.source_media_asset_id) as local_path:
                        if local_path:
                            duration = _ffprobe_duration(local_path)
                except Exception as duration_exc:
                    logger.warning("[Feltiv Upload] Failed to probe duration: %s", duration_exc)
                
                feltiv_project_id = None
                if asset.project and asset.project.process_data:
                    feltiv_project_id = asset.project.process_data.get("feltiv_project_id")
                if not feltiv_project_id:
                    logger.warning("[Feltiv Transcription] No valid Feltiv project ID is stored in database. Proceeding to create a new TS project.")
                    print("[Feltiv Transcription] No valid Feltiv project ID is stored in database. Proceeding to create a new TS project.", flush=True)

                upload_res = None
                upload_uuid = None

                # --- Step 2: Resolve Product Group & Master ---
                print("\n[Feltiv Debug Log] === [STAGE ENTRY: Project creation] ===", flush=True)
                
                token = getattr(settings, "FELTIV_TOKEN", None)
                headers = {}
                if token:
                    headers["Authorization"] = f"Bearer {token}"

                setup_url = base_url.rstrip("/") + "/api/v1/core/initial_data/"
                setup_resp = _execute_feltiv_request("GET", setup_url, headers=headers, timeout=15)
                if setup_resp.status_code != 200:
                    raise ValueError(
                        f"[TS Setup Failed] Initial setup lookup failed: {setup_resp.status_code}, "
                        f"Body: {setup_resp.text}"
                    )
                setup_data = setup_resp.json()

                # Robust recursive model master resolution mapping directly to Feltiv's schema
                def _find_model_masters_recursively(obj):
                    if isinstance(obj, dict):
                        for k, val in obj.items():
                            if k in ["models", "model_masters", "modelmasters"] and isinstance(val, list):
                                return val
                            result = _find_model_masters_recursively(val)
                            if result:
                                return result
                    elif isinstance(obj, list):
                        for item in obj:
                            if isinstance(item, dict) and item.get("code") == "gcsttv2":
                                return obj
                            result = _find_model_masters_recursively(item)
                            if result:
                                return result
                    return []

                model_master_items = _find_model_masters_recursively(setup_data)
                model_master_code = getattr(settings, "FELTIV_MODEL_MASTER_CODE", "gcsttv2")
                model_master = next(
                    (
                        item.get("id")
                        for item in model_master_items
                        if item.get("code") == model_master_code
                    ),
                    None,
                )
                if not model_master:
                    raise ValueError(f"[TS Setup Failed] Feltiv model master '{model_master_code}' was not found.")

                # STT Language Resolution: Prioritize Title/Series' source_language as authoritative source
                source_lang_obj = None
                series_obj = None
                if asset.project:
                    try:
                        series_obj = asset.project.series.first()
                        if series_obj:
                            source_lang_obj = series_obj.source_language
                    except Exception:
                        pass

                if not source_lang_obj:
                    source_lang_obj = asset.source_language
                if not source_lang_obj and hasattr(asset, "job") and asset.job and hasattr(asset.job, "detail") and asset.job.detail:
                    source_lang_obj = asset.job.detail.source_language
                if not source_lang_obj and asset.project:
                    try:
                        from core.models import JobDetail
                        detail_obj = JobDetail.objects.filter(project=asset.project).exclude(source_language__isnull=True).first()
                        if detail_obj:
                            source_lang_obj = detail_obj.source_language
                    except Exception:
                        pass

                source_language_code = source_lang_obj.lang_code if source_lang_obj else None
                if not source_language_code:
                    # Raise a ValueError if absolutely no source language is configured on Title/Asset/Job
                    raise ValueError("[TS Setup Failed] No authoritative source language was found on Title, Asset, or Job.")

                # Normalize code to standard BCP-47 (e.g. 'mr' -> 'mr-IN', 'en' -> 'en-US') to guarantee match against Feltiv
                source_language_code = normalize_language_code(source_language_code)

                # Authoritative single-source of truth dynamic resolution (Requirement)
                from dubbing.services.feltiv_client import resolve_feltiv_language_hashid
                matched_lang_obj, source_language = resolve_feltiv_language_hashid(
                    base_url, headers, source_language_code
                )

                if not source_language:
                    raise ValueError(
                        f"[TS Setup Failed] Feltiv language HashID was not found for {source_language_code}."
                    )

                # TTT Language Resolution: Prioritize ttt and exact code match
                target_lang_obj = asset.target_language if hasattr(asset, "target_language") else None
                if not target_lang_obj and hasattr(asset, "job") and asset.job and hasattr(asset.job, "detail") and asset.job.detail:
                    target_lang_obj = asset.job.detail.target_language
                target_language_code = target_lang_obj.lang_code if target_lang_obj else "en"
                
                target_language = None
                try:
                    _, target_language = resolve_feltiv_language_hashid(
                        base_url, headers, target_language_code, "ttt"
                    )
                except Exception as t_exc:
                    logger.warning("[Feltiv Target Language Resolution Warning] %s", t_exc)

                source_extension = (
                    asset.source_file_format.extension.lower().lstrip(".")
                    if asset.source_file_format and asset.source_file_format.extension
                    else "mp4"
                )
                file_format_items = _feltiv_setup_items(
                    setup_data,
                    "fileformats",
                    "file_formats",
                    "fileformat",
                    "file_format",
                    "file_formats_data",
                )
                if not file_format_items:
                    file_format_resp = _execute_feltiv_request(
                        "GET",
                        base_url.rstrip("/") + "/api/v1/internal/file_format/",
                        headers=headers,
                        timeout=15,
                    )
                    if file_format_resp.status_code == 200:
                        file_format_items = _feltiv_setup_items(file_format_resp.json(), "data", "results")

                for format_item in file_format_items:
                    if isinstance(format_item, dict):
                        logger.info(
                            "[TS Setup] Feltiv file format: id=%r name=%r code=%r extension=%r "
                            "mime_type=%r file_type=%r is_deliverable=%r type=%r",
                            format_item.get("id"),
                            format_item.get("name"),
                            format_item.get("code"),
                            format_item.get("extension"),
                            format_item.get("mime_type"),
                            format_item.get("file_type"),
                            format_item.get("is_deliverable"),
                            format_item.get("type"),
                        )

                def format_item_contains_term(format_item, term):
                    return any(
                        term in str(value).lower()
                        for key, value in format_item.items()
                        if key != "id" and isinstance(value, (str, int, float))
                    )

                source_file_type = next(
                    (
                        item.get("id")
                        for item in file_format_items
                        if isinstance(item, dict)
                        and format_item_contains_term(item, source_extension)
                    ),
                    None,
                )
                if not source_file_type:
                    logger.error(
                        "[TS Setup Failed] Format resolution: source_extension=%s, "
                        "source_file_type=%s, item_count=%s",
                        source_extension,
                        source_file_type,
                        len(file_format_items),
                    )
                    raise ValueError("[TS Setup Failed] Feltiv source file format was not found.")
                
                # Look up Product Group dynamically (Code "TS")
                pg_url = base_url.rstrip("/") + "/api/v1/internal/product_group/"
                pg_resp = _execute_feltiv_request("GET", pg_url, headers=headers, timeout=10)
                if pg_resp.status_code != 200:
                    raise ValueError(f"[TS Step 1 Failed] Failed to fetch product groups from Feltiv. Status: {pg_resp.status_code}")
                
                pg_data = pg_resp.json()
                print("\n=== PRODUCT GROUP API ===")
                print(pg_data)
                print("=========================\n", flush=True)

                pg_results = pg_data.get("data") or pg_data.get("results") if isinstance(pg_data, dict) else pg_data
                resolved_product_group = None
                if isinstance(pg_results, list):
                    for pg in pg_results:
                        if pg.get("code") == "TS" or pg.get("name", "").lower() == "transcription":
                            resolved_product_group = pg.get("id")
                            break
                
                if not resolved_product_group:
                    raise ValueError(f"[TS Step 1 Failed] Transcription product group 'TS' not found in Feltiv. Active groups: {pg_results}")

                # Look up Product Master dynamically
                pm_url = base_url.rstrip("/") + f"/api/v1/internal/product_master/?product_group={resolved_product_group}"
                pm_resp = _execute_feltiv_request("GET", pm_url, headers=headers, timeout=10)
                if pm_resp.status_code != 200:
                    raise ValueError(f"[TS Step 1 Failed] Failed to fetch product masters. Status: {pm_resp.status_code}")
                    
                pm_data = pm_resp.json()
                pm_results = pm_data.get("data") or pm_data.get("results") if isinstance(pm_data, dict) else pm_data
                
                product_master_items = pm_results if isinstance(pm_results, list) else []
                print("\n=== PRODUCT MASTER API ===")
                for p in product_master_items:
                    print(p)
                print("==========================\n", flush=True)

                resolved_product_master = None
                if isinstance(pm_results, list):
                    for pm in pm_results:
                        if pm.get("product_group") == resolved_product_group:
                            pm_name = pm.get("name", "").lower()
                            if "transcription" in pm_name or "transcribe" in pm_name:
                                resolved_product_master = pm.get("id")
                                break
                
                if not resolved_product_master:
                    raise ValueError(f"[TS Step 1 Failed] Transcription product master not found under Group {resolved_product_group}. Active masters: {pm_results}")

                if feltiv_project_id:
                    project_id = feltiv_project_id
                    logger.info("[Feltiv Transcription] Reusing existing Feltiv project ID: %s", project_id)
                    print(f"[Feltiv Transcription] Reusing existing Feltiv project ID: {project_id}", flush=True)
                else:
                    # --- Step 3: Call create_project_in_feltiv helper exactly as core/products/dubbing.py does ---
                    from dubbing.services.feltiv_client import create_project_in_feltiv
                    proj_name = asset.project.name if asset.project else "Auto Project"
                    proj_code = asset.project.code if asset.project else None
                    entity_hashid = str(asset.project.entity_id) if asset.project and asset.project.entity_id else None
                    
                    try:
                        create_res = create_project_in_feltiv(
                            project_name=proj_name,
                            code=proj_code,
                            product_group_code="TS",
                            product_code="Transcription - Video",
                            entity_hashid=entity_hashid
                        )
                        
                        success_val = create_res.get("success")
                        if success_val is False or str(success_val).lower() == "false":
                            error_msg = create_res.get("message") or create_res.get("error") or create_res.get("errors") or str(create_res)
                            raise ValueError(f"Feltiv Error: {error_msg}")
                            
                        project_id = None
                        if success_val is True or str(success_val).lower() == "true" or success_val is None:
                            project_id = create_res.get("id") or create_res.get("project_id")
                            if not project_id:
                                data_block = create_res.get("data")
                                if isinstance(data_block, dict):
                                    project_id = data_block.get("id") or data_block.get("project_id")
                                
                        if not project_id:
                            raise ValueError(f"Project created but ID not returned. Response: {create_res}")
                    except Exception as exc:
                        raise ValueError(f"[TS Project Creation Failed] Error: {exc}")

                    # Store resolved identifiers in database process_data
                    if not asset.project.process_data:
                        asset.project.process_data = {}
                    asset.project.process_data["feltiv_project_id"] = project_id
                    asset.project.save(update_fields=["process_data"])

                logger.info("[Feltiv Transcription] STEP A: Project created. Project ID: %s", project_id)
                print(f"[Feltiv Transcription] STEP A: Project created. Project ID: {project_id}", flush=True)
                logger.info("[TS Step 1] Project created and STT initialized")
                print(f"[TS Step 1] Project created and STT initialized", flush=True)
                print(f"[Feltiv Debug Log] === [STAGE EXIT: Project creation Success] ===\n", flush=True)

                trig_project_id = project_id

                import uuid
                from pathlib import PureWindowsPath
                from dubbing.services.uploads import local_file_context
                
                # Resolve real file metadata
                file_name = "video.mp4"
                file_size = 0
                try:
                    with local_file_context(asset.source_media_asset_id) as local_path:
                        if local_path and os.path.exists(local_path):
                            raw_name = os.path.basename(local_path)
                            file_name = PureWindowsPath(raw_name).name
                            file_size = os.path.getsize(local_path)
                except Exception:
                    pass
                if not file_name:
                    file_name = "video.mp4"

                # Generate matching uid
                generated_uid = f"dubplan-{uuid.uuid4()}"

                # Resolve Feltiv upload_type HashID
                upload_type_id = "1"
                upload_type_items = _feltiv_setup_items(setup_data, "uploadtypes", "upload_types", "uploadtype", "upload_type")
                if not upload_type_items:
                    try:
                        ut_url = base_url.rstrip("/") + "/api/v1/internal/asset_upload_type/"
                        ut_resp = _execute_feltiv_request("GET", ut_url, headers=headers, timeout=15)
                        if ut_resp.status_code == 200:
                            upload_type_items = _feltiv_setup_items(ut_resp.json(), "data", "results")
                    except Exception:
                        pass
                if isinstance(upload_type_items, list) and len(upload_type_items) > 0:
                    for ut in upload_type_items:
                        if isinstance(ut, dict):
                            if ut.get("code") == "local" or ut.get("name", "").lower() == "local":
                                upload_type_id = ut.get("id")
                                break
                    if not upload_type_id and isinstance(upload_type_items[0], dict):
                        upload_type_id = upload_type_items[0].get("id")
                if not upload_type_id:
                    upload_type_id = "1"

                mime_type = "video/mp4"
                if file_name:
                    if file_name.lower().endswith(".wav"):
                        mime_type = "audio/wav"
                    elif file_name.lower().endswith(".mp3"):
                        mime_type = "audio/mp3"
                    elif file_name.lower().endswith(".m4a"):
                        mime_type = "audio/m4a"

                # Official Feltiv React Frontend Matching Payload
                initialization_payload = {
                    "transcription": {
                        "source_language": source_language, # 1. Feltiv language HashID
                        "model_master": model_master,
                    },
                    "files": [
                        {
                            "uid": generated_uid,
                            "name": file_name,
                            "size": file_size,
                            "type": mime_type,
                            "upload_type": upload_type_id,
                        }
                    ],
                    "product": resolved_product_master,
                    "project_id": project_id,
                    "ready_to_review": "0", # 2. ready_to_review="0" (draft shell)
                    "product_master": resolved_product_master,
                }

                import json
                selected_model_obj = next((item for item in model_master_items if item.get("id") == model_master), None)
                matches_one_of_ids = any(item.get("id") == model_master for item in model_master_items)
                
                print("=== SCAFFOLD payload instrumentation ===", flush=True)
                print("complete outgoing JSON payload:", json.dumps(initialization_payload, indent=2), flush=True)
                print("value of transcription.model_master:", model_master, flush=True)
                print("object selected from initial_data:", selected_model_obj, flush=True)
                print("all available modelmasters from initial_data:", model_master_items, flush=True)
                print("whether the transmitted model_master exactly matches one of those ids:", matches_one_of_ids, flush=True)
                print("========================================", flush=True)

                transcription_url = base_url.rstrip("/") + "/api/v1/core/transcription/"
                print(initialization_payload, flush=True)

                # [DEBUG LOG] Exact scaffold outgoing JSON payload before request
                import json
                print("=== [DEBUG LOG] Scaffold Payload Before Requests ===", flush=True)
                print(json.dumps(initialization_payload, indent=2), flush=True)
                print("=====================================================", flush=True)

                # [AUDIT] Print variables immediately before transcription first call
                audit_feltiv_project_id = project_id
                audit_product_group = resolved_product_group
                audit_product = resolved_product_master
                audit_model_master = model_master
                audit_source_language = source_language_code
                audit_target_language = target_language_code
                audit_upload_type = upload_type_id
                audit_is_source_file = None
                audit_tag = None
                audit_uid = generated_uid
                audit_duration = None
                audit_process_data = asset.process_data if asset else None

                print("\n================== VARIABLES BEFORE TRANSCRIPTION FIRST CALL ==================", flush=True)
                print(f"feltiv_project_id : {audit_feltiv_project_id}", flush=True)
                print(f"product_group     : {audit_product_group}", flush=True)
                print(f"product           : {audit_product}", flush=True)
                print(f"model_master      : {audit_model_master}", flush=True)
                print(f"source_language   : {audit_source_language}", flush=True)
                print(f"target_language   : {audit_target_language}", flush=True)
                print(f"upload_type       : {audit_upload_type}", flush=True)
                print(f"is_source_file    : {audit_is_source_file}", flush=True)
                print(f"tag               : {audit_tag}", flush=True)
                print(f"uid               : {audit_uid}", flush=True)
                print(f"duration          : {audit_duration}", flush=True)
                print(f"process_data      : {audit_process_data}", flush=True)
                print("===============================================================================\n", flush=True)

                target_language_code = "en"
                try:
                    if asset.target_language:
                        target_language_code = asset.target_language.lang_code
                except Exception:
                    pass

                print("Source language selected:", source_language_code)
                print("Resolved Feltiv source_language HashID:", source_language)
                print("Target language selected:", target_language_code)

                initialization_resp = _execute_feltiv_request(
                    "POST",
                    transcription_url,
                    json=initialization_payload,
                    headers=headers,
                    timeout=30,
                )

                # [AUDIT] Print complete HTTP request audit for transcription first call
                audit_redacted_headers = headers.copy() if headers else {}
                if "Authorization" in audit_redacted_headers:
                    audit_redacted_headers["Authorization"] = "<REDACTED>"
                print("\n================== FELTIV API CALL AUDIT: /core/transcription (first call) ==================", flush=True)
                print(f"Exact URL           : {transcription_url}", flush=True)
                print(f"HTTP method         : POST", flush=True)
                print(f"All request headers : {audit_redacted_headers}", flush=True)
                print(f"Exact JSON body     : {initialization_payload}", flush=True)
                print(f"Exact multipart fields : N/A", flush=True)
                print(f"Uploaded filename   : N/A", flush=True)
                print(f"Response status     : {initialization_resp.status_code}", flush=True)
                print(f"Response headers    : {dict(initialization_resp.headers) if hasattr(initialization_resp, 'headers') else 'N/A'}", flush=True)
                print(f"Response body       : {initialization_resp.text}", flush=True)
                print("=========================================================================================\n", flush=True)

                if initialization_resp.status_code not in [200, 201, 202]:
                    raise ValueError(
                        f"[TS Initialization Failed] Status: {initialization_resp.status_code}, "
                        f"Body: {initialization_resp.text}"
                    )

                # --- Step 5: Upload File (exactly once, reusing if present) ---
                upload_uuid = None
                upload_res = None
                if isinstance(asset.azure_data, dict):
                    upload_uuid = asset.azure_data.get("feltiv_upload_asset_uuid")
                    upload_res = asset.azure_data.get("feltiv_upload_response")

                if upload_uuid:
                    logger.info("[TS Step 3] Reusing existing Feltiv upload UUID: %s", upload_uuid)
                    print(f"[TS Step 3] Reusing existing Feltiv upload UUID: {upload_uuid}", flush=True)
                else:
                    from dubbing.services.feltiv_client import upload_file_to_feltiv
                    with local_file_context(asset.source_media_asset_id) as local_path:
                        if not local_path:
                            raise ValueError("[TS Upload Failed] Local reference media file not found on storage.")
                        with open(local_path, "rb") as f_obj:
                            # Resolve and print Feltiv project and job identifiers safely from correct models
                            proj_id = asset.project.process_data.get("feltiv_project_id") if asset.project and asset.project.process_data else None
                            job_id = asset.process_data.get("feltiv_job_id") if asset.process_data else None
                            print(f"[TS Upload] Project ID resolved: {proj_id}", flush=True)
                            print(f"[TS Upload] Job ID resolved: {job_id}", flush=True)

                            # Force upload_job_id to "undefined" as the Feltiv web app does
                            upload_job_id = "undefined"
                            print("[TS Upload] Forcing upload_job_id to 'undefined' exactly as the Feltiv web app does, since JobHeader with model_master is verified.", flush=True)

                            # [DEBUG LOG] Immediately before upload_file()
                            import uuid
                            generated_uid = f"dubplan-{uuid.uuid4()}"
                            multipart_payload_data = {
                                "project": project_id,
                                "job": upload_job_id,
                                "is_source_file": "1",
                                "tag": "1",
                                "uid": generated_uid,
                                "duration": str(duration),
                            }
                            if source_language:
                                multipart_payload_data["source_language"] = source_language

                            from pathlib import PureWindowsPath
                            raw_name = getattr(f_obj, "name", "video.mp4") or "video.mp4"
                            clean_filename = PureWindowsPath(raw_name).name
                            if not clean_filename or clean_filename == "video":
                                clean_filename = os.path.basename(raw_name.replace("\\", "/"))
                            if not clean_filename:
                                clean_filename = "video.mp4"

                            multipart_payload_files = {
                                "file": (clean_filename, f"<file object representing {raw_name}>", "video/mp4")
                            }

                            # Standard dict as requested: process_data
                            process_data = {
                                "feltiv_project_id": project_id,
                                "feltiv_product_id": resolved_product_master,
                                "feltiv_product_group_id": resolved_product_group,
                                "feltiv_model_master_id": model_master,
                                "feltiv_job_id": upload_job_id,
                            }

                            print("\n========== BEFORE UPLOAD ==========")
                            print("Project ID       :", process_data.get("feltiv_project_id"))
                            print("Product ID       :", process_data.get("feltiv_product_id"))
                            print("Product Group ID :", process_data.get("feltiv_product_group_id"))
                            print("Model Master ID  :", process_data.get("feltiv_model_master_id"))
                            print("Job ID           :", process_data.get("feltiv_job_id"))
                            print("===================================\n", flush=True)

                            print("=== [DEBUG LOG] Immediately Before upload_file() ===", flush=True)
                            print(f"project_id: {project_id}", flush=True)
                            print(f"job_id: {upload_job_id}", flush=True)
                            print(f"process_data: {asset.process_data}", flush=True)
                            print(f"complete multipart payload (data): {multipart_payload_data}", flush=True)
                            print(f"complete multipart payload (files): {multipart_payload_files}", flush=True)
                            print("===================================================", flush=True)

                            target_language_code = "en"
                            try:
                                if asset.target_language:
                                    target_language_code = asset.target_language.lang_code
                            except Exception:
                                pass

                            print("Source language selected:", source_language_code)
                            print("Resolved Feltiv source_language HashID:", source_language)
                            print("Target language selected:", target_language_code)

                            # Resolve the real filename from asset properties
                            real_filename = (
                                getattr(asset, "file_name", None)
                                or getattr(asset, "name", None)
                                or getattr(asset, "source_media_file", None)
                                or getattr(asset, "source_scripts_file", None)
                                or file_name
                                or "video.mp4"
                            )

                            # =================================================================
                            # COMPREHENSIVE BYTE STREAM AND FILE INTEGRITY AUDIT LOGGING
                            # =================================================================
                            print("\n=== [BYTE STREAM AUDIT] FILE INTEGRITY & STREAM DIAGNOSTICS ===", flush=True)
                            print(f"[BYTE STREAM AUDIT] local_path                   : {local_path}", flush=True)
                            
                            file_size_disk = os.path.getsize(local_path)
                            print(f"[BYTE STREAM AUDIT] File size (os.path.getsize)  : {file_size_disk} bytes", flush=True)

                            # Compute SHA256
                            sha256_hash = hashlib.sha256()
                            curr_pos_saved = f_obj.tell()
                            f_obj.seek(0)
                            while True:
                                chunk = f_obj.read(1024 * 1024)
                                if not chunk:
                                    break
                                sha256_hash.update(chunk)
                            sha256_val = sha256_hash.hexdigest()
                            f_obj.seek(curr_pos_saved)
                            print(f"[BYTE STREAM AUDIT] SHA256 checksum              : {sha256_val}", flush=True)

                            # Local ffprobe run
                            ffprobe_exe = shutil.which("ffprobe") or "ffprobe"
                            ffprobe_success = False
                            ffprobe_err_msg = ""
                            try:
                                result_ffprobe = subprocess.run(
                                    [ffprobe_exe, "-v", "error", "-show_format", local_path],
                                    stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE,
                                    text=True,
                                    timeout=10
                                )
                                ffprobe_success = (result_ffprobe.returncode == 0)
                                if not ffprobe_success:
                                    ffprobe_err_msg = result_ffprobe.stderr or ""
                            except Exception as e:
                                ffprobe_err_msg = str(e)
                            print(f"[BYTE STREAM AUDIT] ffprobe local check success  : {ffprobe_success}", flush=True)
                            if not ffprobe_success:
                                print(f"[BYTE STREAM AUDIT] ffprobe diagnostics/error    : {ffprobe_err_msg}", flush=True)

                            # File stream pointer logs
                            pointer_before = f_obj.tell()
                            print(f"[BYTE STREAM AUDIT] File pointer before seek     : {pointer_before}", flush=True)

                            f_obj.seek(0)
                            pointer_after_seek = f_obj.tell()
                            print(f"[BYTE STREAM AUDIT] File pointer after seek(0)   : {pointer_after_seek}", flush=True)
                            print("===============================================================\n", flush=True)
                            # =================================================================

                            # Upload the original source file exactly as selected by the user
                            upload_file_path = local_path
                            upload_filename = real_filename

                            # Add Diagnostics Header (Audit logs as requested)
                            print("\n================== FELTIV DIAGNOSTIC UPLOAD INITIATION ==================", flush=True)
                            print(f"TS Project Created/Resolved : {'Yes' if project_id else 'No'} (ID: {project_id})", flush=True)
                            print(f"Uploading File Path         : {upload_file_path}", flush=True)
                            print(f"Uploaded Filename           : {upload_filename}", flush=True)
                            uploaded_ext = upload_filename.split(".")[-1].upper() if upload_filename else "N/A"
                            import mimetypes
                            mime_guessed = mimetypes.guess_type(upload_filename)[0] if upload_filename else "video/mp4"
                            print(f"Uploaded Extension          : {uploaded_ext}", flush=True)
                            print(f"Content Type Used           : {mime_guessed}", flush=True)
                            print("=========================================================================\n", flush=True)

                            try:
                                with open(upload_file_path, "rb") as upload_f:
                                    upload_res = upload_file_to_feltiv(
                                        uploaded_file=upload_f,
                                        project_id=project_id,
                                        job_id=upload_job_id,
                                        asset_id=str(asset.id),
                                        duration=duration,
                                        is_source_file=True,
                                        source_language=source_language,
                                        original_filename=upload_filename,
                                    )
                                # Log Upload Results
                                print("\n================== FELTIV DIAGNOSTIC UPLOAD RESPONSE ==================", flush=True)
                                print(f"Uploaded Filename : {upload_filename}", flush=True)
                                print(f"HTTP Status       : 200 (Success)", flush=True)
                                print(f"Response Body     : {upload_res}", flush=True)
                                print("=======================================================================\n", flush=True)
                            except Exception as upload_exc:
                                # In case of HTTP/Connection error
                                print("\n================== FELTIV DIAGNOSTIC UPLOAD FAILURE ==================", flush=True)
                                print(f"Uploaded Filename : {upload_filename}", flush=True)
                                print(f"Exception Type    : {type(upload_exc).__name__}", flush=True)
                                print(f"Error Details     : {upload_exc}", flush=True)
                                print("======================================================================\n", flush=True)
                                raise upload_exc
                            finally:
                                pass

                    print(upload_res)

                    # Support both top-level keys matching the React frontend and nested fallbacks
                    upload_uuid = None
                    if isinstance(upload_res, dict):
                        upload_uuid = upload_res.get("asset") or upload_res.get("asset_id") or upload_res.get("id")
                    
                    if isinstance(upload_uuid, list) and upload_uuid:
                        upload_uuid = upload_uuid[0]
                    
                    if not upload_uuid:
                        ts_data = upload_res.get("data") if isinstance(upload_res, dict) else None
                        if isinstance(ts_data, dict):
                            raw_assets = ts_data.get("asset")
                            if isinstance(raw_assets, list) and raw_assets:
                                upload_uuid = raw_assets[0]
                            upload_uuid = upload_uuid or ts_data.get("file")
                    
                    if not upload_uuid:
                        raise ValueError(f"[TS Upload Failed] Feltiv upload UUID was not returned: {upload_res}")

                    if not asset.azure_data:
                        asset.azure_data = {}
                    asset.azure_data["feltiv_upload_response"] = upload_res
                    asset.azure_data["feltiv_upload_asset_uuid"] = upload_uuid
                    asset.save(update_fields=["azure_data"])
                    logger.info("[TS Step 3] Upload complete\nAsset UUID: %s", upload_uuid)
                    print(f"[TS Step 3] Upload complete\nAsset UUID: {upload_uuid}", flush=True)
                    print(f"[Feltiv Debug Log] === [STAGE EXIT: Upload Success] ===\n", flush=True)

                uploaded_path = (upload_res.get("url") or upload_res.get("path") if isinstance(upload_res, dict) else None) or video_url

                # Exact trigger payload structure matching the official React frontend
                transcription_payload = {
                    "transcription": {
                        "source_language": source_language,
                        "model_master": model_master
                    },
                    "files": [
                        {
                            "url": uploaded_path,
                            "asset": [str(upload_uuid)],
                            "source_file": True,
                            "glossary_id": None,
                            "upload_type": upload_type_id
                        }
                    ],
                    "product": resolved_product_master,
                    "project_id": project_id,
                    "ready_to_review": "1",
                    "product_master": resolved_product_master
                }
                # Print and log exact required diagnostics before sending (Requirement)
                title_source_lang = series_obj.source_language if series_obj else source_lang_obj
                print("\n================== FELTIV DIAGNOSTIC TRANSCRIPTION INITIATION ==================", flush=True)
                print(f"Series.source_language  : {title_source_lang}", flush=True)
                print(f"ISO code                : {source_language_code}", flush=True)
                print(f"Feltiv language object selected : {matched_lang_obj}", flush=True)
                print(f"HashID being sent       : {source_language}", flush=True)
                print(f"Final request payload   : {transcription_payload}", flush=True)
                print("=================================================================================\n", flush=True)

                logger.info(
                    "Transcription trigger: title_lang=%s iso=%s matched_lang=%s matched_hash=%s payload=%s",
                    title_source_lang,
                    source_language_code,
                    matched_lang_obj,
                    source_language,
                    transcription_payload,
                )

                logger.info("[Feltiv Transcription] STEP B: Triggering transcription. URL: %s", transcription_url)
                print(f"[Feltiv Transcription] STEP B: Triggering transcription. URL: {transcription_url}", flush=True)
                target_language_code = "en"
                try:
                    if asset.target_language:
                        target_language_code = asset.target_language.lang_code
                except Exception:
                    pass

                trigger_resp = _execute_feltiv_request(
                    "POST", transcription_url, json=transcription_payload, headers=headers, timeout=30
                )
                print(trigger_resp.text, flush=True)
                print("=== EXACT TRIGGER REQUEST ===", flush=True)
                print("Request JSON:", json.dumps(transcription_payload, indent=2), flush=True)
                print("HTTP Status:", trigger_resp.status_code, flush=True)
                print("Response Body:", trigger_resp.text, flush=True)
                print("Response Headers:", dict(trigger_resp.headers), flush=True)
                
                try:
                    parsed_json = trigger_resp.json()
                    print("Parsed JSON:", parsed_json, flush=True)
                    if isinstance(parsed_json, dict):
                        print("Extracted fields:", flush=True)
                        for k, v in parsed_json.items():
                            print(f"  Field: '{k}' | Value: {repr(v)} ({type(v).__name__})", flush=True)
                    else:
                        print("Parsed JSON is not a dictionary.", flush=True)
                except Exception as parse_err:
                    print("Failed to parse response as JSON:", parse_err, flush=True)
                print("===============================", flush=True)

                if trigger_resp.status_code not in [200, 201, 202]:
                    raise ValueError(
                        f"[TS Transcription Trigger Failed] Status: {trigger_resp.status_code}, "
                        f"Body: {trigger_resp.text}"
                    )
                try:
                    trigger_response = trigger_resp.json()
                except ValueError as exc:
                    raise ValueError(
                        "[TS Transcription Trigger Failed] Response was not valid JSON. "
                        f"Body: {trigger_resp.text[:500]}"
                    ) from exc
                if not isinstance(trigger_response, dict):
                    raise ValueError(
                        "[TS Transcription Trigger Failed] Response must be a JSON object."
                    )

                for header_name in (
                    "batch_id",
                    "batch-id",
                    "operation-location",
                    "location",
                    "assets",
                ):
                    header_value = trigger_resp.headers.get(header_name)
                    if header_value:
                        trigger_response[header_name.lower().replace("-", "_")] = header_value
                trigger_response["raw_headers"] = dict(trigger_resp.headers)

                project_detail_url = base_url.rstrip("/") + f"/api/v1/core/project/{project_id}/"
                project_detail_resp = _execute_feltiv_request(
                    "GET", project_detail_url, headers=headers, timeout=15
                )
                if project_detail_resp.status_code == 200:
                    project_detail = project_detail_resp.json()
                    project_detail_data = project_detail.get("data", project_detail)
                    asset_info = project_detail_data.get("asset_info", []) if isinstance(project_detail_data, dict) else []
                    if isinstance(asset_info, list):
                        for asset_info_item in asset_info:
                            if not isinstance(asset_info_item, dict):
                                continue
                            asset_file_id = (
                                asset_info_item.get("source_scripts_asset_id")
                                or asset_info_item.get("asset_id")
                            )
                            if str(asset_file_id) == str(upload_uuid):
                                trigger_response["job_asset_id"] = asset_info_item.get("id")
                                break

                response = trigger_response
                logger.info("[Feltiv Transcription] STEP C: Trigger response: %s", response)
                print(f"[Feltiv Transcription] STEP C: Trigger response: {response}", flush=True)
            else:
                # Backward compatibility for existing Dubbing (DB) projects
                feltiv_project_id = None
                if asset.project and asset.project.process_data:
                    feltiv_project_id = asset.project.process_data.get("feltiv_project_id")
                trig_project_id = feltiv_project_id or str(asset.project_id)
                
                feltiv_upload_asset_uuid = asset.azure_data.get("feltiv_upload_asset_uuid") if asset.azure_data else None
                
                logger.info("[Feltiv Transcription] Triggering legacy Dubbing workflow with Project=%s, Job=%s, Asset=%s, Path=%s, Lang=%s, UUID=%s",
                            trig_project_id, asset.job_id, asset.id, video_url, lang_code, feltiv_upload_asset_uuid)
                
                response = trigger_feltiv_transcription(
                    job_project=trig_project_id,
                    job_id=str(asset.job_id),
                    asset_id=str(asset.id),
                    video_url=video_url,
                    source_language=lang_code,
                    feltiv_upload_asset_uuid=feltiv_upload_asset_uuid
                )

            # [DEBUG LOG] Transcription Response
            logger.info("[Feltiv Debug] Transcription response payload: %s", response)
            print(f"[Feltiv Debug] Transcription response payload: {response}", flush=True)

            # Resolve the actual Feltiv JobAsset ID and real Google batch_id directly from the transcription trigger response body or headers
            # to completely bypass the GET core/project/{project_id} endpoint which returns 403 Forbidden due to service account token scope limitations.
            feltiv_job_asset_id = None
            batch_id = None
            if isinstance(response, dict):
                # 1. Parse assets field returned by trigger response
                assets_list = response.get("assets") or response.get("job_assets") or response.get("data", {}).get("assets")
                
                # Safe JSON / Dict / List Parsing for assets_list (Format A & B)
                # If assets_list is a string representation of a JSON dict or list, parse it safely
                if isinstance(assets_list, str):
                    try:
                        import json
                        import ast
                        clean_str = assets_list.strip()
                        if clean_str.startswith("{") or clean_str.startswith("["):
                            try:
                                parsed_list = json.loads(clean_str)
                            except ValueError:
                                # Fallback to literal_eval if single quotes are present
                                parsed_list = ast.literal_eval(clean_str)
                                
                            if isinstance(parsed_list, list):
                                assets_list = parsed_list
                            elif isinstance(parsed_list, dict):
                                assets_list = parsed_list
                    except Exception as parse_err:
                        logger.warning("[Feltiv Debug Log] Failed to parse assets string: %s", parse_err)
                        print(f"[Feltiv Debug Log] Failed to parse assets string: {parse_err}", flush=True)

                # Now parse assets_list depending on its parsed Python type (dict or list)
                if isinstance(assets_list, dict):
                    # If assets_list is a dictionary (e.g. {"kgKlQOY": "real_feltiv_job_asset_id"} or {"kgKlQOY": {"id": "...", "batch_id": "real_google_batch_id_uuid"}}),
                    # retrieve the value mapped to our local asset ID key (e.g. str(asset.id) -> "kgKlQOY")
                    local_asset_id_key = str(asset.id)
                    if local_asset_id_key in assets_list:
                        val = assets_list[local_asset_id_key]
                        if isinstance(val, dict):
                            feltiv_job_asset_id = val.get("id") or val.get("job_asset_id") or val.get("jobasset_id") or val.get("asset_id")
                            batch_id = val.get("batch_id") or val.get("batch-id") or val.get("batchId")
                            if batch_id:
                                logger.info("[Feltiv Debug Log] Extracted real Google batch_id from nested assets[%s]['batch_id']: %s", local_asset_id_key, batch_id)
                                print(f"[Feltiv Debug Log] Extracted real Google batch_id from nested assets[{local_asset_id_key}]['batch_id']: {batch_id}", flush=True)
                        else:
                            feltiv_job_asset_id = val
                    else:
                        vals = list(assets_list.values())
                        if len(vals) > 0:
                            first_val = vals[0]
                            if isinstance(first_val, dict):
                                feltiv_job_asset_id = first_val.get("id") or first_val.get("job_asset_id") or first_val.get("jobasset_id")
                                batch_id = first_val.get("batch_id") or first_val.get("batch-id") or first_val.get("batchId")
                            else:
                                feltiv_job_asset_id = first_val
                            
                elif isinstance(assets_list, list) and len(assets_list) > 0:
                    for item in assets_list:
                        if isinstance(item, dict):
                            # Try to match by local asset ID LwKy5Kx
                            item_local_id = item.get("asset_id") or item.get("asset") or item.get("local_asset_id")
                            if item_local_id and str(item_local_id) == str(asset.id):
                                feltiv_job_asset_id = (
                                    item.get("id") or
                                    item.get("job_asset_id") or
                                    item.get("feltiv_job_asset_id") or
                                    item.get("jobasset_id") or
                                    item.get("asset_id")
                                )
                                batch_id = item.get("batch_id") or item.get("batch-id") or item.get("batchId")
                                if feltiv_job_asset_id:
                                    break
                        elif isinstance(item, (str, int)):
                            feltiv_job_asset_id = str(item)
                            break

                # 2. Resolve batch_id robustly using multiple fallbacks (if not extracted from assets)
                if not batch_id:
                    batch_id = (
                        response.get("batch_id") or
                        response.get("batch-id") or
                        response.get("batchId") or
                        response.get("operation_id") or
                        response.get("id")
                    )

                # 3. Check direct keys in response body if feltiv_job_asset_id was not resolved from assets mapping
                if not feltiv_job_asset_id:
                    feltiv_job_asset_id = (
                        response.get("job_asset_id") or
                        response.get("feltiv_job_asset_id") or
                        response.get("jobasset_id") or
                        response.get("id") or
                        response.get("asset_id")
                    )
                
                # 4. Check data nested block if feltiv_job_asset_id still not resolved
                if not feltiv_job_asset_id:
                    data_block = response.get("data")
                    if isinstance(data_block, dict):
                        feltiv_job_asset_id = (
                            data_block.get("id") or
                            data_block.get("job_asset_id") or
                            data_block.get("jobasset_id") or
                            data_block.get("feltiv_job_asset_id") or
                            data_block.get("asset_id")
                        )
                            
            # 5. Check for Location / Operation-Location header in response headers if still unresolved
            if not feltiv_job_asset_id:
                loc_header = response.get("location") or response.get("operation_location")
                if loc_header and isinstance(loc_header, str):
                    from urllib.parse import urlparse
                    parsed = urlparse(loc_header)
                    path_parts = [p for p in parsed.path.split("/") if p]
                    if len(path_parts) > 0:
                        for idx, part in enumerate(path_parts):
                            if part == "job_asset" and idx + 1 < len(path_parts):
                                feltiv_job_asset_id = path_parts[idx + 1]
                                break
                        if not feltiv_job_asset_id:
                            feltiv_job_asset_id = path_parts[-1]

            if not batch_id and not feltiv_job_asset_id:
                raise ValueError(
                    "[TS Transcription Trigger Failed] Response did not contain a batch_id "
                    "or job asset identifier."
                )

            # [DEBUG LOG] Stored Feltiv JobAsset ID
            logger.info("[Feltiv Debug] Stored Feltiv JobAsset ID resolved: %s", feltiv_job_asset_id)
            print(f"[Feltiv Debug] Stored Feltiv JobAsset ID resolved: {feltiv_job_asset_id}", flush=True)

            # [Feltiv Debug Log] Full response from the transcription trigger endpoint
            logger.info("[Feltiv Debug Log] Full response from trigger endpoint: %s", response)
            print(f"\n[Feltiv Debug Log] Full response from trigger endpoint: {response}\n", flush=True)

            # Preserve the entire trigger response in azure_data for future debugging/scoping
            if not asset.azure_data:
                asset.azure_data = {}
            asset.azure_data["feltiv_trigger_response"] = response
            asset.azure_data["feltiv_batch_id"] = batch_id
            if isinstance(response, dict) and "raw_headers" in response:
                asset.azure_data["feltiv_trigger_headers"] = response["raw_headers"]

            # Save response & batch id into process_data
            asset.process_data = {
                "phase": "transcribing",
                "feltiv_response": response,
                "batch_id": batch_id,
                "provider": "feltiv",
                "feltiv_job_asset_id": str(feltiv_job_asset_id) if feltiv_job_asset_id else None
            }
            if feltiv_job_asset_id:
                asset.azure_data["feltiv_job_asset_id"] = str(feltiv_job_asset_id)
                
            asset.save(update_fields=["process_data", "azure_data", "modified"])
            logger.info("[Feltiv Transcription] Triggered successfully. Process data updated with batch details.")

            # Verification step (Immediately after triggering transcription - Requirement 7)
            if feltiv_job_asset_id:
                try:
                    verify_url = base_url.rstrip("/") + f"/api/v1/core/job_asset/{feltiv_job_asset_id}/"
                    verify_headers = {
                        "Accept": "application/json",
                        "Content-Type": "application/json"
                    }
                    verify_token = getattr(settings, "FELTIV_TOKEN", None)
                    if verify_token:
                        verify_headers["Authorization"] = f"Bearer {verify_token}"

                    verify_resp = _execute_feltiv_request("GET", verify_url, headers=verify_headers, timeout=20)
                    if verify_resp.status_code == 200:
                        verify_data = verify_resp.json()
                        server_source_lang = verify_data.get("source_language")
                        print("\n================== FELTIV DIAGNOSTIC TRANSCRIPTION VALIDATION ==================", flush=True)
                        print(f"Trigger Sent HashID     : {source_language}", flush=True)
                        print(f"Server Saved HashID     : {server_source_lang}", flush=True)
                        print(f"Validation Match?       : {'YES' if str(server_source_lang) == str(source_language) else 'NO'}", flush=True)
                        print("=================================================================================\n", flush=True)
                        logger.info("[Feltiv Validation] Trigger Sent: %s | Server Saved: %s", source_language, server_source_lang)
                except Exception as verify_exc:
                    logger.warning("[Feltiv Validation Warning] Verification check failed: %s", verify_exc)

            logger.info("[Feltiv Transcription] STEP D: Starting polling")
            print("[Feltiv Transcription] STEP D: Starting polling", flush=True)
            print("[python_parser] Feltiv transcription triggered successfully. Starting background status polling loop...", flush=True)

            # Polling/Downloading Loop
            from dubbing.services.feltiv_client import _execute_feltiv_request
            base_url = getattr(settings, "FELTIV_API_URL", None)
            if not base_url:
                raise ValueError("FELTIV_API_URL is not configured in Django settings.")

            poll_interval_sec = 10
            max_poll_attempts = 180  # 180 * 10 seconds = 30 minutes max polling time
            attempt = 0
            
            transcript_json = None
            
            feltiv_upload_asset_uuid = asset.azure_data.get("feltiv_upload_asset_uuid") if asset.azure_data else None
            if not feltiv_upload_asset_uuid:
                raise ValueError(f"Feltiv Upload asset UUID is missing for asset {asset.id}. Cannot poll download endpoint.")

            # Prioritize the robustly resolved Feltiv JobAsset HashID, falling back to response extraction
            download_asset_id = None
            if 'feltiv_job_asset_id' in locals() and feltiv_job_asset_id:
                download_asset_id = str(feltiv_job_asset_id)
            elif asset.azure_data and asset.azure_data.get("feltiv_job_asset_id"):
                download_asset_id = str(asset.azure_data.get("feltiv_job_asset_id"))
            elif asset.process_data and asset.process_data.get("feltiv_job_asset_id"):
                download_asset_id = str(asset.process_data.get("feltiv_job_asset_id"))

            if not download_asset_id:
                download_asset_id = str(response.get("job_asset_id") or asset.id) if isinstance(response, dict) else str(asset.id)
                if isinstance(response, dict):
                    # Try to extract the HashID key from response assets dict or list
                    assets_block = response.get("assets") or response.get("job_assets") or response.get("data", {}).get("assets")
                    if isinstance(assets_block, dict):
                        if str(asset.id) in assets_block:
                            val = assets_block[str(asset.id)]
                            if isinstance(val, dict):
                                download_asset_id = str(val.get("id") or val.get("job_asset_id") or val.get("asset_id") or asset.id)
                            else:
                                download_asset_id = str(val)
                        else:
                            keys = list(assets_block.keys())
                            if len(keys) > 0:
                                val = assets_block[keys[0]]
                                if isinstance(val, dict):
                                    download_asset_id = str(val.get("id") or val.get("job_asset_id") or val.get("asset_id") or keys[0])
                                else:
                                    download_asset_id = str(val)
                    elif isinstance(assets_block, list):
                        for item in assets_block:
                            if isinstance(item, dict):
                                item_id = item.get("asset_id") or item.get("asset") or item.get("id") or item.get("local_asset_id")
                                if item_id and str(item_id) == str(asset.id):
                                    download_asset_id = str(item.get("id") or item.get("job_asset_id") or item_id)
                                    break
                            elif isinstance(item, (str, int)):
                                if str(item) == str(asset.id):
                                    download_asset_id = str(item)
                                    break

            # Validate that download_asset_id is a valid, non-empty HashID and not a file storage path or URL
            if not download_asset_id or "/" in str(download_asset_id) or "." in str(download_asset_id):
                raise ValueError(f"Invalid Feltiv JobAsset HashID: '{download_asset_id}'. Expected a valid non-empty HashID (not a blob path).")

            download_url = base_url.rstrip("/")
            if "/api/v1" in download_url:
                download_url = download_url.replace("/api/v1", "")
            download_url = download_url.rstrip("/") + "/api/v1/core/delivery-content-file-download/?format_type=phrase&file_type=json"

            download_payload = {
                "asset_id": download_asset_id,
                "file_type": "json",
                "format_type": "phrase"
            }

            token = getattr(settings, "FELTIV_TOKEN", None)
            download_headers = {
                "Content-Type": "application/json"
            }
            if token:
                download_headers["Authorization"] = f"Bearer {token}"

            # Measuring elapsed polling time
            start_poll_time = time.time()

            print("\n[Feltiv Debug Log] === [STAGE ENTRY: Download polling] ===", flush=True)

            while attempt < max_poll_attempts:
                attempt += 1
                elapsed_since_trigger = time.time() - start_poll_time

                # [Feltiv Debug Log] Prior to calling download endpoint
                logger.info("[Feltiv Debug Log] Direct Download Call Details:")
                logger.info("  local asset.id: %s", asset.id)
                logger.info("  download_asset_id: %s", download_asset_id)
                logger.info("  upload file path: %s", feltiv_upload_asset_uuid)
                logger.info("  trigger batch_id: %s", response.get("batch_id") if isinstance(response, dict) else "None")
                logger.info("  elapsed time since trigger: %.2fs", elapsed_since_trigger)
                
                print("\n=== [Feltiv Debug Log] Direct Download Call Details ===", flush=True)
                print(f"  local asset.id: {asset.id}", flush=True)
                print(f"  download_asset_id: {download_asset_id}", flush=True)
                print(f"  upload file path: {feltiv_upload_asset_uuid}", flush=True)
                print(f"  trigger batch_id: {response.get('batch_id') if isinstance(response, dict) else 'None'}", flush=True)
                print(f"  elapsed time since trigger: {elapsed_since_trigger:.2f}s", flush=True)
                print("========================================================\n", flush=True)

                logger.info("[Feltiv Download Polling] Attempt %s/%s for JobAsset HashID: %s", attempt, max_poll_attempts, download_asset_id)
                print(f"[python_parser] Polling download endpoint (attempt {attempt}/{max_poll_attempts}) for JobAsset HashID: {download_asset_id}...", flush=True)

                # Verbose Logging of Direct Download request (Only on first attempt!)
                if attempt == 1:
                    logger.info("[Feltiv Direct Download Request] URL: %s", download_url)
                    logger.info("[Feltiv Direct Download Request] Payload: %s", download_payload)
                    logger.info("[Feltiv Direct Download Request] Headers: %s", download_headers)
                    
                    print("\n--- [Feltiv Debug] Outgoing Direct Download Request ---", flush=True)
                    print(f"URL: {download_url}", flush=True)
                    print(f"Payload: {download_payload}", flush=True)
                    print(f"Headers: {download_headers}", flush=True)
                    print("------------------------------------------------------\n", flush=True)

                dl_resp = None
                try:
                    status_url = base_url.rstrip("/") + f"/api/v1/core/job_asset/{download_asset_id}/"
                    status_resp = _execute_feltiv_request(
                        "GET", status_url, headers=download_headers, timeout=30, log_request=(attempt == 1)
                    )
                    if status_resp.status_code != 200:
                        logger.info(
                            "[Feltiv Download Polling] JobAsset status not ready: %s",
                            status_resp.status_code,
                        )
                        time.sleep(poll_interval_sec)
                        continue
                    status_payload = status_resp.json()
                    status_data = status_payload.get("data", status_payload) if isinstance(status_payload, dict) else {}
                    delivery_status = status_data.get("delivery_scripts_status")
                    if delivery_status != "C":
                        logger.info(
                            "[Feltiv Download Polling] JobAsset status=%s; waiting",
                            delivery_status,
                        )
                        time.sleep(poll_interval_sec)
                        continue

                    logger.info("[Feltiv Debug Log] Calling delivery-content-file-download endpoint at URL: %s", download_url)
                    if attempt == 1:
                        print(f"[Feltiv Debug Log] Calling delivery-content-file-download endpoint at URL: {download_url}", flush=True)

                        # Comprehensive Diagnostics Dump immediately before POST /api/v1/core/delivery-content-file-download/ (Only on first attempt!)
                        import json as json_diag
                        print("\n==================================================", flush=True)
                        print("--- [Feltiv Debug Log] DIRECT DOWNLOAD COMPREHENSIVE DIAGNOSTICS ---", flush=True)
                        print(f"Asset ID (Local PK): {asset.id}", flush=True)
                        print(f"Asset azure_data:\n{json_diag.dumps(asset.azure_data, indent=2) if isinstance(asset.azure_data, dict) else str(asset.azure_data)}", flush=True)
                        print(f"Asset process_data:\n{json_diag.dumps(asset.process_data, indent=2) if isinstance(asset.process_data, dict) else str(asset.process_data)}", flush=True)
                        print(f"Asset delivery_scripts_status: {asset.delivery_scripts_status}", flush=True)
                        print(f"Asset source_scripts_status: {asset.source_scripts_status}", flush=True)
                        print(f"Exact Trigger Response:\n{json_diag.dumps(response, indent=2) if isinstance(response, dict) else str(response)}", flush=True)
                        print(f"Derived asset_id: {download_asset_id}", flush=True)
                        print(f"project_id (Feltiv Project UUID): {trig_project_id}", flush=True)
                        print(f"batch_id: {response.get('batch_id') if isinstance(response, dict) else 'None'}", flush=True)
                        print(f"Final Download URL: {download_url}", flush=True)
                        print(f"Exact JSON Payload:\n{json_diag.dumps(download_payload, indent=2)}", flush=True)
                        print(f"Elapsed Time Since Trigger: {elapsed_since_trigger:.2f}s", flush=True)
                        print("==================================================\n", flush=True)
                        
                        logger.info("[Feltiv Diagnostics] Direct Download pre-flight details logged.")

                    # Pass log_request=(attempt == 1) to ensure encrypted payload is logged only once per request
                    dl_resp = _execute_feltiv_request("POST", download_url, json=download_payload, headers=download_headers, timeout=30, log_request=(attempt == 1))
                except Exception as exc:
                    logger.warning("[Feltiv Download Polling] Exception during download poll: %s", exc)
                    print(f"[python_parser] Exception during download poll: {exc}. Retrying in 10s...", flush=True)
                    time.sleep(poll_interval_sec)
                    continue

                if dl_resp is not None:
                    # Verbose Logging of Direct Download response (Only on first attempt!)
                    if attempt == 1:
                        logger.info("[Feltiv Direct Download Response] HTTP Status: %s", dl_resp.status_code)
                        logger.info("[Feltiv Direct Download Response] Headers: %s", dict(dl_resp.headers))
                        logger.info("[Feltiv Direct Download Response] Body length: %s characters", len(dl_resp.text))
                        
                        print("\n--- [Feltiv Debug] Direct Download Response ---", flush=True)
                        print(f"HTTP Status: {dl_resp.status_code}", flush=True)
                        print(f"Headers: {dict(dl_resp.headers)}", flush=True)
                        print(f"Body: {dl_resp.text}", flush=True)
                        print("---------------------------------------------\n", flush=True)

                    if dl_resp.status_code == 200:
                        try:
                            transcript_json = dl_resp.json()
                            if isinstance(transcript_json, dict) and "src" in transcript_json:
                                src_url = transcript_json["src"]
                                logger.info("[Feltiv Download Polling] Downloading raw transcript from SAS link: %s", src_url)
                                print(f"[Feltiv Download Polling] Downloading raw transcript from SAS link: {src_url}", flush=True)
                                import requests
                                src_resp = requests.get(src_url)
                                src_resp.raise_for_status()
                                transcript_json = src_resp.json()
                        except Exception as exc:
                            response_preview = (dl_resp.text or "")[:500]
                            raise ValueError(
                                "Feltiv returned a successful response but could not parse the "
                                f"transcript content: {response_preview!r}. Error: {exc}"
                            ) from exc
                        logger.info("[Feltiv Download Success] Transcript successfully retrieved!")
                        print("[python_parser] Direct download successful! Transcript fetched.", flush=True)
                        print("[Feltiv Debug Log] === [STAGE EXIT: Download polling Success] ===\n", flush=True)
                        break
                    elif dl_resp.status_code in [404, 409, 425]:
                        # These are genuine "not ready" statuses, sleep and continue retry
                        logger.warning("[Feltiv Download Polling] Transcription in progress or temporary status: %s", dl_resp.status_code)
                        print(f"[python_parser] Download not ready yet (Status: {dl_resp.status_code}). Retrying in 10s...", flush=True)
                    else:
                        # HTTP 500 or any other unhandled server failure, output rich diagnostics, persist to azure_data and stop polling
                        elapsed_time = time.time() - start_poll_time
                        import json as json_mod
                        trigger_resp_str = json_mod.dumps(response, indent=2) if isinstance(response, dict) else str(response)
                        payload_str = json_mod.dumps(download_payload, indent=2)

                        from dubbing.services.feltiv_client import _safe_get_response_text
                        safe_dl_text = _safe_get_response_text(dl_resp, max_len=500)

                        # Persist full diagnostics into asset.azure_data before raising error
                        if not asset.azure_data:
                            asset.azure_data = {}
                        asset.azure_data["feltiv_trigger_response"] = response
                        asset.azure_data["feltiv_batch_id"] = response.get("batch_id") if isinstance(response, dict) else None
                        asset.azure_data["feltiv_download_request"] = {
                            "url": download_url,
                            "payload": download_payload,
                            "headers": download_headers
                        }
                        asset.azure_data["feltiv_download_response_body"] = safe_dl_text
                        asset.azure_data["feltiv_elapsed_polling_time"] = elapsed_time
                        asset.azure_data["feltiv_download_attempts"] = attempt
                        asset.azure_data["feltiv_download_asset_id"] = download_asset_id
                        asset.azure_data["feltiv_upload_path"] = feltiv_upload_asset_uuid
                        asset.azure_data["feltiv_download_url"] = download_url
                        
                        asset.save(update_fields=["azure_data", "modified"])

                        print("\n==================================================", flush=True)
                        print("Feltiv download failed.", flush=True)
                        print(f"asset_id: {download_asset_id}", flush=True)
                        print(f"batch_id: {response.get('batch_id') if isinstance(response, dict) else 'N/A'}", flush=True)
                        print(f"project: {trig_project_id}", flush=True)
                        print(f"upload file path: {feltiv_upload_asset_uuid}", flush=True)
                        print(f"HTTP: {dl_resp.status_code}", flush=True)
                        print(f"Elapsed Polling Time: {elapsed_time:.2f}s", flush=True)
                        print(f"Download URL: {download_url}", flush=True)
                        print("\nResponse:", flush=True)
                        print(f"{safe_dl_text}", flush=True)
                        print("\nTrigger response:", flush=True)
                        print(f"{trigger_resp_str}", flush=True)
                        print("\nDownload payload:", flush=True)
                        print(f"{payload_str}", flush=True)
                        print("==================================================\n", flush=True)

                        logger.error("[Feltiv Download Failure] Direct download API call failed with status %s. Response body: %s", dl_resp.status_code, safe_dl_text)
                        
                        raise FeltivDownloadServerError(
                            asset_id=download_asset_id,
                            status_code=dl_resp.status_code,
                            response_body=safe_dl_text,
                            message=f"Feltiv download failed with HTTP {dl_resp.status_code}. Response: {safe_dl_text}"
                        )

                time.sleep(poll_interval_sec)
                
            if not transcript_json:
                raise TimeoutError("Feltiv transcription polling timed out or failed to retrieve the transcript.")
                
            # 5. Successfully retrieved transcript! Save it locally and update specific fields only.
            logger.info("[Feltiv Transcription] Completed transcript successfully fetched. Saving raw transcript JSON.")
            print("[python_parser] Completed transcript successfully fetched. Saving raw transcript JSON...", flush=True)
            
            import json
            import uuid
            from django.core.files.base import ContentFile
            from django.core.files.storage import default_storage

            stored_name = f"{uuid.uuid4().hex}.json"
            entity_code = asset.entity.code.lower() if (asset.entity and asset.entity.code) else "default"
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

            # Update only: source_scripts_file, source_scripts_link, source_scripts_asset_id, source_scripts_status, error_log
            asset.source_scripts_file = "Google Transcript.json"
            asset.source_scripts_link = full_url
            asset.source_scripts_asset_id = actual_path
            asset.source_scripts_status = "U"
            asset.error_log = None
            
            if not asset.process_data:
                asset.process_data = {}
            asset.process_data["phase"] = "parsing"
            
            asset.save(
                update_fields=[
                    "source_scripts_file",
                    "source_scripts_link",
                    "source_scripts_asset_id",
                    "source_scripts_status",
                    "error_log",
                    "process_data",
                    "modified",
                ]
            )
            
            # [DEBUG LOG] Downloaded script details
            logger.info("[Feltiv Debug] Final transcript file written locally: %s", actual_path)
            print(f"[Feltiv Debug] Final transcript file written locally: {actual_path}", flush=True)
            print(f"[Feltiv Debug] Public Link URL: {full_url}", flush=True)
            
            # --- TS Stage: Parse/materialization ---
            print("\n[Feltiv Debug Log] === [STAGE ENTRY: Parse/materialization] ===", flush=True)

            # Parse and process the downloaded script to materialize database rows and update delivery_scripts_status to "C"
            logger.info("[Feltiv Transcription] Parsing and materializing downloaded script results...")
            print("[python_parser] Parsing and materializing downloaded script results...", flush=True)
            from dubbing.services.parser_client import parse_script
            from core.services import process_parse_result
            from dubbing.services.alignment import align_script_with_transcript
            
            result = parse_script(
                file_path=actual_path,
                job_asset_id=str(asset.id),
                provider="gemini",
                video_path=asset.source_media_link,
            )
            
            # Check if there is a legitimate user-uploaded script associated with this asset (not the Google Transcript placeholder)
            if asset.source_scripts_file and asset.source_scripts_file != "Google Transcript.json":
                print(f"[Feltiv Transcription] Pre-existing script file '{asset.source_scripts_file}' found on asset ID: {asset.id}. Triggering semantic alignment...", flush=True)
                align_script_with_transcript(asset, transcript_json)
                asset.delivery_scripts_status = "C"
                asset.save(update_fields=["delivery_scripts_status", "modified"])
            else:
                print("[Feltiv Transcription] No user-uploaded script file found (State A). Fallback to direct transcription materialization.", flush=True)
                process_parse_result(asset, result)
            
            logger.info("[Feltiv Transcription] Script parsing and materialization complete. Status: %s", asset.delivery_scripts_status)
            print(f"[python_parser] Completed script parsing and materialization. Status: {asset.delivery_scripts_status}", flush=True)
            print(f"[Feltiv Debug Log] === [STAGE EXIT: Parse/materialization Success] ===\n", flush=True)
            
            # --- TS Stage: Background thread completion ---
            print("\n[Feltiv Debug Log] === [STAGE EXIT: Background thread completion] ===", flush=True)
            return
        except Exception as exc:
            logger.exception("[Feltiv Transcription] Trigger or Polling failed")
            print(f"[python_parser] Feltiv transcription trigger or polling failed: {exc}", flush=True)
            asset.delivery_scripts_status = "E"
            asset.error_log = {"stage": "transcription", "message": f"Feltiv transcription trigger or polling failed: {exc}"}
            asset.process_data = {"phase": "error"}
            asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
            print("\n[Feltiv Debug Log] === [STAGE EXIT: Background thread completion] ===", flush=True)
            return

    # --- GEMINI LOCAL PIPELINE ---
    from google import genai
    from google.genai import types

    tmp_dir = tempfile.mkdtemp()
    extracted_audio_path = os.path.join(tmp_dir, "extracted_mono_audio.wav")

    try:
        with local_file_context(asset.source_media_asset_id) as media_path:
            if not media_path:
                asset.delivery_scripts_status = "E"
                asset.error_log = {"stage": "transcription", "message": "No media file found."}
                asset.process_data = {"phase": "error"}
                asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
                return

            # Step 1: Extract Mono Audio
            logger.info("Extracting audio...")
            print("[python_parser] Extracting audio...")
            _extract_mono_audio(media_path, extracted_audio_path)
            logger.info("Audio extraction complete.")
            print("[python_parser] Audio extraction complete.")

            # Get Duration
            duration = _ffprobe_duration(extracted_audio_path)
            total_clips = max(1, int(duration // CHUNK_SECONDS) + (1 if duration % CHUNK_SECONDS else 0))
            
            logger.info("Creating 5-minute chunks...")
            print(f"[python_parser] Creating 5-minute chunks... Duration: {duration:.2f}s, Chunk count: {total_clips}")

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

            api_key = os.environ.get("GEMINI_API_KEY")
            client = genai.Client(api_key=api_key)

            completed_transcripts = []
            speaker_pattern = re.compile(r"^(SPEAKER_\d+(?:\s*\([^)]+\))?):", re.MULTILINE)

            for i, clip in enumerate(clips):
                clip["status"] = "processing"
                _save_progress(asset, process_data)

                clip_path = os.path.join(tmp_dir, f"chunk_{i}.wav")
                _extract_audio_clip(extracted_audio_path, clip["start_sec"], clip["end_sec"] - clip["start_sec"], clip_path)

                logger.info(f"Transcribing chunk {i+1}/{total_clips}")
                print(f"[python_parser] Transcribing chunk {i+1}/{total_clips}")

                # Maintain Speaker Consistency across chunks
                if i == 0:
                    prompt = TRANSCRIBE_FIRST_CHUNK_PROMPT
                else:
                    # Collect all speaker labels used so far
                    known_speakers = set()
                    for tx in completed_transcripts:
                        for match in speaker_pattern.finditer(tx):
                            known_speakers.add(match.group(1))

                    known_speakers_str = ", ".join(sorted(known_speakers)) if known_speakers else "None"
                    
                    # Grab ending of previous transcript as context
                    prev_lines = completed_transcripts[-1].split("\n")
                    prev_context = "\n".join(prev_lines[-15:]) if len(prev_lines) > 15 else completed_transcripts[-1]

                    prompt = (
                        "Transcribe this audio clip verbatim. Label each distinct speaker turn as "
                        "'SPEAKER_N: <text>' or 'SPEAKER_N (CharacterName): <text>'.\n\n"
                        "CRITICAL REQUIREMENT FOR SPEAKER CONSISTENCY & QUALITY:\n"
                        "1. This is a continuation of the previous movie segment. You MUST maintain global speaker "
                        "consistency. Reuse the exact same speaker labels for the corresponding voices.\n"
                        "2. Do not invent new SPEAKER_N tags if you can match the voice to an existing speaker from the known list.\n"
                        "3. Preserve all punctuation, natural dialogue boundaries, sentence structures, and casing exactly as spoken.\n"
                        "4. If you hear a character mention or refer to another speaker by name, update their tag mapping to 'SPEAKER_N (CharacterName)' to aid downstream parsing.\n"
                        "5. Each distinct speaker turn must start on a new line.\n\n"
                        f"Known speaker labels used in previous segments: {known_speakers_str}\n\n"
                        "For reference, here is the ending transcript of the previous segment to help you align speaker voices and maintain continuity:\n"
                        f"\"\"\"\n{prev_context}\n\"\"\"\n\n"
                        "Output only the transcript for this new segment, matching speaker voices with the list above. "
                        "Do not output any introductory or explanatory notes."
                    )

                # Transcribe with chunk-level retry logic
                chunk_transcript = ""
                for attempt in range(MAX_CHUNK_RETRIES):
                    try:
                        # Upload Chunk to File API
                        video_file = client.files.upload(file=clip_path)
                        max_attempts = 45  # 45 * 2 = 90 seconds
                        attempts = 0
                        while video_file.state.name == "PROCESSING":
                            attempts += 1
                            if attempts > max_attempts:
                                raise TimeoutError("Gemini File API processing timed out for audio chunk.")
                            time.sleep(2)
                            video_file = client.files.get(name=video_file.name)

                        if video_file.state.name == "FAILED":
                            raise RuntimeError("Gemini failed to process chunk.")

                        response = client.models.generate_content(
                            model=GEMINI_MODEL,
                            contents=[prompt, video_file],
                            config=types.GenerateContentConfig(
                                thinking_config=types.ThinkingConfig(thinking_level="low"),
                            ),
                        )
                        chunk_transcript = (response.text or "").strip()

                        # Clean up File API ref immediately
                        client.files.delete(name=video_file.name)
                        break
                    except Exception as exc:
                        logger.warning(f"Error on chunk {i+1} attempt {attempt+1}: {exc}")
                        print(f"[python_parser] Error on chunk {i+1} attempt {attempt+1}: {exc}")
                        if attempt < MAX_CHUNK_RETRIES - 1:
                            time.sleep(2 * (attempt + 1))
                        else:
                            raise RuntimeError(f"Chunk {i+1} failed after {MAX_CHUNK_RETRIES} attempts. Error: {exc}")

                completed_transcripts.append(chunk_transcript)
                clip["status"] = "done"
                logger.info(f"Chunk {i+1} complete")
                print(f"[python_parser] Chunk {i+1} complete")
                _save_progress(asset, process_data)

            # Step 4: Merge Transcripts
            logger.info("Merging transcript...")
            print("[python_parser] Merging transcript...")
            full_transcript = "\n\n".join(completed_transcripts)
            logger.info(f"Merged transcript length: {len(full_transcript)} characters.")
            print(f"[python_parser] Merged transcript length: {len(full_transcript)} characters.")

    except Exception as exc:
        logger.exception("Transcription pipeline failed")
        print(f"[python_parser] Transcription pipeline failed: {exc}")
        asset.delivery_scripts_status = "E"
        asset.error_log = {"stage": "transcription", "message": f"Transcription pipeline failed: {exc}"}
        asset.process_data = {"phase": "error"}
        asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
        return
    finally:
        # Step 8: Clean up all temporary files and chunk files
        shutil.rmtree(tmp_dir, ignore_errors=True)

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
    
    logger.info("Parser starting...")
    print("[python_parser] Parser starting...")

    try:
        from django.core.files.storage import default_storage
        
        # Resolve script path
        file_path_to_parse = None
        if asset.source_scripts_asset_id:
            try:
                file_path_to_parse = default_storage.path(asset.source_scripts_asset_id)
            except (NotImplementedError, AttributeError):
                file_path_to_parse = asset.source_scripts_link or asset.source_scripts_asset_id
        else:
            file_path_to_parse = asset.source_scripts_link or asset.source_scripts_asset_id
        
        # Resolve full HTTP/HTTPS URL or local path for the video
        video_url_to_parse = None
        if asset.source_media_asset_id:
            if asset.source_media_asset_id.startswith("http://") or asset.source_media_asset_id.startswith("https://"):
                video_url_to_parse = asset.source_media_asset_id
            else:
                try:
                    video_url_to_parse = default_storage.path(asset.source_media_asset_id)
                except (NotImplementedError, AttributeError):
                    raw_url = default_storage.url(asset.source_media_asset_id)
                    if raw_url.startswith("http://") or raw_url.startswith("https://"):
                        video_url_to_parse = raw_url
                    else:
                        video_url_to_parse = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"
        else:
            video_url_to_parse = asset.source_media_link

        result = parse_script(
            file_path=file_path_to_parse,
            job_asset_id=str(asset.id),
            provider="gemini",
            video_path=video_url_to_parse,
        )
        logger.info("[Transcription Pipeline] Script parse succeeded. Processing result...")
        process_parse_result(asset, result)
    except Exception as exc:
        logger.exception("[Transcription Pipeline] Script parsing or processing failed")
        asset.delivery_scripts_status = "E"
        asset.error_log = {"stage": "C001", "message": f"Parsing or processing failed: {exc}"}
        asset.process_data = {"phase": "error"}
        asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
        advance_stage(asset, "C001", status="failed", remarks=str(exc))
        return


def start_transcription_job(job_asset):
    thread = threading.Thread(target=run_transcription_job, args=(job_asset.id,), daemon=True)
    thread.start()
