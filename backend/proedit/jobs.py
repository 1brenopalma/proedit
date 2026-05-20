"""Background job runner with WebSocket progress fan-out.

Single-process MVP — a thread pool runs analysis/render. Subscribers (WS clients)
receive progress events keyed by project_id.
"""
from __future__ import annotations
import asyncio
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

_executor = ThreadPoolExecutor(max_workers=2)
_subscribers: dict[str, set[asyncio.Queue]] = defaultdict(set)
_lock = threading.Lock()
_loop: asyncio.AbstractEventLoop | None = None


def set_loop(loop: asyncio.AbstractEventLoop) -> None:
    global _loop
    _loop = loop


def subscribe(project_id: str) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue()
    with _lock:
        _subscribers[project_id].add(q)
    return q


def unsubscribe(project_id: str, q: asyncio.Queue) -> None:
    with _lock:
        if q in _subscribers.get(project_id, set()):
            _subscribers[project_id].discard(q)


def emit(project_id: str, event: dict) -> None:
    """Thread-safe fan-out: schedule put on each subscriber from worker thread."""
    if _loop is None:
        return
    with _lock:
        targets = list(_subscribers.get(project_id, ()))
    for q in targets:
        try:
            asyncio.run_coroutine_threadsafe(q.put(event), _loop)
        except Exception:
            pass


def submit(fn: Callable, *args, **kwargs):
    return _executor.submit(fn, *args, **kwargs)
