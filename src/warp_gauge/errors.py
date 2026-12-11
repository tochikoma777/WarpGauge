"""Contract errors with the repository's {code, field, message} shape."""

from __future__ import annotations

from typing import Any


class ContractError(ValueError):
    """A validation or conflict error raised by a contract."""

    def __init__(self, code: str, field: str | None = None, message: str = "") -> None:
        self.code = code
        self.field = field
        self.message = message
        super().__init__(f"{code}:{field}:{message}" if field else f"{code}:{message}")

    def to_dict(self) -> dict[str, Any]:
        return {"code": self.code, "field": self.field, "message": self.message}

    def __str__(self) -> str:
        return f"{self.code} field={self.field!r} {self.message}".strip()
