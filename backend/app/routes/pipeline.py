from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.aws_client import aws_client
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/pipeline", tags=["pipeline"])

# 5-minute in-memory TTL cache for status checks (cleared immediately on manual start).
_CACHE_TTL_SECONDS = 300.0
_cache_lock = threading.Lock()
_status_cache: dict[tuple[Any, ...], dict[str, Any]] = {}

PIPELINE_STEPS = [
    ("BronzeToSilver", "Bronze to Silver", "Cleanses raw POS & batch files into typed Silver Parquet tables."),
    ("SilverToGold", "Silver to Gold", "Builds curated fact and dimension Gold layer datasets."),
    ("GoldToRedshift", "Gold to Redshift", "Loads Gold warehouse tables into Amazon Redshift Serverless."),
]


def _derive_step_statuses(execution_status: str, events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Map AWS Step Functions execution history events to the 3 visual pipeline stages."""
    step_map: dict[str, dict[str, Any]] = {
        key: {
            "id": key,
            "label": label,
            "description": desc,
            "status": "PENDING",
            "started_at": None,
            "completed_at": None,
            "error": None,
        }
        for key, label, desc in PIPELINE_STEPS
    }

    # Match state names fuzzily (case-insensitive substring) in case state machine adds suffixes
    def match_key(state_name: str | None) -> str | None:
        if not state_name:
            return None
        low = state_name.lower()
        for key, _, _ in PIPELINE_STEPS:
            if key.lower() == low or key.lower() in low:
                return key
        if "bronze" in low or "silver" in low and "gold" not in low:
            return "BronzeToSilver"
        if "gold" in low and "redshift" not in low:
            return "SilverToGold"
        if "redshift" in low or "load" in low:
            return "GoldToRedshift"
        return None

    for ev in events:
        key = match_key(ev.get("state_name"))
        if not key:
            continue
        ev_type = ev.get("type", "")
        ts = ev.get("timestamp")
        step = step_map[key]

        if "Entered" in ev_type:
            step["status"] = "RUNNING"
            step["started_at"] = step["started_at"] or ts
        elif "Exited" in ev_type:
            step["status"] = "SUCCEEDED"
            step["completed_at"] = ts
        elif "Failed" in ev_type or "TimedOut" in ev_type or "Aborted" in ev_type:
            step["status"] = "FAILED"
            step["completed_at"] = ts
            step["error"] = ev.get("error") or ev.get("cause") or "Step failed"

    # If the overall execution succeeded, mark any untouched steps as SUCCEEDED for clean display
    if execution_status == "SUCCEEDED":
        for key, _, _ in PIPELINE_STEPS:
            if step_map[key]["status"] in {"PENDING", "RUNNING"}:
                step_map[key]["status"] = "SUCCEEDED"
    elif execution_status in {"FAILED", "TIMED_OUT", "ABORTED"}:
        # Mark the first non-succeeded step as FAILED if no specific task failure event matched
        statuses = [step_map[k]["status"] for k, _, _ in PIPELINE_STEPS]
        if "FAILED" not in statuses:
            for key, _, _ in PIPELINE_STEPS:
                if step_map[key]["status"] != "SUCCEEDED":
                    step_map[key]["status"] = "FAILED"
                    break

    return [step_map[k] for k, _, _ in PIPELINE_STEPS]


class StartPipelineRequest(BaseModel):
    note: str | None = None


@router.post("/start")
def start_pipeline(body: StartPipelineRequest | None = None) -> dict[str, Any]:
    """Trigger the novamart-batch-pipeline AWS Step Functions state machine."""
    now_tag = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    exec_name = f"novamart-console-{now_tag}"
    input_payload = {
        "trigger": "novamart-store-console",
        "requested_at": datetime.now(timezone.utc).isoformat(),
        "note": (body.note if body and body.note else "Manual run from Pipeline Control"),
    }
    started = aws_client.start_batch_execution(input_payload=input_payload, name=exec_name)
    with _cache_lock:
        _status_cache.clear()
    return {
        "status": "RUNNING",
        "name": exec_name,
        "execution_arn": started["execution_arn"],
        "start_date": started["start_date"],
        "message": "Batch pipeline execution started on AWS Step Functions.",
    }


@router.get("/status")
def get_pipeline_status(
    execution_arn: str | None = Query(default=None),
    limit: int = Query(default=15, ge=1, le=50),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    """List recent Step Functions executions with 5-minute caching (bypassed on refresh=true)."""
    req_start = time.perf_counter()
    cache_key = (execution_arn or "", int(limit))
    now = time.monotonic()
    if not refresh:
        with _cache_lock:
            entry = _status_cache.get(cache_key)
            if entry and (now - entry["fetched_at"]) < _CACHE_TTL_SECONDS:
                logger.info("GET /api/pipeline/status served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
                return {**entry["data"], "cached": True}

    settings = get_settings()
    executions = aws_client.list_batch_executions(max_results=limit)

    selected_arn = execution_arn or (executions[0]["execution_arn"] if executions else None)
    selected_detail: dict[str, Any] | None = None
    steps = [
        {
            "id": key,
            "label": label,
            "description": desc,
            "status": "PENDING",
            "started_at": None,
            "completed_at": None,
            "error": None,
        }
        for key, label, desc in PIPELINE_STEPS
    ]

    if selected_arn:
        try:
            selected_detail = aws_client.get_execution_details(selected_arn)
            steps = _derive_step_statuses(
                selected_detail["status"], selected_detail.get("events", [])
            )
        except Exception as exc:
            logger.warning("Could not load execution history for %s: %s", selected_arn, exc)

    payload = {
        "state_machine_arn": settings.step_function_arn,
        "region": settings.aws_region,
        "executions": executions,
        "selected_execution": (
            {
                "execution_arn": selected_detail["execution_arn"],
                "name": selected_detail["name"],
                "status": selected_detail["status"],
                "start_date": selected_detail["start_date"],
                "stop_date": selected_detail["stop_date"],
                "error": selected_detail.get("error"),
                "cause": selected_detail.get("cause"),
            }
            if selected_detail
            else (executions[0] if executions else None)
        ),
        "steps": steps,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
    with _cache_lock:
        if len(_status_cache) > 32:
            _status_cache.clear()
        _status_cache[cache_key] = {"data": payload, "fetched_at": time.monotonic()}
    return {**payload, "cached": False}
