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


def parse_script(file_path: str, job_asset_id: str, provider: str) -> dict:
    last_error = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            logger.info("[Python Parser] Attempt %s/%s for %s", attempt + 1, MAX_RETRIES + 1, file_path)
            print(file_path)
            import os

            print("PATH:", file_path)
            print("EXISTS:", os.path.exists(file_path))
            print("SIZE:", os.path.getsize(file_path))
            resp = requests.post(
                f"{settings.PYTHON_PARSER_URL}/parse",
                # projectId is a legacy field on python_parser's side typed
                # Optional[int] — our job_asset ids are Hashid strings, not
                # ints, so it's omitted rather than sent (python_parser only
                # ever used it for logging, never functionally).
                json={"path": file_path, "provider": provider},
                timeout=PARSE_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            return resp.json()
        except requests.RequestException as exc:
            last_error = exc
            resp_content = ""
            if hasattr(exc, "response") and exc.response is not None:
                resp_content = f" | Response Body: {exc.response.text}"
            logger.warning("[Python Parser] Error on attempt %s: %s%s", attempt + 1, exc, resp_content)
            print(f"[Python Parser] Error on attempt {attempt + 1}: {exc}{resp_content}")
            if attempt < MAX_RETRIES:
                time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"Failed to parse script after {MAX_RETRIES + 1} attempts: {last_error}")
