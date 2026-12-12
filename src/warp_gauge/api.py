"""Read-only FastAPI surface over the append-only record store."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .charts import build_charts
from .records import RecordStore
from .views import derive_latency_metric, validate_view_metric


def _visibility(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("visibility", "public"))


def _visible(record: dict[str, Any], include_private: bool) -> bool:
    return include_private or _visibility(record) not in {"private", "closed"}


def _summary(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "run_id": record["run_id"],
        "record_hash": record["record_hash"],
        "impl_id": record["impl_id"],
        "adapter_version": record["adapter_version"],
        "run_class": record["run_class"],
        "status": record["status"],
        "started_at": record["started_at"],
        "dtype": record.get("extensions", {}).get("dtype"),
        "shape_id": record.get("extensions", {}).get("shape_id"),
        "component": record.get("extensions", {}).get("component"),
        "visibility": _visibility(record),
    }


def create_app(data_dir: Path | str) -> FastAPI:
    root = Path(data_dir)
    store = RecordStore(root)
    manifests_path = root / "manifests.jsonl"

    app = FastAPI(title="WarpGauge", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_methods=["GET"],
        allow_headers=["*"],
    )

    def manifests() -> list[dict[str, Any]]:
        if not manifests_path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in manifests_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                items.append(json.loads(line))
        return items

    def environment_payload() -> dict[str, Any] | None:
        path = root / "environment.json"
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/environment")
    def environment() -> dict[str, Any]:
        payload = environment_payload()
        if payload is None:
            raise HTTPException(status_code=404, detail="environment not recorded")
        return payload

    @app.get("/runs")
    def list_runs(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        return {"count": len(records), "runs": [_summary(r) for r in records]}

    @app.get("/runs/{run_id}")
    def get_run(run_id: str, include_private: bool = Query(False)) -> dict[str, Any]:
        record = store.get(run_id)
        if record is None or not _visible(record, include_private):
            raise HTTPException(status_code=404, detail="run not found")
        return record

    @app.get("/views")
    def list_views(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for record in records:
            if record["run_class"] != "timing":
                continue
            dtype = record.get("extensions", {}).get("dtype") or "unknown"
            groups.setdefault((record["impl_id"], dtype), []).append(record)
        views = []
        for (impl_id, dtype), group in groups.items():
            view = derive_latency_metric(
                group,
                impl_id=impl_id,
                component="attention",
                dtype=dtype,
                bootstrap_samples=2000,
            )
            validate_view_metric(view)
            views.append(view)
        return {"count": len(views), "views": views}

    @app.get("/charts")
    def list_charts(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        charts = build_charts(
            records, environment_payload(), include_private=include_private
        )
        return {"count": len(charts), "charts": charts}

    @app.get("/charts/{chart_id}")
    def get_chart(chart_id: str, include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        for chart in build_charts(
            records, environment_payload(), include_private=include_private
        ):
            if chart["chart_id"] == chart_id:
                return chart
        raise HTTPException(status_code=404, detail="chart not found")

    @app.get("/manifests")
    def list_manifests(include_private: bool = Query(False)) -> dict[str, Any]:
        items = [
            item
            for item in manifests()
            if include_private
            or item["manifest"].get("visibility") not in {"private", "closed"}
        ]
        return {"count": len(items), "manifests": items}

    @app.get("/manifests/{impl_id}")
    def get_manifest(impl_id: str, include_private: bool = Query(False)) -> dict[str, Any]:
        for item in manifests():
            if item["impl_id"] != impl_id:
                continue
            if not include_private and item["manifest"].get("visibility") in {
                "private",
                "closed",
            }:
                break
            return item
        raise HTTPException(status_code=404, detail="manifest not found")

    return app
