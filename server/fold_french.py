"""French text folding helpers matching scripts/fold_french.py."""

from __future__ import annotations

import re
import unicodedata

_APOSTROPHE_RE = re.compile(r"[\u2018\u2019\u02bc\u2032]")
_WHITESPACE_RE = re.compile(r"\s+")


def fold_french(value: str) -> str:
    """Fold French text for accent- and ligature-insensitive matching.

    Order:
    1. Lowercase
    2. Normalize apostrophes ['\\u2018\\u2019\\u02bc\\u2032] -> "'"
    3. Expand ligatures œ -> oe, æ -> ae
    4. NFD decomposition and strip combining marks (category Mn)
    5. Collapse whitespace and trim
    """
    if not value:
        return ""
    text = value.lower()
    text = _APOSTROPHE_RE.sub("'", text)
    text = text.replace("œ", "oe").replace("æ", "ae")
    text = unicodedata.normalize("NFD", text)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    text = _WHITESPACE_RE.sub(" ", text).strip()
    return text
