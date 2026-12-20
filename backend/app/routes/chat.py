from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.ai_chat import AIChatError, run_ai_analytics_chat

router = APIRouter(prefix="/api", tags=["ai-chat"])


class ChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    mode: Literal["all", "stream", "batch"] = "all"


@router.post("/chat")
async def ai_chat_endpoint(payload: ChatRequest):
    """Natural language to safe read-only Redshift SQL with dual OpenRouter key fallback."""
    try:
        return await run_ai_analytics_chat(question=payload.question, mode=payload.mode)
    except AIChatError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
