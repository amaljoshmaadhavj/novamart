from __future__ import annotations

import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.aws_client import aws_client, quote_ident
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/pos", tags=["pos"])

# 5-minute in-memory caches to minimize Redshift RPU usage and speed up POS load.
_cache_lock = threading.Lock()
_product_fetch_lock = threading.Lock()
_meta_fetch_lock = threading.Lock()
_product_cache: dict[str, Any] = {
    "items": None,
    "table_used": None,
    "column_map": None,
    "fetched_at": 0.0,
}
_meta_cache: dict[str, Any] = {
    "data": None,
    "fetched_at": 0.0,
}

_TWO_DP = Decimal("0.01")
_ONE_RS = Decimal("1")


def _d(val: Any, default: str = "0") -> Decimal:
    if val is None or val == "":
        return Decimal(default)
    return Decimal(str(val))


def _r2(val: Decimal) -> Decimal:
    return val.quantize(_TWO_DP, rounding=ROUND_HALF_UP)


def _pick_col(cols: list[str], candidates: list[str]) -> str | None:
    lower_map = {c.lower(): c for c in cols}
    for cand in candidates:
        if cand.lower() in lower_map:
            return lower_map[cand.lower()]
    return None


def _normalize_product_row(row: dict[str, Any], cmap: dict[str, str | None]) -> dict[str, Any]:
    def get(key: str, default: Any = None) -> Any:
        col = cmap.get(key)
        if not col:
            return default
        val = row.get(col)
        return default if val is None else val

    mrp_val = float(_r2(_d(get("mrp", get("list_price", 0)))))
    list_price_val = float(_r2(_d(get("list_price", mrp_val))))
    if list_price_val <= 0 and mrp_val > 0:
        list_price_val = mrp_val
    if mrp_val <= 0 and list_price_val > 0:
        mrp_val = list_price_val

    gst_val = float(_r2(_d(get("gst_rate_pct", 0))))
    product_key = get("product_key", "")
    name = str(get("product_name", f"Product {product_key}"))
    category = str(get("category", "General") or "General")
    brand = str(get("brand", "NovaMart") or "NovaMart")
    pack_size = str(get("pack_size", "") or "")
    sku = str(get("sku", product_key) or product_key)

    return {
        "product_key": product_key,
        "sku": sku,
        "product_name": name,
        "category": category,
        "subcategory": str(get("subcategory", "") or ""),
        "brand": brand,
        "pack_size": pack_size,
        "gst_rate_pct": gst_val,
        "mrp": mrp_val,
        "list_price": list_price_val,
        "unit_price": list_price_val,
    }


def _load_inventory_stock_map(schema_q: str) -> dict[str, dict[str, Any]]:
    """
    Fetch latest snapshot stock levels from novamart.gold_fact_inventory grouped by product_key
    (plus per-store breakdown so switching stores on POS updates badges instantaneously).
    Returns {} gracefully if the table is missing or unreadable.
    """
    inv_table = aws_client.find_existing_table(
        ["gold_fact_inventory", "fact_inventory", "inventory_fact", "gold_inventory"]
    )
    if not inv_table:
        return {}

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
    snap_col = _pick_col(icols, ["snapshot_date_key", "snapshot_date", "as_of_date", "date_key"])

    if not pk_col or not stock_col:
        return {}

    pk_q = quote_ident(pk_col)
    sk_expr = f"CAST({quote_ident(sk_col)} AS VARCHAR)" if sk_col else "'all'"
    stock_q = quote_ident(stock_col)
    reorder_expr = f"COALESCE(MAX({quote_ident(reorder_col)}), 15)" if reorder_col else "15"
    inv_q = quote_ident(inv_table)

    if snap_col:
        snap_q = quote_ident(snap_col)
        # Use ROW_NUMBER per (product_key, store_key) so each product gets its own latest snapshot
        # even when different products/stores were snapshotted on different dates.
        partition_expr = (
            f"CAST({pk_q} AS VARCHAR), {sk_expr}"
            if sk_col
            else f"CAST({pk_q} AS VARCHAR)"
        )
        sql = f"""
            WITH ranked AS (
                SELECT
                    CAST({pk_q} AS VARCHAR) AS product_key,
                    {sk_expr} AS store_key,
                    COALESCE({stock_q}, 0) AS on_hand,
                    {f'COALESCE({quote_ident(reorder_col)}, 15)' if reorder_col else '15'} AS reorder_level,
                    ROW_NUMBER() OVER (
                        PARTITION BY {partition_expr}
                        ORDER BY {snap_q} DESC
                    ) AS rn
                FROM {schema_q}.{inv_q}
            )
            SELECT product_key, store_key, on_hand, reorder_level
            FROM ranked
            WHERE rn = 1
        """
    else:
        sql = f"""
            SELECT
                CAST({pk_q} AS VARCHAR) AS product_key,
                {sk_expr} AS store_key,
                COALESCE(SUM({stock_q}), 0) AS on_hand,
                {reorder_expr} AS reorder_level
            FROM {schema_q}.{inv_q}
            GROUP BY CAST({pk_q} AS VARCHAR), {sk_expr}
        """

    try:
        res = aws_client.execute_query(sql)
    except Exception as exc:
        logger.warning("Could not load POS stock levels from %s: %s", inv_table, exc)
        return {}

    by_product: dict[str, dict[str, Any]] = {}
    for row in res["rows"]:
        pkey = str(row.get("product_key") or "")
        if not pkey:
            continue
        skey = str(row.get("store_key") or "all")
        on_hand = int(round(float(row.get("on_hand") or 0)))
        reorder = int(round(float(row.get("reorder_level") or 15)))

        entry = by_product.setdefault(
            pkey,
            {
                "on_hand": 0,
                "reorder_level": reorder,
                "stock_by_store": {},
            },
        )
        entry["on_hand"] += on_hand
        entry["reorder_level"] = max(entry["reorder_level"], reorder)
        entry["stock_by_store"][skey] = {
            "on_hand": on_hand,
            "reorder_level": reorder,
        }

    return by_product


def _load_products(force_refresh: bool = False) -> tuple[list[dict[str, Any]], bool, str]:
    settings = get_settings()
    now = time.monotonic()
    with _cache_lock:
        if (
            not force_refresh
            and _product_cache["items"] is not None
            and (now - _product_cache["fetched_at"]) < settings.product_cache_ttl_seconds
        ):
            return _product_cache["items"], True, _product_cache["table_used"] or "gold_dim_product"

    # Coalesce concurrent cold product requests into a single Redshift fetch.
    with _product_fetch_lock:
        now = time.monotonic()
        with _cache_lock:
            if (
                not force_refresh
                and _product_cache["items"] is not None
                and (now - _product_cache["fetched_at"]) < settings.product_cache_ttl_seconds
            ):
                return _product_cache["items"], True, _product_cache["table_used"] or "gold_dim_product"

        table_name = aws_client.find_existing_table(
            ["gold_dim_product", "dim_product", "dim_products"],
            force_refresh=force_refresh,
        )
        if not table_name:
            raise HTTPException(
                status_code=404,
                detail=f"Product dimension table (gold_dim_product) not found in schema '{settings.redshift_schema}'.",
            )

        cols = aws_client.get_table_columns(table_name)
        cmap = {
            "product_key": _pick_col(cols, ["product_key", "product_id", "id", "sku"]),
            "sku": _pick_col(cols, ["sku_code", "sku", "product_code", "item_code", "product_key"]),
            "product_name": _pick_col(
                cols, ["product_name", "item_name", "name", "title", "description", "sku_name"]
            ),
            "category": _pick_col(
                cols, ["category", "category_name", "product_category", "dept", "department"]
            ),
            "subcategory": _pick_col(
                cols, ["subcategory", "sub_category", "subcategory_name", "sub_category_name"]
            ),
            "brand": _pick_col(cols, ["brand", "brand_name", "manufacturer"]),
            "pack_size": _pick_col(cols, ["pack_size", "size", "unit_size", "weight", "uom"]),
            "gst_rate_pct": _pick_col(cols, ["gst_rate_pct", "gst_pct", "gst_rate", "tax_rate", "tax_pct"]),
            "mrp": _pick_col(cols, ["mrp", "max_retail_price", "retail_price", "price"]),
            "list_price": _pick_col(cols, ["list_price", "selling_price", "unit_price", "mrp", "price"]),
        }

        selected_cols = [c for c in dict.fromkeys(cmap.values()) if c]
        if not selected_cols:
            select_expr = "*"
        else:
            select_expr = ", ".join(quote_ident(c) for c in selected_cols)

        schema_q = quote_ident(settings.redshift_schema)
        table_q = quote_ident(table_name)
        order_col = cmap["product_name"] or cmap["product_key"]
        order_clause = f" ORDER BY {quote_ident(order_col)}" if order_col else ""

        sql = f"SELECT {select_expr} FROM {schema_q}.{table_q}{order_clause} LIMIT 500"

        # Fetch product catalog and latest inventory snapshot concurrently.
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_products = pool.submit(aws_client.execute_query, sql)
            f_stock = pool.submit(_load_inventory_stock_map, schema_q)
            res = f_products.result()
            stock_map = f_stock.result()

        items: list[dict[str, Any]] = []
        for row in res["rows"]:
            item = _normalize_product_row(row, cmap)
            stock_info = stock_map.get(str(item["product_key"]))
            if stock_info is not None:
                item["on_hand"] = stock_info["on_hand"]
                item["reorder_level"] = stock_info["reorder_level"]
                item["stock_by_store"] = stock_info["stock_by_store"]
            else:
                item["on_hand"] = None
                item["reorder_level"] = None
                item["stock_by_store"] = {}
            items.append(item)

        with _cache_lock:
            _product_cache["items"] = items
            _product_cache["table_used"] = table_name
            _product_cache["column_map"] = cmap
            _product_cache["fetched_at"] = time.monotonic()

        return items, False, table_name


@router.get("/products")
def get_products(
    search: str | None = Query(default=None),
    category: str | None = Query(default=None),
    brand: str | None = Query(default=None),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    """Return product catalog with 5-minute in-memory caching to reduce RPU consumption."""
    req_start = time.perf_counter()
    settings = get_settings()
    items, from_cache, table_used = _load_products(force_refresh=refresh)
    logger.info(
        "GET /api/pos/products completed in %d ms (cached=%s, count=%d)",
        int((time.perf_counter() - req_start) * 1000),
        from_cache,
        len(items),
    )

    all_categories = sorted({p["category"] for p in items if p["category"]})
    all_brands = sorted({p["brand"] for p in items if p["brand"]})

    filtered = items
    if category and category.lower() not in {"all", "all categories"}:
        cat_l = category.strip().lower()
        filtered = [p for p in filtered if p["category"].lower() == cat_l]

    if brand and brand.lower() not in {"all", "all brands"}:
        brand_l = brand.strip().lower()
        filtered = [p for p in filtered if p["brand"].lower() == brand_l]

    if search and search.strip():
        q = search.strip().lower()
        filtered = [
            p
            for p in filtered
            if q in p["product_name"].lower()
            or q in p["brand"].lower()
            or q in p["category"].lower()
            or q in str(p["product_key"]).lower()
            or q in p["pack_size"].lower()
        ]

    return {
        "products": filtered,
        "count": len(filtered),
        "total_catalog_count": len(items),
        "categories": all_categories,
        "brands": all_brands,
        "cached": from_cache,
        "cache_ttl_seconds": settings.product_cache_ttl_seconds,
        "table_used": table_used,
    }


@router.get("/meta")
def get_pos_meta(refresh: bool = Query(default=False)) -> dict[str, Any]:
    """Return available stores, customers, and payment modes with 5-minute caching."""
    settings = get_settings()
    now = time.monotonic()
    with _cache_lock:
        if (
            not refresh
            and _meta_cache["data"] is not None
            and (now - _meta_cache["fetched_at"]) < settings.meta_cache_ttl_seconds
        ):
            return {**_meta_cache["data"], "cached": True}

    with _meta_fetch_lock:
        now = time.monotonic()
        with _cache_lock:
            if (
                not refresh
                and _meta_cache["data"] is not None
                and (now - _meta_cache["fetched_at"]) < settings.meta_cache_ttl_seconds
            ):
                return {**_meta_cache["data"], "cached": True}

        schema_q = quote_ident(settings.redshift_schema)
        stores: list[dict[str, Any]] = []
        customers: list[dict[str, Any]] = []

        # Avoid double force-refreshing schema if /products is running concurrently
        store_table = aws_client.find_existing_table(
            ["gold_dim_store", "dim_store", "dim_stores", "gold_dim_stores"],
            force_refresh=False,
        )
        cust_table = aws_client.find_existing_table(
            ["dim_customers", "gold_dim_customer", "dim_customer", "gold_dim_customers"],
            force_refresh=False,
        )

        from concurrent.futures import ThreadPoolExecutor

        def fetch_stores() -> list[dict[str, Any]]:
            if not store_table:
                return []
            cols = aws_client.get_table_columns(store_table)
            s_key = _pick_col(cols, ["store_key", "store_id", "id"])
            s_name = _pick_col(cols, ["store_name", "name", "branch_name", "city"])
            s_city = _pick_col(cols, ["city", "location", "state"])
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
                out = []
                for row in res["rows"]:
                    sk = row.get(s_key)
                    sn = str(row.get(s_name) if s_name and row.get(s_name) else f"Store #{sk}")
                    sc = str(row.get(s_city) if s_city and row.get(s_city) else "")
                    out.append({"store_key": sk, "label": f"{sn} ({sc})" if sc and sc not in sn else sn})
                return out
            except Exception as exc:
                logger.warning("Could not query stores table %s: %s", store_table, exc)
                return []

        def fetch_customers() -> list[dict[str, Any]]:
            if not cust_table:
                return []
            cols = aws_client.get_table_columns(cust_table)
            c_key = _pick_col(cols, ["customer_key", "customer_id", "id"])
            c_name = _pick_col(cols, ["customer_name", "full_name", "name"])
            if not c_key:
                return []
            sel = [quote_ident(c_key)]
            if c_name:
                sel.append(quote_ident(c_name))
            try:
                res = aws_client.execute_query(
                    f"SELECT {', '.join(sel)} FROM {schema_q}.{quote_ident(cust_table)} ORDER BY {quote_ident(c_key)} LIMIT 50"
                )
                out = []
                for row in res["rows"]:
                    ck = row.get(c_key)
                    cn = str(row.get(c_name) if c_name and row.get(c_name) else f"Customer #{ck}")
                    out.append({"customer_key": ck, "label": cn})
                return out
            except Exception as exc:
                logger.warning("Could not query customers table %s: %s", cust_table, exc)
                return []

        # Query stores and customers concurrently on Redshift Data API
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_stores = pool.submit(fetch_stores)
            f_customers = pool.submit(fetch_customers)
            stores = f_stores.result()
            customers = f_customers.result()

        if not stores:
            stores = [
                {"store_key": 1, "label": "NM-001 • Bengaluru Indiranagar"},
                {"store_key": 2, "label": "NM-002 • Mumbai Bandra West"},
                {"store_key": 3, "label": "NM-003 • Hyderabad Jubilee Hills"},
            ]

        if not customers:
            customers = [
                {"customer_key": 0, "label": "Walk-in Customer"},
                {"customer_key": 1001, "label": "Aarav Sharma (Loyalty)"},
                {"customer_key": 1002, "label": "Priya Nair (Loyalty)"},
                {"customer_key": 1003, "label": "Rohan Verma (Member)"},
            ]

        data = {
            "stores": stores,
            "customers": customers,
            "payment_modes": ["UPI", "CARD", "CASH"],
        }
        with _cache_lock:
            _meta_cache["data"] = data
            _meta_cache["fetched_at"] = time.monotonic()

        return {**data, "cached": False}


class BillItemInput(BaseModel):
    product_key: int | str
    quantity: int = Field(ge=1, le=9999)
    discount_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    # Optional fallback display/rate hints only used if product not found in cache
    product_name: str | None = None
    unit_price: float | None = Field(default=None, ge=0.0)
    gst_rate_pct: float | None = Field(default=None, ge=0.0, le=100.0)


class CreateBillRequest(BaseModel):
    store_key: int | str = 1
    customer_key: int | str = 0
    payment_mode: str = Field(default="UPI")
    items: list[BillItemInput] = Field(min_length=1)
    customer_name: str | None = None
    store_label: str | None = None


@router.post("/bill")
def create_pos_bill(payload: CreateBillRequest) -> dict[str, Any]:
    """
    Calculate GST/discount/totals authoritatively on the server, generate UUID event_id & bill_id,
    and stream the JSON payload (+ trailing newline) to Amazon Data Firehose.
    """
    payment_mode = payload.payment_mode.strip().upper()
    if payment_mode not in {"UPI", "CARD", "CASH"}:
        raise HTTPException(
            status_code=400, detail="payment_mode must be one of UPI, CARD, or CASH."
        )

    # Attempt to resolve authoritative unit_price & gst_rate_pct from cached product catalog
    catalog_by_key: dict[str, dict[str, Any]] = {}
    try:
        catalog_items, _, _ = _load_products(force_refresh=False)
        catalog_by_key = {str(p["product_key"]): p for p in catalog_items}
    except Exception as exc:
        logger.warning("Catalog lookup skipped during bill submission: %s", exc)

    now_utc = datetime.now(timezone.utc)
    event_id = str(uuid.uuid4())
    bill_id = f"NM-{now_utc.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    bill_ts = now_utc.strftime("%Y-%m-%d %H:%M:%S")

    subtotal = Decimal("0.00")
    total_discount = Decimal("0.00")
    taxable_amount = Decimal("0.00")
    total_gst = Decimal("0.00")
    raw_grand_total = Decimal("0.00")

    computed_items: list[dict[str, Any]] = []
    receipt_items: list[dict[str, Any]] = []

    for line_no, item in enumerate(payload.items, start=1):
        cat_item = catalog_by_key.get(str(item.product_key))
        if cat_item:
            unit_price = _r2(_d(cat_item["unit_price"]))
            gst_rate_pct = _r2(_d(cat_item["gst_rate_pct"]))
            product_name = cat_item["product_name"]
            brand = cat_item.get("brand", "")
            pack_size = cat_item.get("pack_size", "")
        else:
            if item.unit_price is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Product '{item.product_key}' not found in catalog and no unit_price provided.",
                )
            unit_price = _r2(_d(item.unit_price))
            gst_rate_pct = _r2(_d(item.gst_rate_pct or 0))
            product_name = item.product_name or f"Product {item.product_key}"
            brand = ""
            pack_size = ""

        qty = Decimal(item.quantity)
        discount_pct = _r2(_d(item.discount_pct))

        gross = _r2(unit_price * qty)
        discount_amt = _r2(gross * discount_pct / Decimal("100"))
        taxable_val = _r2(gross - discount_amt)
        gst_amt = _r2(taxable_val * gst_rate_pct / Decimal("100"))
        line_total = _r2(taxable_val + gst_amt)

        subtotal += gross
        total_discount += discount_amt
        taxable_amount += taxable_val
        total_gst += gst_amt
        raw_grand_total += line_total

        computed_items.append(
            {
                "event_id": event_id,
                "bill_id": bill_id,
                "line_no": line_no,
                "product_key": item.product_key,
                "quantity": int(item.quantity),
                "unit_price": float(unit_price),
                "discount_pct": float(discount_pct),
                "taxable_value": float(taxable_val),
                "gst_rate_pct": float(gst_rate_pct),
                "gst_amount": float(gst_amt),
                "line_total": float(line_total),
            }
        )
        receipt_items.append(
            {
                **computed_items[-1],
                "product_name": product_name,
                "brand": brand,
                "pack_size": pack_size,
                "gross_amount": float(gross),
                "discount_amount": float(discount_amt),
            }
        )

    subtotal = _r2(subtotal)
    total_discount = _r2(total_discount)
    taxable_amount = _r2(taxable_amount)
    total_gst = _r2(total_gst)
    raw_grand_total = _r2(raw_grand_total)
    grand_total = raw_grand_total.quantize(_ONE_RS, rounding=ROUND_HALF_UP)
    round_off = _r2(grand_total - raw_grand_total)

    bill_header = {
        "event_id": event_id,
        "bill_id": bill_id,
        "store_key": payload.store_key,
        "customer_key": payload.customer_key,
        "bill_ts": bill_ts,
        "payment_mode": payment_mode,
        "subtotal": float(subtotal),
        "total_discount": float(total_discount),
        "taxable_amount": float(taxable_amount),
        "total_gst": float(total_gst),
        "round_off": float(round_off),
        "grand_total": float(grand_total),
    }

    firehose_payload = {
        **bill_header,
        "items": computed_items,
    }

    fh_result = aws_client.put_pos_record(firehose_payload)

    return {
        "status": "STREAMED",
        "message": "Bill calculated and streamed to Amazon Data Firehose successfully.",
        "firehose": fh_result,
        "bill": {
            **bill_header,
            "customer_name": payload.customer_name or f"Customer #{payload.customer_key}",
            "store_label": payload.store_label or f"Store #{payload.store_key}",
        },
        "items": receipt_items,
    }
