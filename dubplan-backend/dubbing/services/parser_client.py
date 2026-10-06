"""
Django re-implementation of DubPlan's server/services/pythonParser.ts.

Same single endpoint, same request/response contract, same retry behavior.
The python_parser/ FastAPI microservice itself is untouched and reused as-is
per the plan doc.
"""

import time
import logging

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

PARSE_TIMEOUT_SEC = 300  # 5 minutes, matches pythonParser.ts's PARSE_TIMEOUT_MS
MAX_RETRIES = 2


def parse_script(file_path: str, job_asset_id: str, provider: str, video_path: str = None, target_language: str = None, script_type: str = None) -> dict:
    print(f"[TRACE] parser_client.py file_path received as argument: {repr(file_path)}", flush=True)
    last_error = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            logger.info("[Python Parser] Attempt %s/%s for job_asset_id: %s, script file_path: %s", attempt + 1, MAX_RETRIES + 1, job_asset_id, file_path)
            
            payload = {"path": file_path, "provider": provider}
            if target_language:
                payload["target_language"] = target_language
            if script_type:
                payload["script_type"] = script_type
            print(f"[TRACE] parser_client.py payload: {payload}", flush=True)
            if video_path:
                payload["video_path"] = video_path
                logger.info("[Python Parser] Including video_path in payload: %s", video_path)

            parser_url = f"{settings.PYTHON_PARSER_URL.rstrip('/')}/parse"
            logger.info("[Python Parser] Sending POST request to endpoint: %s with payload: %s", parser_url, payload)

            start_time = time.time()
            resp = requests.post(
                parser_url,
                # projectId is a legacy field on python_parser's side typed
                # Optional[int] — our job_asset ids are Hashid strings, not
                # ints, so it's omitted rather than sent (python_parser only
                # ever used it for logging, never functionally).
                json=payload,
                timeout=PARSE_TIMEOUT_SEC,
            )
            latency = time.time() - start_time
            logger.info("[Python Parser] Received response with status_code: %s, latency: %.2f seconds", resp.status_code, latency)
            resp.raise_for_status()
            
            result = resp.json()
            logger.info("[Python Parser] Parse request completed successfully. Received JSON with keys: %s", list(result.keys()) if result else None)
            return result
        except requests.exceptions.ReadTimeout as exc:
            logger.error("[Python Parser] Read timeout of %s seconds reached. The microservice is still running in the background. Aborting to prevent duplicate retry load.", PARSE_TIMEOUT_SEC)
            print(f"[Python Parser] Read timeout reached: {exc}. Aborting to prevent duplicate retry load.")
            raise RuntimeError(f"Parser request timed out after {PARSE_TIMEOUT_SEC} seconds. The microservice is still processing the video in the background.") from exc
        except requests.RequestException as exc:
            last_error = exc
            resp_content = ""
            status_code = getattr(exc.response, "status_code", None) if exc.response is not None else None
            if hasattr(exc, "response") and exc.response is not None:
                resp_content = f" | Status Code: {status_code} | Response Body: {exc.response.text}"
            logger.warning("[Python Parser] Error on attempt %s of %s: %s%s", attempt + 1, MAX_RETRIES + 1, exc, resp_content)
            print(f"[Python Parser] Error on attempt {attempt + 1}: {exc}{resp_content}")
            if attempt < MAX_RETRIES:
                sleep_duration = 2 * (attempt + 1)
                logger.info("[Python Parser] Sleeping for %s seconds before retry...", sleep_duration)
                time.sleep(sleep_duration)
    raise RuntimeError(f"Failed to parse script after {MAX_RETRIES + 1} attempts. Last error: {last_error}") from last_error
