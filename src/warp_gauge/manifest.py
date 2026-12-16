"""ImplementationManifest @1: validation, content addressing and idempotency."""

from __future__ import annotations

import copy
import re
from typing import Any

from .canonical import content_id
from .errors import ContractError

SCHEMA_VERSION = "implementation_manifest@1"

COMPONENTS = {
    "attention",
    "gemm",
    "fused_gemm",
    "moe",
    "norm",
    "rope",
    "activation",
    "sampling",
    "sampling_v2",
    "kv_cache",
    "quantization",
    "communication",
    "multi_gpu",
}
LANGUAGES = {"cuda_cpp", "triton", "cutlass", "hip", "python"}
VISIBILITIES = {"public", "private", "closed"}
BUILD_MODES = {"source", "binary"}
PERMISSION_VALUES = {"allowed", "prohibited", "unverified"}

_REQUIRED_FIELDS = (
    "schema_version",
    "name",
    "component",
    "language",
    "visibility",
    "license",
    "dtype_support",
    "shape_constraints",
    "alignment_constraints",
    "build_mode",
    "build_dependencies",
    "source_url",
    "source_commit",
    "build_artifact_id",
    "adapter_version",
)
_OPTIONAL_FIELDS = ("extensions",)
_ALLOWED_FIELDS = set(_REQUIRED_FIELDS) | set(_OPTIONAL_FIELDS)
_LICENSE_FIELDS = {"spdx_id", "text_ref", "redistribution", "result_publication"}
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def _require_mapping(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail(field, "expected object")
    return value


def _require_string(value: Any, field: str, *, nullable: bool = False) -> str | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or not value.strip():
        _fail(field, "expected non-empty string")
    return value


def _require_enum(value: Any, field: str, allowed: set[str]) -> str:
    if value not in allowed:
        _fail(field, f"expected one of {sorted(allowed)}")
    return value


def _require_hash(value: Any, field: str, *, nullable: bool = False) -> str | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or not _HASH_RE.fullmatch(value):
        _fail(field, "expected 64 lowercase hex characters")
    return value


def _validate_license(value: Any) -> dict[str, Any]:
    license_obj = _require_mapping(value, "license")
    unknown = set(license_obj) - _LICENSE_FIELDS
    if unknown:
        _fail("license", f"unknown field(s): {sorted(unknown)}")
    missing = _LICENSE_FIELDS - set(license_obj)
    if missing:
        _fail("license", f"missing field(s): {sorted(missing)}")
    _require_string(license_obj["spdx_id"], "license.spdx_id")
    _require_string(license_obj["text_ref"], "license.text_ref", nullable=True)
    _require_enum(
        license_obj["redistribution"], "license.redistribution", PERMISSION_VALUES
    )
    _require_enum(
        license_obj["result_publication"],
        "license.result_publication",
        PERMISSION_VALUES,
    )
    if license_obj["spdx_id"].lower() == "unknown" and not license_obj["text_ref"]:
        _fail("license.text_ref", "unknown license requires text_ref")
    return license_obj


def _validate_dependencies(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        _fail("build_dependencies", "expected array")
    result: list[dict[str, str]] = []
    for index, item in enumerate(value):
        item = _require_mapping(item, f"build_dependencies[{index}]")
        unknown = set(item) - {"name", "version", "source"}
        if unknown:
            _fail(f"build_dependencies[{index}]", f"unknown field(s): {sorted(unknown)}")
        for key in ("name", "version", "source"):
            if key not in item:
                _fail(f"build_dependencies[{index}]", f"missing field: {key}")
            _require_string(item[key], f"build_dependencies[{index}].{key}")
        result.append(
            {key: item[key] for key in ("name", "version", "source")}  # type: ignore[misc]
        )
    return result


def normalize_manifest(payload: dict[str, Any]) -> dict[str, Any]:
    """Return a validated, normalised copy of a manifest payload."""
    payload = _require_mapping(payload, "manifest")
    unknown = set(payload) - _ALLOWED_FIELDS
    if unknown:
        _fail("manifest", f"unknown field(s): {sorted(unknown)}")
    missing = [field for field in _REQUIRED_FIELDS if field not in payload]
    if missing:
        _fail("manifest", f"missing field(s): {missing}")

    if payload["schema_version"] != SCHEMA_VERSION:
        _fail("schema_version", f"expected {SCHEMA_VERSION!r}")
    _require_string(payload["name"], "name")
    _require_enum(payload["component"], "component", COMPONENTS)
    _require_enum(payload["language"], "language", LANGUAGES)
    _require_enum(payload["visibility"], "visibility", VISIBILITIES)
    _validate_license(payload["license"])

    dtype_support = payload["dtype_support"]
    if not isinstance(dtype_support, list) or not dtype_support:
        _fail("dtype_support", "expected non-empty array")
    if any(not isinstance(dtype, str) or not dtype for dtype in dtype_support):
        _fail("dtype_support", "elements must be non-empty strings")
    if len(set(dtype_support)) != len(dtype_support):
        _fail("dtype_support", "elements must be unique")

    _require_mapping(payload["shape_constraints"], "shape_constraints")
    _require_mapping(payload["alignment_constraints"], "alignment_constraints")
    _require_enum(payload["build_mode"], "build_mode", BUILD_MODES)
    _validate_dependencies(payload["build_dependencies"])
    _require_string(payload["source_url"], "source_url", nullable=True)
    _require_string(payload["source_commit"], "source_commit", nullable=True)
    _require_hash(payload["build_artifact_id"], "build_artifact_id", nullable=True)
    _require_string(payload["adapter_version"], "adapter_version")

    extensions = payload.get("extensions", {})
    if payload["build_mode"] == "binary":
        if payload["build_artifact_id"] is None and not (
            isinstance(extensions, dict) and extensions.get("prebuild") is True
        ):
            _fail("build_artifact_id", "binary manifests require a build artifact id")
    if payload["visibility"] == "public" and payload["build_mode"] == "source":
        if not payload["source_url"] or not payload["source_commit"]:
            _fail("source_url", "public source requires source_url and source_commit")

    _require_mapping(extensions, "extensions")

    normalized = copy.deepcopy(payload)
    normalized["extensions"] = copy.deepcopy(extensions)
    return normalized


def implementation_id(payload: dict[str, Any]) -> str:
    """impl_id = SHA-256(canonical_json(all top-level fields))."""
    return content_id(normalize_manifest(payload))


class ManifestRegistry:
    """In-memory idempotent registry; duplicate conflicting payloads are rejected."""

    def __init__(self) -> None:
        self._by_id: dict[str, dict[str, Any]] = {}

    def submit(self, payload: dict[str, Any]) -> tuple[str, bool]:
        normalized = normalize_manifest(payload)
        impl_id = content_id(normalized)
        existing = self._by_id.get(impl_id)
        if existing is None:
            self._by_id[impl_id] = normalized
            return impl_id, True
        if content_id(existing) != content_id(normalized):
            raise ContractError(
                code="id_conflict",
                field="impl_id",
                message="same impl_id resolved to a different payload",
            )
        return impl_id, False

    def get(self, impl_id: str) -> dict[str, Any] | None:
        return copy.deepcopy(self._by_id.get(impl_id))

    def __contains__(self, impl_id: str) -> bool:
        return impl_id in self._by_id
