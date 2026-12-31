"""Lightweight process-local background worker for async AI Ops Desk tasks.

Uses Python stdlib ThreadPoolExecutor + threading (zero extra dependencies),
safe for Render free-tier Gunicorn deployments.
"""

from concurrent.futures import ThreadPoolExecutor, wait
import logging
import threading

from config import get_agent_config

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_executor = None
_executor_max_workers = 0
_in_flight_task_ids = set()
_in_flight_futures = {}


def _get_executor(max_workers=None):
    global _executor, _executor_max_workers
    target = max_workers
    if target is None:
        target = int(get_agent_config().get("async_max_workers", 2) or 2)
    target = max(1, min(4, int(target)))
    with _lock:
        if _executor is None:
            _executor = ThreadPoolExecutor(max_workers=target, thread_name_prefix="agent-worker")
            _executor_max_workers = target
        return _executor


def submit_agent_job(task_id, fn, *args, max_workers=None, **kwargs):
    """Submit an AI task runner to the shared background executor.

    Deduplicates in-flight submissions for the same `task_id` and returns the
    Future (or None if the task_id is already executing).
    """
    executor = _get_executor(max_workers=max_workers)
    with _lock:
        if task_id in _in_flight_task_ids:
            return None
        _in_flight_task_ids.add(task_id)

    def _wrapped():
        try:
            return fn(*args, **kwargs)
        except Exception:
            logger.exception("Unhandled exception in background agent task #%s", task_id)
            raise
        finally:
            with _lock:
                _in_flight_task_ids.discard(task_id)
                _in_flight_futures.pop(task_id, None)

    try:
        future = executor.submit(_wrapped)
    except Exception:
        with _lock:
            _in_flight_task_ids.discard(task_id)
            _in_flight_futures.pop(task_id, None)
        raise

    with _lock:
        if task_id in _in_flight_task_ids:
            _in_flight_futures[task_id] = future
    return future


def wait_for_agent_jobs(timeout=10.0):
    """Wait for all currently tracked background agent futures (deterministic test helper).

    Returns (done_count, pending_count).
    """
    with _lock:
        futures = list(_in_flight_futures.values())
    if not futures:
        return 0, 0
    done, not_done = wait(futures, timeout=timeout)
    return len(done), len(not_done)


def get_worker_stats():
    """Return safe runtime metrics for /api/agent/health."""
    with _lock:
        max_w = _executor_max_workers or int(get_agent_config().get("async_max_workers", 2) or 2)
        return {
            "max_workers": max(1, min(4, int(max_w))),
            "in_flight": len(_in_flight_task_ids),
        }
