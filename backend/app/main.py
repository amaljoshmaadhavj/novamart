from __future__ import annotations

import logging
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.ai_chat import AIChatError
from app.aws_client import AWSServiceError
from app.config import get_settings
from app.routes import batch_dashboard, chat, pipeline, pos, stream_dashboard

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)

settings = get_settings()

app = FastAPI(
    title="NovaMart Store Console API",
    description=(
        "Local FastAPI backend for NovaMart POS billing (Amazon Data Firehose), "
        "real-time & batch analytics (Amazon Redshift Data API), batch orchestration "
        "(AWS Step Functions), and AI analytics chat (OpenRouter dual-key fallback)."
    ),
    version="1.0.0",
)

allowed_origins = {
    settings.frontend_origin,
    "http://127.0.0.1:5173",
    "http://localhost:5173",
}

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(allowed_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(AWSServiceError)
async def aws_exception_handler(_request: Request, exc: AWSServiceError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "detail": exc.message,
            "service": exc.service,
            "code": exc.code,
        },
    )


@app.exception_handler(AIChatError)
async def ai_exception_handler(_request: Request, exc: AIChatError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "detail": exc.message,
            "service": "openrouter",
        },
    )


@app.get("/api/health")
def health_check():
    """Lightweight local health check — never queries Redshift to conserve RPU credits."""
    s = get_settings()
    return {
        "status": "ok",
        "service": "novamart-store-console-api",
        "aws_region": s.aws_region,
        "redshift_workgroup": s.redshift_workgroup,
        "redshift_database": s.redshift_database,
        "redshift_schema": s.redshift_schema,
        "firehose_stream_name": s.firehose_stream_name,
        "step_function_arn": s.step_function_arn,
        "openrouter_model": s.openrouter_model,
        "openrouter_keys_configured": {
            "key_1": bool(s.openrouter_api_key_1),
            "key_2": bool(s.openrouter_api_key_2),
        },
    }


app.include_router(pos.router)
app.include_router(stream_dashboard.router)
app.include_router(batch_dashboard.router)
app.include_router(pipeline.router)
app.include_router(chat.router)
