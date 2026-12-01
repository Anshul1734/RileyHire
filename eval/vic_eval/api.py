"""Thin async client for the public API, used by every evaluation script.

The harness signs in as a dedicated eval user so its sessions never mix with a
real user's history, and tags sessions with an EvalRun id.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Any

import httpx

DEFAULT_URL = os.environ.get("VIC_API_URL", "http://localhost:4000")
EVAL_EMAIL = os.environ.get("VIC_EVAL_EMAIL", "eval@vic.dev")
EVAL_PASSWORD = os.environ.get("VIC_EVAL_PASSWORD", "eval-harness-password")


class Api:
    def __init__(self, base_url: str = DEFAULT_URL) -> None:
        self._client = httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=60)
        self._token: str | None = None

    async def __aenter__(self) -> Api:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._client.aclose()

    async def login(self, email: str = EVAL_EMAIL, password: str = EVAL_PASSWORD) -> dict:
        res = await self._client.post("/auth/login", json={"email": email, "password": password})
        if res.status_code == 401:
            res = await self._client.post("/auth/register", json={"email": email, "password": password})
        res.raise_for_status()
        body = res.json()
        self._token = body["accessToken"]
        return body["user"]

    async def request(self, method: str, path: str, **kwargs: Any) -> Any:
        headers = {"authorization": f"Bearer {self._token}"} if self._token else {}
        res = await self._client.request(method, path, headers=headers, **kwargs)
        if res.status_code == 401 and self._token:
            await self.login()
            return await self.request(method, path, **kwargs)
        res.raise_for_status()
        return res.json() if res.content else None

    # ------------------------------------------------------------------ helpers

    async def ensure_documents(self, samples: dict[str, Path], target_id: str | None = None) -> list[dict]:
        """Uploads sample documents once (by filename) and waits until they are READY."""
        existing = {d["filename"]: d for d in await self.request("GET", "/documents")}
        for kind, path in samples.items():
            if path.name in existing:
                continue
            data = {"kind": kind}
            if kind == "JOB_DESCRIPTION" and target_id:
                data["targetId"] = target_id
            files = {"file": (path.name, path.read_bytes(), "text/markdown")}
            await self.request("POST", "/documents", data=data, files=files)
        for _ in range(240):
            docs = await self.request("GET", "/documents")
            mine = [d for d in docs if d["filename"] in {p.name for p in samples.values()}]
            if any(d["status"] == "FAILED" for d in mine):
                raise RuntimeError(f"ingestion failed: {[d['error'] for d in mine if d['status'] == 'FAILED']}")
            if len(mine) == len(samples) and all(d["status"] == "READY" for d in mine):
                return mine
            await asyncio.sleep(0.5)
        raise TimeoutError("documents did not become READY")

    async def ensure_target(self, role: str, track: str, interview_type: str, company: str | None = None) -> dict:
        for t in await self.request("GET", "/targets"):
            if t["role"] == role and t["track"] == track and t["interviewType"] == interview_type:
                return t
        body = {"role": role, "track": track, "interviewType": interview_type}
        if company:
            body["company"] = company
        return await self.request("POST", "/targets", json=body)

    async def create_run(self, kind: str, label: str, config: dict, pipeline: str | None = None) -> dict:
        body: dict[str, Any] = {"kind": kind, "label": label, "config": config}
        if pipeline:
            body["pipeline"] = pipeline
        return await self.request("POST", "/eval-runs", json=body)

    async def finish_run(self, run_id: str, results: dict) -> dict:
        return await self.request("PATCH", f"/eval-runs/{run_id}", json={"results": results})

    async def wait_for_status(self, session_id: str, statuses: set[str], timeout: float = 120) -> dict:
        deadline = asyncio.get_running_loop().time() + timeout
        while True:
            detail = await self.request("GET", f"/sessions/{session_id}")
            if detail["status"] in statuses:
                return detail
            if asyncio.get_running_loop().time() > deadline:
                raise TimeoutError(f"session {session_id} stuck in {detail['status']}")
            await asyncio.sleep(1)
