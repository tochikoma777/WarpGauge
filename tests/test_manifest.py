import copy

import pytest

from warp_gauge.errors import ContractError
from warp_gauge.manifest import ManifestRegistry, implementation_id, normalize_manifest


def manifest_payload() -> dict:
    return {
        "schema_version": "implementation_manifest@1",
        "name": "torch-sdpa-math",
        "component": "attention",
        "language": "python",
        "visibility": "public",
        "license": {
            "spdx_id": "Apache-2.0",
            "text_ref": "https://www.apache.org/licenses/LICENSE-2.0",
            "redistribution": "allowed",
            "result_publication": "allowed",
        },
        "dtype_support": ["fp32", "fp16", "bf16"],
        "shape_constraints": {"D": [64]},
        "alignment_constraints": {},
        "build_mode": "source",
        "build_dependencies": [
            {"name": "torch", "version": "2.7.0", "source": "https://pytorch.org"}
        ],
        "source_url": "https://github.com/pytorch/pytorch",
        "source_commit": "0" * 40,
        "build_artifact_id": None,
        "adapter_version": "sdpa_math@1",
    }


def test_manifest_id_is_stable():
    payload = manifest_payload()
    first = implementation_id(payload)
    second = implementation_id(copy.deepcopy(payload))
    assert first == second
    assert len(first) == 64


def test_manifest_rejects_unknown_top_level_field():
    payload = manifest_payload()
    payload["unexpected"] = True
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(payload)
    assert excinfo.value.code == "validation_error"
    assert excinfo.value.field == "manifest"


def test_manifest_rejects_public_source_without_commit():
    payload = manifest_payload()
    payload["source_commit"] = None
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(payload)
    assert excinfo.value.field == "source_url"


def test_manifest_requires_binary_artifact():
    payload = manifest_payload()
    payload["build_mode"] = "binary"
    payload["build_artifact_id"] = None
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(payload)
    assert excinfo.value.field == "build_artifact_id"


def test_manifest_rejects_unknown_license_without_text_ref():
    payload = manifest_payload()
    payload["license"]["spdx_id"] = "unknown"
    payload["license"]["text_ref"] = None
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(payload)
    assert excinfo.value.field == "license.text_ref"


def test_manifest_rejects_duplicate_dtypes():
    payload = manifest_payload()
    payload["dtype_support"] = ["fp32", "fp32"]
    with pytest.raises(ContractError) as excinfo:
        normalize_manifest(payload)
    assert excinfo.value.field == "dtype_support"


def test_manifest_registry_is_idempotent_and_detects_conflict():
    payload = manifest_payload()
    registry = ManifestRegistry()
    impl_id, created = registry.submit(payload)
    assert created is True
    same_id, created_again = registry.submit(copy.deepcopy(payload))
    assert (same_id, created_again) == (impl_id, False)

    tampered = copy.deepcopy(payload)
    tampered["name"] = "different"
    registry._by_id[impl_id] = tampered  # simulate a hash collision / stale entry
    with pytest.raises(ContractError) as excinfo:
        registry.submit(payload)
    assert excinfo.value.code == "id_conflict"
