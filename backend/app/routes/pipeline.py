from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from app.aws_client import aws_client
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/pipeline", tags=["pipeline"])

# 5-minute in-memory TTL cache for status checks (cleared immediately on manual start/stop).
_CACHE_TTL_SECONDS = 300.0
_cache_lock = threading.Lock()
_status_cache: dict[tuple[Any, ...], dict[str, Any]] = {}

PIPELINE_STEPS = [
    ("BronzeToSilver", "Bronze to Silver", "Cleanses raw POS & batch files into typed Silver Parquet tables."),
    ("SilverToGold", "Silver to Gold", "Builds curated fact and dimension Gold layer datasets."),
    ("GoldToRedshift", "Gold to Redshift", "Loads Gold warehouse tables into Amazon Redshift Serverless."),
]


def _normalize_state_name(name: str | None) -> str:
    if not name:
        return ""
    return name.lower().replace("_", "").replace("-", "").replace(" ", "")


def _derive_step_statuses(execution_status: str, events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Map AWS Step Functions execution status & history events to the 3 visual pipeline stages."""
    overall = (execution_status or "PENDING").upper()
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

    def match_key(state_name: str | None) -> str | None:
        norm = _normalize_state_name(state_name)
        if not norm:
            return None
        for key, _, _ in PIPELINE_STEPS:
            key_norm = _normalize_state_name(key)
            if key_norm in norm or norm in key_norm:
                return key
        if "bronze" in norm or ("silver" in norm and "gold" not in norm):
            return "BronzeToSilver"
        if "gold" in norm and "redshift" not in norm:
            return "SilverToGold"
        if "redshift" in norm or "load" in norm:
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
        elif "Aborted" in ev_type:
            step["status"] = "ABORTED"
            step["completed_at"] = ts
            step["error"] = ev.get("error") or ev.get("cause") or "Step aborted"
        elif "Failed" in ev_type or "TimedOut" in ev_type:
            step["status"] = "FAILED"
            step["completed_at"] = ts
            step["error"] = ev.get("error") or ev.get("cause") or "Step failed"

    # Guarantee accurate visual card states even when get_execution_history is unavailable/truncated.
    if overall == "SUCCEEDED":
        for key, _, _ in PIPELINE_STEPS:
            if step_map[key]["status"] not in {"FAILED", "ABORTED"}:
                step_map[key]["status"] = "SUCCEEDED"
    elif overall == "ABORTED":
        for key, _, _ in PIPELINE_STEPS:
            if step_map[key]["status"] in {"PENDING", "RUNNING"}:
                step_map[key]["status"] = "ABORTED"
    elif overall in {"FAILED", "TIMED_OUT"}:
        statuses = [step_map[k]["status"] for k, _, _ in PIPELINE_STEPS]
        if "FAILED" not in statuses:
            for key, _, _ in PIPELINE_STEPS:
                if step_map[key]["status"] != "SUCCEEDED":
                    step_map[key]["status"] = "FAILED"
                    break
    elif overall == "RUNNING":
        statuses = [step_map[k]["status"] for k, _, _ in PIPELINE_STEPS]
        if "RUNNING" not in statuses:
            for key, _, _ in PIPELINE_STEPS:
                if step_map[key]["status"] == "PENDING":
                    step_map[key]["status"] = "RUNNING"
                    break

    return [step_map[k] for k, _, _ in PIPELINE_STEPS]


class StartPipelineRequest(BaseModel):
    note: str | None = None


class StopPipelineRequest(BaseModel):
    execution_arn: str = Field(min_length=10)


@router.post("/start")
def start_pipeline(body: StartPipelineRequest | None = None) -> dict[str, Any]:
    """Trigger the novamart-batch-pipeline AWS Step Functions state machine."""
    now_tag = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    exec_name = f"novamart-console-{now_tag}"
    input_payload = {
        "trigger": "novamart-store-console",
        "requested_at": datetime.now(timezone.utc).isoformat(),
        "note": (body.note if body and body.note else "Manual run from Data Sync"),
    }
    started = aws_client.start_batch_execution(input_payload=input_payload, name=exec_name)
    with _cache_lock:
        _status_cache.clear()
    return {
        "status": "RUNNING",
        "name": exec_name,
        "execution_arn": started["execution_arn"],
        "start_date": started["start_date"],
        "message": "Warehouse sync execution started on AWS Step Functions.",
    }


@router.post("/stop")
def stop_pipeline(body: StopPipelineRequest) -> dict[str, Any]:
    """Abort a running Step Functions execution and best-effort stop active Glue job runs."""
    result = aws_client.stop_batch_execution(body.execution_arn.strip())
    with _cache_lock:
        _status_cache.clear()
    return {
        "status": "ABORTED",
        "execution_arn": result["execution_arn"],
        "stop_date": result["stop_date"],
        "glue_jobs_stopped": result["glue_jobs_stopped"],
        "glue_warning": result["glue_warning"],
        "message": "Execution aborted on AWS Step Functions.",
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
                logger.info(
                    "GET /api/pipeline/status served from cache in %d ms",
                    int((time.perf_counter() - req_start) * 1000),
                )
                return {**entry["data"], "cached": True}

    settings = get_settings()
    executions = aws_client.list_batch_executions(max_results=limit)

    selected_summary = None
    if execution_arn:
        selected_summary = next(
            (ex for ex in executions if ex["execution_arn"] == execution_arn), None
        )
    if selected_summary is None and executions:
        selected_summary = executions[0]

    selected_arn = execution_arn or (selected_summary["execution_arn"] if selected_summary else None)
    selected_detail: dict[str, Any] | None = None

    if selected_arn:
        try:
            selected_detail = aws_client.get_execution_details(selected_arn)
        except Exception as exc:
            logger.warning("Could not describe execution %s: %s", selected_arn, exc)

    effective_status = (
        selected_detail["status"]
        if selected_detail
        else (selected_summary["status"] if selected_summary else "PENDING")
    )
    events = selected_detail.get("events", []) if selected_detail else []
    steps = _derive_step_statuses(effective_status, events)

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
            else selected_summary
        ),
        "steps": steps,
        "history_unavailable": bool(selected_detail.get("history_unavailable"))
        if selected_detail
        else False,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
    with _cache_lock:
        if len(_status_cache) > 32:
            _status_cache.clear()
        _status_cache[cache_key] = {"data": payload, "fetched_at": time.monotonic()}
    logger.info(
        "GET /api/pipeline/status completed in %d ms (status=%s, history_unavailable=%s)",
        int((time.perf_counter() - req_start) * 1000),
        effective_status,
        payload["history_unavailable"],
    )
    return {**payload, "cached": False}
