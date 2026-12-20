from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.errors import ContractError
from warp_gauge.revisions import RevisionStore

LOCAL_BUILD = "a" * 64


def _write_snapshot(root: Path, build_id: str, files: dict[str, bytes]) -> None:
    build_dir = root / "builds" / build_id
    build_dir.mkdir(parents=True, exist_ok=True)
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    (build_dir / "source.tar.gz").write_bytes(buffer.getvalue())


def make_fixture(root: Path, *, visibility: str = "private", component: str = "activation") -> dict:
    root.mkdir(parents=True, exist_ok=True)
    _write_snapshot(
        root,
        LOCAL_BUILD,
        {
            "silu.cu": b"// baseline v1\ntorch::Tensor silu_entry(torch::Tensor x) { return x; }\n",
            "README.md": b"source tree docs\n",
        },
    )
    manifest = {
        "schema_version": "implementation_manifest@1",
        "name": "local-cuda-example-silu",
        "component": component,
        "language": "cuda_cpp",
        "visibility": visibility,
        "license": {
            "spdx_id": "Apache-2.0",
            "text_ref": None,
            "redistribution": "allowed",
            "result_publication": "allowed",
        },
        "dtype_support": ["fp32", "fp16", "bf16"],
        "shape_constraints": {"shape_id": ["act_1d_odd"]},
        "alignment_constraints": {},
        "build_mode": "source",
        "build_dependencies": [],
        "source_url": None,
        "source_commit": "local-example-silu@1",
        "build_artifact_id": LOCAL_BUILD,
        "adapter_version": "local_cuda@1",
        "extensions": {
            "local_cuda": {
                "mode": "source",
                "component": component,
                "call_style": component,
                "entry_function": "silu_entry",
                "manifest_name": "local-cuda-example-silu",
            },
            "candidate_id": "b" * 64,
        },
    }
    impl_id = "1" * 64
    (root / "manifests.jsonl").write_text(
        json.dumps({"impl_id": impl_id, "manifest": manifest}) + "\n",
        encoding="utf-8",
    )
    (root / "builds" / LOCAL_BUILD / "build_report.json").write_text(
        json.dumps(
            {
                "candidate": {
                    "candidate_id": "b" * 64,
                    "source_url": "local://local-cuda-example-silu",
                    "source_type": "local",
                    "fixed_commit": "local-example-silu@1",
                    "license": "Apache-2.0",
                    "retrieved_at": "2026-12-16T00:00:00Z",
                    "hardware": "local",
                    "dtype": "fp32",
                    "claimed_metrics": [],
                    "gate_status": "approved",
                    "visibility": visibility,
                    "extensions": {
                        "local_cuda": {
                            "mode": "source",
                            "component": component,
                            "call_style": component,
                            "entry_function": "silu_entry",
                            "source_dir": "examples/local_cuda",
                            "source_files": ["silu.cu"],
                            "dtype_support": ["fp32", "fp16", "bf16"],
                            "shape_constraints": {"shape_id": ["act_1d_odd"]},
                            "manifest_name": "local-cuda-example-silu",
                        }
                    },
                }
            }
        ),
        encoding="utf-8",
    )
    return {"impl_id": impl_id, "manifest": manifest}


def _create(store: RevisionStore, impl_id: str, content: str, **extra) -> tuple[dict, bool]:
    payload = {
        "impl_id": impl_id,
        "files": {"silu.cu": content},
        "created_by": "负责人",
        **extra,
    }
    return store.create(payload)


def test_revision_is_content_addressed_immutable_and_idempotent(tmp_path: Path) -> None:
    fixture = make_fixture(tmp_path)
    store = RevisionStore(tmp_path)
    edited = "// revised v2\ntorch::Tensor silu_entry(torch::Tensor x) { return x * 2; }\n"
    record, created = _create(store, fixture["impl_id"], edited)
    assert created is True
    assert len(record["revision_id"]) == 64
    assert len(record["content_hash"]) == 64
    assert len(record["source_tree_hash"]) == 64
    assert record["visibility"] == "private"
    assert record["change_count"] == 1
    assert record["changes"][0]["path"] == "silu.cu"
    assert record["immutable"] is True
    snapshot = store.snapshot_dir(record["revision_id"]) / "silu.cu"
    assert snapshot.read_text(encoding="utf-8") == edited
    assert store.snapshot_dir(record["revision_id"]).joinpath("README.md").read_text(
        encoding="utf-8"
    ) == "source tree docs\n"

    # Repeat save of the same content is idempotent and keeps the first record.
    duplicate, created_again = store.create(
        {
            "impl_id": fixture["impl_id"],
            "files": {"silu.cu": edited},
            "created_by": "another-operator",
        }
    )
    assert created_again is False
    assert duplicate["revision_id"] == record["revision_id"]
    assert duplicate["created_by"] == "负责人"
    assert len(store.all()) == 1

    # Different content creates a new immutable revision; old snapshot untouched.
    other, created_other = _create(store, fixture["impl_id"], "// v3\n")
    assert created_other is True
    assert other["revision_id"] != record["revision_id"]
    assert snapshot.read_text(encoding="utf-8") == edited
    assert other["change_count"] == 1
    assert len(store.all()) == 2


def test_revision_rejects_unsafe_paths_binary_and_visibility_widening(
    tmp_path: Path,
) -> None:
    fixture = make_fixture(tmp_path)
    store = RevisionStore(tmp_path)
    with pytest.raises(ContractError) as exc:
        store.create(
            {
                "impl_id": fixture["impl_id"],
                "files": None,
                "created_by": "负责人",
            }
        )
    assert exc.value.field == "files"
    for bad_path in ("../escape.cu", "/abs.cu", "dir\\silu.cu", "a//silu.cu"):
        with pytest.raises(ContractError):
            store.create(
                {
                    "impl_id": fixture["impl_id"],
                    "files": {bad_path: "x"},
                    "created_by": "负责人",
                }
            )
    with pytest.raises(ContractError) as exc:
        store.create(
            {
                "impl_id": fixture["impl_id"],
                "files": {"README.md": "changed"},
                "created_by": "负责人",
            }
        )
    assert exc.value.field == "files"
    with pytest.raises(ContractError):
        _create(store, fixture["impl_id"], "bad\x00content")
    with pytest.raises(ContractError) as exc:
        _create(store, fixture["impl_id"], "changed", visibility="public")
    assert exc.value.field == "visibility"
    with pytest.raises(ContractError):
        _create(store, fixture["impl_id"], "changed", parent_revision_id="0" * 64)
    assert store.all() == []

    first, _ = _create(store, fixture["impl_id"], "changed")
    child, _ = _create(
        store,
        fixture["impl_id"],
        "changed again",
        parent_revision_id=first["revision_id"],
    )
    assert child["parent_revision_id"] == first["revision_id"]
    assert child["revision_id"] != first["revision_id"]


def test_revision_candidate_payload_and_visibility_views(tmp_path: Path) -> None:
    fixture = make_fixture(tmp_path)
    store = RevisionStore(tmp_path)
    record, _ = _create(store, fixture["impl_id"], "// edited\n")
    entry = store.entry(record, detail=True)
    assert entry["files"][0]["path"] == "README.md"
    assert entry["file_count"] == 2
    assert entry["diff"][0]["path"] == "silu.cu"
    assert "baseline/silu.cu" in entry["diff"][0]["unified_diff"]
    assert "+// edited" in entry["diff"][0]["unified_diff"]

    assert store.list_entries(include_private=False) == []
    assert len(store.list_entries(include_private=True)) == 1

    payload = store.candidate_payload(record["revision_id"])
    assert payload["extensions"]["revision_id"] == record["revision_id"]
    assert payload["extensions"]["local_cuda"]["mode"] == "source"
    assert payload["extensions"]["local_cuda"]["source_files"] == ["silu.cu"]
    assert payload["visibility"] == "private"
    assert "candidate_id" not in payload


def test_revision_public_baseline_can_save_public_revision(tmp_path: Path) -> None:
    fixture = make_fixture(tmp_path, visibility="public")
    store = RevisionStore(tmp_path)
    record, _ = _create(store, fixture["impl_id"], "// edited\n", visibility="public")
    assert record["visibility"] == "public"
    assert record["baseline_visibility"] == "public"
    assert len(store.list_entries(include_private=False)) == 1


def test_revision_api_create_list_detail_and_visibility(tmp_path: Path) -> None:
    fixture = make_fixture(tmp_path)
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/revisions",
        json={
            "impl_id": fixture["impl_id"],
            "files": {"silu.cu": "// via api\n"},
            "created_by": "负责人",
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["created"] is True
    revision_id = payload["revision"]["revision_id"]
    assert payload["revision"]["changes"][0]["path"] == "silu.cu"
    assert payload["revision"]["diff"][0]["unified_diff"]

    # Default public API view hides private revisions.
    assert client.get("/revisions").json()["count"] == 0
    assert client.get(f"/revisions/{revision_id}").status_code == 404
    list_private = client.get("/revisions?include_private=true").json()
    assert list_private["count"] == 1
    detail = client.get(f"/revisions/{revision_id}?include_private=true").json()
    assert detail["revision_id"] == revision_id
    diff = client.get(f"/revisions/{revision_id}/diff?include_private=true").json()
    assert diff["changes"][0]["path"] == "silu.cu"

    bad = client.post(
        "/revisions",
        json={
            "impl_id": fixture["impl_id"],
            "files": {"../bad.cu": "x"},
            "created_by": "负责人",
        },
    )
    assert bad.status_code == 400
    missing = client.post("/revisions", json={"impl_id": fixture["impl_id"]})
    assert missing.status_code == 400
    assert client.post("/revisions", json={"impl_id": "0" * 64, "files": {}, "created_by": "x"}).status_code == 404
