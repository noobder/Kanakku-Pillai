"""The shop's searchable knowledge, for retrieval-augmented answers (RAG).

Three collections, searched by meaning with Gemini embeddings (LangChain InMemoryVectorStore) and by words with a
fuzzy keyword match, merged ("hybrid" search), so an exact name is never missed and a loose phrasing still finds
the right passage:
  - guide:  how each screen and feature of the app works (guide.md), for "how do I ..." questions;
  - shop:   customer, product and worker names, the shop's own nicknames, and workers' notes, so "Pinku ki mummy"
            or a misheard name finds the right person before a chart is drawn;
  - memory: what this person said earlier, for "what did I say about the milk man?".
Phone numbers are never put in any collection. Without a key, or if embeddings fail, keyword search alone is used.
"""

import hashlib
import logging
import time
from pathlib import Path
from typing import Optional

from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.vectorstores import InMemoryVectorStore
from rapidfuzz import fuzz
from sqlmodel import Session, select

from ..models import ChatMessage, Customer, Item, Note, ShopWord, User
from .llm import embedding_model

log = logging.getLogger("kanakku.rag")
GUIDE = Path(__file__).with_name("guide.md")
_vectors: dict[str, list[float]] = {}  # text -> embedding, so nothing is embedded twice
_paused_until = [0.0]  # after a failure, keyword search only for a while


class CachedEmbeddings(Embeddings):
    """Embeds only texts it has not seen before, in one batch."""

    def __init__(self, base: Embeddings, name: str):
        self.base, self.name = base, name

    def _key(self, text: str) -> str:
        return hashlib.sha1(f"{self.name}\n{text}".encode()).hexdigest()

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        missing = list(dict.fromkeys(t for t in texts if self._key(t) not in _vectors))
        if missing:
            for text, vector in zip(missing, self.base.embed_documents(missing)):
                _vectors[self._key(text)] = vector
        return [_vectors[self._key(t)] for t in texts]

    def embed_query(self, text: str) -> list[float]:
        key = self._key("query:" + text)
        if key not in _vectors:
            _vectors[key] = self.base.embed_query(text)
        return _vectors[key]


def guide_docs() -> list[Document]:
    text = GUIDE.read_text(encoding="utf-8")
    sections = [s.strip() for s in text.split("\n## ")[1:]]
    return [Document(page_content=s.replace("\n", " "), metadata={"kind": "guide", "title": s.split("\n")[0]})
            for s in sections]


def shop_docs(session: Session) -> list[Document]:
    customers = {c.id: c.name for c in session.exec(select(Customer)).all()}
    items = {i.id: i for i in session.exec(select(Item)).all() if i.active}
    docs = [Document(page_content=f"Customer {name}", metadata={"kind": "customer", "name": name})
            for name in customers.values()]
    docs += [Document(page_content=f"Product {i.name} ({i.unit})" + (f", also called {i.aliases}" if i.aliases else ""),
                      metadata={"kind": "product", "name": i.name}) for i in items.values()]
    docs += [Document(page_content=f"{u.role.title()} {u.name}", metadata={"kind": "worker", "name": u.name})
             for u in session.exec(select(User)).all() if u.status == "active"]
    for w in session.exec(select(ShopWord)).all():
        target = (customers if w.target_type == "customer" else {i: it.name for i, it in items.items()}).get(w.target_id)
        if target:
            docs.append(Document(page_content=f'"{w.word}" is the shop\'s word for the {w.target_type} {target}',
                                 metadata={"kind": w.target_type, "name": target}))
    notes = sorted(session.exec(select(Note)).all(), key=lambda n: n.created_at, reverse=True)[:100]
    docs += [Document(page_content=f"Note from {n.user_name} on {n.created_at:%d %b}: {n.text}",
                      metadata={"kind": "note", "name": n.user_name}) for n in notes]
    return docs


def memory_docs(session: Session, user_id: int) -> list[Document]:
    lines = session.exec(select(ChatMessage).where(ChatMessage.user_id == user_id)
                         .order_by(ChatMessage.id.desc()).limit(400)).all()
    return [Document(page_content=f"{m.created_at:%d %b %H:%M} {'They' if m.who == 'you' else 'You'}: {m.text[:300]}",
                     metadata={"kind": "memory", "id": m.id}) for m in lines]


def keyword_search(query: str, docs: list[Document], k: int) -> list[Document]:
    words = query.casefold()
    scored = [(max(fuzz.token_set_ratio(words, d.page_content.casefold()),
                   fuzz.partial_ratio(words, d.page_content.casefold()) * 0.9), d) for d in docs]
    return [d for score, d in sorted(scored, key=lambda pair: -pair[0])[:k] if score >= 55]


def search(query: str, docs: list[Document], k: int = 4, key: Optional[str] = None) -> list[Document]:
    """Hybrid search: by meaning (embeddings) and by words, merged without repeats."""
    query = " ".join(query.split())[:300]
    if not query or not docs:
        return []
    found = keyword_search(query, docs, max(2, k // 2))
    model = embedding_model(key) if time.monotonic() >= _paused_until[0] else None
    if model is not None:
        try:
            store = InMemoryVectorStore(CachedEmbeddings(model, getattr(model, "model", type(model).__name__)))
            store.add_documents(docs)
            found += store.similarity_search(query, k=k)
        except Exception as error:  # quota, network, model name: keyword search still answers
            log.warning("embeddings unavailable, keyword search only: %s", type(error).__name__)
            _paused_until[0] = time.monotonic() + 600
            found += keyword_search(query, docs, k)
    else:
        found += keyword_search(query, docs, k)
    unique: dict[str, Document] = {}
    for doc in found:
        unique.setdefault(doc.page_content, doc)
    return list(unique.values())[:k]


def search_guide(query: str, key: Optional[str] = None, k: int = 3) -> list[str]:
    return [d.page_content for d in search(query, guide_docs(), k, key)]


def search_shop(session: Session, query: str, key: Optional[str] = None, k: int = 6) -> list[str]:
    return [d.page_content for d in search(query, shop_docs(session), k, key)]


def recall(session: Session, user_id: int, query: str, key: Optional[str] = None, k: int = 8) -> list[str]:
    return [d.page_content for d in search(query, memory_docs(session, user_id), k, key)]
