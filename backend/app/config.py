from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BACKEND_DIR / ".env"

if ENV_PATH.exists():
    load_dotenv(dotenv_path=ENV_PATH, override=False)
else:
    load_dotenv(override=False)


class Settings(BaseModel):
    aws_region: str = "ap-south-1"
    redshift_workgroup: str = "novamart-wg-v2"
    redshift_database: str = "dev"
    redshift_schema: str = "novamart"
    firehose_stream_name: str = "novamart-pos-stream"
    step_function_arn: str = (
        "arn:aws:states:ap-south-1:715472012850:stateMachine:novamart-batch-pipeline"
    )
    openrouter_api_key_1: str = ""
    openrouter_api_key_2: str = ""
    openrouter_model: str = "openrouter/free"
    frontend_origin: str = "http://127.0.0.1:5173"
    product_cache_ttl_seconds: int = 300
    meta_cache_ttl_seconds: int = 300
    schema_cache_ttl_seconds: int = 600


def _is_placeholder_key(value: str) -> bool:
    if not value:
        return True
    lowered = value.strip().lower()
    return lowered.startswith("paste_") or lowered in {"", "none", "your_key_here"}


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    key1 = os.getenv("OPENROUTER_API_KEY_1", "").strip()
    key2 = os.getenv("OPENROUTER_API_KEY_2", "").strip()
    return Settings(
        aws_region=os.getenv("AWS_REGION", "ap-south-1").strip(),
        redshift_workgroup=os.getenv("REDSHIFT_WORKGROUP", "novamart-wg-v2").strip(),
        redshift_database=os.getenv("REDSHIFT_DATABASE", "dev").strip(),
        redshift_schema=os.getenv("REDSHIFT_SCHEMA", "novamart").strip(),
        firehose_stream_name=os.getenv("FIREHOSE_STREAM_NAME", "novamart-pos-stream").strip(),
        step_function_arn=os.getenv(
            "STEP_FUNCTION_ARN",
            "arn:aws:states:ap-south-1:715472012850:stateMachine:novamart-batch-pipeline",
        ).strip(),
        openrouter_api_key_1="" if _is_placeholder_key(key1) else key1,
        openrouter_api_key_2="" if _is_placeholder_key(key2) else key2,
        openrouter_model=os.getenv("OPENROUTER_MODEL", "openrouter/free").strip() or "openrouter/free",
        frontend_origin=os.getenv("FRONTEND_ORIGIN", "http://127.0.0.1:5173").strip(),
    )
