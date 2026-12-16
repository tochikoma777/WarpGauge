import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.canonical import sha256_hex
from warp_gauge.errors import ContractError
from warp_gauge.local_cuda import (
    LOCAL_CUDA_ADAPTER_VERSION,
    _collect_source_files,
    local_cuda_invoke,
    local_cuda_spec,
)
from warp_gauge.manifest import implementation_id, normalize_manifest
from warp_gauge.retrieval import RetrievalStore, build_candidate, built_manifest, seal_candidate

COMMIT = "a" * 40


def local_candidate(**overrides):
    local_cuda = {
        "mode": "source",
        "component": "activation",
        "call_style": "activation",
        "entry_function": "silu_entry",
        "source_dir": ".",
        "source_files": ["silu.cu"],
        "dtype_support": ["fp32"],
        "shape_constraints": {"shape_id": ["act_1d_odd"]},
    }
    local_cuda.update(overrides)
    return {
        "source_url": "local://local-cuda-test",
        "source_type": "local",
        "fixed_commit": COMMIT,
        "license": "Apache-2.0",
        "retrieved_at": "2026-12-16T00:00:00Z",
        "hardware": "RTX 5060 Laptop 8GB",
        "dtype": "fp32",
        "claimed_metrics": [],
        "gate_status": "pending",
        "extensions": {"local_cuda": local_cuda},
    }


def fake_toolchain():
    return {
        "home": Path("/opt/cuda-12.8"),
        "nvcc": Path("/opt/cuda-12.8/bin/nvcc"),
        "version": "12.8.93",
        "version_line": "Cuda compilation tools, release 12.8, V12.8.93",
        "version_text": "Cuda compilation tools, release 12.8, V12.8.93",
        "target_arch": "sm_120",
        "compute_arch": "compute_120",
    }


def fake_context():
    return {
        "torch_version": "2.11.0+cu128",
        "torch_cuda": "12.8",
        "cxx11_abi": 1,
    }


def fake_elf(*symbols):
    data = bytearray(128)
    data[0:4] = b"\x7fELF"
    data[4] = 2
    data[5] = 1
    data[18:20] = (62).to_bytes(2, "little")
    for symbol in symbols:
        data.extend(f"PyInit_{symbol}\x00".encode("ascii"))
    return bytes(data)


def write_source(tmp_path):
    source = tmp_path / "src"
    source.mkdir()
    (source / "silu.cu").write_text(
        "torch::Tensor silu_entry(torch::Tensor x) { return x; }\n",
        encoding="utf-8",
    )
    return source


def test_local_cuda_candidate_defaults_to_private():
    card = seal_candidate(local_candidate())
    assert card["visibility"] == "private"
    assert card["extensions"]["local_cuda"]["mode"] == "source"


@pytest.mark.parametrize(
    "override, fragment",
    [
        ({"mode": "docker"}, "mode must be source or binary"),
        ({"component": "norm"}, "component must be attention, gemm or activation"),
        ({"call_style": "gemm"}, "call_style must match component"),
        ({"entry_function": "bad-name"}, "entry_function"),
        ({"dtype_support": ["int8"]}, "dtype_support"),
        ({"shape_constraints": []}, "shape_constraints"),
        ({"source_dir": ""}, "source_dir"),
        ({"source_files": ["/abs/file.cu"]}, "safe relative"),
        ({"source_files": ["../escape.cu"]}, "safe relative"),
        ({"source_files": ["silu.txt"]}, "unsupported source suffix"),
        ({"source_files": []}, "non-empty array"),
        ({"target_arch": "compute_120"}, "target_arch"),
        ({"timeout_seconds": 0}, "timeout_seconds"),
        ({"mode": "binary", "binary_path": "/tmp/kernel.txt"}, "must end with .so"),
        ({"mode": "binary", "binary_path": ""}, "binary_path"),
        ({"binding_mode": "shell"}, "binding_mode"),
        ({"binding_mode": "module"}, "module_name"),
        ({"include_dirs": ["../cutlass"]}, "safe relative"),
        ({"compile_defines": ["BAD;FLAG"]}, "compile_defines"),
        ({"nvcc_flags": ["-o"]}, "allowlist"),
    ],
)
def test_local_cuda_spec_rejects_invalid_extensions(tmp_path, override, fragment):
    payload = local_candidate(**override)
    payload["extensions"]["local_cuda"]["mode"] = override.get(
        "mode", payload["extensions"]["local_cuda"]["mode"]
    )
    if "mode" in override and override["mode"] == "docker":
        pass
    elif "mode" not in override:
        payload["extensions"]["local_cuda"]["mode"] = "source"
    card = seal_candidate(payload)
    spec, error = local_cuda_spec(card)
    assert spec is None
    assert fragment in error


def test_local_cuda_binary_spec_and_unknown_license(tmp_path):
    payload = local_candidate(
        mode="binary",
        binary_path="/tmp/kernel.so",
        binary_sha256="sha256:" + "a" * 64,
    )
    del payload["extensions"]["local_cuda"]["source_dir"]
    del payload["extensions"]["local_cuda"]["source_files"]
    card = seal_candidate(payload)
    spec, error = local_cuda_spec(card)
    assert spec is not None, error
    assert spec["mode"] == "binary"
    assert spec["expected_binary_sha256"] == "sha256:" + "a" * 64

    unknown = local_candidate()
    unknown["license"] = "unknown"
    card = seal_candidate(unknown)
    spec, error = local_cuda_spec(card)
    assert spec is None
    assert "unknown license" in error


def test_source_collection_hashes_deterministically_and_rejects_path_escape(tmp_path):
    source = write_source(tmp_path)
    (source / "helper.h").write_text("#pragma once\n", encoding="utf-8")
    (source / "notes.txt").write_text("ignored\n", encoding="utf-8")
    spec = {
        "source_dir": str(source),
        "source_files": None,
        "license_text_ref": None,
    }
    first, error = _collect_source_files(spec)
    assert error == ""
    assert [item["path"] for item in first["files"]] == ["helper.h", "silu.cu"]
    second, _ = _collect_source_files(spec)
    assert first["source_tree_hash"] == second["source_tree_hash"]

    outside = tmp_path / "outside.cu"
    outside.write_text("outside\n", encoding="utf-8")
    link = source / "link.cu"
    link.symlink_to(outside)
    spec = {"source_dir": str(source), "source_files": ["link.cu"], "license_text_ref": None}
    collected, error = _collect_source_files(spec)
    assert collected is None
    assert "symlink" in error


def test_source_collection_includes_hash_only_include_dirs(tmp_path):
    source = write_source(tmp_path)
    include = source / "include"
    include.mkdir()
    (include / "helper.h").write_text("#pragma once\n", encoding="utf-8")
    spec = {
        "source_dir": str(source),
        "source_files": ["silu.cu"],
        "include_dirs": ["include"],
        "license_text_ref": None,
    }
    collected, error = _collect_source_files(spec)
    assert error == ""
    entries = {item["path"]: item for item in collected["files"]}
    assert entries["silu.cu"]["compile"] is True
    assert entries["include/helper.h"]["compile"] is False


def test_generated_binding_signatures_for_first_three_call_styles():
    from warp_gauge.local_cuda import _generated_binding

    expected = {
        "attention": "torch::Tensor entry(torch::Tensor q, torch::Tensor k, torch::Tensor v, bool causal, double scale);",
        "gemm": "torch::Tensor entry(torch::Tensor a, torch::Tensor b);",
        "activation": "torch::Tensor entry(torch::Tensor x);",
    }
    for call_style, declaration in expected.items():
        text = _generated_binding(
            {"entry_function": "entry", "call_style": call_style}
        )
        assert declaration in text
        assert 'm.def("entry", &entry' in text


def test_local_cuda_source_collection_rejects_explicit_traversal_and_missing_cu(tmp_path):
    source = tmp_path / "src"
    source.mkdir()
    (source / "helper.h").write_text("#pragma once\n", encoding="utf-8")
    spec = {"source_dir": str(source), "source_files": ["helper.h"], "license_text_ref": None}
    collected, error = _collect_source_files(spec)
    assert collected is None
    assert "at least one .cu" in error
    spec = {"source_dir": str(source), "source_files": ["../nope.cu"], "license_text_ref": None}
    collected, error = _collect_source_files(spec)
    assert collected is None
    assert "safe relative" in error


def test_local_cuda_build_requires_gate_approval(tmp_path, monkeypatch):
    source = write_source(tmp_path)
    payload = local_candidate(source_dir=str(source))
    store = RetrievalStore(tmp_path / "data")
    card, _ = store.submit(payload)
    with pytest.raises(ContractError) as excinfo:
        build_candidate(tmp_path / "data", card["candidate_id"])
    assert excinfo.value.code == "gate_not_approved"


def approve(store, candidate_id):
    store.decide(
        candidate_id,
        decision="approved",
        reason=None,
        decided_by="负责人",
    )


def test_local_cuda_source_build_records_lineage_and_manifest(tmp_path, monkeypatch):
    source = write_source(tmp_path)
    data = tmp_path / "data"
    store = RetrievalStore(data)
    card, _ = store.submit(local_candidate(source_dir=str(source)))
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.local_cuda._resolve_toolchain", lambda spec: (fake_toolchain(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )

    def fake_compile(spec, collected, module_name, toolchain, context, workdir):
        return {
            "ok": True,
            "reason": "",
            "log": "$ nvcc -c silu.cu\n",
            "so_bytes": b"compiled-kernel-so",
            "commands": [["nvcc"]],
            "compile_args": ["-std=c++17", "-O2"],
            "include_paths": ["/include"],
            "library_paths": ["/lib"],
        }

    monkeypatch.setattr("warp_gauge.local_cuda._compile_extension", fake_compile)
    monkeypatch.setattr(
        "warp_gauge.local_cuda._verify_kernel",
        lambda path, module_name, spec: (True, "kernel loaded and produced finite output"),
    )
    build = build_candidate(data, card["candidate_id"])
    assert build["status"] == "built"
    assert build["build_mode"] == "source"
    assert build["artifact_hash"] == sha256_hex(b"compiled-kernel-so")
    local = build["extensions"]["local_cuda"]
    assert local["source_tree_hash"]
    assert local["source_files"][0]["path"] == "silu.cu"
    assert local["toolchain"]["version"] == "12.8.93"
    assert local["reproducibility"] == "source_build"
    assert local["compile_args"] == ["-std=c++17", "-O2"]

    manifest = built_manifest(data, build["build_artifact_id"])
    assert manifest["adapter_version"] == LOCAL_CUDA_ADAPTER_VERSION
    assert manifest["build_mode"] == "source"
    assert manifest["language"] == "cuda_cpp"
    assert manifest["extensions"]["local_cuda"]["artifact_hash"] == build["artifact_hash"]
    assert manifest["extensions"]["prebuild_impl_id"] == build["impl_id"]
    assert implementation_id(manifest) != build["impl_id"]
    build_dir = data / "builds" / build["build_artifact_id"]
    assert (build_dir / "source.tar.gz").is_file()
    assert (build_dir / "kernel.so").read_bytes() == b"compiled-kernel-so"
    assert (build_dir / "build.log").is_file()
    assert (build_dir / "build_report.json").is_file()


def test_local_cuda_source_compile_failure_keeps_log_and_no_manifest(tmp_path, monkeypatch):
    source = write_source(tmp_path)
    data = tmp_path / "data"
    store = RetrievalStore(data)
    card, _ = store.submit(local_candidate(source_dir=str(source)))
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.local_cuda._resolve_toolchain", lambda spec: (fake_toolchain(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._compile_extension",
        lambda spec, collected, module_name, toolchain, context, workdir: {
            "ok": False,
            "reason": "silu.cu: compiler command failed (1): syntax error",
            "log": "$ nvcc -c silu.cu\nsyntax error\n",
            "so_bytes": None,
            "commands": [],
            "compile_args": [],
            "include_paths": [],
            "library_paths": [],
        },
    )
    build = build_candidate(data, card["candidate_id"])
    assert build["status"] == "failed"
    assert build["artifact_hash"] is None
    assert "syntax error" in build["reason"]
    assert not (data / "manifests.jsonl").exists()
    build_dir = data / "builds" / build["build_artifact_id"]
    assert "syntax error" in (build_dir / "build.log").read_text(encoding="utf-8")
    assert (build_dir / "source.tar.gz").is_file()
    with pytest.raises(ContractError) as excinfo:
        built_manifest(data, build["build_artifact_id"])
    assert excinfo.value.code == "not_built"


def test_local_cuda_verification_failure_keeps_reason(tmp_path, monkeypatch):
    source = write_source(tmp_path)
    data = tmp_path / "data"
    store = RetrievalStore(data)
    card, _ = store.submit(local_candidate(source_dir=str(source)))
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.local_cuda._resolve_toolchain", lambda spec: (fake_toolchain(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._compile_extension",
        lambda spec, collected, module_name, toolchain, context, workdir: {
            "ok": True,
            "reason": "",
            "log": "$ nvcc\n",
            "so_bytes": b"broken-so",
            "commands": [],
            "compile_args": [],
            "include_paths": [],
            "library_paths": [],
        },
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._verify_kernel",
        lambda path, module_name, spec: (False, "ImportError: undefined symbol"),
    )
    build = build_candidate(data, card["candidate_id"])
    assert build["status"] == "failed"
    assert build["artifact_hash"] is None
    assert "verification failed" in build["reason"]
    assert not (data / "manifests.jsonl").exists()


def test_local_cuda_binary_build_and_hash_mismatch(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._verify_kernel",
        lambda path, module_name, spec: (True, "kernel loaded and produced finite output"),
    )
    data = tmp_path / "data"
    store = RetrievalStore(data)
    binary = tmp_path / "kernel.so"
    binary_bytes = fake_elf("wg_binary_test")
    binary.write_bytes(binary_bytes)
    payload = local_candidate(
        mode="binary",
        binary_path=str(binary),
        binary_sha256="sha256:" + sha256_hex(binary_bytes),
    )
    del payload["extensions"]["local_cuda"]["source_dir"]
    del payload["extensions"]["local_cuda"]["source_files"]
    card, _ = store.submit(payload)
    approve(store, card["candidate_id"])
    build = build_candidate(data, card["candidate_id"])
    assert build["status"] == "built"
    assert build["build_mode"] == "binary"
    assert build["artifact_hash"] == sha256_hex(binary_bytes)
    assert build["extensions"]["local_cuda"]["reproducibility"] == "binary_only_weaker"
    assert build["extensions"]["local_cuda"]["module_name"] == "wg_binary_test"
    manifest = built_manifest(data, build["build_artifact_id"])
    assert manifest["build_mode"] == "binary"
    assert manifest["build_artifact_id"] == build["build_artifact_id"]
    assert manifest["extensions"]["local_cuda"]["reproducibility"] == "binary_only_weaker"
    assert (data / "builds" / build["build_artifact_id"] / "kernel.so").read_bytes() == binary_bytes

    bad_payload = local_candidate(
        mode="binary",
        binary_path=str(binary),
        binary_sha256="sha256:" + "0" * 64,
    )
    del bad_payload["extensions"]["local_cuda"]["source_dir"]
    del bad_payload["extensions"]["local_cuda"]["source_files"]
    bad_card, _ = store.submit(bad_payload)
    approve(store, bad_card["candidate_id"])
    bad_build = build_candidate(data, bad_card["candidate_id"])
    assert bad_build["status"] == "failed"
    assert bad_build["artifact_hash"] is None
    assert "hash mismatch" in bad_build["reason"]
    assert not (data / "manifests.jsonl").exists() or not any(
        json.loads(line)["manifest"]["name"].endswith(bad_card["candidate_id"][:8])
        for line in (data / "manifests.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    )


def test_local_cuda_binary_rejects_invalid_elf_and_missing_symbol(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )
    data = tmp_path / "data"
    store = RetrievalStore(data)
    for name, content, fragment in [
        ("plain.so", b"not an elf", "not an ELF"),
        ("nosym.so", fake_elf(), "PyInit_"),
    ]:
        binary = tmp_path / name
        binary.write_bytes(content)
        payload = local_candidate(mode="binary", binary_path=str(binary))
        del payload["extensions"]["local_cuda"]["source_dir"]
        del payload["extensions"]["local_cuda"]["source_files"]
        card, _ = store.submit(payload)
        approve(store, card["candidate_id"])
        build = build_candidate(data, card["candidate_id"])
        assert build["status"] == "failed"
        assert fragment in build["reason"]


def test_binary_prebuild_manifest_requires_explicit_prebuild_flag():
    base = {
        "schema_version": "implementation_manifest@1",
        "name": "binary-test",
        "component": "activation",
        "language": "cuda_cpp",
        "visibility": "private",
        "license": {
            "spdx_id": "Apache-2.0",
            "text_ref": None,
            "redistribution": "allowed",
            "result_publication": "allowed",
        },
        "dtype_support": ["fp32"],
        "shape_constraints": {},
        "alignment_constraints": {},
        "build_mode": "binary",
        "build_dependencies": [],
        "source_url": None,
        "source_commit": None,
        "build_artifact_id": None,
        "adapter_version": LOCAL_CUDA_ADAPTER_VERSION,
        "extensions": {"prebuild": True},
    }
    normalized = normalize_manifest(base)
    assert normalized["extensions"]["prebuild"] is True
    without = dict(base)
    without["extensions"] = {}
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(without)
    assert excinfo.value.field == "build_artifact_id"


def test_local_cuda_invoke_dispatches_call_styles_and_checks_hash(tmp_path, monkeypatch):
    data = tmp_path / "data"
    build_id = "b" * 64
    build_dir = data / "builds" / build_id
    build_dir.mkdir(parents=True)
    so_bytes = b"artifact-bytes"
    (build_dir / "kernel.so").write_bytes(so_bytes)

    calls = []

    def fake_activation(x):
        calls.append(("activation", x))
        return ("out", x)

    def fake_gemm(a, b):
        calls.append(("gemm", a, b))
        return ("out", a, b)

    def fake_attention(q, k, v, causal, scale):
        calls.append(("attention", q, k, v, causal, scale))
        return ("out", q)

    class FakeModule:
        def __init__(self, fn):
            self.entry = fn

    current = {"fn": fake_activation}

    monkeypatch.setattr(
        "warp_gauge.local_cuda._load_extension",
        lambda path, module_name: FakeModule(current["fn"]),
    )

    def manifest(call_style, entry="entry"):
        return {
            "extensions": {
                "local_cuda": {
                    "artifact_file": "kernel.so",
                    "artifact_hash": sha256_hex(so_bytes),
                    "module_name": "wg_local_test",
                    "entry_function": entry,
                    "call_style": call_style,
                }
            }
        }

    invoke = local_cuda_invoke(data, build_id, manifest("activation"))
    assert invoke("x") == ("out", "x")
    assert calls[-1] == ("activation", "x")

    current["fn"] = fake_gemm
    invoke = local_cuda_invoke(data, build_id, manifest("gemm"))
    assert invoke("a", "b") == ("out", "a", "b")

    current["fn"] = fake_attention
    invoke = local_cuda_invoke(data, build_id, manifest("attention"))
    assert invoke("q", "k", "v", causal=True, scale=0.25) == ("out", "q")
    assert calls[-1] == ("attention", "q", "k", "v", True, 0.25)

    (build_dir / "kernel.so").write_bytes(b"tampered")
    with pytest.raises(ContractError) as excinfo:
        local_cuda_invoke(data, build_id, manifest("activation"))
    assert excinfo.value.code == "hash_mismatch"


def test_local_cuda_private_visibility_in_api(tmp_path, monkeypatch):
    source = write_source(tmp_path)
    data = tmp_path / "data"
    store = RetrievalStore(data)
    card, _ = store.submit(local_candidate(source_dir=str(source)))
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.local_cuda._resolve_toolchain", lambda spec: (fake_toolchain(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._torch_build_context", lambda: (fake_context(), "")
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._compile_extension",
        lambda spec, collected, module_name, toolchain, context, workdir: {
            "ok": True,
            "reason": "",
            "log": "$ nvcc\n",
            "so_bytes": b"api-kernel",
            "commands": [],
            "compile_args": [],
            "include_paths": [],
            "library_paths": [],
        },
    )
    monkeypatch.setattr(
        "warp_gauge.local_cuda._verify_kernel",
        lambda path, module_name, spec: (True, "ok"),
    )
    build = build_candidate(data, card["candidate_id"])
    assert build["status"] == "built"
    client = TestClient(create_app(data))
    assert client.get("/candidates").json()["count"] == 0
    assert client.get("/builds").json()["count"] == 0
    listed = client.get("/candidates", params={"include_private": "true"}).json()
    assert listed["count"] == 1
    assert listed["candidates"][0]["visibility"] == "private"
    assert listed["candidates"][0]["extensions"]["local_cuda"]["mode"] == "source"
    builds = client.get("/builds", params={"include_private": "true"}).json()
    assert builds["count"] == 1
    assert builds["builds"][0]["visibility"] == "private"
    assert builds["builds"][0]["build_mode"] == "source"
    assert client.get(f"/candidates/{card['candidate_id']}").status_code == 404
    assert (
        client.get(
            f"/candidates/{card['candidate_id']}",
            params={"include_private": "true"},
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/builds/{build['build_artifact_id']}",
            params={"include_private": "true"},
        ).status_code
        == 200
    )
