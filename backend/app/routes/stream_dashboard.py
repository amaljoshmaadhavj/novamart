from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from app.aws_client import aws_client, param_str, quote_ident
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/stream", tags=["stream-dashboard"])

# 5-minute in-memory TTL cache to minimize Redshift RPU usage.
_CACHE_TTL_SECONDS = 300.0
_cache_lock = threading.Lock()
_dashboard_fetch_lock = threading.Lock()
_dashboard_cache: dict[str, Any] = {"data": None, "fetched_at": 0.0}
_bills_cache: dict[tuple[Any, ...], dict[str, Any]] = {}


def _cache_get(store: dict[tuple[Any, ...], dict[str, Any]], key: tuple[Any, ...]) -> dict[str, Any] | None:
    now = time.monotonic()
    with _cache_lock:
        entry = store.get(key)
        if entry and (now - entry["fetched_at"]) < _CACHE_TTL_SECONDS:
            return entry["data"]
    return None


def _cache_set(store: dict[tuple[Any, ...], dict[str, Any]], key: tuple[Any, ...], data: dict[str, Any]) -> None:
    with _cache_lock:
        if len(store) > 64:
            store.clear()
        store[key] = {"data": data, "fetched_at": time.monotonic()}


def _pick_col(cols: list[str], candidates: list[str]) -> str | None:
    lower_map = {c.lower(): c for c in cols}
    for cand in candidates:
        if cand.lower() in lower_map:
            return lower_map[cand.lower()]
    return None


@router.get("/dashboard")
def get_stream_dashboard(refresh: bool = Query(default=False)) -> dict[str, Any]:
    """Query novamart.pos_bills and novamart.pos_bill_items concurrently with 5-minute caching."""
    req_start = time.perf_counter()
    now = time.monotonic()
    with _cache_lock:
        if (
            not refresh
            and _dashboard_cache["data"] is not None
            and (now - _dashboard_cache["fetched_at"]) < _CACHE_TTL_SECONDS
        ):
            logger.info("GET /api/stream/dashboard served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
            return {**_dashboard_cache["data"], "cached": True}

    with _dashboard_fetch_lock:
        now = time.monotonic()
        with _cache_lock:
            if (
                not refresh
                and _dashboard_cache["data"] is not None
                and (now - _dashboard_cache["fetched_at"]) < _CACHE_TTL_SECONDS
            ):
                return {**_dashboard_cache["data"], "cached": True}

        settings = get_settings()
        schema_q = quote_ident(settings.redshift_schema)

        bills_table = aws_client.find_existing_table(["pos_bills"], force_refresh=refresh)
        items_table = aws_client.find_existing_table(["pos_bill_items"])

        if not bills_table:
            empty_res = {
                "tables_ready": False,
                "missing_tables": ["pos_bills"] + ([] if items_table else ["pos_bill_items"]),
                "kpis": {
                    "live_revenue": 0.0,
                    "total_bills": 0,
                    "avg_bill_value": 0.0,
                    "total_gst": 0.0,
                },
                "payment_breakdown": [],
                "revenue_trend": [],
                "top_products": [],
                "recent_bills": [],
                "last_updated": datetime.now(timezone.utc).isoformat(),
            }
            with _cache_lock:
                _dashboard_cache["data"] = empty_res
                _dashboard_cache["fetched_at"] = time.monotonic()
            return {**empty_res, "cached": False}

        bills_q = quote_ident(bills_table)

        def fetch_kpis() -> dict[str, Any]:
            sql = f"""
                SELECT
                    COALESCE(SUM(grand_total), 0) AS live_revenue,
                    COUNT(DISTINCT bill_id) AS total_bills,
                    COALESCE(AVG(grand_total), 0) AS avg_bill_value,
                    COALESCE(SUM(total_gst), 0) AS total_gst
                FROM {schema_q}.{bills_q}
            """
            res = aws_client.execute_query(sql)
            return res["rows"][0] if res["rows"] else {}

        def fetch_payment_breakdown() -> list[dict[str, Any]]:
            sql = f"""
                SELECT
                    COALESCE(UPPER(payment_mode), 'OTHER') AS payment_mode,
                    COUNT(*) AS bill_count,
                    COALESCE(SUM(grand_total), 0) AS revenue
                FROM {schema_q}.{bills_q}
                GROUP BY COALESCE(UPPER(payment_mode), 'OTHER')
                ORDER BY revenue DESC
            """
            res = aws_client.execute_query(sql)
            return [
                {
                    "payment_mode": r.get("payment_mode") or "OTHER",
                    "bill_count": int(r.get("bill_count") or 0),
                    "revenue": round(float(r.get("revenue") or 0), 2),
                }
                for r in res["rows"]
            ]

        def fetch_trend() -> list[dict[str, Any]]:
            sql = f"""
                SELECT
                    TO_CHAR(DATE_TRUNC('hour', bill_ts), 'YYYY-MM-DD HH24:00') AS bucket,
                    COUNT(*) AS bill_count,
                    COALESCE(SUM(grand_total), 0) AS revenue,
                    COALESCE(SUM(total_gst), 0) AS gst
                FROM {schema_q}.{bills_q}
                WHERE bill_ts IS NOT NULL
                GROUP BY DATE_TRUNC('hour', bill_ts)
                ORDER BY DATE_TRUNC('hour', bill_ts) DESC
                LIMIT 24
            """
            res = aws_client.execute_query(sql)
            return [
                {
                    "bucket": r.get("bucket") or "",
                    "bill_count": int(r.get("bill_count") or 0),
                    "revenue": round(float(r.get("revenue") or 0), 2),
                    "gst": round(float(r.get("gst") or 0), 2),
                }
                for r in reversed(res["rows"])
            ]

        def fetch_top_products() -> list[dict[str, Any]]:
            if not items_table:
                return []
            items_q = quote_ident(items_table)
            prod_table = aws_client.find_existing_table(["gold_dim_product", "dim_product", "dim_products"])
            if prod_table:
                prod_cols = aws_client.get_table_columns(prod_table)
                pk_col = _pick_col(prod_cols, ["product_key", "product_id", "id"])
                pn_col = _pick_col(prod_cols, ["product_name", "item_name", "name", "title"])
                cat_col = _pick_col(prod_cols, ["category", "category_name", "product_category"])
                if pk_col and pn_col:
                    prod_q = quote_ident(prod_table)
                    cat_expr = f"MAX(p.{quote_ident(cat_col)})" if cat_col else "'General'"
                    top_sql = f"""
                        SELECT
                            CAST(i.product_key AS VARCHAR) AS product_key,
                            MAX(p.{quote_ident(pn_col)}) AS product_name,
                            {cat_expr} AS category,
                            COALESCE(SUM(i.quantity), 0) AS units_sold,
                            COALESCE(SUM(i.line_total), 0) AS revenue
                        FROM {schema_q}.{items_q} i
                        LEFT JOIN {schema_q}.{prod_q} p
                            ON CAST(i.product_key AS VARCHAR) = CAST(p.{quote_ident(pk_col)} AS VARCHAR)
                        GROUP BY i.product_key
                        ORDER BY revenue DESC
                        LIMIT 5
                    """
                else:
                    top_sql = f"""
                        SELECT
                            CAST(product_key AS VARCHAR) AS product_key,
                            'Product ' || CAST(product_key AS VARCHAR) AS product_name,
                            'General' AS category,
                            COALESCE(SUM(quantity), 0) AS units_sold,
                            COALESCE(SUM(line_total), 0) AS revenue
                        FROM {schema_q}.{items_q}
                        GROUP BY product_key
                        ORDER BY revenue DESC
                        LIMIT 5
                    """
            else:
                top_sql = f"""
                    SELECT
                        CAST(product_key AS VARCHAR) AS product_key,
                        'Product ' || CAST(product_key AS VARCHAR) AS product_name,
                        'General' AS category,
                        COALESCE(SUM(quantity), 0) AS units_sold,
                        COALESCE(SUM(line_total), 0) AS revenue
                    FROM {schema_q}.{items_q}
                    GROUP BY product_key
                    ORDER BY revenue DESC
                    LIMIT 5
                """
            try:
                top_res = aws_client.execute_query(top_sql)
                return [
                    {
                        "product_key": r.get("product_key"),
                        "product_name": r.get("product_name") or f"Product {r.get('product_key')}",
                        "category": r.get("category") or "General",
                        "units_sold": int(r.get("units_sold") or 0),
                        "revenue": round(float(r.get("revenue") or 0), 2),
                    }
                    for r in top_res["rows"]
                ]
            except Exception as exc:
                logger.warning("Top live products query failed: %s", exc)
                return []

        def fetch_recent_bills() -> list[dict[str, Any]]:
            sql = f"""
                SELECT
                    event_id,
                    bill_id,
                    store_key,
                    customer_key,
                    bill_ts,
                    payment_mode,
                    subtotal,
                    total_discount,
                    taxable_amount,
                    total_gst,
                    round_off,
                    grand_total
                FROM {schema_q}.{bills_q}
                ORDER BY bill_ts DESC
                LIMIT 12
            """
            return aws_client.execute_query(sql)["rows"]

        with ThreadPoolExecutor(max_workers=5) as pool:
            f_kpi = pool.submit(fetch_kpis)
            f_pay = pool.submit(fetch_payment_breakdown)
            f_trend = pool.submit(fetch_trend)
            f_top = pool.submit(fetch_top_products)
            f_recent = pool.submit(fetch_recent_bills)

            kpi_row = f_kpi.result()
            payment_breakdown = f_pay.result()
            revenue_trend = f_trend.result()
            top_products = f_top.result()
            recent_bills = f_recent.result()

        payload = {
            "tables_ready": True,
            "missing_tables": [] if items_table else ["pos_bill_items"],
            "kpis": {
                "live_revenue": round(float(kpi_row.get("live_revenue") or 0), 2),
                "total_bills": int(kpi_row.get("total_bills") or 0),
                "avg_bill_value": round(float(kpi_row.get("avg_bill_value") or 0), 2),
                "total_gst": round(float(kpi_row.get("total_gst") or 0), 2),
            },
            "payment_breakdown": payment_breakdown,
            "revenue_trend": revenue_trend,
            "top_products": top_products,
            "recent_bills": recent_bills,
            "last_updated": datetime.now(timezone.utc).isoformat(),
        }
        with _cache_lock:
            _dashboard_cache["data"] = payload
            _dashboard_cache["fetched_at"] = time.monotonic()

        logger.info("GET /api/stream/dashboard completed in %d ms (cached=False)", int((time.perf_counter() - req_start) * 1000))
        return {**payload, "cached": False}


@router.get("/bills")
def list_stream_bills(
    search: str | None = Query(default=None),
    payment_mode: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    """Paginated live streamed bills from novamart.pos_bills with 5-minute TTL cache."""
    req_start = time.perf_counter()
    cache_key = (
        (search or "").strip().lower(),
        (payment_mode or "ALL").upper(),
        int(page),
        int(page_size),
    )
    if not refresh:
        cached = _cache_get(_bills_cache, cache_key)
        if cached is not None:
            logger.info("GET /api/stream/bills served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
            return {**cached, "cached": True}

    settings = get_settings()
    bills_table = aws_client.find_existing_table(["pos_bills"], force_refresh=refresh)
    if not bills_table:
        empty = {
            "table_present": False,
            "bills": [],
            "total": 0,
            "page": page,
            "page_size": page_size,
        }
        _cache_set(_bills_cache, cache_key, empty)
        return {**empty, "cached": False}

    schema_q = quote_ident(settings.redshift_schema)
    bills_q = quote_ident(bills_table)
    where_parts: list[str] = []
    params: list[dict[str, str]] = []

    if payment_mode and payment_mode.upper() != "ALL":
        where_parts.append("UPPER(payment_mode) = :pmode")
        params.append(param_str("pmode", payment_mode.upper()))

    if search and search.strip():
        where_parts.append(
            "(LOWER(bill_id) LIKE :q OR LOWER(event_id) LIKE :q OR LOWER(CAST(store_key AS VARCHAR)) LIKE :q)"
        )
        params.append(param_str("q", f"%{search.strip().lower()}%"))

    where_sql = f" WHERE {' AND '.join(where_parts)}" if where_parts else ""
    offset = (page - 1) * page_size

    count_sql = f"SELECT COUNT(*) AS cnt FROM {schema_q}.{bills_q}{where_sql}"
    data_sql = f"""
        SELECT
            event_id,
            bill_id,
            store_key,
            customer_key,
            bill_ts,
            payment_mode,
            subtotal,
            total_discount,
            taxable_amount,
            total_gst,
            round_off,
            grand_total
        FROM {schema_q}.{bills_q}
        {where_sql}
        ORDER BY bill_ts DESC
        LIMIT {int(page_size)} OFFSET {int(offset)}
    """

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_count = pool.submit(aws_client.execute_query, count_sql, params or None)
        f_data = pool.submit(aws_client.execute_query, data_sql, params or None)
        count_res = f_count.result()
        data_res = f_data.result()

    total = int(count_res["rows"][0]["cnt"]) if count_res["rows"] else 0

    result = {
        "table_present": True,
        "bills": data_res["rows"],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
    _cache_set(_bills_cache, cache_key, result)
    logger.info("GET /api/stream/bills completed in %d ms (cached=False, total=%d)", int((time.perf_counter() - req_start) * 1000), total)
    return {**result, "cached": False}


@router.get("/bills/{bill_id}")
def get_stream_bill_detail(bill_id: str) -> dict[str, Any]:
    """Retrieve a single streamed bill header and its line items."""
    req_start = time.perf_counter()
    settings = get_settings()
    schema_q = quote_ident(settings.redshift_schema)
    bills_table = aws_client.find_existing_table(["pos_bills"])
    items_table = aws_client.find_existing_table(["pos_bill_items"])

    if not bills_table:
        raise HTTPException(status_code=404, detail="Table novamart.pos_bills not found.")

    bill_sql = f"""
        SELECT * FROM {schema_q}.{quote_ident(bills_table)}
        WHERE bill_id = :bill_id
        LIMIT 1
    """

    item_sql = None
    if items_table:
        prod_table = aws_client.find_existing_table(["gold_dim_product", "dim_product", "dim_products"])
        items_q = quote_ident(items_table)
        if prod_table:
            prod_cols = aws_client.get_table_columns(prod_table)
            pk_col = _pick_col(prod_cols, ["product_key", "product_id", "id"])
            pn_col = _pick_col(prod_cols, ["product_name", "item_name", "name", "title"])
            brand_col = _pick_col(prod_cols, ["brand", "brand_name"])
            if pk_col and pn_col:
                brand_expr = f"p.{quote_ident(brand_col)} AS brand," if brand_col else "'' AS brand,"
                item_sql = f"""
                    SELECT
                        i.*,
                        p.{quote_ident(pn_col)} AS product_name,
                        {brand_expr}
                        i.line_no AS _ord
                    FROM {schema_q}.{items_q} i
                    LEFT JOIN {schema_q}.{quote_ident(prod_table)} p
                        ON CAST(i.product_key AS VARCHAR) = CAST(p.{quote_ident(pk_col)} AS VARCHAR)
                    WHERE i.bill_id = :bill_id
                    ORDER BY i.line_no ASC
                """
            else:
                item_sql = f"""
                    SELECT * FROM {schema_q}.{items_q}
                    WHERE bill_id = :bill_id
                    ORDER BY line_no ASC
                """
        else:
            item_sql = f"""
                SELECT * FROM {schema_q}.{items_q}
                WHERE bill_id = :bill_id
                ORDER BY line_no ASC
            """

    bill_params = [param_str("bill_id", bill_id)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        f_bill = pool.submit(aws_client.execute_query, bill_sql, bill_params)
        f_items = pool.submit(aws_client.execute_query, item_sql, bill_params) if item_sql else None
        bill_res = f_bill.result()
        items = f_items.result()["rows"] if f_items else []

    if not bill_res["rows"]:
        raise HTTPException(status_code=404, detail=f"Bill '{bill_id}' not found.")

    logger.info("GET /api/stream/bills/%s completed in %d ms", bill_id, int((time.perf_counter() - req_start) * 1000))
    return {
        "bill": bill_res["rows"][0],
        "items": items,
    }
