"""Canonical JSON (RFC 8785 profile) and SHA-256 content identifiers.

The repository serialises contract carriers as UTF-8 JSON objects. Keys are
sorted, no insignificant whitespace is emitted, NaN/Infinity are rejected, and
arrays keep their declared order. Python's ``json`` module is used directly;
for the ASCII-keyed, integer/string payloads in these contracts its output
matches JCS. Float-bearing payloads use shortest round-trip formatting, which is
deterministic within this project (cross-language JCS byte equality is not
claimed for floats).
"""

from __future__ import annotations

import hashlib
import json
from typing import Any


class CanonicalJSONError(ValueError):
    """Raised when a payload cannot be serialised canonically."""


def canonical_json(payload: Any) -> str:
    """Return the canonical JSON text for ``payload``."""
    try:
        return json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError) as exc:
        raise CanonicalJSONError(str(exc)) from exc


def canonical_bytes(payload: Any) -> bytes:
    return canonical_json(payload).encode("utf-8")


def sha256_hex(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def content_id(payload: Any) -> str:
    """SHA-256 of canonical JSON, lowercase hex."""
    return sha256_hex(canonical_bytes(payload))
