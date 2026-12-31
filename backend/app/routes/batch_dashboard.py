from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Query

from app.aws_client import aws_client, param_str, quote_ident
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/batch", tags=["batch-dashboard"])

# 5-minute in-memory TTL caches to eliminate slow repeated Redshift queries.
_CACHE_TTL_SECONDS = 300.0
_cache_lock = threading.Lock()
_dashboard_fetch_lock = threading.Lock()
_dashboard_cache: dict[str, Any] = {"data": None, "fetched_at": 0.0}
_inventory_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
_sales_history_cache: dict[tuple[Any, ...], dict[str, Any]] = {}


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
def get_batch_dashboard(refresh: bool = Query(default=False)) -> dict[str, Any]:
    """Query existing batch gold warehouse tables concurrently with 5-minute in-memory caching."""
    req_start = time.perf_counter()
    now = time.monotonic()
    with _cache_lock:
        if (
            not refresh
            and _dashboard_cache["data"] is not None
            and (now - _dashboard_cache["fetched_at"]) < _CACHE_TTL_SECONDS
        ):
            logger.info("GET /api/batch/dashboard served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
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

        result = _compute_batch_dashboard(refresh=refresh)
        logger.info("GET /api/batch/dashboard completed in %d ms (cached=False)", int((time.perf_counter() - req_start) * 1000))
        return result


def _compute_batch_dashboard(refresh: bool = False) -> dict[str, Any]:
    """Compute batch warehouse dashboard payload using parallel Redshift Data API calls."""
    settings = get_settings()
    schema_q = quote_ident(settings.redshift_schema)

    schema_meta = aws_client.get_schema_metadata(force_refresh=refresh)

    sales_table = aws_client.find_existing_table(
        ["fact_sales", "gold_fact_sales", "sales_fact", "gold_sales"]
    )
    inv_table = aws_client.find_existing_table(
        ["fact_inventory", "gold_fact_inventory", "inventory_fact", "gold_inventory"]
    )
    cust_table = aws_client.find_existing_table(
        ["dim_customers", "gold_dim_customer", "dim_customer", "gold_dim_customers"]
    )
    date_table = aws_client.find_existing_table(["dim_date", "gold_dim_date"])
    prod_table = aws_client.find_existing_table(
        ["gold_dim_product", "dim_product", "dim_products"]
    )
    store_table = aws_client.find_existing_table(
        ["gold_dim_store", "dim_store", "dim_stores", "gold_dim_stores"]
    )

    available_tables = sorted(schema_meta.keys())
    expected = {
        "fact_sales": sales_table,
        "fact_inventory": inv_table,
        "dim_customers": cust_table,
        "dim_date": date_table,
        "gold_dim_product": prod_table,
    }
    missing_tables = [label for label, resolved in expected.items() if not resolved]

    kpis = {
        "batch_revenue": 0.0,
        "total_orders": 0,
        "units_sold": 0,
        "total_customers": 0,
        "total_skus": 0,
        "low_stock_count": 0,
        "out_of_stock_count": 0,
    }
    category_sales: list[dict[str, Any]] = []
    daily_trend: list[dict[str, Any]] = []
    inventory_health = {
        "in_stock": 0,
        "low_stock": 0,
        "out_of_stock": 0,
        "total_units_on_hand": 0,
        "table_present": bool(inv_table),
    }

    # Resolve column names synchronously from cached schema metadata before fanning out.
    scols = aws_client.get_table_columns(sales_table) if sales_table else []
    rev_col = _pick_col(
        scols,
        [
            "net_amount",
            "net_sales",
            "total_amount",
            "line_total",
            "revenue",
            "sales_amount",
            "grand_total",
            "gross_amount",
            "amount",
        ],
    )
    qty_col = _pick_col(scols, ["quantity", "qty", "units_sold", "units"])
    order_col = _pick_col(scols, ["order_id", "invoice_id", "bill_id", "transaction_id", "sale_id"])
    pk_col = _pick_col(scols, ["product_key", "product_id", "sku"])
    cat_col_direct = _pick_col(scols, ["category", "category_name", "product_category"])
    date_col = _pick_col(scols, ["sale_date", "order_date", "bill_ts", "date", "transaction_date", "created_at"])
    date_key_col = _pick_col(scols, ["order_date_key", "date_key", "sale_date_key", "bill_date_key"])

    rev_expr = f"COALESCE(SUM({quote_ident(rev_col)}), 0)" if rev_col else "0"
    qty_expr = f"COALESCE(SUM({quote_ident(qty_col)}), 0)" if qty_col else "0"
    ord_expr = f"COUNT(DISTINCT {quote_ident(order_col)})" if order_col else "COUNT(*)"

    def fetch_sales_kpis() -> dict[str, Any]:
        if not sales_table:
            return {}
        try:
            res = aws_client.execute_query(
                f"SELECT {rev_expr} AS batch_revenue, {ord_expr} AS total_orders, {qty_expr} AS units_sold "
                f"FROM {schema_q}.{quote_ident(sales_table)}"
            )
            return res["rows"][0] if res["rows"] else {}
        except Exception as exc:
            logger.warning("Batch sales KPI query failed on %s: %s", sales_table, exc)
            return {}

    def fetch_category_sales() -> list[dict[str, Any]]:
        if not sales_table or not rev_col:
            return []
        try:
            if cat_col_direct:
                cat_sql = f"""
                    SELECT
                        COALESCE({quote_ident(cat_col_direct)}, 'Uncategorized') AS category,
                        COALESCE(SUM({quote_ident(rev_col)}), 0) AS revenue,
                        {qty_expr} AS units
                    FROM {schema_q}.{quote_ident(sales_table)}
                    GROUP BY COALESCE({quote_ident(cat_col_direct)}, 'Uncategorized')
                    ORDER BY revenue DESC
                    LIMIT 10
                """
            elif pk_col and prod_table:
                pcols = aws_client.get_table_columns(prod_table)
                p_pk = _pick_col(pcols, ["product_key", "product_id", "id", "sku"])
                p_cat = _pick_col(pcols, ["category", "category_name", "product_category", "department"])
                if not (p_pk and p_cat):
                    return []
                qty_join = f"COALESCE(SUM(s.{quote_ident(qty_col)}), 0)" if qty_col else "COUNT(*)"
                cat_sql = f"""
                    SELECT
                        COALESCE(p.{quote_ident(p_cat)}, 'Uncategorized') AS category,
                        COALESCE(SUM(s.{quote_ident(rev_col)}), 0) AS revenue,
                        {qty_join} AS units
                    FROM {schema_q}.{quote_ident(sales_table)} s
                    LEFT JOIN {schema_q}.{quote_ident(prod_table)} p
                        ON CAST(s.{quote_ident(pk_col)} AS VARCHAR) = CAST(p.{quote_ident(p_pk)} AS VARCHAR)
                    GROUP BY COALESCE(p.{quote_ident(p_cat)}, 'Uncategorized')
                    ORDER BY revenue DESC
                    LIMIT 10
                """
            else:
                return []

            cres = aws_client.execute_query(cat_sql)
            return [
                {
                    "category": str(r.get("category") or "Uncategorized"),
                    "revenue": round(float(r.get("revenue") or 0), 2),
                    "units": int(r.get("units") or 0),
                }
                for r in cres["rows"]
            ]
        except Exception as exc:
            logger.warning("Category sales query failed: %s", exc)
            return []

    def fetch_daily_trend() -> list[dict[str, Any]]:
        if not sales_table or not rev_col:
            return []
        try:
            if date_col:
                ts_sql = f"""
                    SELECT
                        TO_CHAR(CAST({quote_ident(date_col)} AS DATE), 'YYYY-MM-DD') AS day,
                        COALESCE(SUM({quote_ident(rev_col)}), 0) AS revenue,
                        {ord_expr} AS orders
                    FROM {schema_q}.{quote_ident(sales_table)}
                    WHERE {quote_ident(date_col)} IS NOT NULL
                    GROUP BY CAST({quote_ident(date_col)} AS DATE)
                    ORDER BY CAST({quote_ident(date_col)} AS DATE) DESC
                    LIMIT 14
                """
            elif date_key_col and date_table:
                dcols = aws_client.get_table_columns(date_table)
                dk_col = _pick_col(dcols, ["date_key"])
                dv_col = _pick_col(dcols, ["full_date", "date", "calendar_date", "day_date"])
                if not (dk_col and dv_col):
                    return []
                ts_sql = f"""
                    SELECT
                        TO_CHAR(CAST(d.{quote_ident(dv_col)} AS DATE), 'YYYY-MM-DD') AS day,
                        COALESCE(SUM(s.{quote_ident(rev_col)}), 0) AS revenue,
                        COUNT(*) AS orders
                    FROM {schema_q}.{quote_ident(sales_table)} s
                    JOIN {schema_q}.{quote_ident(date_table)} d
                        ON s.{quote_ident(date_key_col)} = d.{quote_ident(dk_col)}
                    GROUP BY CAST(d.{quote_ident(dv_col)} AS DATE)
                    ORDER BY CAST(d.{quote_ident(dv_col)} AS DATE) DESC
                    LIMIT 14
                """
            else:
                return []

            tres = aws_client.execute_query(ts_sql)
            return [
                {
                    "day": str(r.get("day") or ""),
                    "revenue": round(float(r.get("revenue") or 0), 2),
                    "orders": int(r.get("orders") or 0),
                }
                for r in reversed(tres["rows"])
            ]
        except Exception as exc:
            logger.warning("Daily batch trend query failed: %s", exc)
            return []

    def fetch_customer_count() -> int:
        if not cust_table:
            return 0
        try:
            cres = aws_client.execute_query(
                f"SELECT COUNT(*) AS cnt FROM {schema_q}.{quote_ident(cust_table)}"
            )
            return int(cres["rows"][0].get("cnt") or 0) if cres["rows"] else 0
        except Exception as exc:
            logger.warning("Customer count query failed: %s", exc)
            return 0

    def fetch_sku_count() -> int:
        if not prod_table:
            return 0
        try:
            pres = aws_client.execute_query(
                f"SELECT COUNT(*) AS cnt FROM {schema_q}.{quote_ident(prod_table)}"
            )
            return int(pres["rows"][0].get("cnt") or 0) if pres["rows"] else 0
        except Exception as exc:
            logger.warning("SKU count query failed: %s", exc)
            return 0

    def fetch_inventory_health() -> dict[str, Any]:
        if not inv_table:
            return inventory_health
        icols = aws_client.get_table_columns(inv_table)
        stock_col = _pick_col(
            icols,
            [
                "stock_on_hand",
                "closing_stock",
                "stock_qty",
                "on_hand_qty",
                "quantity_on_hand",
                "qty_on_hand",
                "stock",
                "quantity",
            ],
        )
        reorder_col = _pick_col(icols, ["reorder_level", "reorder_point", "min_stock", "safety_stock"])
        if not stock_col:
            return inventory_health
        sq = quote_ident(stock_col)
        rq = quote_ident(reorder_col) if reorder_col else "15"
        try:
            ih_sql = f"""
                SELECT
                    SUM(CASE WHEN COALESCE({sq}, 0) <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
                    SUM(CASE WHEN COALESCE({sq}, 0) > 0 AND COALESCE({sq}, 0) <= {rq} THEN 1 ELSE 0 END) AS low_stock,
                    SUM(CASE WHEN COALESCE({sq}, 0) > {rq} THEN 1 ELSE 0 END) AS in_stock,
                    COALESCE(SUM({sq}), 0) AS total_units
                FROM {schema_q}.{quote_ident(inv_table)}
            """
            ires = aws_client.execute_query(ih_sql)
            if ires["rows"]:
                r = ires["rows"][0]
                return {
                    "in_stock": int(r.get("in_stock") or 0),
                    "low_stock": int(r.get("low_stock") or 0),
                    "out_of_stock": int(r.get("out_of_stock") or 0),
                    "total_units_on_hand": int(r.get("total_units") or 0),
                    "table_present": True,
                }
        except Exception as exc:
            logger.warning("Inventory health query failed: %s", exc)
        return inventory_health

    # --- Lightweight per-store breakdown (runs concurrently inside 5-min cached response) ---
    sales_store_col = _pick_col(scols, ["store_key", "store_id"])
    sales_cust_col = _pick_col(scols, ["customer_key", "customer_id"])

    def fetch_stores() -> list[dict[str, Any]]:
        if not store_table:
            return []
        stcols = aws_client.get_table_columns(store_table)
        s_key = _pick_col(stcols, ["store_key", "store_id", "id"])
        s_name = _pick_col(stcols, ["store_name", "name", "branch_name", "city"])
        s_city = _pick_col(stcols, ["city", "location", "state"])
        if not s_key:
            return []
        sel = [quote_ident(s_key)]
        if s_name:
            sel.append(quote_ident(s_name))
        if s_city and s_city != s_name:
            sel.append(quote_ident(s_city))
        try:
            res = aws_client.execute_query(
                f"SELECT {', '.join(sel)} FROM {schema_q}.{quote_ident(store_table)} ORDER BY {quote_ident(s_key)} LIMIT 50"
            )
            out: list[dict[str, Any]] = []
            for r in res["rows"]:
                sk = r.get(s_key)
                sn = str(r.get(s_name) if s_name and r.get(s_name) else f"Store #{sk}")
                sc = str(r.get(s_city) if s_city and r.get(s_city) else "")
                out.append(
                    {
                        "store_key": str(sk),
                        "label": f"{sn} ({sc})" if sc and sc not in sn else sn,
                    }
                )
            return out
        except Exception as exc:
            logger.warning("Store list query failed on %s: %s", store_table, exc)
            return []

    def fetch_store_kpis() -> dict[str, dict[str, Any]]:
        if not sales_table or not sales_store_col:
            return {}
        sq = quote_ident(sales_store_col)
        cust_expr = (
            f"COUNT(DISTINCT {quote_ident(sales_cust_col)})"
            if sales_cust_col
            else "0"
        )
        try:
            res = aws_client.execute_query(
                f"""
                SELECT
                    CAST({sq} AS VARCHAR) AS store_key,
                    {rev_expr} AS batch_revenue,
                    {ord_expr} AS total_orders,
                    {qty_expr} AS units_sold,
                    {cust_expr} AS total_customers
                FROM {schema_q}.{quote_ident(sales_table)}
                WHERE {sq} IS NOT NULL
                GROUP BY CAST({sq} AS VARCHAR)
                ORDER BY CAST({sq} AS VARCHAR)
                """
            )
            return {
                str(r.get("store_key")): {
                    "batch_revenue": round(float(r.get("batch_revenue") or 0), 2),
                    "total_orders": int(r.get("total_orders") or 0),
                    "units_sold": int(r.get("units_sold") or 0),
                    "total_customers": int(r.get("total_customers") or 0),
                }
                for r in res["rows"]
                if r.get("store_key") is not None
            }
        except Exception as exc:
            logger.warning("Per-store sales KPI query failed: %s", exc)
            return {}

    def fetch_store_category_sales() -> dict[str, list[dict[str, Any]]]:
        if not sales_table or not rev_col or not sales_store_col:
            return {}
        sq = quote_ident(sales_store_col)
        try:
            if cat_col_direct:
                cat_sql = f"""
                    SELECT
                        CAST({sq} AS VARCHAR) AS store_key,
                        COALESCE({quote_ident(cat_col_direct)}, 'Uncategorized') AS category,
                        COALESCE(SUM({quote_ident(rev_col)}), 0) AS revenue,
                        {qty_expr} AS units
                    FROM {schema_q}.{quote_ident(sales_table)}
                    WHERE {sq} IS NOT NULL
                    GROUP BY CAST({sq} AS VARCHAR), COALESCE({quote_ident(cat_col_direct)}, 'Uncategorized')
                    ORDER BY revenue DESC
                """
            elif pk_col and prod_table:
                pcols = aws_client.get_table_columns(prod_table)
                p_pk = _pick_col(pcols, ["product_key", "product_id", "id", "sku"])
                p_cat = _pick_col(pcols, ["category", "category_name", "product_category", "department"])
                if not (p_pk and p_cat):
                    return {}
                qty_join = f"COALESCE(SUM(s.{quote_ident(qty_col)}), 0)" if qty_col else "COUNT(*)"
                cat_sql = f"""
                    SELECT
                        CAST(s.{sq} AS VARCHAR) AS store_key,
                        COALESCE(p.{quote_ident(p_cat)}, 'Uncategorized') AS category,
                        COALESCE(SUM(s.{quote_ident(rev_col)}), 0) AS revenue,
                        {qty_join} AS units
                    FROM {schema_q}.{quote_ident(sales_table)} s
                    LEFT JOIN {schema_q}.{quote_ident(prod_table)} p
                        ON CAST(s.{quote_ident(pk_col)} AS VARCHAR) = CAST(p.{quote_ident(p_pk)} AS VARCHAR)
                    WHERE s.{sq} IS NOT NULL
                    GROUP BY CAST(s.{sq} AS VARCHAR), COALESCE(p.{quote_ident(p_cat)}, 'Uncategorized')
                    ORDER BY revenue DESC
                """
            else:
                return {}
            cres = aws_client.execute_query(cat_sql)
            grouped: dict[str, list[dict[str, Any]]] = {}
            for r in cres["rows"]:
                sk = str(r.get("store_key") or "")
                if not sk:
                    continue
                grouped.setdefault(sk, []).append(
                    {
                        "category": str(r.get("category") or "Uncategorized"),
                        "revenue": round(float(r.get("revenue") or 0), 2),
                        "units": int(r.get("units") or 0),
                    }
                )
            return grouped
        except Exception as exc:
            logger.warning("Per-store category sales query failed: %s", exc)
            return {}

    def fetch_store_inventory_health() -> dict[str, dict[str, Any]]:
        if not inv_table:
            return {}
        icols = aws_client.get_table_columns(inv_table)
        inv_store_col = _pick_col(icols, ["store_key", "store_id", "warehouse_id"])
        inv_pk_col = _pick_col(icols, ["product_key", "product_id", "sku"])
        stock_col = _pick_col(
            icols,
            [
                "stock_on_hand",
                "closing_stock",
                "stock_qty",
                "on_hand_qty",
                "quantity_on_hand",
                "qty_on_hand",
                "stock",
                "quantity",
            ],
        )
        reorder_col = _pick_col(icols, ["reorder_level", "reorder_point", "min_stock", "safety_stock"])
        if not inv_store_col or not stock_col:
            return {}
        isq = quote_ident(inv_store_col)
        sq = quote_ident(stock_col)
        rq = quote_ident(reorder_col) if reorder_col else "15"
        sku_expr = f"COUNT(DISTINCT {quote_ident(inv_pk_col)})" if inv_pk_col else "COUNT(*)"
        try:
            ires = aws_client.execute_query(
                f"""
                SELECT
                    CAST({isq} AS VARCHAR) AS store_key,
                    SUM(CASE WHEN COALESCE({sq}, 0) <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
                    SUM(CASE WHEN COALESCE({sq}, 0) > 0 AND COALESCE({sq}, 0) <= {rq} THEN 1 ELSE 0 END) AS low_stock,
                    SUM(CASE WHEN COALESCE({sq}, 0) > {rq} THEN 1 ELSE 0 END) AS in_stock,
                    COALESCE(SUM({sq}), 0) AS total_units,
                    {sku_expr} AS active_skus
                FROM {schema_q}.{quote_ident(inv_table)}
                WHERE {isq} IS NOT NULL
                GROUP BY CAST({isq} AS VARCHAR)
                """
            )
            return {
                str(r.get("store_key")): {
                    "in_stock": int(r.get("in_stock") or 0),
                    "low_stock": int(r.get("low_stock") or 0),
                    "out_of_stock": int(r.get("out_of_stock") or 0),
                    "total_units_on_hand": int(r.get("total_units") or 0),
                    "active_skus": int(r.get("active_skus") or 0),
                    "table_present": True,
                }
                for r in ires["rows"]
                if r.get("store_key") is not None
            }
        except Exception as exc:
            logger.warning("Per-store inventory health query failed: %s", exc)
            return {}

    def fetch_store_daily_trend() -> dict[str, list[dict[str, Any]]]:
        if not sales_table or not rev_col or not sales_store_col:
            return {}
        sq = quote_ident(sales_store_col)
        try:
            if date_col:
                ts_sql = f"""
                    SELECT
                        CAST({sq} AS VARCHAR) AS store_key,
                        TO_CHAR(CAST({quote_ident(date_col)} AS DATE), 'YYYY-MM-DD') AS day,
                        COALESCE(SUM({quote_ident(rev_col)}), 0) AS revenue,
                        {ord_expr} AS orders
                    FROM {schema_q}.{quote_ident(sales_table)}
                    WHERE {sq} IS NOT NULL AND {quote_ident(date_col)} IS NOT NULL
                    GROUP BY CAST({sq} AS VARCHAR), CAST({quote_ident(date_col)} AS DATE)
                    ORDER BY CAST({quote_ident(date_col)} AS DATE) ASC
                """
            elif date_key_col and date_table:
                dcols = aws_client.get_table_columns(date_table)
                dk_col = _pick_col(dcols, ["date_key"])
                dv_col = _pick_col(dcols, ["full_date", "date", "calendar_date", "day_date"])
                if not (dk_col and dv_col):
                    return {}
                ts_sql = f"""
                    SELECT
                        CAST(s.{sq} AS VARCHAR) AS store_key,
                        TO_CHAR(CAST(d.{quote_ident(dv_col)} AS DATE), 'YYYY-MM-DD') AS day,
                        COALESCE(SUM(s.{quote_ident(rev_col)}), 0) AS revenue,
                        COUNT(*) AS orders
                    FROM {schema_q}.{quote_ident(sales_table)} s
                    JOIN {schema_q}.{quote_ident(date_table)} d
                        ON s.{quote_ident(date_key_col)} = d.{quote_ident(dk_col)}
                    WHERE s.{sq} IS NOT NULL
                    GROUP BY CAST(s.{sq} AS VARCHAR), CAST(d.{quote_ident(dv_col)} AS DATE)
                    ORDER BY CAST(d.{quote_ident(dv_col)} AS DATE) ASC
                """
            else:
                return {}
            tres = aws_client.execute_query(ts_sql)
            grouped: dict[str, list[dict[str, Any]]] = {}
            for r in tres["rows"]:
                sk = str(r.get("store_key") or "")
                if not sk:
                    continue
                grouped.setdefault(sk, []).append(
                    {
                        "day": str(r.get("day") or ""),
                        "revenue": round(float(r.get("revenue") or 0), 2),
                        "orders": int(r.get("orders") or 0),
                    }
                )
            # Keep last 14 active days per store
            return {k: v[-14:] for k, v in grouped.items()}
        except Exception as exc:
            logger.warning("Per-store daily trend query failed: %s", exc)
            return {}

    # Run all independent warehouse & per-store queries concurrently on Redshift Data API.
    with ThreadPoolExecutor(max_workers=10) as pool:
        f_sales = pool.submit(fetch_sales_kpis)
        f_cat = pool.submit(fetch_category_sales)
        f_trend = pool.submit(fetch_daily_trend)
        f_cust = pool.submit(fetch_customer_count)
        f_sku = pool.submit(fetch_sku_count)
        f_inv = pool.submit(fetch_inventory_health)
        f_stores = pool.submit(fetch_stores)
        f_skpis = pool.submit(fetch_store_kpis)
        f_scat = pool.submit(fetch_store_category_sales)
        f_sinv = pool.submit(fetch_store_inventory_health)
        f_strend = pool.submit(fetch_store_daily_trend)

        sales_row = f_sales.result()
        category_sales = f_cat.result()
        daily_trend = f_trend.result()
        total_customers = f_cust.result()
        total_skus = f_sku.result()
        inventory_health = f_inv.result()
        stores_list = f_stores.result()
        store_kpis_map = f_skpis.result()
        store_cat_map = f_scat.result()
        store_inv_map = f_sinv.result()
        store_trend_map = f_strend.result()

    if sales_row:
        kpis["batch_revenue"] = round(float(sales_row.get("batch_revenue") or 0), 2)
        kpis["total_orders"] = int(sales_row.get("total_orders") or 0)
        kpis["units_sold"] = int(sales_row.get("units_sold") or 0)
    kpis["total_customers"] = total_customers
    kpis["total_skus"] = total_skus
    kpis["low_stock_count"] = inventory_health["low_stock"]
    kpis["out_of_stock_count"] = inventory_health["out_of_stock"]

    # Merge store catalog with any store_keys discovered directly in sales/inventory
    known_store_keys = sorted(
        set(store_kpis_map.keys())
        | set(store_inv_map.keys())
        | {s["store_key"] for s in stores_list},
        key=lambda x: (0, int(x)) if x.isdigit() else (1, x),
    )
    store_label_map = {s["store_key"]: s["label"] for s in stores_list}
    stores_final = [
        {"store_key": sk, "label": store_label_map.get(sk, f"Store #{sk}")}
        for sk in known_store_keys
    ]

    by_store: dict[str, dict[str, Any]] = {}
    for sk in known_store_keys:
        skpi = store_kpis_map.get(sk, {})
        sinv = store_inv_map.get(
            sk,
            {
                "in_stock": 0,
                "low_stock": 0,
                "out_of_stock": 0,
                "total_units_on_hand": 0,
                "active_skus": 0,
                "table_present": bool(inv_table),
            },
        )
        by_store[sk] = {
            "kpis": {
                "batch_revenue": skpi.get("batch_revenue", 0.0),
                "total_orders": skpi.get("total_orders", 0),
                "units_sold": skpi.get("units_sold", 0),
                "total_customers": skpi.get("total_customers", 0),
                "total_skus": sinv.get("active_skus", 0),
                "low_stock_count": sinv.get("low_stock", 0),
                "out_of_stock_count": sinv.get("out_of_stock", 0),
            },
            "category_sales": store_cat_map.get(sk, []),
            "daily_trend": store_trend_map.get(sk, []),
            "inventory_health": {
                "in_stock": sinv.get("in_stock", 0),
                "low_stock": sinv.get("low_stock", 0),
                "out_of_stock": sinv.get("out_of_stock", 0),
                "total_units_on_hand": sinv.get("total_units_on_hand", 0),
                "table_present": bool(inv_table),
            },
        }

    payload = {
        "kpis": kpis,
        "category_sales": category_sales,
        "daily_trend": daily_trend,
        "inventory_health": inventory_health,
        "stores": stores_final,
        "by_store": by_store,
        "table_status": {k: bool(v) for k, v in expected.items()},
        "resolved_tables": {k: v for k, v in expected.items() if v},
        "missing_tables": missing_tables,
        "available_tables": available_tables,
        "last_updated": datetime.now(timezone.utc).isoformat(),
    }
    with _cache_lock:
        _dashboard_cache["data"] = payload
        _dashboard_cache["fetched_at"] = time.monotonic()
    return {**payload, "cached": False}


@router.get("/inventory")
def get_inventory(
    search: str | None = Query(default=None),
    status: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    """Searchable, filterable, paginated inventory view with 5-minute TTL caching."""
    req_start = time.perf_counter()
    cache_key = (
        (search or "").strip().lower(),
        (status or "ALL").upper(),
        int(page),
        int(page_size),
    )
    if not refresh:
        cached = _cache_get(_inventory_cache, cache_key)
        if cached is not None:
            logger.info("GET /api/batch/inventory served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
            return {**cached, "cached": True}

    settings = get_settings()
    schema_q = quote_ident(settings.redshift_schema)

    inv_table = aws_client.find_existing_table(
        ["fact_inventory", "gold_fact_inventory", "inventory_fact", "gold_inventory"],
        force_refresh=refresh,
    )
    if not inv_table:
        return {
            "table_present": False,
            "table_used": None,
            "items": [],
            "total": 0,
            "page": page,
            "page_size": page_size,
            "summary": {"in_stock": 0, "low_stock": 0, "out_of_stock": 0},
        }

    icols = aws_client.get_table_columns(inv_table)
    pk_col = _pick_col(icols, ["product_key", "product_id", "sku"])
    sk_col = _pick_col(icols, ["store_key", "store_id", "warehouse_id"])
    stock_col = _pick_col(
        icols,
        [
            "stock_on_hand",
            "closing_stock",
            "stock_qty",
            "on_hand_qty",
            "quantity_on_hand",
            "qty_on_hand",
            "stock",
            "quantity",
        ],
    )
    reorder_col = _pick_col(icols, ["reorder_level", "reorder_point", "min_stock", "safety_stock"])
    updated_col = _pick_col(icols, ["snapshot_date_key", "snapshot_date", "as_of_date", "updated_at", "date_key"])

    prod_table = aws_client.find_existing_table(
        ["gold_dim_product", "dim_product", "dim_products"]
    )
    pcols = aws_client.get_table_columns(prod_table) if prod_table else []
    p_pk = _pick_col(pcols, ["product_key", "product_id", "id", "sku"])
    p_name = _pick_col(pcols, ["product_name", "item_name", "name", "title"])
    p_cat = _pick_col(pcols, ["category", "category_name", "product_category"])
    p_brand = _pick_col(pcols, ["brand", "brand_name"])
    p_mrp = _pick_col(pcols, ["mrp", "list_price", "price"])

    stock_expr = f"COALESCE(i.{quote_ident(stock_col)}, 0)" if stock_col else "0"
    reorder_expr = f"COALESCE(i.{quote_ident(reorder_col)}, 15)" if reorder_col else "15"
    status_case = (
        f"CASE WHEN {stock_expr} <= 0 THEN 'OUT_OF_STOCK' "
        f"WHEN {stock_expr} <= {reorder_expr} THEN 'LOW_STOCK' "
        f"ELSE 'IN_STOCK' END"
    )

    join_sql = ""
    name_expr = f"CAST(i.{quote_ident(pk_col)} AS VARCHAR)" if pk_col else "'Item'"
    cat_expr = "'General'"
    brand_expr = "''"
    mrp_expr = "0"
    if prod_table and pk_col and p_pk:
        join_sql = (
            f" LEFT JOIN {schema_q}.{quote_ident(prod_table)} p "
            f"ON CAST(i.{quote_ident(pk_col)} AS VARCHAR) = CAST(p.{quote_ident(p_pk)} AS VARCHAR)"
        )
        if p_name:
            name_expr = f"COALESCE(p.{quote_ident(p_name)}, CAST(i.{quote_ident(pk_col)} AS VARCHAR))"
        if p_cat:
            cat_expr = f"COALESCE(p.{quote_ident(p_cat)}, 'General')"
        if p_brand:
            brand_expr = f"COALESCE(p.{quote_ident(p_brand)}, '')"
        if p_mrp:
            mrp_expr = f"COALESCE(p.{quote_ident(p_mrp)}, 0)"

    base_cte = f"""
        WITH inv AS (
            SELECT
                {f'i.{quote_ident(pk_col)}' if pk_col else "''"} AS product_key,
                {f'i.{quote_ident(sk_col)}' if sk_col else "1"} AS store_key,
                {name_expr} AS product_name,
                {cat_expr} AS category,
                {brand_expr} AS brand,
                {mrp_expr} AS unit_price,
                {stock_expr} AS stock_qty,
                {reorder_expr} AS reorder_level,
                {f'CAST(i.{quote_ident(updated_col)} AS VARCHAR)' if updated_col else "''"} AS snapshot_date,
                {status_case} AS stock_status
            FROM {schema_q}.{quote_ident(inv_table)} i
            {join_sql}
        )
    """

    where_parts: list[str] = []
    params: list[dict[str, str]] = []
    if status and status.upper() not in {"ALL", ""}:
        where_parts.append("stock_status = :status")
        params.append(param_str("status", status.upper()))
    if search and search.strip():
        where_parts.append(
            "(LOWER(product_name) LIKE :q OR LOWER(category) LIKE :q OR LOWER(brand) LIKE :q OR LOWER(CAST(product_key AS VARCHAR)) LIKE :q)"
        )
        params.append(param_str("q", f"%{search.strip().lower()}%"))

    where_sql = f" WHERE {' AND '.join(where_parts)}" if where_parts else ""
    offset = (page - 1) * page_size

    summary_sql = f"""
        {base_cte}
        SELECT
            SUM(CASE WHEN stock_status = 'IN_STOCK' THEN 1 ELSE 0 END) AS in_stock,
            SUM(CASE WHEN stock_status = 'LOW_STOCK' THEN 1 ELSE 0 END) AS low_stock,
            SUM(CASE WHEN stock_status = 'OUT_OF_STOCK' THEN 1 ELSE 0 END) AS out_of_stock
        FROM inv
    """
    count_sql = f"{base_cte} SELECT COUNT(*) AS cnt FROM inv{where_sql}"
    data_sql = f"""
        {base_cte}
        SELECT * FROM inv
        {where_sql}
        ORDER BY stock_qty ASC, product_name ASC
        LIMIT {int(page_size)} OFFSET {int(offset)}
    """

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_summary = pool.submit(aws_client.execute_query, summary_sql)
        f_count = pool.submit(aws_client.execute_query, count_sql, params or None)
        f_data = pool.submit(aws_client.execute_query, data_sql, params or None)
        summary_res = f_summary.result()
        count_res = f_count.result()
        data_res = f_data.result()

    sr = summary_res["rows"][0] if summary_res["rows"] else {}
    total = int(count_res["rows"][0]["cnt"]) if count_res["rows"] else 0

    result = {
        "table_present": True,
        "table_used": inv_table,
        "items": data_res["rows"],
        "total": total,
        "page": page,
        "page_size": page_size,
        "summary": {
            "in_stock": int(sr.get("in_stock") or 0),
            "low_stock": int(sr.get("low_stock") or 0),
            "out_of_stock": int(sr.get("out_of_stock") or 0),
        },
    }
    _cache_set(_inventory_cache, cache_key, result)
    logger.info("GET /api/batch/inventory completed in %d ms (cached=False, total=%d)", int((time.perf_counter() - req_start) * 1000), total)
    return {**result, "cached": False}


@router.get("/sales-history")
def get_sales_history(
    source: str = Query(default="batch"),
    search: str | None = Query(default=None),
    payment_mode: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    """Unified searchable sales history with parallel queries and 5-minute TTL caching."""
    req_start = time.perf_counter()
    normalized_source = source.lower().strip()
    cache_key = (
        normalized_source,
        (search or "").strip().lower(),
        (payment_mode or "ALL").upper(),
        int(page),
        int(page_size),
    )
    if not refresh:
        cached = _cache_get(_sales_history_cache, cache_key)
        if cached is not None:
            logger.info("GET /api/batch/sales-history served from cache in %d ms", int((time.perf_counter() - req_start) * 1000))
            return {**cached, "cached": True}

    settings = get_settings()
    schema_q = quote_ident(settings.redshift_schema)
    offset = (page - 1) * page_size

    if normalized_source == "stream":
        table = aws_client.find_existing_table(["pos_bills"], force_refresh=refresh)
        if not table:
            return {
                "table_present": False,
                "table_used": None,
                "source": "stream",
                "columns": [],
                "rows": [],
                "total": 0,
                "page": page,
                "page_size": page_size,
            }
        where_parts: list[str] = []
        params: list[dict[str, str]] = []
        if payment_mode and payment_mode.upper() != "ALL":
            where_parts.append("UPPER(payment_mode) = :pmode")
            params.append(param_str("pmode", payment_mode.upper()))
        if search and search.strip():
            where_parts.append("(LOWER(bill_id) LIKE :q OR LOWER(event_id) LIKE :q)")
            params.append(param_str("q", f"%{search.strip().lower()}%"))
        where_sql = f" WHERE {' AND '.join(where_parts)}" if where_parts else ""

        count_sql = f"SELECT COUNT(*) AS cnt FROM {schema_q}.{quote_ident(table)}{where_sql}"
        data_sql = f"""
            SELECT
                bill_id,
                bill_ts,
                store_key,
                customer_key,
                payment_mode,
                subtotal,
                total_discount,
                total_gst,
                grand_total
            FROM {schema_q}.{quote_ident(table)}
            {where_sql}
            ORDER BY bill_ts DESC
            LIMIT {int(page_size)} OFFSET {int(offset)}
        """
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_count = pool.submit(aws_client.execute_query, count_sql, params or None)
            f_data = pool.submit(aws_client.execute_query, data_sql, params or None)
            count_res = f_count.result()
            res = f_data.result()

        total = int(count_res["rows"][0]["cnt"]) if count_res["rows"] else 0
        stream_res = {
            "table_present": True,
            "table_used": table,
            "source": "stream",
            "columns": res["columns"],
            "rows": res["rows"],
            "total": total,
            "page": page,
            "page_size": page_size,
        }
        _cache_set(_sales_history_cache, cache_key, stream_res)
        logger.info("GET /api/batch/sales-history (stream) completed in %d ms (total=%d)", int((time.perf_counter() - req_start) * 1000), total)
        return {**stream_res, "cached": False}

    # Batch warehouse fact_sales
    table = aws_client.find_existing_table(
        ["fact_sales", "gold_fact_sales", "sales_fact", "gold_sales"],
        force_refresh=refresh,
    )
    if not table:
        return {
            "table_present": False,
            "table_used": None,
            "source": "batch",
            "columns": [],
            "rows": [],
            "total": 0,
            "page": page,
            "page_size": page_size,
        }

    cols = aws_client.get_table_columns(table)
    search_cols = [
        quote_ident(c)
        for c in cols
        if any(tok in c.lower() for tok in ("id", "key", "mode", "category", "name", "date", "bill"))
    ][:5]
    order_col = _pick_col(cols, ["order_date_key", "sale_date", "order_date", "bill_ts", "date", "date_key", "created_at", "sale_id", "order_id", "transaction_id"])
    pay_col = _pick_col(cols, ["payment_mode", "payment_method", "payment_type"])

    where_parts = []
    params = []
    if payment_mode and payment_mode.upper() != "ALL" and pay_col:
        where_parts.append(f"UPPER(CAST({quote_ident(pay_col)} AS VARCHAR)) = :pmode")
        params.append(param_str("pmode", payment_mode.upper()))
    if search and search.strip() and search_cols:
        likes = [f"LOWER(CAST({c} AS VARCHAR)) LIKE :q" for c in search_cols]
        where_parts.append(f"({' OR '.join(likes)})")
        params.append(param_str("q", f"%{search.strip().lower()}%"))

    where_sql = f" WHERE {' AND '.join(where_parts)}" if where_parts else ""
    order_sql = f" ORDER BY {quote_ident(order_col)} DESC" if order_col else ""

    count_sql = f"SELECT COUNT(*) AS cnt FROM {schema_q}.{quote_ident(table)}{where_sql}"
    data_sql = f"""
        SELECT * FROM {schema_q}.{quote_ident(table)}
        {where_sql}
        {order_sql}
        LIMIT {int(page_size)} OFFSET {int(offset)}
    """

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_count = pool.submit(aws_client.execute_query, count_sql, params or None)
        f_data = pool.submit(aws_client.execute_query, data_sql, params or None)
        count_res = f_count.result()
        res = f_data.result()

    total = int(count_res["rows"][0]["cnt"]) if count_res["rows"] else 0
    batch_res = {
        "table_present": True,
        "table_used": table,
        "source": "batch",
        "columns": res["columns"],
        "rows": res["rows"],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
    _cache_set(_sales_history_cache, cache_key, batch_res)
    logger.info("GET /api/batch/sales-history (batch) completed in %d ms (total=%d)", int((time.perf_counter() - req_start) * 1000), total)
    return {**batch_res, "cached": False}
