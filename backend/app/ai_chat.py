from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from typing import Any

import httpx

from app.aws_client import aws_client
from app.config import get_settings

logger = logging.getLogger(__name__)

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"

FORBIDDEN_KEYWORDS = (
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "CREATE",
    "TRUNCATE",
    "GRANT",
    "REVOKE",
    "MERGE",
    "CALL",
    "EXEC",
    "EXECUTE",
    "COPY",
    "UNLOAD",
    "VACUUM",
    "ANALYZE",
    "SET",
    "INTO",
    "COMMENT",
    "LOCK",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "PREPARE",
    "DEALLOCATE",
    "RESET",
    "DISCARD",
    "SHOW",
)

FORBIDDEN_RE = re.compile(
    r"\b(" + "|".join(FORBIDDEN_KEYWORDS) + r")\b", flags=re.IGNORECASE
)

FALLBACK_HTTP_STATUSES = {401, 402, 403, 408, 429, 500, 502, 503, 504}

DESTRUCTIVE_REFUSAL_MESSAGE = (
    "I can only run read-only analytics queries (SELECT). "
    "Write or delete operations are blocked."
)

# Pre-LLM guard: catch explicit SQL write/DDL keywords and destructive natural-language intents
# before spending an OpenRouter API call or touching Redshift.
_DESTRUCTIVE_INTENT_RE = re.compile(
    r"\b("
    r"delete|drop|truncate|update|insert|alter|grant|revoke|wipe|purge|"
    r"delete\s+all|remove\s+all|clear\s+(?:the\s+)?table|clear\s+all|"
    r"erase\s+(?:all|data|table|records|bills)|empty\s+(?:the\s+)?table|"
    r"create\s+(?:table|schema|view|database|index)|"
    r"reset\s+(?:the\s+)?(?:db|database|table|data)|"
    r"modify\s+(?:price|prices|data|record|records|table|bill|bills)|"
    r"change\s+(?:the\s+)?(?:price|prices|stock|table)"
    r")\b",
    flags=re.IGNORECASE,
)


def has_destructive_intent(question: str) -> bool:
    """Return True if the user prompt asks for a write, schema change, or destructive operation."""
    text = (question or "").strip()
    if not text:
        return False
    # Allow harmless analytical questions like "show update date" only? Better to stay strict on
    # core destructive SQL/write verbs as requested.
    return bool(_DESTRUCTIVE_INTENT_RE.search(text))


class AIChatError(RuntimeError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _strip_sql_comments_and_literals(sql: str) -> str:
    """Remove block comments, line comments, and quoted string literals for safe inspection."""
    # Remove /* ... */ comments
    cleaned = re.sub(r"/\*.*?\*/", " ", sql, flags=re.DOTALL)
    # Remove -- ... line comments
    cleaned = re.sub(r"--[^\n]*", " ", cleaned)
    # Remove single-quoted string literals (handling escaped '' quotes)
    cleaned = re.sub(r"'(?:''|[^'])*'", " '' ", cleaned)
    return cleaned


def is_free_openrouter_model(model: str) -> bool:
    """Strictly allow only OpenRouter's free router or explicitly ':free' model variants."""
    normalized = (model or "").strip().lower()
    return normalized == "openrouter/free" or normalized.endswith(":free")


def _strip_reasoning_tags(text: str) -> str:
    """Remove <think>...</think> blocks emitted by free reasoning models."""
    return re.sub(r"<think>.*?</think>", "", text or "", flags=re.IGNORECASE | re.DOTALL).strip()


def _extract_message_text(message: Any) -> str:
    """Safely extract plain text from OpenRouter message.content (str, list of parts, or None)."""
    if not isinstance(message, dict):
        return ""
    raw = message.get("content")
    if isinstance(raw, str):
        return _strip_reasoning_tags(raw)
    if isinstance(raw, list):
        parts: list[str] = []
        for part in raw:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict) and part.get("text"):
                parts.append(str(part["text"]))
        return _strip_reasoning_tags("\n".join(parts))
    return ""


def _extract_sql_from_llm(content: str) -> str:
    text = _strip_reasoning_tags(content)
    fence_match = re.search(r"```(?:sql)?\s*(.*?)```", text, flags=re.IGNORECASE | re.DOTALL)
    if fence_match:
        text = fence_match.group(1).strip()
    # Handle any stray leading/trailing backtick fences left by partial formatting
    text = re.sub(r"^```(?:sql)?\s*", "", text, flags=re.IGNORECASE).strip()
    text = re.sub(r"\s*```$", "", text).strip()
    # Try JSON envelope if model returned JSON despite instructions
    if text.startswith("{") and text.endswith("}"):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict) and obj.get("sql"):
                text = str(obj["sql"]).strip()
        except json.JSONDecodeError:
            pass
    return text.strip()


def validate_read_only_sql(raw_sql: str) -> str:
    """Enforce strictly single-statement read-only SELECT/WITH SQL for Amazon Redshift."""
    sql = _extract_sql_from_llm(raw_sql)
    if not sql:
        raise AIChatError("AI did not return a SQL query.", status_code=422)

    # Reject any semicolon inside the query; allow at most one trailing semicolon.
    stripped = sql.rstrip()
    if stripped.endswith(";"):
        stripped = stripped[:-1].rstrip()

    sanitized = _strip_sql_comments_and_literals(stripped)
    if ";" in sanitized:
        raise AIChatError(
            "Blocked unsafe SQL: multiple statements / semicolons are not permitted.",
            status_code=400,
        )

    compact = sanitized.strip()
    if not compact:
        raise AIChatError("Blocked empty SQL statement.", status_code=400)

    first_token = compact.split()[0].upper()
    if first_token not in {"SELECT", "WITH"}:
        raise AIChatError(
            f"Blocked unsafe SQL: only SELECT queries are allowed (got {first_token}).",
            status_code=400,
        )

    match = FORBIDDEN_RE.search(compact)
    if match:
        raise AIChatError(
            f"Blocked unsafe SQL: forbidden keyword '{match.group(1).upper()}' detected.",
            status_code=400,
        )

    return stripped


def _build_schema_context(mode: str, schema_name: str, tables: dict[str, list[dict[str, str]]]) -> str:
    stream_tables = {"pos_bills", "pos_bill_items", "gold_dim_product"}
    lines: list[str] = []

    for table_name in sorted(tables.keys()):
        lower = table_name.lower()
        if mode == "stream" and lower not in stream_tables:
            continue
        if mode == "batch" and lower in {"pos_bills", "pos_bill_items"}:
            continue
        cols = ", ".join(f"{c['name']} ({c['type']})" for c in tables[table_name])
        lines.append(f"- {schema_name}.{table_name}: {cols}")

    if not lines:
        # Fall back to full schema list if mode filter matched nothing
        for table_name in sorted(tables.keys()):
            cols = ", ".join(f"{c['name']} ({c['type']})" for c in tables[table_name])
            lines.append(f"- {schema_name}.{table_name}: {cols}")

    if not lines:
        return (
            f"- {schema_name}.gold_dim_product: product_key, product_name, category, brand, pack_size, gst_rate_pct, mrp, list_price\n"
            f"- {schema_name}.pos_bills: event_id, bill_id, store_key, customer_key, bill_ts, payment_mode, subtotal, total_discount, taxable_amount, total_gst, round_off, grand_total\n"
            f"- {schema_name}.pos_bill_items: event_id, bill_id, line_no, product_key, quantity, unit_price, discount_pct, taxable_value, gst_rate_pct, gst_amount, line_total"
        )
    return "\n".join(lines)


def _should_fallback_body(data: Any) -> str | None:
    if not isinstance(data, dict):
        return None
    err = data.get("error")
    if isinstance(err, dict):
        code = err.get("code")
        msg = str(err.get("message", "OpenRouter error"))
        if code in FALLBACK_HTTP_STATUSES or any(
            token in msg.lower()
            for token in ("rate limit", "quota", "insufficient", "credit", "unauthorized", "invalid api key", "overloaded")
        ):
            return msg
    return None


async def call_openrouter_with_fallback(
    messages: list[dict[str, str]],
    temperature: float = 0.0,
    max_tokens: int = 1280,
) -> dict[str, Any]:
    """
    Call OpenRouter free models only, with retry on empty content and automatic failover
    from OPENROUTER_API_KEY_1 to OPENROUTER_API_KEY_2.
    """
    settings = get_settings()
    model_id = settings.openrouter_model.strip() or "openrouter/free"

    # Hard guarantee: refuse to send requests to any paid OpenRouter model.
    if not is_free_openrouter_model(model_id):
        raise AIChatError(
            f"Blocked paid OpenRouter model '{model_id}'. Only completely free models "
            "('openrouter/free' or model IDs ending with ':free') are allowed.",
            status_code=400,
        )

    candidates: list[tuple[str, str]] = []
    if settings.openrouter_api_key_1:
        candidates.append(("key_1", settings.openrouter_api_key_1))
    if settings.openrouter_api_key_2:
        candidates.append(("key_2", settings.openrouter_api_key_2))

    if not candidates:
        raise AIChatError(
            "No OpenRouter API keys configured. Set OPENROUTER_API_KEY_1 (and optionally "
            "OPENROUTER_API_KEY_2) in backend/.env.",
            status_code=503,
        )

    errors: list[str] = []
    fallback_reason: str | None = None
    max_empty_retries = 2

    async with httpx.AsyncClient(timeout=50.0) as client:
        for idx, (slot, api_key) in enumerate(candidates):
            headers = {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": settings.frontend_origin,
                "X-Title": "NovaMart Store Console",
            }
            payload = {
                "model": model_id,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }

            for attempt in range(max_empty_retries):
                try:
                    resp = await client.post(OPENROUTER_URL, headers=headers, json=payload)
                except httpx.HTTPError as exc:
                    reason = f"{slot} network/timeout error: {exc}"
                    logger.warning("OpenRouter %s", reason)
                    errors.append(reason)
                    fallback_reason = reason
                    break

                if resp.status_code != 200:
                    body_snippet = resp.text[:300]
                    reason = f"{slot} HTTP {resp.status_code}: {body_snippet}"
                    logger.warning("OpenRouter failed (%s)", reason)
                    errors.append(reason)
                    fallback_reason = f"{slot} returned HTTP {resp.status_code}"
                    break

                try:
                    data = resp.json()
                except ValueError as exc:
                    reason = f"{slot} invalid JSON response: {exc}"
                    logger.warning("OpenRouter failed (%s)", reason)
                    errors.append(reason)
                    fallback_reason = reason
                    break

                body_err = _should_fallback_body(data)
                if body_err:
                    reason = f"{slot} API error: {body_err}"
                    logger.warning("OpenRouter failed (%s)", reason)
                    errors.append(reason)
                    fallback_reason = reason
                    break

                choices = data.get("choices") or []
                if not choices:
                    reason = f"{slot} returned empty choices (attempt {attempt + 1}/{max_empty_retries})"
                    logger.warning("OpenRouter %s", reason)
                    if attempt + 1 < max_empty_retries:
                        await asyncio.sleep(0.4)
                        continue
                    errors.append(reason)
                    fallback_reason = f"{slot} returned empty choices"
                    break

                content = _extract_message_text(choices[0].get("message"))
                if not content:
                    finish_reason = choices[0].get("finish_reason")
                    reason = (
                        f"{slot} returned empty content (finish_reason={finish_reason}, "
                        f"attempt {attempt + 1}/{max_empty_retries})"
                    )
                    logger.warning("OpenRouter %s", reason)
                    if attempt + 1 < max_empty_retries:
                        # Slightly raise token budget on retry in case a reasoning model hit max_tokens.
                        payload["max_tokens"] = min(max_tokens + 512, 2048)
                        await asyncio.sleep(0.4)
                        continue
                    errors.append(reason)
                    fallback_reason = f"{slot} returned empty content"
                    break

                return {
                    "content": content,
                    "key_used": slot,
                    "fallback_triggered": idx > 0,
                    "fallback_reason": fallback_reason if idx > 0 else None,
                    "model": data.get("model") or model_id,
                }

    raise AIChatError(
        "The free AI model returned an empty or unavailable response across configured keys. "
        "Please try asking again in a moment.",
        status_code=502,
    )


async def run_ai_analytics_chat(question: str, mode: str = "all") -> dict[str, Any]:
    """Translate natural language question -> safe Redshift SQL -> execute -> plain-English answer."""
    settings = get_settings()
    normalized_mode = mode.lower().strip()
    if normalized_mode not in {"all", "stream", "batch"}:
        normalized_mode = "all"

    started = time.perf_counter()

    # Pre-LLM destructive-intent guard: reject write/delete prompts immediately
    # without calling OpenRouter or touching Redshift.
    if has_destructive_intent(question):
        logger.info("AI Chat blocked destructive prompt before LLM call: %r", question[:80])
        return {
            "answer": DESTRUCTIVE_REFUSAL_MESSAGE,
            "sql": None,
            "mode": normalized_mode,
            "row_count": 0,
            "columns": [],
            "rows": [],
            "key_used": "guard",
            "sql_key_used": None,
            "summary_key_used": None,
            "fallback_triggered": False,
            "fallback_reason": None,
            "model": "read-only-guard",
            "blocked": True,
            "execution_time_ms": int((time.perf_counter() - started) * 1000),
            "schema_warning": None,
        }

    # Use cached schema metadata so the LLM writes valid Redshift column/table names.
    schema_warning: str | None = None
    try:
        tables = await asyncio.to_thread(aws_client.get_schema_metadata, False)
    except Exception as exc:
        logger.warning("Could not fetch live Redshift schema for AI chat: %s", exc)
        tables = {}
        schema_warning = str(exc)

    schema_context = _build_schema_context(normalized_mode, settings.redshift_schema, tables)

    sql_system_prompt = f"""You are a senior Amazon Redshift SQL analyst for NovaMart Retail POS.
Your job is to output EXACTLY ONE valid read-only Amazon Redshift SELECT query (or WITH ... SELECT) that answers the user's question.

Rules:
1. Use ONLY the schema `{settings.redshift_schema}` and ONLY the tables/columns listed below.
2. NEVER generate INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, TRUNCATE, GRANT, REVOKE, COPY, UNLOAD, or multiple statements.
3. Do NOT include any markdown explanation — return ONLY the SQL query (no prose, no trailing semicolon).
4. Always qualify table names with `{settings.redshift_schema}.<table>`.
5. Include `LIMIT 50` for detail/ranking queries so results stay concise.
6. Use Redshift-compatible SQL syntax (e.g., `CURRENT_DATE`, `DATE_TRUNC`, `CAST(... AS DECIMAL(12,2))`, `ROUND(..., 2)`, `COALESCE`, `ILIKE`).
7. When mode is `stream`, prefer `{settings.redshift_schema}.pos_bills` and `{settings.redshift_schema}.pos_bill_items` (joined to `{settings.redshift_schema}.gold_dim_product` for product names/categories).
8. When mode is `batch`, prefer the batch warehouse fact/dimension tables.
9. When mode is `all`, use whichever table(s) best answer the question (or compare stream vs batch with UNION ALL / CTEs if asked).

Available tables in schema `{settings.redshift_schema}` (mode={normalized_mode}):
{schema_context}
"""

    sql_resp = await call_openrouter_with_fallback(
        messages=[
            {"role": "system", "content": sql_system_prompt},
            {"role": "user", "content": question.strip()},
        ],
        temperature=0.0,
        max_tokens=1536,
    )

    generated_sql = validate_read_only_sql(sql_resp["content"])

    # Execute the validated read-only SQL via Redshift Data API without blocking the event loop
    query_result = await asyncio.to_thread(aws_client.execute_query, generated_sql, None, 45.0, 50)

    preview_rows = query_result["rows"][:25]
    summary_payload = {
        "question": question.strip(),
        "mode": normalized_mode,
        "columns": query_result["columns"],
        "total_rows_returned": query_result["row_count"],
        "sample_rows": preview_rows,
    }

    answer_system_prompt = (
        "You are NovaMart Store Console's concise retail analytics assistant. "
        "Summarize the SQL query results in clear, plain English for a store manager. "
        "Use INR (₹) formatting when referring to revenue, sales, GST, MRP, or prices. "
        "Be accurate and concise (2-4 sentences or short bullet points). "
        "If the result set is empty, clearly state that no matching records were found. "
        "Do not invent numbers not present in the results."
    )

    answer_resp = await call_openrouter_with_fallback(
        messages=[
            {"role": "system", "content": answer_system_prompt},
            {
                "role": "user",
                "content": f"Query result JSON:\n{json.dumps(summary_payload, default=str)}",
            },
        ],
        temperature=0.2,
        max_tokens=1280,
    )

    # Track fallback if either step required key_2
    fallback_triggered = bool(sql_resp["fallback_triggered"] or answer_resp["fallback_triggered"])
    key_used = "key_2" if fallback_triggered or answer_resp["key_used"] == "key_2" or sql_resp["key_used"] == "key_2" else "key_1"
    fallback_reason = sql_resp["fallback_reason"] or answer_resp["fallback_reason"]

    elapsed_ms = int((time.perf_counter() - started) * 1000)

    return {
        "answer": answer_resp["content"].strip(),
        "sql": generated_sql,
        "mode": normalized_mode,
        "row_count": query_result["row_count"],
        "columns": query_result["columns"],
        "rows": query_result["rows"][:50],
        "key_used": key_used,
        "sql_key_used": sql_resp["key_used"],
        "summary_key_used": answer_resp["key_used"],
        "fallback_triggered": fallback_triggered,
        "fallback_reason": fallback_reason,
        "model": answer_resp["model"],
        "execution_time_ms": elapsed_ms,
        "schema_warning": schema_warning,
    }
