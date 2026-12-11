"""EnvironmentFingerprint @1: record what the target machine actually returns."""

from __future__ import annotations

import re
import shutil
import subprocess
from typing import Any

from .canonical import content_id

SCHEMA_VERSION = "environment_fingerprint@1"


def _run(command: list[str]) -> str | None:
    try:
        result = subprocess.run(command, capture_output=True, text=True, check=False)
    except OSError:
        return None
    text = (result.stdout or result.stderr).strip()
    return text or None


def _version(command: list[str], pattern: str) -> str | None:
    text = _run(command)
    if not text:
        return None
    match = re.search(pattern, text, re.MULTILINE)
    return match.group(1) if match else text.splitlines()[0]


def probe_environment() -> dict[str, Any]:
    reasons: dict[str, str] = {}
    try:
        import torch
        import triton
    except Exception:
        torch = None
        triton = None

    data: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "env_id": "",
        "gpu": None,
        "sm": None,
        "driver": _version(["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"], r"^(\S+)$"),
        "toolkit": _version(["nvcc", "--version"], r"release ([\d.]+)"),
        "pytorch": None,
        "triton": None,
        "nsight_systems": _version(["nsys", "--version"], r"([\d.]+)"),
        "nsight_compute": _version(["ncu", "--version"], r"([\d.]+)"),
        "docker": _version(["docker", "--version"], r"([\d.]+)"),
        "container_digest": None,
        "counter_permissions": None,
        "peak_bandwidth": None,
        "peak_bandwidth_source": None,
        "unavailable_reasons": reasons,
    }

    if torch is not None:
        data["pytorch"] = torch.__version__
        if torch.cuda.is_available():
            data["gpu"] = torch.cuda.get_device_name(0)
            major, minor = torch.cuda.get_device_capability(0)
            data["sm"] = f"{major}.{minor}"
        else:
            reasons["gpu"] = "torch reports CUDA unavailable"
    else:
        reasons["pytorch"] = "torch not installed"

    if triton is not None:
        data["triton"] = triton.__version__
    else:
        reasons["triton"] = "triton not installed"

    for field in ("nsight_systems", "nsight_compute", "docker"):
        if data[field] is None:
            reasons[field] = f"{field} not found on PATH"

    reasons["container_digest"] = "no container built in stage 1"
    reasons["counter_permissions"] = "counter access not probed in stage 1"
    reasons["peak_bandwidth"] = "not measured; no vendor specification adopted"
    reasons["peak_bandwidth_source"] = "not measured"

    payload = {key: value for key, value in data.items() if key != "env_id"}
    data["env_id"] = content_id(payload)
    return data


def validate_environment(data: dict[str, Any]) -> dict[str, Any]:
    required = {
        "schema_version",
        "env_id",
        "gpu",
        "sm",
        "driver",
        "toolkit",
        "pytorch",
        "triton",
        "nsight_systems",
        "nsight_compute",
        "docker",
        "container_digest",
        "counter_permissions",
        "peak_bandwidth",
        "peak_bandwidth_source",
        "unavailable_reasons",
    }
    if set(data) != required:
        raise ValueError(f"environment fields mismatch: {sorted(set(data) ^ required)}")
    payload = {key: value for key, value in data.items() if key != "env_id"}
    if data["env_id"] != content_id(payload):
        raise ValueError("environment fingerprint hash mismatch")
    return data
