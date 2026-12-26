"""French text folding and alias normalization shared by dataset builder and tests."""

from __future__ import annotations

import re
import unicodedata

_APOSTROPHE_RE = re.compile(r"[\u2018\u2019\u02bc\u2032]")
_WHITESPACE_RE = re.compile(r"\s+")
_LEADING_ARTICLE_RE = re.compile(r"^(?:le |la |les |un |une |l')")


def fold_french(text: str) -> str:
    """Fold French text strictly in order:
    lower -> apostrophes to ASCII ' -> œ/æ expansion -> NFD strip marks -> collapse whitespace.
    """
    if not text:
        return ""
    s = text.lower()
    s = _APOSTROPHE_RE.sub("'", s)
    s = s.replace("œ", "oe").replace("æ", "ae")
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = _WHITESPACE_RE.sub(" ", s).strip()
    return s


def build_alias_folded(text: str, pos_label: str = "") -> str:
    """Build aliasFolded by stripping a leading French article (le/la/les/un/une/l')
    only for nouns or headwords that explicitly carry an article prefix.
    Never strips d' (e.g. d'accord stays intact).
    """
    folded = fold_french(text)
    if not folded:
        return ""
    is_noun = any(tok in pos_label.lower() for tok in ("名词", "noun"))
    has_article = bool(_LEADING_ARTICLE_RE.match(folded))
    if not (is_noun or has_article):
        return ""
    stripped = _LEADING_ARTICLE_RE.sub("", folded, count=1).strip()
    if not stripped or stripped == folded:
        return ""
    return stripped
