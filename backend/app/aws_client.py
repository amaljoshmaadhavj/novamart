from __future__ import annotations

import base64
import json
import logging
import re
import threading
import time
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError

from app.config import get_settings

logger = logging.getLogger(__name__)

_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class AWSServiceError(RuntimeError):
    """Structured error raised for AWS Data API, Firehose, or Step Functions failures."""

    def __init__(self, message: str, service: str = "aws", code: str | None = None, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.service = service
        self.code = code
        self.status_code = status_code


def quote_ident(name: str) -> str:
    if not _IDENTIFIER_RE.match(name):
        raise ValueError(f"Unsafe SQL identifier: {name!r}")
    return f'"{name}"'


def _convert_redshift_field(field: dict[str, Any]) -> Any:
    if field.get("isNull"):
        return None
    if "stringValue" in field:
        return field["stringValue"]
    if "longValue" in field:
        return field["longValue"]
    if "doubleValue" in field:
        return field["doubleValue"]
    if "booleanValue" in field:
        return field["booleanValue"]
    if "blobValue" in field:
        blob = field["blobValue"]
        if isinstance(blob, (bytes, bytearray)):
            return base64.b64encode(blob).decode("ascii")
        return str(blob)
    if "arrayValue" in field:
        return [_convert_redshift_field(item) for item in field["arrayValue"]]
    return None


def param_str(name: str, value: str) -> dict[str, str]:
    return {"name": name, "value": str(value)}


def param_num(name: str, value: int | float) -> dict[str, str]:
    return {"name": name, "value": str(value)}


class NovaMartAWSClient:
    """Thread-safe lazy AWS client wrapper for Redshift Data API, Firehose, and Step Functions."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._redshift_data = None
        self._firehose = None
        self._sfn = None
        self._glue = None

        # In-memory TTL cache for schema discovery to protect Redshift RPU credits.
        self._schema_cache_data: dict[str, list[dict[str, str]]] | None = None
        self._schema_cache_ts: float = 0.0
        self._schema_fetch_lock = threading.Lock()

    def _get_redshift_client(self):
        if self._redshift_data is None:
            with self._lock:
                if self._redshift_data is None:
                    settings = get_settings()
                    self._redshift_data = boto3.client(
                        "redshift-data", region_name=settings.aws_region
                    )
        return self._redshift_data

    def _get_firehose_client(self):
        if self._firehose is None:
            with self._lock:
                if self._firehose is None:
                    settings = get_settings()
                    self._firehose = boto3.client(
                        "firehose", region_name=settings.aws_region
                    )
        return self._firehose

    def _get_sfn_client(self):
        if self._sfn is None:
            with self._lock:
                if self._sfn is None:
                    settings = get_settings()
                    self._sfn = boto3.client(
                        "stepfunctions", region_name=settings.aws_region
                    )
        return self._sfn

    def _get_glue_client(self):
        if self._glue is None:
            with self._lock:
                if self._glue is None:
                    settings = get_settings()
                    self._glue = boto3.client(
                        "glue", region_name=settings.aws_region
                    )
        return self._glue

    @staticmethod
    def _wrap_aws_error(exc: Exception, service: str) -> AWSServiceError:
        if isinstance(exc, NoCredentialsError):
            return AWSServiceError(
                "AWS credentials not found. Configure credentials via AWS CLI (`aws configure`), "
                "SSO, or AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY environment variables.",
                service=service,
                code="NoCredentialsError",
                status_code=503,
            )
        if isinstance(exc, ClientError):
            err = exc.response.get("Error", {})
            code = err.get("Code", "ClientError")
            msg = err.get("Message", str(exc))
            status = 503 if code in {"ExpiredToken", "ExpiredTokenException", "UnrecognizedClientException"} else 502
            return AWSServiceError(f"{service} error ({code}): {msg}", service=service, code=code, status_code=status)
        if isinstance(exc, BotoCoreError):
            return AWSServiceError(f"{service} connection error: {exc}", service=service, code=type(exc).__name__, status_code=502)
        return AWSServiceError(f"{service} unexpected error: {exc}", service=service, status_code=500)

    def execute_query(
        self,
        sql: str,
        parameters: list[dict[str, str]] | None = None,
        timeout_seconds: float = 45.0,
        max_rows: int | None = None,
    ) -> dict[str, Any]:
        """Run a SQL statement using the public Amazon Redshift Data API."""
        settings = get_settings()
        client = self._get_redshift_client()
        started = time.perf_counter()

        req: dict[str, Any] = {
            "WorkgroupName": settings.redshift_workgroup,
            "Database": settings.redshift_database,
            "Sql": sql,
        }
        if parameters:
            req["Parameters"] = parameters

        try:
            response = client.execute_statement(**req)
            statement_id = response["Id"]
        except Exception as exc:
            raise self._wrap_aws_error(exc, "redshift-data") from exc

        poll_interval = 0.25
        deadline = time.monotonic() + timeout_seconds
        status_info: dict[str, Any] = {}

        while time.monotonic() < deadline:
            try:
                status_info = client.describe_statement(Id=statement_id)
            except Exception as exc:
                raise self._wrap_aws_error(exc, "redshift-data") from exc

            status = status_info.get("Status")
            if status == "FINISHED":
                break
            if status in {"FAILED", "ABORTED"}:
                error_msg = status_info.get("Error") or f"Query {status}"
                raise AWSServiceError(
                    f"Redshift query {status.lower()}: {error_msg}",
                    service="redshift-data",
                    code=status,
                    status_code=400,
                )
            time.sleep(poll_interval)
        else:
            try:
                client.cancel_statement(Id=statement_id)
            except Exception:
                pass
            raise AWSServiceError(
                f"Redshift query timed out after {timeout_seconds:.0f}s (statement {statement_id}).",
                service="redshift-data",
                code="QueryTimeout",
                status_code=504,
            )

        columns: list[str] = []
        rows: list[dict[str, Any]] = []
        total_rows = int(status_info.get("ResultRows", 0) or 0)

        if status_info.get("HasResultSet"):
            next_token: str | None = None
            while True:
                page_req: dict[str, Any] = {"Id": statement_id}
                if next_token:
                    page_req["NextToken"] = next_token
                try:
                    page = client.get_statement_result(**page_req)
                except Exception as exc:
                    raise self._wrap_aws_error(exc, "redshift-data") from exc

                if not columns:
                    columns = [
                        col.get("label") or col.get("name") or f"col_{idx}"
                        for idx, col in enumerate(page.get("ColumnMetadata", []))
                    ]
                    if page.get("TotalNumRows") is not None:
                        total_rows = int(page["TotalNumRows"])

                for record in page.get("Records", []):
                    row = {
                        columns[idx]: _convert_redshift_field(field)
                        for idx, field in enumerate(record)
                    }
                    rows.append(row)
                    if max_rows is not None and len(rows) >= max_rows:
                        break

                if max_rows is not None and len(rows) >= max_rows:
                    break
                next_token = page.get("NextToken")
                if not next_token:
                    break

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        row_count = total_rows if total_rows >= len(rows) else len(rows)
        sql_preview = " ".join(sql.split())[:90]
        logger.info(
            "Redshift query completed in %d ms (rows=%d, stmt=%s, sql=%s)",
            elapsed_ms,
            row_count,
            statement_id,
            sql_preview,
        )
        return {
            "statement_id": statement_id,
            "columns": columns,
            "rows": rows,
            "row_count": row_count,
            "execution_time_ms": elapsed_ms,
        }

    def get_schema_metadata(self, force_refresh: bool = False) -> dict[str, list[dict[str, str]]]:
        """Return {table_name: [{name, type}, ...]} for the configured schema, cached in memory."""
        settings = get_settings()
        now = time.monotonic()
        with self._lock:
            if (
                not force_refresh
                and self._schema_cache_data is not None
                and (now - self._schema_cache_ts) < settings.schema_cache_ttl_seconds
            ):
                return self._schema_cache_data

        # Serialize cold schema fetches so parallel startup endpoints share one query.
        with self._schema_fetch_lock:
            now = time.monotonic()
            with self._lock:
                if (
                    not force_refresh
                    and self._schema_cache_data is not None
                    and (now - self._schema_cache_ts) < settings.schema_cache_ttl_seconds
                ):
                    return self._schema_cache_data

            sql = """
                SELECT table_name, column_name, data_type, ordinal_position
                FROM information_schema.columns
                WHERE table_schema = :schema_name
                ORDER BY table_name, ordinal_position
            """
            result = self.execute_query(
                sql, parameters=[param_str("schema_name", settings.redshift_schema)]
            )

            tables: dict[str, list[dict[str, str]]] = {}
            for row in result["rows"]:
                tname = str(row["table_name"])
                tables.setdefault(tname, []).append(
                    {
                        "name": str(row["column_name"]),
                        "type": str(row["data_type"]),
                    }
                )

            with self._lock:
                self._schema_cache_data = tables
                self._schema_cache_ts = time.monotonic()

            return tables

    def get_table_columns(self, table_name: str, force_refresh: bool = False) -> list[str]:
        meta = self.get_schema_metadata(force_refresh=force_refresh)
        cols = meta.get(table_name) or meta.get(table_name.lower()) or []
        return [c["name"] for c in cols]

    def find_existing_table(self, candidates: list[str], force_refresh: bool = False) -> str | None:
        meta = self.get_schema_metadata(force_refresh=force_refresh)
        lower_map = {name.lower(): name for name in meta.keys()}
        for candidate in candidates:
            if candidate.lower() in lower_map:
                return lower_map[candidate.lower()]
        return None

    def put_pos_record(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Send a single JSON record with trailing newline delimiter to Amazon Data Firehose."""
        settings = get_settings()
        client = self._get_firehose_client()
        encoded = (json.dumps(payload, default=str, separators=(",", ":")) + "\n").encode("utf-8")

        try:
            response = client.put_record(
                DeliveryStreamName=settings.firehose_stream_name,
                Record={"Data": encoded},
            )
            return {
                "record_id": response.get("RecordId", ""),
                "encrypted": bool(response.get("Encrypted", False)),
                "stream_name": settings.firehose_stream_name,
                "payload_bytes": len(encoded),
            }
        except Exception as exc:
            raise self._wrap_aws_error(exc, "firehose") from exc

    def start_batch_execution(
        self, input_payload: dict[str, Any] | None = None, name: str | None = None
    ) -> dict[str, Any]:
        settings = get_settings()
        client = self._get_sfn_client()
        kwargs: dict[str, Any] = {
            "stateMachineArn": settings.step_function_arn,
            "input": json.dumps(input_payload or {"trigger": "novamart-store-console"}),
        }
        if name:
            kwargs["name"] = name
        try:
            response = client.start_execution(**kwargs)
            return {
                "execution_arn": response["executionArn"],
                "start_date": response["startDate"].isoformat() if response.get("startDate") else None,
            }
        except Exception as exc:
            raise self._wrap_aws_error(exc, "stepfunctions") from exc

    def list_batch_executions(self, max_results: int = 20) -> list[dict[str, Any]]:
        settings = get_settings()
        client = self._get_sfn_client()
        try:
            response = client.list_executions(
                stateMachineArn=settings.step_function_arn,
                maxResults=max_results,
            )
            items = []
            for ex in response.get("executions", []):
                start_dt = ex.get("startDate")
                stop_dt = ex.get("stopDate")
                duration_sec = None
                if start_dt and stop_dt:
                    duration_sec = round((stop_dt - start_dt).total_seconds(), 1)
                items.append(
                    {
                        "execution_arn": ex.get("executionArn", ""),
                        "name": ex.get("name", ""),
                        "status": ex.get("status", "UNKNOWN"),
                        "start_date": start_dt.isoformat() if start_dt else None,
                        "stop_date": stop_dt.isoformat() if stop_dt else None,
                        "duration_seconds": duration_sec,
                    }
                )
            return items
        except Exception as exc:
            raise self._wrap_aws_error(exc, "stepfunctions") from exc

    def stop_batch_execution(self, execution_arn: str) -> dict[str, Any]:
        """Stop a running Step Functions execution and best-effort stop active Glue ETL job runs."""
        client = self._get_sfn_client()
        try:
            response = client.stop_execution(
                executionArn=execution_arn,
                error="USER_CANCELLED",
                cause="Stopped manually from NovaMart Store Console",
            )
        except Exception as exc:
            raise self._wrap_aws_error(exc, "stepfunctions") from exc

        glue_jobs = (
            "novamart_bronze_to_silver",
            "novamart_silver_to_gold",
            "novamart_gold_to_redshift",
        )
        glue_stopped: list[dict[str, Any]] = []
        glue_warning: str | None = None

        try:
            glue = self._get_glue_client()
            for job_name in glue_jobs:
                try:
                    runs_resp = glue.get_job_runs(JobName=job_name, MaxResults=10)
                    active_ids = [
                        r["Id"]
                        for r in runs_resp.get("JobRuns", [])
                        if r.get("JobRunState") in {"RUNNING", "STARTING", "WAITING"} and r.get("Id")
                    ]
                    if active_ids:
                        glue.batch_stop_job_run(JobName=job_name, JobRunIds=active_ids)
                        glue_stopped.append({"job_name": job_name, "run_ids": active_ids})
                except ClientError as exc:
                    err_code = exc.response.get("Error", {}).get("Code", "ClientError")
                    if err_code in {"AccessDeniedException", "AccessDenied"}:
                        glue_warning = (
                            "Step Functions execution stopped, but IAM user lacks Glue stop permissions "
                            "(glue:GetJobRuns / glue:BatchStopJobRun)."
                        )
                        break
                    logger.warning("Could not stop Glue job %s (%s): %s", job_name, err_code, exc)
                except Exception as exc:
                    logger.warning("Best-effort Glue stop failed for %s: %s", job_name, exc)
        except Exception as exc:
            logger.warning("Could not initialize Glue client for best-effort stop: %s", exc)

        return {
            "execution_arn": execution_arn,
            "stop_date": response["stopDate"].isoformat() if response.get("stopDate") else None,
            "glue_jobs_stopped": glue_stopped,
            "glue_warning": glue_warning,
        }

    def get_execution_details(self, execution_arn: str) -> dict[str, Any]:
        client = self._get_sfn_client()
        try:
            desc = client.describe_execution(executionArn=execution_arn)
        except Exception as exc:
            raise self._wrap_aws_error(exc, "stepfunctions") from exc

        events: list[dict[str, Any]] = []
        history_unavailable = False
        try:
            next_token: str | None = None
            while True:
                req: dict[str, Any] = {
                    "executionArn": execution_arn,
                    "maxResults": 200,
                    "reverseOrder": False,
                }
                if next_token:
                    req["nextToken"] = next_token
                history = client.get_execution_history(**req)
                for ev in history.get("events", []):
                    state_name = None
                    detail = None
                    ev_type = ev.get("type", "")
                    for key in (
                        "stateEnteredEventDetails",
                        "stateExitedEventDetails",
                        "taskFailedEventDetails",
                        "taskAbortedEventDetails",
                        "taskTimedOutEventDetails",
                        "executionFailedEventDetails",
                        "executionAbortedEventDetails",
                        "lambdaFunctionFailedEventDetails",
                    ):
                        if key in ev:
                            detail = ev[key]
                            state_name = detail.get("name")
                            break
                    events.append(
                        {
                            "id": ev.get("id"),
                            "type": ev_type,
                            "timestamp": ev["timestamp"].isoformat() if ev.get("timestamp") else None,
                            "state_name": state_name,
                            "error": detail.get("error") if isinstance(detail, dict) else None,
                            "cause": detail.get("cause") if isinstance(detail, dict) else None,
                        }
                    )
                next_token = history.get("nextToken")
                if not next_token or len(events) >= 1000:
                    break
        except Exception as exc:
            history_unavailable = True
            logger.warning(
                "Could not load Step Functions execution history for %s: %s",
                execution_arn,
                exc,
            )

        return {
            "execution_arn": desc.get("executionArn", execution_arn),
            "name": desc.get("name", ""),
            "status": desc.get("status", "UNKNOWN"),
            "start_date": desc["startDate"].isoformat() if desc.get("startDate") else None,
            "stop_date": desc["stopDate"].isoformat() if desc.get("stopDate") else None,
            "error": desc.get("error"),
            "cause": desc.get("cause"),
            "events": events,
            "history_unavailable": history_unavailable,
        }


aws_client = NovaMartAWSClient()
