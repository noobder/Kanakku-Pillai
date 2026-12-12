"""The LangChain models used by the agent: Gemini for chat and for embeddings.

Tests (and a shop without a key) swap in other models with use_models(); nothing here ever logs the key.
"""

import os
from typing import Optional

from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel

from ..parser import server_key
from ..parser.gemini_parser import DEFAULT_MODEL

EMBED_MODEL = "gemini-embedding-001"
_override: dict = {}


def use_models(chat: Optional[BaseChatModel] = None, embeddings: Optional[Embeddings] = None) -> None:
    """For tests: run the agent on stand-in models. use_models() puts the real ones back."""
    _override.clear()
    if chat is not None:
        _override["chat"] = chat
    if embeddings is not None:
        _override["embeddings"] = embeddings


def key_or_server(key: Optional[str]) -> str:
    return (key or "").strip() or server_key()


def chat_model(key: Optional[str]) -> Optional[BaseChatModel]:
    if "chat" in _override:
        return _override["chat"]
    key = key_or_server(key)
    if not key or os.getenv("AGENT_LLM", "on").lower() == "off":
        return None
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(model=os.getenv("GEMINI_MODEL") or DEFAULT_MODEL, api_key=key, temperature=0,
                                  timeout=20, max_retries=1)


def embedding_model(key: Optional[str]) -> Optional[Embeddings]:
    if "embeddings" in _override:
        return _override["embeddings"]
    key = key_or_server(key)
    if not key or os.getenv("RAG_EMBEDDINGS", "on").lower() == "off":
        return None
    from langchain_google_genai import GoogleGenerativeAIEmbeddings

    return GoogleGenerativeAIEmbeddings(model=os.getenv("GEMINI_EMBED_MODEL") or EMBED_MODEL, api_key=key)
