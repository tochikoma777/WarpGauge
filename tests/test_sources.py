from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path

from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.sources import MAX_SOURCE_FILE_BYTES

LOCAL_BUILD = "1" * 64
EXTERNAL_BUILD = "2" * 64


def _write_manifests(root: Path, items: list[dict]) -> None:
    root.mkdir(parents=True, exist_ok=True)
    with (root / "manifests.jsonl").open("w", encoding="utf-8") as handle:
        for item in items:
            handle.write(json.dumps(item) + "\n")


def _write_snapshot(root: Path, build_id: str, members: list[tuple[str, bytes]]) -> None:
    build_dir = root / "builds" / build_id
    build_dir.mkdir(parents=True, exist_ok=True)
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, data in members:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    (build_dir / "source.tar.gz").write_bytes(buffer.getvalue())


def _manifest(
    *,
    impl_id: str,
    name: str,
    visibility: str = "public",
    component: str = "attention",
    adapter_version: str = "triton_attention_fwd@1",
    build_artifact_id: str | None = None,
    extensions: dict | None = None,
) -> dict:
    return {
        "impl_id": impl_id,
        "manifest": {
            "schema_version": "implementation_manifest@1",
            "name": name,
            "component": component,
            "language": "triton",
            "visibility": visibility,
            "license": {
                "spdx_id": "Apache-2.0",
                "text_ref": "LICENSE",
                "redistribution": "allowed",
                "result_publication": "allowed",
            },
            "dtype_support": ["fp32"],
            "shape_constraints": {},
            "alignment_constraints": {},
            "build_mode": "source",
            "build_dependencies": [],
            "source_url": None,
            "source_commit": None,
            "build_artifact_id": build_artifact_id,
            "adapter_version": adapter_version,
            "extensions": extensions or {},
        },
    }


def _make_fixture(root: Path) -> None:
    local_manifest = _manifest(
        impl_id="a" * 64,
        name="local-silu",
        visibility="private",
        component="activation",
        adapter_version="local_cuda@1",
        build_artifact_id=LOCAL_BUILD,
        extensions={"local_cuda": {"mode": "source", "component": "activation"}},
    )
    binary_manifest = _manifest(
        impl_id="b" * 64,
        name="local-binary",
        visibility="private",
        component="activation",
        adapter_version="local_cuda@1",
        build_artifact_id="b" * 64,
        extensions={"local_cuda": {"mode": "binary", "component": "activation"}},
    )
    external_manifest = _manifest(
        impl_id="c" * 64,
        name="external-kernel",
        visibility="public",
        component="attention",
        adapter_version="external_source@1",
        build_artifact_id=EXTERNAL_BUILD,
        extensions={
            "external": {
                "entry_path": "kernels/entry.py",
                "license_text_ref": "LICENSE",
                "snapshot_paths": ["kernels/entry.py", "LICENSE"],
            }
        },
    )
    builtin_manifest = _manifest(
        impl_id="d" * 64,
        name="triton-builtin",
        visibility="public",
        component="activation",
        adapter_version="triton_silu@1",
    )
    _write_manifests(
        root,
        [local_manifest, binary_manifest, external_manifest, builtin_manifest],
    )
    _write_snapshot(
        root,
        LOCAL_BUILD,
        [
            ("silu.cu", b'__global__ void silu_entry() {}\n'),
            ("LICENSE", b"Apache-2.0\n"),
            ("big.cuh", b"x" * (MAX_SOURCE_FILE_BYTES + 1)),
        ],
    )
    _write_snapshot(
        root,
        EXTERNAL_BUILD,
        [
            ("kernels/entry.py", b"def entry():\n    return 1\n"),
            ("LICENSE", b"MIT\n"),
            ("notes/readme.md", b"# notes\n"),
            ("binary.bin", b"\x00\x01\x02"),
            ("../escape.py", b"escaped\n"),
        ],
    )


def test_sources_cover_builtin_local_cuda_external_and_visibility(tmp_path: Path) -> None:
    _make_fixture(tmp_path)
    client = TestClient(create_app(tmp_path))

    public = client.get("/sources", params={"component": "attention"}).json()
    assert public["component"] == "attention"
    assert public["count"] == 1
    assert public["sources"][0]["impl_id"] == "c" * 64
    entry = public["sources"][0]
    assert entry["source_kind"] == "external"
    assert entry["available"] is True
    assert entry["editable"] is False
    paths = [item["path"] for item in entry["files"]]
    assert paths[0] == "kernels/entry.py"
    assert "LICENSE" in paths
    assert "../escape.py" not in paths
    assert "binary.bin" not in paths

    # Public view cannot see private manifests/source.
    assert client.get("/sources", params={"component": "activation"}).json()["count"] == 1
    hidden = client.get("/sources/" + "a" * 64)
    assert hidden.status_code == 404

    with_private = client.get(
        "/sources", params={"component": "activation", "include_private": "true"}
    ).json()
    by_name = {item["name"]: item for item in with_private["sources"]}
    assert set(by_name) == {"local-silu", "local-binary", "triton-builtin"}
    local = by_name["local-silu"]
    assert local["source_kind"] == "local_cuda"
    assert local["editable"] is True
    local_files = {item["path"]: item for item in local["files"]}
    assert local_files["silu.cu"]["editable"] is True
    assert local_files["LICENSE"]["editable"] is False
    assert local_files["big.cuh"]["sha256"] is None
    binary = by_name["local-binary"]
    assert binary["available"] is False
    assert "binary" in (binary["reason"] or "")
    builtin = by_name["triton-builtin"]
    assert builtin["source_kind"] == "builtin"
    assert builtin["available"] is True
    assert builtin["editable"] is False
    assert builtin["files"][0]["path"] == "adapters/triton_silu.py"


def test_source_content_reads_only_resolved_safe_files(tmp_path: Path) -> None:
    _make_fixture(tmp_path)
    client = TestClient(create_app(tmp_path))

    local = client.get(
        "/sources/" + "a" * 64 + "/file",
        params={"path": "silu.cu", "include_private": "true"},
    )
    assert local.status_code == 200
    payload = local.json()
    assert payload["available"] is True
    assert payload["editable"] is True
    assert "__global__ void silu_entry" in payload["content"]
    assert len(payload["sha256"]) == 64

    # Oversized file metadata stays visible but content is withheld with reason.
    big = client.get(
        "/sources/" + "a" * 64 + "/file",
        params={"path": "big.cuh", "include_private": "true"},
    ).json()
    assert big["available"] is False
    assert big["content"] is None
    assert "上限" in (big["reason"] or "")

    # External snapshot entry is readable; hidden/binary/unlisted/traversal rejected.
    ext = client.get(
        "/sources/" + "c" * 64 + "/file", params={"path": "kernels/entry.py"}
    )
    assert ext.status_code == 200
    assert "def entry" in ext.json()["content"]
    assert (
        client.get(
            "/sources/" + "c" * 64 + "/file", params={"path": "binary.bin"}
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/sources/" + "c" * 64 + "/file", params={"path": "missing.py"}
        ).status_code
        == 404
    )
    for bad in ["../escape.py", "/etc/passwd", "kernels/../entry.py", "a\\b.py"]:
        response = client.get(
            "/sources/" + "c" * 64 + "/file", params={"path": bad}
        )
        assert response.status_code == 400
    # Private source content is hidden without include_private.
    assert (
        client.get(
            "/sources/" + "a" * 64 + "/file", params={"path": "silu.cu"}
        ).status_code
        == 404
    )

    # Built-in adapter source is read from the fixed package file.
    builtin = client.get(
        "/sources/" + "d" * 64 + "/file", params={"path": "adapters/triton_silu.py"}
    )
    assert builtin.status_code == 200
    assert "triton_silu" in builtin.json()["content"]


def test_source_api_is_read_only_and_validates_requests(tmp_path: Path) -> None:
    _make_fixture(tmp_path)
    client = TestClient(create_app(tmp_path))
    assert client.post("/sources").status_code == 405
    assert client.post("/sources/" + "c" * 64 + "/file").status_code == 405
    assert client.get("/sources", params={"component": "unknown"}).status_code == 404
    assert client.get("/sources/" + "0" * 64).status_code == 404


def test_source_content_rejects_binary_or_undecodable_snapshots(tmp_path: Path) -> None:
    build_binary = "3" * 64
    build_bad_utf8 = "4" * 64
    manifests = []
    for impl_id, build_id, name in [
        ("5" * 64, build_binary, "binary-content"),
        ("6" * 64, build_bad_utf8, "bad-utf8"),
    ]:
        manifests.append(
            _manifest(
                impl_id=impl_id,
                name=name,
                visibility="public",
                component="gemm",
                adapter_version="local_cuda@1",
                build_artifact_id=build_id,
                extensions={"local_cuda": {"mode": "source", "component": "gemm"}},
            )
        )
    _write_manifests(tmp_path, manifests)
    _write_snapshot(tmp_path, build_binary, [("kernel.cu", b"abc\x00def")])
    _write_snapshot(tmp_path, build_bad_utf8, [("kernel.cu", b"\xff\xfe\xfa")])
    client = TestClient(create_app(tmp_path))
    binary = client.get(
        "/sources/" + "5" * 64 + "/file", params={"path": "kernel.cu"}
    ).json()
    assert binary["available"] is False
    assert "二进制" in binary["reason"]
    bad_utf8 = client.get(
        "/sources/" + "6" * 64 + "/file", params={"path": "kernel.cu"}
    ).json()
    assert bad_utf8["available"] is False
    assert "UTF-8" in bad_utf8["reason"]
