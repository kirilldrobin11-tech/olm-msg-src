"""In-process SSE fan-out with a bounded replay log.

The v1 deployment is one Flask process, so an in-memory broker is enough.
Subscribers get a queue; a bounded log allows Last-Event-ID replay after a
short reconnect. If a client has been away longer than the log, it gets a
``resync`` event and reloads its state from the JSON API.
"""

from __future__ import annotations

import json
import queue
import time
from collections import defaultdict, deque
from threading import Lock
from typing import Iterable

HEARTBEAT_SECONDS = 15
LOG_SIZE = 1000


class EventBroker:
    """Publish user-scoped events and replay recent frames."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._sequence = 0
        self._log: deque[tuple[int, int, str | None, str]] = deque(maxlen=LOG_SIZE)
        self._subscribers: dict[int, dict[queue.Queue, str | None]] = defaultdict(dict)

    def _frame(self, sequence: int, event: str, payload: dict) -> str:
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return f"id: {sequence}\nevent: {event}\ndata: {data}\n\n"

    def publish(self, user_ids: Iterable[int], event: str, payload: dict) -> None:
        """Send an event to every live subscriber of the given users."""
        targets = {int(user_id) for user_id in user_ids}
        if not targets:
            return
        with self._lock:
            self._sequence += 1
            frame = self._frame(self._sequence, event, payload)
            for user_id in targets:
                self._log.append((self._sequence, user_id, None, frame))
            queues: list[queue.Queue] = []
            for user_id in targets:
                queues.extend(self._subscribers.get(user_id, {}).keys())
        for target in queues:
            try:
                target.put_nowait(frame)
            except queue.Full:
                pass

    def publish_to_sessions(
        self,
        user_id: int,
        session_ids: Iterable[str],
        event: str,
        payload: dict,
    ) -> None:
        """Send an event only to specific browser sessions of one user."""
        targets = {str(session_id) for session_id in session_ids}
        if not targets:
            return
        user_id = int(user_id)
        with self._lock:
            self._sequence += 1
            frame = self._frame(self._sequence, event, payload)
            for session_id in targets:
                self._log.append((self._sequence, user_id, session_id, frame))
            queues = [
                channel
                for channel, session_id in self._subscribers.get(user_id, {}).items()
                if session_id in targets
            ]
        for target in queues:
            try:
                target.put_nowait(frame)
            except queue.Full:
                pass

    def subscribe(self, user_id: int, session_id: str | None = None) -> queue.Queue:
        """Register a queue for one user, tagged with its browser session."""
        channel: queue.Queue = queue.Queue(maxsize=256)
        with self._lock:
            self._subscribers[int(user_id)][channel] = session_id
        return channel

    def unsubscribe(self, user_id: int, channel: queue.Queue) -> None:
        """Remove a queue; drop the empty bucket."""
        with self._lock:
            bucket = self._subscribers.get(int(user_id))
            if bucket is not None:
                bucket.pop(channel, None)
                if not bucket:
                    self._subscribers.pop(int(user_id), None)

    def replay(
        self,
        user_id: int,
        last_event_id: int | None,
        session_id: str | None = None,
    ) -> list[str]:
        """Return frames the client missed, or a resync marker."""
        with self._lock:
            if not self._log:
                return []
            oldest = self._log[0][0]
            if last_event_id is not None and last_event_id < oldest - 1:
                self._sequence += 1
                return [
                    self._frame(
                        self._sequence,
                        "resync",
                        {"reason": "event log rotated"},
                    )
                ]
            return [
                frame
                for sequence, target, target_session, frame in self._log
                if target == int(user_id)
                and (target_session is None or target_session == session_id)
                and (last_event_id is None or sequence > last_event_id)
            ]


broker = EventBroker()


def heartbeat_frame(timestamp: float | None = None) -> str:
    """SSE comment frame keeping proxies and browsers connected."""
    return f": ping {int(timestamp or time.time())}\n\n"
