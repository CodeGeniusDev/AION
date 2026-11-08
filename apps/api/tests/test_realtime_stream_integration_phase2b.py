"""Black-box verification of the real HTTP SSE stream.

Unlike the hub unit tests, this test starts uvicorn as a separate process and
uses httpx against the actual HTTP endpoint. It intentionally proves the
wire-level contract needed by the frontend: connected frame, heartbeat, live
alert delivery, Last-Event-ID replay after a disconnect, and payload redaction.
"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
import pytest


API_ROOT = Path(__file__).resolve().parents[1]


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_for_api(client: httpx.Client, url: str) -> None:
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        try:
            if client.get(f"{url}/health").status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.1)
    raise AssertionError("isolated API did not become ready")


def _frames(lines: Iterator[str]) -> Iterator[str]:
    current: list[str] = []
    for line in lines:
        if line == "":
            if current:
                yield "\n".join(current)
                current = []
            continue
        current.append(line)
    if current:
        yield "\n".join(current)


def _next_frame(frames: Iterator[str], *, timeout_hint: str) -> str:
    try:
        return next(frames)
    except StopIteration as exc:
        raise AssertionError(f"stream ended before {timeout_hint}") from exc


def test_real_http_sse_stream_resume_heartbeat_and_redaction() -> None:
    """Prove the complete HTTP stream contract on an isolated API process."""
    port = _free_port()
    api_url = f"http://127.0.0.1:{port}"

    with TemporaryDirectory(prefix="aion-sse-http-") as temp_root:
        temp = Path(temp_root)
        env = {
            **os.environ,
            "PYTHONPATH": str(API_ROOT),
            "AION_TEST_MODE": "1",
            "AION_DISABLE_MODEL_CALLS": "1",
            "AION_MEMORY_DB_PATH": str(temp / "memory.db"),
            "AION_APPROVAL_DB_PATH": str(temp / "approvals.db"),
            "AION_PROFILE_DB_PATH": str(temp / "profile.db"),
            "AION_WORKFLOW_DB_PATH": str(temp / "workflows.db"),
            "AION_SCHEDULE_DB_PATH": str(temp / "schedules.db"),
            "FRONTEND_ORIGIN": "http://localhost:3123",
        }
        process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=API_ROOT,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

        try:
            with httpx.Client(timeout=None) as control:
                _wait_for_api(control, api_url)
                control.post(f"{api_url}/api/_test/reset").raise_for_status()

                with control.stream(
                    "GET", f"{api_url}/api/stream", headers={"Accept": "text/event-stream"}
                ) as stream:
                    assert stream.status_code == 200
                    frames = _frames(stream.iter_lines())
                    connected = _next_frame(frames, timeout_hint="connected frame")
                    assert "event: connected" in connected

                    first_secret = "integration-secret-should-not-leak"
                    created = control.post(
                        f"{api_url}/api/_test/seed/alert",
                        json={
                            "title": f"HTTP stream alert {first_secret}",
                            "description": "wire-level integration event",
                            "category": "system",
                            "tone": "info",
                        },
                    )
                    created.raise_for_status()
                    first_alert_id = created.json()["id"]

                    live = _next_frame(frames, timeout_hint="live alert event")
                    assert "event: alert.created" in live
                    assert f'"id":"{first_alert_id}"' in live
                    assert first_secret not in live
                    assert "parameters" not in live.lower()
                    assert "token" not in live.lower()
                    assert "secret" not in live.lower()

                    heartbeat = _next_frame(frames, timeout_hint="heartbeat")
                    assert heartbeat == ": heartbeat"

                    first_event_id = next(
                        line.removeprefix("id: ")
                        for line in live.splitlines()
                        if line.startswith("id: ")
                    )

                second_secret = "resume-secret-should-not-leak"
                created = control.post(
                    f"{api_url}/api/_test/seed/alert",
                    json={
                        "title": f"Resumed alert {second_secret}",
                        "description": "published while the client was disconnected",
                        "category": "task",
                        "tone": "success",
                    },
                )
                created.raise_for_status()
                second_alert_id = created.json()["id"]

                with control.stream(
                    "GET",
                    f"{api_url}/api/stream",
                    headers={"Accept": "text/event-stream", "Last-Event-ID": first_event_id},
                ) as resumed_stream:
                    assert resumed_stream.status_code == 200
                    resumed_frames = _frames(resumed_stream.iter_lines())
                    resumed_connected = _next_frame(resumed_frames, timeout_hint="resume connected frame")
                    assert "event: connected" in resumed_connected
                    resumed = _next_frame(resumed_frames, timeout_hint="Last-Event-ID replay")
                    assert "event: alert.created" in resumed
                    assert f'"id":"{second_alert_id}"' in resumed
                    assert second_secret not in resumed
                    assert "parameters" not in resumed.lower()
                    assert "token" not in resumed.lower()
                    assert "secret" not in resumed.lower()
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

    assert process.returncode is not None
