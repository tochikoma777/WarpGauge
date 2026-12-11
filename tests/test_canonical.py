import pytest

from warp_gauge.canonical import CanonicalJSONError, canonical_json, content_id


def test_canonical_json_sorts_keys_and_is_compact():
    assert canonical_json({"b": 1, "a": [2, 3]}) == '{"a":[2,3],"b":1}'


def test_canonical_json_keeps_array_order():
    assert canonical_json([3, 1, 2]) == "[3,1,2]"


def test_canonical_json_rejects_non_finite():
    with pytest.raises(CanonicalJSONError):
        canonical_json({"value": float("nan")})
    with pytest.raises(CanonicalJSONError):
        canonical_json({"value": float("inf")})


def test_content_id_is_stable_and_64_hex():
    first = content_id({"x": 1, "y": "值"})
    second = content_id({"y": "值", "x": 1})
    assert first == second
    assert len(first) == 64
    assert set(first) <= set("0123456789abcdef")
