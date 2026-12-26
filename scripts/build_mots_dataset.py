"""Build .build/mots.db and .build/media/ from bonorca deck, Belgium curated books, and word-atlas."""

from __future__ import annotations

import argparse
import csv
import html
import json
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from fold_french import build_alias_folded, fold_french

REPO_ROOT = SCRIPT_DIR.parent
CACHE_DIR = REPO_ROOT / ".cache"
BUILD_DIR = REPO_ROOT / ".build"
MEDIA_DIR = BUILD_DIR / "media"
WORD_AUDIO_DIR = MEDIA_DIR / "audio" / "word"
EX_AUDIO_DIR = MEDIA_DIR / "audio" / "ex"
IMG_DIR = MEDIA_DIR / "img"
DB_PATH = BUILD_DIR / "mots.db"
MIGRATION_SQL = REPO_ROOT / "migrations" / "0001_init.sql"
BELGIUM_JSON = REPO_ROOT / "data" / "belgium_curated.json"
DEFAULT_ATLAS_IMG_DIR = CACHE_DIR / "word-atlas-img"
_tts_warned = False

ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
SAFE_NAME_RE = re.compile(r"[^a-z0-9._-]+")
SAFE_SLUG_RE = re.compile(r"[^a-z0-9]+")
TAG_RE = re.compile(r"<[^>]+>")
B_KEEP_RE = re.compile(r"<(/?)b>", re.IGNORECASE)
AUDIO_SRC_RE = re.compile(r'<audio[^>]*\ssrc="([^"]+)"[^>]*>(?:</audio>)?', re.IGNORECASE)
SOUND_RE = re.compile(r"\[sound:([^\]]+)\]")
CF_RE = re.compile(r'<div class="cf">(.*?)</div>', re.DOTALL)
NOTE_RE = re.compile(r'<div class="note">(.*?)</div>', re.DOTALL)
POS_SPLIT_RE = re.compile(r'<span class="pos">([^<]+)</span>')
FORMS_RE = re.compile(r'<div class="forms([^"]*)">(.*?)</div>', re.DOTALL)
TABLE_G_RE = re.compile(r'<table class="g">(.*?)</table>', re.DOTALL)
TR_RAW_RE = re.compile(r"<tr([^>]*)>(.*?)</tr>", re.DOTALL)
TD_RAW_RE = re.compile(r"<td([^>]*)>(.*?)</td>", re.DOTALL)
SAFE_ATLAS_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")
MEAN_RE = re.compile(r'<div class="mean">(.*?)</div>', re.DOTALL)
EX_FR_RE = re.compile(r'<div class="fr">(.*?)</div>', re.DOTALL)
EX_ZH_RE = re.compile(r'<div class="zh">(.*?)</div>', re.DOTALL)
TR_RE = re.compile(r"<tr>\s*<td[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>\s*</tr>", re.DOTALL)
PC_RE = re.compile(r'<div class="pc(?:\s+none)?">(.*?)</div>', re.DOTALL)
PAREN_RE = re.compile(r"（[^）]*）|\([^)]*\)")
CJK_RE = re.compile(r"[\u4e00-\u9fff]")

CORE_TENSES = {"现在时", "复合过去时", "未完成过去时", "简单将来时", "近将来时", "命令式"}

CEFR_BOOKS = [
    ("cefr-a1", "欧标 A1 · 入门基础", "cefr", "最高频入门词汇，覆盖日常基础沟通", 11, "A1"),
    ("cefr-a2", "欧标 A2 · 日常交流", "cefr", "购物出行、家庭工作与常见生活场景", 12, "A2"),
    ("cefr-b1", "欧标 B1 · 进阶表达", "cefr", "旅行社交、观点表达与校园职场常用词", 13, "B1"),
    ("cefr-b2", "欧标 B2 · 熟练沟通", "cefr", "新闻评论、抽象议题与较完整书面表达", 14, "B2"),
    ("cefr-c1", "欧标 C1 · 高阶书面", "cefr", "学术、文化、制度与精细修辞词汇", 15, "C1"),
]

FUNCTION_POS_KEYWORDS = ("冠词", "介词", "连词", "代词", "限定词", "感叹词")
FALSE_FRIEND_TOKENS = {
    "entrée", "entree", "librairie", "actuellement", "attendre", "rester",
    "monnaie", "raisin", "journée", "journee", "sensible", "blesser",
    "demander", "assister", "location", "formidable", "sympathique",
    "préservatif", "preservatif", "coin", "chair", "pain", "sale",
    "crayon", "veste", "éventuellement", "eventuellement", "passer", "praline",
    "car", "chat", "four", "grappe", "jour", "lit", "main", "net",
    "pour", "robe", "son", "vent", "vol", "fin", "fond", "port",
    "reine", "rime", "rose", "sang", "sort", "tour", "ver", "vie",
}


def strip_tags(raw: str) -> str:
    txt = TAG_RE.sub("", raw)
    txt = html.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def sanitize_fr_html(raw: str) -> tuple[str, str]:
    """Return (fr_plain, fr_html) where fr_html preserves only <b>...</b>."""
    no_audio = AUDIO_SRC_RE.sub("", raw)
    # Mark <b> tags with sentinel chars before stripping remaining tags.
    marked = B_KEEP_RE.sub(lambda m: f"\x00{m.group(1)}B\x00", no_audio)
    plain_marked = strip_tags(marked)
    # Escape any literal angle brackets outside our sentinels just in case.
    safe_marked = plain_marked.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    fr_html = safe_marked.replace("\x00B\x00", "<b>").replace("\x00/B\x00", "</b>")
    # Unescape entities for plain text cleanly while keeping literal text intact.
    fr_plain = re.sub(r"\s+", " ", plain_marked.replace("\x00B\x00", "").replace("\x00/B\x00", "")).strip()
    fr_html = re.sub(r"\s+", " ", fr_html).strip()
    return fr_plain, fr_html


def sanitize_slug_part(text: str) -> str:
    part = SAFE_SLUG_RE.sub("-", fold_french(text)).strip("-")
    return part or "w"


def _is_safe_atlas_id(aid: str) -> bool:
    return bool(aid) and bool(SAFE_ATLAS_ID_RE.fullmatch(aid)) and not aid.startswith(".") and ".." not in aid


def _resolve_under_dir(path: Path, root: Path) -> Path:
    root_resolved = root.resolve()
    resolved = path.resolve()
    if not resolved.is_relative_to(root_resolved):
        raise ValueError(f"Unsafe path outside {root_resolved}: {resolved}")
    return resolved


def make_safe_audio_name(orig_name: str, used: dict[str, str], taken: set[str]) -> str:
    """Return deterministic ASCII-safe .mp3 filename matching orig_name -> safe_name."""
    if orig_name in used:
        return used[orig_name]
    p = Path(orig_name)
    stem_raw = p.stem
    ext = p.suffix.lower()
    if ext != ".mp3":
        raise ValueError(f"Unsupported audio extension for {orig_name!r}: expected .mp3")
    if (
        re.fullmatch(r"[A-Za-z0-9._-]+", orig_name)
        and not orig_name.startswith(".")
        and ".." not in orig_name
        and p.name == orig_name
    ):
        candidate = orig_name
    else:
        folded = fold_french(stem_raw)
        stem = SAFE_NAME_RE.sub("_", folded).strip("._-") or "audio"
        candidate = f"{stem}.mp3"
    if candidate in taken:
        base_stem = Path(candidate).stem
        i = 2
        while f"{base_stem}_{i}.mp3" in taken:
            i += 1
        candidate = f"{base_stem}_{i}.mp3"
    used[orig_name] = candidate
    taken.add(candidate)
    return candidate


def decompress_zstd(data: bytes) -> bytes:
    if not data.startswith(ZSTD_MAGIC):
        return data
    if shutil.which("zstd") is None:
        raise RuntimeError(
            "zstd CLI is required to decompress .apkg media; install zstd (e.g. apt install zstd / brew install zstd)"
        )
    proc = subprocess.run(
        ["zstd", "-d", "-q", "-c"],
        input=data,
        capture_output=True,
        check=True,
    )
    return proc.stdout


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7


def _parse_media_protobuf(buf: bytes) -> dict[str, str]:
    """Parse Anki MediaEntries protobuf into {archive_index_str: original_filename}."""
    mapping: dict[str, str] = {}
    pos = 0
    idx = 0
    n = len(buf)
    while pos < n:
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 0x07
        if wire_type == 2:
            length, pos = _read_varint(buf, pos)
            sub = buf[pos : pos + length]
            pos += length
            if field_num == 1:
                sp = 0
                name = ""
                sn = len(sub)
                while sp < sn:
                    stag, sp = _read_varint(sub, sp)
                    sfield = stag >> 3
                    swire = stag & 0x07
                    if swire == 2:
                        slen, sp = _read_varint(sub, sp)
                        val = sub[sp : sp + slen]
                        sp += slen
                        if sfield == 1:
                            name = val.decode("utf-8")
                    elif swire == 0:
                        _, sp = _read_varint(sub, sp)
                    elif swire == 1:
                        sp += 8
                    elif swire == 5:
                        sp += 4
                if name:
                    mapping[str(idx)] = name
                idx += 1
        elif wire_type == 0:
            _, pos = _read_varint(buf, pos)
        elif wire_type == 1:
            pos += 8
        elif wire_type == 5:
            pos += 4
    return mapping


def load_apkg_media_map(zf: zipfile.ZipFile) -> dict[str, str]:
    """Return {original_filename: archive_member_name} from .apkg media file."""
    raw = zf.read("media")
    raw = decompress_zstd(raw)
    stripped = raw.lstrip()
    if stripped.startswith(b"{"):
        idx_to_name = json.loads(raw.decode("utf-8"))
        return {name: idx for idx, name in idx_to_name.items()}
    idx_to_name = _parse_media_protobuf(raw)
    return {name: idx for idx, name in idx_to_name.items()}


def parse_forms_block(pos_label: str, forms_class: str, forms_inner: str, word_audio_map: dict[str, str], taken: set[str], refs_word: dict[str, str]) -> list[dict[str, str]]:
    """Parse <div class="forms ..."> into [{text, label, audioUrl}]."""
    out: list[dict[str, str]] = []
    parts = re.split(r'<span class="sep">[^<]*</span>', forms_inner)
    fc = forms_class.strip()
    for i, part in enumerate(parts):
        m_aud = AUDIO_SRC_RE.search(part)
        audio_url = ""
        if m_aud:
            orig_fn = html.unescape(m_aud.group(1))
            safe_fn = make_safe_audio_name(orig_fn, word_audio_map, taken)
            refs_word[orig_fn] = safe_fn
            audio_url = f"/media/audio/word/{safe_fn}"
        txt = strip_tags(part)
        if not txt:
            continue
        is_pl = 'class="pl"' in part
        if "名词" in pos_label:
            if "复数" in pos_label or is_pl:
                label = "复数"
            elif fc == "m":
                label = "阳性单数" if i == 0 else "变体"
            elif fc == "f":
                label = "阴性单数" if i == 0 else "变体"
            elif fc == "mf":
                label = "阴阳同形" if i == 0 else "复数"
            else:
                label = "单数" if i == 0 else "变体"
        elif "形容词" in pos_label:
            if "阴阳同形" in pos_label:
                label = "复数" if is_pl else "单数"
            elif "不变" in pos_label:
                label = "不变"
            else:
                label = "复数" if is_pl else ("阴性" if i == 1 else "阳性")
        else:
            label = "复数" if is_pl else "变形"
        out.append({"text": txt, "label": label, "audioUrl": audio_url})
    return out


def parse_table_g_block(
    table_inner: str,
    word_audio_map: dict[str, str],
    taken: set[str],
    refs_word: dict[str, str],
) -> list[dict[str, str]]:
    """Parse <table class="g">...</table> gender/plural table into [{text, label, audioUrl}]."""
    out: list[dict[str, str]] = []
    for tr_attr, tr_body in TR_RAW_RE.findall(table_inner):
        is_pl = 'class="pl"' in tr_attr
        for td_attr, td_body in TD_RAW_RE.findall(tr_body):
            m_aud = AUDIO_SRC_RE.search(td_body)
            audio_url = ""
            if m_aud:
                orig_fn = html.unescape(m_aud.group(1))
                safe_fn = make_safe_audio_name(orig_fn, word_audio_map, taken)
                refs_word[orig_fn] = safe_fn
                audio_url = f"/media/audio/word/{safe_fn}"
            txt = strip_tags(AUDIO_SRC_RE.sub("", td_body))
            if not txt:
                continue
            if 'class="f"' in td_attr:
                label = "阴性复数" if is_pl else "阴性"
            elif 'class="m"' in td_attr:
                label = "阳性复数" if is_pl else "阳性"
            else:
                label = "复数" if is_pl else "变形"
            out.append({"text": txt, "label": label, "audioUrl": audio_url})
    return out


def parse_senses_and_forms(
    col4: str,
    word_audio_map: dict[str, str],
    taken: set[str],
    refs_word: dict[str, str],
) -> tuple[list[dict[str, Any]], list[dict[str, str]], list[str], str]:
    """Parse col4 HTML into (senses, forms, tip_parts, noun_gender_hint)."""
    senses: list[dict[str, Any]] = []
    forms: list[dict[str, str]] = []
    tips: list[str] = []
    gender_hint = ""

    cf_match = CF_RE.search(col4)
    if cf_match:
        cf_txt = strip_tags(cf_match.group(1))
        if cf_txt:
            tips.append(cf_txt)

    # Split inside sec blocks (or col4 itself if no sec wrapper) by <span class="pos">.
    sec_html = col4
    sec_html = CF_RE.sub("", sec_html)
    segments = re.split(r'<div class="rule"></div>', sec_html)
    for seg in segments:
        pos_matches = list(POS_SPLIT_RE.finditer(seg))
        if not pos_matches:
            continue
        for idx, pm in enumerate(pos_matches):
            pos_label = strip_tags(pm.group(1))
            start = pm.end()
            end = pos_matches[idx + 1].start() if idx + 1 < len(pos_matches) else len(seg)
            chunk = seg[start:end]

            if not gender_hint and "名词" in pos_label:
                if "阴性" in pos_label:
                    gender_hint = "f"
                elif "阳性" in pos_label:
                    gender_hint = "m"
                elif "阴阳同形" in pos_label:
                    gender_hint = "mf"

            for fm in FORMS_RE.finditer(chunk):
                fcls = fm.group(1)
                if not gender_hint and "名词" in pos_label:
                    fcls_s = fcls.strip()
                    if fcls_s in ("m", "f", "mf"):
                        gender_hint = fcls_s
                forms.extend(parse_forms_block(pos_label, fcls, fm.group(2), word_audio_map, taken, refs_word))

            for tm in TABLE_G_RE.finditer(chunk):
                forms.extend(parse_table_g_block(tm.group(1), word_audio_map, taken, refs_word))

            meanings: list[str] = []
            for mm in MEAN_RE.finditer(chunk):
                mtxt = strip_tags(mm.group(1))
                if mtxt:
                    meanings.append(mtxt)
            if pos_label and meanings:
                senses.append({"pos": pos_label, "meanings": meanings})

            for nm in NOTE_RE.finditer(chunk):
                ntxt = strip_tags(nm.group(1))
                if ntxt:
                    tips.append(ntxt)

    return senses, forms, tips, gender_hint


def parse_examples(
    col5: str,
    ex_audio_map: dict[str, str],
    taken: set[str],
    refs_ex: dict[str, str],
) -> list[dict[str, str]]:
    """Parse col5 HTML into [{fr, frHtml, zh, audioUrl}]."""
    out: list[dict[str, str]] = []
    # Match each <div class="x">... block safely via split.
    chunks = col5.split('<div class="x">')
    for ch in chunks[1:]:
        fr_m = EX_FR_RE.search(ch)
        if not fr_m:
            continue
        fr_raw = fr_m.group(1)
        aud_m = AUDIO_SRC_RE.search(fr_raw)
        audio_url = ""
        if aud_m:
            orig_fn = html.unescape(aud_m.group(1))
            safe_fn = make_safe_audio_name(orig_fn, ex_audio_map, taken)
            refs_ex[orig_fn] = safe_fn
            audio_url = f"/media/audio/ex/{safe_fn}"
        fr_plain, fr_html = sanitize_fr_html(fr_raw)
        zh_m = EX_ZH_RE.search(ch)
        zh = strip_tags(zh_m.group(1)) if zh_m else ""
        if fr_plain:
            out.append({"fr": fr_plain, "frHtml": fr_html, "zh": zh, "audioUrl": audio_url})
    return out


def parse_conjugations(col7: str) -> list[dict[str, Any]]:
    """Parse col7 HTML into [{tense, core, rows: [[p, v], ...]}]."""
    if not col7.strip():
        return []
    out: list[dict[str, Any]] = []
    # Split on <div class="tb"> to handle nested </div> cleanly.
    for chunk in col7.split('<div class="tb">')[1:]:
        pm = POS_SPLIT_RE.search(chunk)
        if not pm:
            continue
        tense = strip_tags(pm.group(1))
        rows: list[list[str]] = []
        tr_matches = TR_RE.findall(chunk)
        if tr_matches:
            for p_raw, v_raw in tr_matches:
                p = strip_tags(p_raw)
                v = strip_tags(v_raw)
                if p or v:
                    rows.append([p, v])
        else:
            pc_m = PC_RE.search(chunk)
            if pc_m:
                txt = strip_tags(pc_m.group(1))
                if txt:
                    rows.append(["", txt])
        if tense and rows:
            out.append({"tense": tense, "core": tense in CORE_TENSES, "rows": rows})
    return out


def parse_bonorca_notes(
    notes_path: Path,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, str]]:
    """Parse bonorca-notes.txt and return (entries, refs_word, refs_ex)."""
    raw = notes_path.read_text(encoding="utf-8")
    lines = [ln for ln in raw.splitlines() if ln.strip() and not ln.startswith("#")]
    reader = csv.reader(lines, delimiter="\t")

    word_audio_map: dict[str, str] = {}
    word_taken: set[str] = set()
    ex_audio_map: dict[str, str] = {}
    ex_taken: set[str] = set()
    refs_word: dict[str, str] = {}
    refs_ex: dict[str, str] = {}

    entries: list[dict[str, Any]] = []
    for row_idx, cols in enumerate(reader):
        if len(cols) < 9:
            raise ValueError(f"Unexpected column count {len(cols)} at row {row_idx}: {cols[:3]}")
        guid, word_raw, display_raw, ipa_raw, col4, col5, col6, col7, col8 = cols[:9]
        word = word_raw.strip()
        display_word = strip_tags(display_raw) or word
        ipa = ipa_raw.strip()

        tags = col8.split()
        cefr = ""
        for t in tags:
            if t.startswith("CECR::"):
                cefr = t.split("::", 1)[1].strip()
                break

        senses, forms, tips, noun_gender = parse_senses_and_forms(col4, word_audio_map, word_taken, refs_word)
        examples = parse_examples(col5, ex_audio_map, ex_taken, refs_ex)
        conjugations = parse_conjugations(col7)

        pos_label = senses[0]["pos"] if senses else ""
        preview_zh = senses[0]["meanings"][0] if (senses and senses[0]["meanings"]) else ""

        gender = ""
        if 'class="f"' in display_raw:
            gender = "f"
        elif 'class="m"' in display_raw:
            gender = "m"
        elif 'class="mf"' in display_raw:
            gender = "mf"
        elif "名词" in pos_label:
            gender = noun_gender

        sm = SOUND_RE.search(col6)
        if not sm:
            raise ValueError(f"Missing headword audio for bonorca word: {word!r}")
        orig_audio = sm.group(1).strip()
        safe_audio = make_safe_audio_name(orig_audio, word_audio_map, word_taken)
        refs_word[orig_audio] = safe_audio

        word_folded = fold_french(word)
        alias_source = display_word if ("名词" in pos_label or build_alias_folded(display_word, pos_label)) else word
        alias_folded = build_alias_folded(alias_source, pos_label)

        entries.append(
            {
                "guid": guid,
                "rowIdx": row_idx,
                "word": word,
                "displayWord": display_word,
                "wordFolded": word_folded,
                "aliasFolded": alias_folded,
                "ipa": ipa,
                "cefr": cefr,
                "gender": gender,
                "posLabel": pos_label,
                "previewZh": preview_zh,
                "senses": senses,
                "forms": forms,
                "examples": examples,
                "conjugations": conjugations,
                "tip": "；".join(dict.fromkeys(tips)),
                "enNote": "",
                "audioPath": f"/media/audio/word/{safe_audio}",
                "imagePath": "",
                "isBelgium": 0,
                "tags": tags,
                "isCustom": False,
            }
        )

    # Assign deterministic collision-free slugs sorted by (wordFolded, word, guid).
    slug_taken: set[str] = set()
    for ent in sorted(entries, key=lambda e: (e["wordFolded"], e["word"], e["guid"])):
        base = f"fr-{sanitize_slug_part(ent['word'])}"
        slug = base
        if slug in slug_taken:
            i = 2
            while f"{base}-{i}" in slug_taken:
                i += 1
            slug = f"{base}-{i}"
        slug_taken.add(slug)
        ent["slug"] = slug

    return entries, refs_word, refs_ex


def tts_speech_text(display_word: str, word: str) -> str:
    """Turn a custom headword like 'déjeuner (BE)' or 'le/la bourgmestre' into natural French TTS text."""
    s = display_word.replace("…", "").replace("...", "")
    s = PAREN_RE.sub("", s)
    s = s.replace("le/la ", "le ")
    if " / " in s:
        s = s.split(" / ", 1)[0]
    s = s.strip()
    return s or PAREN_RE.sub("", word).strip()


def can_use_macos_tts() -> bool:
    return (
        sys.platform == "darwin"
        and shutil.which("say") is not None
        and shutil.which("ffmpeg") is not None
    )


def synthesize_mp3(text: str, out_path: Path, tmp_dir: Path, enable_tts: bool = True) -> bool:
    global _tts_warned
    safe_out = _resolve_under_dir(out_path, MEDIA_DIR)
    if safe_out.is_file() and safe_out.stat().st_size > 100:
        return True
    if not enable_tts:
        return False
    safe_out.parent.mkdir(parents=True, exist_ok=True)
    txt_file = tmp_dir / "tts.txt"
    aiff_file = tmp_dir / "tts.aiff"
    txt_file.write_text(text, encoding="utf-8")
    try:
        subprocess.run(
            ["say", "-v", "Thomas", "-r", "165", "-f", str(txt_file), "-o", str(aiff_file)],
            check=True,
        )
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(aiff_file), "-codec:a", "libmp3lame", "-qscale:a", "4", str(safe_out)],
            check=True,
        )
    except (subprocess.CalledProcessError, FileNotFoundError) as exc:
        safe_out.unlink(missing_ok=True)
        if not _tts_warned:
            _tts_warned = True
            print(
                f"    [warn] Offline macOS TTS synthesis failed ({exc}); leaving missing custom audio empty for browser Web Speech fallback.",
                flush=True,
            )
        return False
    return True


def merge_tip(existing: str, addition: str) -> str:
    if not addition:
        return existing
    if not existing:
        return addition
    if addition in existing:
        return existing
    return f"{addition}\n{existing}"


CURATED_MISSING_FALLBACKS: dict[str, dict[str, Any]] = {
    "d'accord": {
        "word": "d'accord",
        "displayWord": "d'accord",
        "ipa": "/da.kɔʁ/",
        "posLabel": "短语",
        "gender": "",
        "previewZh": "好的；同意；行",
        "enNote": "Okay / Agreed.",
        "tip": "口语极高频回应词；注意不要漏掉前面的 d'。",
        "examples": [{"fr": "On se retrouve à midi ? — Oui, d'accord !", "zh": "我们中午 12 点见？——好的，没问题！"}],
    },
    "tram": {
        "word": "tram",
        "displayWord": "le tram",
        "ipa": "/lə tʁam/",
        "posLabel": "名词 · 阳性",
        "gender": "m",
        "previewZh": "有轨电车",
        "enNote": "Tram / streetcar (STIB/MIVB network in Brussels).",
        "examples": [{"fr": "Je prends le tram pour aller à l'université.", "zh": "我坐有轨电车去大学。"}],
    },
    "à côté": {
        "word": "à côté",
        "displayWord": "à côté",
        "ipa": "/a ko.te/",
        "posLabel": "短语",
        "gender": "",
        "previewZh": "在旁边；紧邻（à côté de）",
        "enNote": "Next to / beside.",
        "examples": [{"fr": "La pharmacie est juste à côté de la gare.", "zh": "药店就在火车站旁边。"}],
    },
    "en face": {
        "word": "en face",
        "displayWord": "en face",
        "ipa": "/ɑ̃ fas/",
        "posLabel": "短语",
        "gender": "",
        "previewZh": "在对面（en face de）",
        "enNote": "Opposite / across from.",
        "examples": [{"fr": "L'arrêt de bus est en face du supermarché.", "zh": "公交站在超市对面。"}],
    },
    "éventuellement": {
        "word": "éventuellement",
        "displayWord": "éventuellement",
        "ipa": "/e.vɑ̃.tɥɛl.mɑ̃/",
        "posLabel": "副词",
        "gender": "",
        "previewZh": "可能；如有需要（假朋友：不是 eventually）",
        "enNote": "FALSE FRIEND: Possibly / if needed (eventually = finalement).",
        "examples": [{"fr": "On peut éventuellement partir plus tôt demain.", "zh": "明天如果需要的话，我们可以早点出发。"}],
    },
}


def build_lookup_indices(bonorca_entries: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
    exact_lower: dict[str, dict[str, Any]] = {}
    by_folded: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_alias: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_compact: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for ent in bonorca_entries:
        exact_lower[ent["word"].lower()] = ent
        by_folded[ent["wordFolded"]].append(ent)
        comp = re.sub(r"[- ]+", "", ent["wordFolded"])
        if comp:
            by_compact[comp].append(ent)
        if ent["aliasFolded"]:
            by_alias[ent["aliasFolded"]].append(ent)
    return exact_lower, by_folded, by_alias, by_compact


def match_bonorca(
    query: str,
    exact_lower: dict[str, dict[str, Any]],
    by_folded: dict[str, list[dict[str, Any]]],
    by_alias: dict[str, list[dict[str, Any]]],
    by_compact: dict[str, list[dict[str, Any]]],
) -> dict[str, Any] | None:
    ql = query.strip().lower()
    if ql in exact_lower:
        return exact_lower[ql]
    qf = fold_french(query)
    if qf in by_folded:
        return by_folded[qf][0]
    if qf in by_alias:
        return by_alias[qf][0]
    qcomp = re.sub(r"[- ]+", "", qf)
    if qcomp in by_compact:
        return by_compact[qcomp][0]
    # Try simple singular/plural variants (e.g. frite <-> frites, toilette <-> toilettes, espèce <-> espèces).
    variants = []
    if qf.endswith("s"):
        variants.append(qf[:-1])
    else:
        variants.append(qf + "s")
    if qf.endswith("x"):
        variants.append(qf[:-1])
    else:
        variants.append(qf + "x")
    for v in variants:
        if v in by_folded:
            return by_folded[v][0]
        if v in by_alias:
            return by_alias[v][0]
    return None


def _build_custom_entry(
    item: dict[str, Any],
    custom_slugs: set[str],
    tmp_dir: Path,
    enable_tts: bool = True,
) -> dict[str, Any]:
    word = item["word"]
    display_word = item.get("displayWord") or word
    base_slug = f"be-{sanitize_slug_part(word)}"
    slug = base_slug
    if slug in custom_slugs:
        i = 2
        while f"{base_slug}-{i}" in custom_slugs:
            i += 1
        slug = f"{base_slug}-{i}"
    custom_slugs.add(slug)

    safe_audio = f"{slug.replace('-', '_')}.mp3"
    audio_file = WORD_AUDIO_DIR / safe_audio
    has_word_audio = synthesize_mp3(tts_speech_text(display_word, word), audio_file, tmp_dir, enable_tts)

    examples: list[dict[str, str]] = []
    for ex_i, ex in enumerate(item.get("examples", []), 1):
        fr_txt = ex["fr"].strip()
        zh_txt = ex["zh"].strip()
        ex_fn = f"{slug.replace('-', '_')}_ex{ex_i}.mp3"
        has_ex_audio = synthesize_mp3(fr_txt, EX_AUDIO_DIR / ex_fn, tmp_dir, enable_tts)
        safe_fr_html = fr_txt.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        examples.append(
            {
                "fr": fr_txt,
                "frHtml": safe_fr_html,
                "zh": zh_txt,
                "audioUrl": f"/media/audio/ex/{ex_fn}" if has_ex_audio else "",
            }
        )

    pos_label = item.get("posLabel", "")
    preview_zh = item.get("previewZh", "")
    senses = [{"pos": pos_label or "词汇", "meanings": [preview_zh]}] if preview_zh else []
    word_clean = PAREN_RE.sub("", word).strip()
    word_folded = fold_french(word_clean)
    alias_folded = build_alias_folded(display_word, pos_label)
    if not alias_folded:
        alias_folded = build_alias_folded(word_clean, pos_label)

    return {
        "slug": slug,
        "word": word,
        "displayWord": display_word,
        "wordFolded": word_folded,
        "aliasFolded": alias_folded,
        "ipa": item.get("ipa", ""),
        "cefr": "BE" if item.get("isBelgium") else "A1",
        "gender": item.get("gender", ""),
        "posLabel": pos_label,
        "previewZh": preview_zh,
        "senses": senses,
        "forms": [],
        "examples": examples,
        "conjugations": [],
        "tip": item.get("tip", ""),
        "enNote": item.get("enNote", ""),
        "audioPath": f"/media/audio/word/{safe_audio}" if has_word_audio else "",
        "imagePath": "",
        "isBelgium": 1 if item.get("isBelgium") else 0,
        "tags": [],
        "isCustom": True,
    }


def integrate_belgium_books(
    belgium_path: Path,
    bonorca_entries: list[dict[str, Any]],
    enable_tts: bool | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, list[str]], list[str]]:
    """Integrate Belgium curated books. Returns (books_meta, custom_entries, book_words, missing)."""
    if enable_tts is None:
        enable_tts = can_use_macos_tts()
    data = json.loads(belgium_path.read_text(encoding="utf-8"))
    exact_lower, by_folded, by_alias, by_compact = build_lookup_indices(bonorca_entries)

    books_meta: list[dict[str, Any]] = []
    custom_entries: list[dict[str, Any]] = []
    book_words: dict[str, list[str]] = {}
    missing: list[str] = []
    custom_slugs: set[str] = set()

    with tempfile.TemporaryDirectory(prefix="mots_tts_") as tmp:
        tmp_dir = Path(tmp)
        for book in data["books"]:
            b_slug = book["slug"]
            books_meta.append(
                {
                    "slug": b_slug,
                    "name": book["name"],
                    "groupName": book["groupName"],
                    "summary": book["summary"],
                    "sortOrder": int(book["sortOrder"]),
                    "defaultStar": bool(book.get("defaultStar", False)),
                }
            )
            seen_in_book: set[str] = set()
            ordered_slugs: list[str] = []

            for item in book["entries"]:
                if item.get("custom"):
                    ent = _build_custom_entry(item, custom_slugs, tmp_dir, enable_tts=enable_tts)
                    custom_entries.append(ent)
                    slug = ent["slug"]
                    if slug not in seen_in_book:
                        seen_in_book.add(slug)
                        ordered_slugs.append(slug)
                else:
                    match_q = item["match"]
                    target = match_bonorca(match_q, exact_lower, by_folded, by_alias, by_compact)
                    if target is None:
                        fb = CURATED_MISSING_FALLBACKS.get(match_q)
                        if fb is not None:
                            merged_fb = dict(fb)
                            if item.get("tip"):
                                merged_fb["tip"] = merge_tip(merged_fb.get("tip", ""), item["tip"])
                            if item.get("enNote"):
                                merged_fb["enNote"] = item["enNote"]
                            if item.get("isBelgium"):
                                merged_fb["isBelgium"] = True
                            ent = _build_custom_entry(merged_fb, custom_slugs, tmp_dir, enable_tts=enable_tts)
                            custom_entries.append(ent)
                            slug = ent["slug"]
                            if slug not in seen_in_book:
                                seen_in_book.add(slug)
                                ordered_slugs.append(slug)
                            continue
                        missing.append(f"{b_slug}:{match_q}")
                        continue
                    if item.get("tip"):
                        target["tip"] = merge_tip(target["tip"], item["tip"])
                    if item.get("enNote"):
                        target["enNote"] = merge_tip(target["enNote"], item["enNote"])
                    if item.get("isBelgium"):
                        target["isBelgium"] = 1
                    wslug = target["slug"]
                    if wslug not in seen_in_book:
                        seen_in_book.add(wslug)
                        ordered_slugs.append(wslug)
            book_words[b_slug] = ordered_slugs

    return books_meta, custom_entries, book_words, missing


def fr_coarse_pos(pos_label: str) -> str:
    if any(k in pos_label for k in FUNCTION_POS_KEYWORDS):
        return "func"
    if "名词" in pos_label:
        return "n"
    if "动词" in pos_label:
        return "v"
    if "形容词" in pos_label:
        return "adj"
    if "副词" in pos_label:
        return "adv"
    if "数词" in pos_label:
        return "num"
    return "other"


def en_coarse_pos(pos_str: str) -> str:
    p = pos_str.strip().lower()
    if p in ("n.", "n", "noun"):
        return "n"
    if p in ("v.", "v", "verb"):
        return "v"
    if p in ("adj.", "adj", "adjective"):
        return "adj"
    if p in ("adv.", "adv", "adverb"):
        return "adv"
    if p in ("num.", "num", "number"):
        return "num"
    return "other"


def clean_zh_tokens(raw_zh: str) -> list[str]:
    """Split Chinese gloss into unambiguous clean tokens (len >= 2, CJK only)."""
    txt = PAREN_RE.sub("", raw_zh)
    txt = txt.replace("~", "").replace("…", "").replace("...", "")
    tokens: list[str] = []
    for part in re.split(r"[；;、,，/：:\s]+", txt):
        p = part.strip("。！？!?“”‘’\"'· ")
        if len(p) >= 2 and re.fullmatch(r"[\u4e00-\u9fff]+", p):
            tokens.append(p)
    return tokens


def cjk_chars(text: str) -> set[str]:
    return set(CJK_RE.findall(PAREN_RE.sub("", text)))


def _cefr_rank(cefr: str) -> int:
    return {"BE": 0, "A1": 1, "A2": 2, "B1": 3, "B2": 4, "C1": 5}.get(cefr, 9)


def match_word_atlas(all_entries: list[dict[str, Any]], atlas_path: Path) -> list[tuple[str, str, str]]:
    """Assign high-confidence 1-to-1 CC BY 4.0 word-atlas illustrations.
    Returns list of (word_slug, atlas_id, reason).
    """
    atlas = json.loads(atlas_path.read_text(encoding="utf-8"))

    # Build strict unambiguous (pos, zh_token) -> atlas_id index (using primary sense only).
    zh_pos_candidates: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    by_en_pos: dict[tuple[str, str], dict[str, Any]] = {}
    atlas_by_id: dict[str, dict[str, Any]] = {}

    for item in atlas:
        aid = item["id"]
        if not isinstance(aid, str) or not _is_safe_atlas_id(aid):
            continue
        atlas_by_id[aid] = item
        senses = item.get("senses") or []
        if not senses:
            continue
        p0 = en_coarse_pos(senses[0].get("pos", ""))
        if p0 in ("n", "v", "adj", "adv", "num"):
            en_key = fold_french(item["w"])
            if en_key and (en_key, p0) not in by_en_pos:
                by_en_pos[(en_key, p0)] = item
            for tok in clean_zh_tokens(senses[0].get("zh", "")):
                zh_pos_candidates[(p0, tok)].append(item)

    unambiguous_zh: dict[tuple[str, str], dict[str, Any]] = {
        k: v[0] for k, v in zh_pos_candidates.items() if len(v) == 1
    }

    # Collect candidate matches (score, word_entry, atlas_id, reason) and enforce 1-to-1 atlas_id uniqueness.
    # Lower score = higher confidence / higher priority.
    candidates: list[tuple[tuple[int, int, int], dict[str, Any], str, str]] = []
    for ent in all_entries:
        pos = fr_coarse_pos(ent["posLabel"])
        if pos not in ("n", "v", "adj", "num"):
            continue
        # Skip conversational multi-word phrases and proper nouns.
        if ent["posLabel"] in ("短语", "专名"):
            continue
        if " " in ent["word"].strip() and not ent.get("isCustom"):
            continue
        if ent["word"] in ("Bruxelles", "SNCB / NMBS"):
            continue

        senses = ent["senses"]
        if not senses or not senses[0].get("meanings"):
            continue
        fr_zh_raw = senses[0]["meanings"][0]
        # Match ONLY on the primary meaning clause before the first semicolon to avoid trailing idioms.
        fr_zh_primary = re.split(r"[；;]", fr_zh_raw, maxsplit=1)[0]
        fr_zh_tokens = clean_zh_tokens(fr_zh_primary)
        fr_cjk = cjk_chars(fr_zh_primary)

        matched_id = ""
        reason = ""
        tier = 9

        # Priority 1: Exact unambiguous primary Chinese gloss match + POS match (len >= 2).
        for tok in fr_zh_tokens:
            atlas_item = unambiguous_zh.get((pos, tok))
            if atlas_item is not None:
                matched_id = atlas_item["id"]
                reason = f"zh:{tok}"
                tier = 1
                break

        # Priority 2: French-English cognate match (not false friend, >= 4 chars, POS compatible, CJK sanity overlap).
        if not matched_id:
            wf = ent["wordFolded"]
            if (
                len(wf) >= 4
                and wf.isalpha()
                and wf not in FALSE_FRIEND_TOKENS
                and "FALSE FRIEND" not in ent.get("enNote", "").upper()
            ):
                atlas_item = by_en_pos.get((wf, pos))
                if atlas_item is not None:
                    a_zh = atlas_item["senses"][0].get("zh", "")
                    if fr_cjk & cjk_chars(a_zh):
                        matched_id = atlas_item["id"]
                        reason = f"cognate:{wf}"
                        tier = 2

        # Priority 3: Explicit COGNATE or clean single-word enNote gloss (non-false-friend, CJK overlap).
        if not matched_id and ent.get("enNote"):
            en_note = ent["enNote"].strip()
            if "FALSE FRIEND" not in en_note.upper() and "NOT " not in en_note.upper():
                m_lead = re.match(r"^(?:COGNATE[^:]*:\s*)?([A-Za-z][A-Za-z-]{2,})\b", en_note)
                if m_lead:
                    en_tok = m_lead.group(1).lower()
                    atlas_item = by_en_pos.get((en_tok, pos))
                    if atlas_item is not None:
                        a_zh = atlas_item["senses"][0].get("zh", "")
                        if fr_cjk & cjk_chars(a_zh):
                            matched_id = atlas_item["id"]
                            reason = f"enNote:{en_tok}"
                            tier = 3

        if matched_id:
            priority = (tier, _cefr_rank(ent["cefr"]), len(ent["word"]))
            candidates.append((priority, ent, matched_id, reason))

    candidates.sort(key=lambda x: (x[0], x[1]["slug"]))
    used_atlas: set[str] = set()
    assigned: list[tuple[str, str, str]] = []
    for _, ent, aid, reason in candidates:
        if aid in used_atlas:
            continue
        used_atlas.add(aid)
        ent["imagePath"] = f"/media/img/{aid}.webp"
        assigned.append((ent["slug"], aid, reason))
    return assigned


def copy_local_atlas_images(wanted_ids: set[str], src_dir: Path, out_dir: Path) -> set[str]:
    """Read-only copy ONLY matched <atlas_id>.webp files from local word-atlas directory."""
    if not src_dir.is_dir():
        raise FileNotFoundError(f"Local word-atlas image directory not found: {src_dir}")
    out_dir.mkdir(parents=True, exist_ok=True)
    copied: set[str] = set()
    for aid in sorted(wanted_ids):
        if not _is_safe_atlas_id(aid):
            raise ValueError(f"Unsafe word-atlas id: {aid!r}")
        dst = _resolve_under_dir(out_dir / f"{aid}.webp", MEDIA_DIR)
        if dst.is_file() and dst.stat().st_size > 0:
            copied.add(aid)
            continue
        src = _resolve_under_dir(src_dir / f"{aid}.webp", src_dir)
        if src.is_file() and src.stat().st_size > 0:
            shutil.copy2(src, dst)
            copied.add(aid)
    return copied


def _write_decompressed(raw: bytes, out_path: Path) -> None:
    data = decompress_zstd(raw)
    tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
    tmp_path.write_bytes(data)
    tmp_path.replace(out_path)


def extract_apkg_audio(
    apkg_path: Path,
    refs_word: dict[str, str],
    refs_ex: dict[str, str],
) -> tuple[int, int, list[str]]:
    """Extract only referenced audio files from .apkg into .build/media/audio/{word,ex}/."""
    WORD_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    EX_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    missing: list[str] = []
    word_count = 0
    ex_count = 0

    with zipfile.ZipFile(apkg_path, "r") as zf:
        name_to_member = load_apkg_media_map(zf)
        pending: list[tuple[str, Path]] = []

        for orig_fn, safe_fn in refs_word.items():
            out_path = _resolve_under_dir(WORD_AUDIO_DIR / safe_fn, MEDIA_DIR)
            if out_path.is_file() and out_path.stat().st_size > 100:
                word_count += 1
                continue
            member = name_to_member.get(orig_fn)
            if member is None:
                missing.append(f"word:{orig_fn}")
                continue
            pending.append((member, out_path))
            word_count += 1

        for orig_fn, safe_fn in refs_ex.items():
            out_path = _resolve_under_dir(EX_AUDIO_DIR / safe_fn, MEDIA_DIR)
            if out_path.is_file() and out_path.stat().st_size > 100:
                ex_count += 1
                continue
            member = name_to_member.get(orig_fn)
            if member is None:
                missing.append(f"ex:{orig_fn}")
                continue
            pending.append((member, out_path))
            ex_count += 1

        if pending:
            with ThreadPoolExecutor(max_workers=8) as pool:
                futures = []
                for member, out_path in pending:
                    futures.append(pool.submit(_write_decompressed, zf.read(member), out_path))
                for fut in futures:
                    fut.result()

    return word_count, ex_count, missing


def write_database(
    db_path: Path,
    migration_sql_path: Path,
    books_meta: list[dict[str, Any]],
    all_entries: list[dict[str, Any]],
    book_words: dict[str, list[str]],
) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.executescript(migration_sql_path.read_text(encoding="utf-8"))

        now_ms = int(time.time() * 1000)
        with conn:
            for b in books_meta:
                wcount = len(book_words.get(b["slug"], []))
                conn.execute(
                    """
                    INSERT INTO "Book" ("slug", "name", "groupName", "summary", "sortOrder", "wordsCount")
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT("slug") DO UPDATE SET
                      "name" = excluded."name",
                      "groupName" = excluded."groupName",
                      "summary" = excluded."summary",
                      "sortOrder" = excluded."sortOrder",
                      "wordsCount" = excluded."wordsCount"
                    """,
                    (b["slug"], b["name"], b["groupName"], b["summary"], b["sortOrder"], wcount),
                )

            for ent in all_entries:
                conn.execute(
                    """
                    INSERT INTO "Word" (
                      "slug", "word", "displayWord", "wordFolded", "aliasFolded",
                      "ipa", "cefr", "gender", "posLabel", "previewZh",
                      "sensesJson", "formsJson", "examplesJson", "conjugationsJson",
                      "tip", "enNote", "audioPath", "imagePath", "isBelgium"
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT("slug") DO UPDATE SET
                      "word" = excluded."word",
                      "displayWord" = excluded."displayWord",
                      "wordFolded" = excluded."wordFolded",
                      "aliasFolded" = excluded."aliasFolded",
                      "ipa" = excluded."ipa",
                      "cefr" = excluded."cefr",
                      "gender" = excluded."gender",
                      "posLabel" = excluded."posLabel",
                      "previewZh" = excluded."previewZh",
                      "sensesJson" = excluded."sensesJson",
                      "formsJson" = excluded."formsJson",
                      "examplesJson" = excluded."examplesJson",
                      "conjugationsJson" = excluded."conjugationsJson",
                      "tip" = excluded."tip",
                      "enNote" = excluded."enNote",
                      "audioPath" = excluded."audioPath",
                      "imagePath" = excluded."imagePath",
                      "isBelgium" = excluded."isBelgium"
                    """,
                    (
                        ent["slug"],
                        ent["word"],
                        ent["displayWord"],
                        ent["wordFolded"],
                        ent["aliasFolded"],
                        ent["ipa"],
                        ent["cefr"],
                        ent["gender"],
                        ent["posLabel"],
                        ent["previewZh"],
                        json.dumps(ent["senses"], ensure_ascii=False),
                        json.dumps(ent["forms"], ensure_ascii=False),
                        json.dumps(ent["examples"], ensure_ascii=False),
                        json.dumps(ent["conjugations"], ensure_ascii=False),
                        ent["tip"],
                        ent["enNote"],
                        ent["audioPath"],
                        ent["imagePath"],
                        int(ent["isBelgium"]),
                    ),
                )

            # Refresh BookWord mappings cleanly for current books (never touches WordMemory/ReviewLog).
            for b in books_meta:
                b_slug = b["slug"]
                conn.execute('DELETE FROM "BookWord" WHERE "bookSlug" = ?', (b_slug,))
                rows = [
                    (b_slug, wslug, idx)
                    for idx, wslug in enumerate(book_words.get(b_slug, []), 1)
                ]
                conn.executemany(
                    'INSERT INTO "BookWord" ("bookSlug", "wordSlug", "sortOrder") VALUES (?, ?, ?)',
                    rows,
                )

            # Ensure the 6 default Belgium books are starred only when StarBook is empty on first build,
            # preserving user selections across rebuilds.
            existing_stars = conn.execute('SELECT COUNT(*) FROM "StarBook"').fetchone()[0]
            if existing_stars == 0:
                for b in books_meta:
                    if b.get("defaultStar"):
                        conn.execute(
                            'INSERT INTO "StarBook" ("bookSlug", "sortOrder", "updatedAt") VALUES (?, ?, ?)',
                            (b["slug"], b["sortOrder"], now_ms),
                        )
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
    finally:
        conn.close()


def run_assertions(db_path: Path, media_dir: Path, min_words: int = 6795) -> dict[str, Any]:
    assert fold_french("ŒUF") == fold_french("œuf") == "oeuf", "OE/oe ligature fold failed"
    assert fold_french("l\u02bcécole") == fold_french("l'école") == "l'ecole", "apostrophe fold failed"
    assert fold_french("d'accord") == "d'accord", "d'accord fold failed"
    assert build_alias_folded("d'accord", "短语") == "", "d'accord alias must not strip d'"
    assert build_alias_folded("la gare", "名词 · 阴性") == "gare", "la gare alias failed"
    assert build_alias_folded("l'école", "名词 · 阴性") == "ecole", "l'école alias failed"

    conn = sqlite3.connect(str(db_path))
    try:
        books = conn.execute('SELECT "slug", "name", "groupName", "wordsCount" FROM "Book" ORDER BY "sortOrder"').fetchall()
        assert len(books) == 11, f"Expected 11 books, got {len(books)}"
        for slug, name, grp, cnt in books:
            actual_cnt = conn.execute('SELECT COUNT(*) FROM "BookWord" WHERE "bookSlug" = ?', (slug,)).fetchone()[0]
            assert cnt > 0 and cnt == actual_cnt, f"Book {slug} count mismatch: {cnt} vs {actual_cnt}"

        stars = conn.execute('SELECT "bookSlug" FROM "StarBook" ORDER BY "sortOrder"').fetchall()
        assert len(stars) == 6, f"Expected 6 default StarBook rows, got {len(stars)}"

        words_rows = conn.execute(
            'SELECT "slug", "word", "previewZh", "audioPath", "imagePath", "formsJson", "examplesJson", "isBelgium" FROM "Word"'
        ).fetchall()
        assert len(words_rows) > min_words, f"Expected > {min_words} words, got {len(words_rows)}"

        # Ensure French déjeuner in cefr-a1 is intact and distinct from BE déjeuner.
        fr_dej = conn.execute(
            'SELECT w."slug", w."previewZh", w."isBelgium" FROM "Word" w JOIN "BookWord" bw ON bw."wordSlug"=w."slug" WHERE bw."bookSlug"=\'cefr-a1\' AND w."word"=\'déjeuner\''
        ).fetchall()
        assert len(fr_dej) == 1 and "午" in fr_dej[0][1] and fr_dej[0][2] == 0, f"French déjeuner corrupted: {fr_dej}"
        be_dej = conn.execute(
            'SELECT "slug", "previewZh", "isBelgium" FROM "Word" WHERE "word"=\'déjeuner (BE)\''
        ).fetchall()
        assert len(be_dej) == 1 and "早" in be_dej[0][1] and be_dej[0][2] == 1, f"BE déjeuner missing/corrupted: {be_dej}"

        # Check 100% of non-empty audioPath/formsJson/examplesJson audioUrl and imagePath files exist on disk.
        non_empty_images: list[str] = []
        audio_missing = 0
        image_missing = 0
        for slug, word, zh, ap, ip, forms_j, ex_j, is_be in words_rows:
            if not slug.startswith("be-"):
                assert ap, f"Empty audioPath for core entry {slug}"
            if ap:
                p = media_dir / ap.removeprefix("/media/")
                if not (p.is_file() and p.stat().st_size > 0):
                    audio_missing += 1
            for fobj in json.loads(forms_j):
                fu = fobj.get("audioUrl", "")
                if fu:
                    fp = media_dir / fu.removeprefix("/media/")
                    if not (fp.is_file() and fp.stat().st_size > 0):
                        audio_missing += 1
            for eobj in json.loads(ex_j):
                eu = eobj.get("audioUrl", "")
                if eu:
                    ep = media_dir / eu.removeprefix("/media/")
                    if not (ep.is_file() and ep.stat().st_size > 0):
                        audio_missing += 1
            if ip:
                non_empty_images.append(ip)
                ip_file = media_dir / ip.removeprefix("/media/")
                if not (ip_file.is_file() and ip_file.stat().st_size > 0):
                    image_missing += 1

        assert audio_missing == 0, f"Missing audio files: {audio_missing}"
        assert image_missing == 0, f"Missing image files: {image_missing}"
        assert len(set(non_empty_images)) == len(non_empty_images), "Duplicate/shared imagePath detected"

        return {
            "totalWords": len(words_rows),
            "books": books,
            "starBooks": [s[0] for s in stars],
            "imageCount": len(non_empty_images),
        }
    finally:
        conn.close()


def dir_stats(path: Path) -> tuple[int, float]:
    files = [p for p in path.rglob("*") if p.is_file()]
    total_bytes = sum(p.stat().st_size for p in files)
    return len(files), total_bytes / (1024 * 1024)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build mots-fr dataset")
    parser.add_argument(
        "--notes-path",
        type=Path,
        default=CACHE_DIR / "bonorca-notes.txt",
        help="Path to exported bonorca-notes.txt",
    )
    parser.add_argument(
        "--apkg-path",
        type=Path,
        default=CACHE_DIR / "the-only-french-deck-008.apkg",
        help="Path to bonorca .apkg archive",
    )
    parser.add_argument(
        "--atlas-json",
        type=Path,
        default=CACHE_DIR / "word-atlas.json",
        help="Path to word-atlas metadata JSON (optional if --skip-images)",
    )
    parser.add_argument(
        "--atlas-img-dir",
        type=Path,
        default=None,
        help="Directory containing word-atlas .webp images (defaults to .cache/word-atlas-img if present)",
    )
    parser.add_argument(
        "--skip-images",
        action="store_true",
        help="Skip matching and copying word-atlas illustrations",
    )
    parser.add_argument(
        "--skip-tts",
        action="store_true",
        help="Skip offline macOS 'say' TTS synthesis for custom Belgium entries (uses browser French TTS fallback)",
    )
    args = parser.parse_args()

    notes_path = args.notes_path
    apkg_path = args.apkg_path
    atlas_path = args.atlas_json

    for p in (notes_path, apkg_path, BELGIUM_JSON, MIGRATION_SQL):
        if not p.is_file():
            raise FileNotFoundError(f"Required input missing: {p}")
    if not zipfile.is_zipfile(apkg_path):
        raise RuntimeError(f"APKG is not a valid zip file yet: {apkg_path}")

    print("1/6 Parsing bonorca-notes.txt...", flush=True)
    bonorca_entries, refs_word, refs_ex = parse_bonorca_notes(notes_path)
    print(f"    Parsed {len(bonorca_entries)} bonorca entries ({len(refs_word)} word/form audios, {len(refs_ex)} example audios)", flush=True)

    print("2/6 Extracting referenced audio from .apkg...", flush=True)
    w_cnt, e_cnt, missing_audio = extract_apkg_audio(apkg_path, refs_word, refs_ex)
    print(f"    Extracted {w_cnt} word/form + {e_cnt} example audios (missing={len(missing_audio)})", flush=True)
    if missing_audio:
        raise RuntimeError(f"Missing audio files in .apkg (first 10): {missing_audio[:10]}")

    enable_tts = (not args.skip_tts) and can_use_macos_tts()
    if enable_tts:
        print("3/6 Integrating Belgium curated books + macOS Thomas TTS for custom entries...", flush=True)
    else:
        reason = "--skip-tts specified" if args.skip_tts else "macOS 'say' + 'ffmpeg' unavailable"
        print("3/6 Integrating Belgium curated books (offline TTS skipped)...", flush=True)
        print(
            f"    [info] Skipping offline macOS 'say' TTS ({reason}); custom Belgium entries without prebuilt .mp3 will leave audioPath/audioUrl empty and fall back to browser French Web Speech TTS.",
            flush=True,
        )
    be_books_meta, custom_entries, book_words, missing_matches = integrate_belgium_books(
        BELGIUM_JSON, bonorca_entries, enable_tts=enable_tts
    )
    print(f"    Custom entries built: {len(custom_entries)}; missing non-custom matches: {missing_matches}", flush=True)
    if missing_matches:
        raise RuntimeError(f"Unmatched non-custom Belgium entries: {missing_matches}")

    # Add 5 CEFR books.
    books_meta = list(be_books_meta)
    for b_slug, b_name, b_grp, b_sum, b_sort, level in CEFR_BOOKS:
        books_meta.append(
            {
                "slug": b_slug,
                "name": b_name,
                "groupName": b_grp,
                "summary": b_sum,
                "sortOrder": b_sort,
                "defaultStar": False,
            }
        )
        book_words[b_slug] = [e["slug"] for e in bonorca_entries if e["cefr"] == level]

    all_entries = bonorca_entries + custom_entries

    print("4/6 Matching word-atlas CC BY 4.0 illustrations...", flush=True)
    atlas_img_dir = args.atlas_img_dir if args.atlas_img_dir is not None else DEFAULT_ATLAS_IMG_DIR
    if args.skip_images:
        print("    [info] Skipping word-atlas illustrations (--skip-images).", flush=True)
        assigned = []
    elif args.atlas_img_dir is not None and not atlas_img_dir.is_dir():
        raise FileNotFoundError(f"Word-atlas image directory not found: {atlas_img_dir}")
    elif not atlas_path.is_file() or not atlas_img_dir.is_dir():
        print("    [info] Optional word-atlas files not found in .cache; building without illustrations.", flush=True)
        assigned = []
    else:
        assigned = match_word_atlas(all_entries, atlas_path)
        print(f"    Matched {len(assigned)} unique illustrations", flush=True)
        if assigned:
            wanted = {aid for _, aid, _ in assigned}
            extracted = copy_local_atlas_images(wanted, atlas_img_dir, IMG_DIR)
            missing_imgs = wanted - extracted
            if missing_imgs:
                print(f"    Warning: {len(missing_imgs)} atlas images absent locally, clearing imagePath", flush=True)
                for ent in all_entries:
                    if ent["imagePath"]:
                        aid = Path(ent["imagePath"]).stem
                        if aid in missing_imgs:
                            ent["imagePath"] = ""
                assigned = [a for a in assigned if a[1] in extracted]
            print(f"    Copied {len(extracted)} .webp illustrations to {IMG_DIR}", flush=True)

    print("5/6 Writing .build/mots.db...", flush=True)
    write_database(DB_PATH, MIGRATION_SQL, books_meta, all_entries, book_words)

    print("6/6 Running built-in assertions...", flush=True)
    stats = run_assertions(DB_PATH, MEDIA_DIR)
    wa_cnt, wa_mb = dir_stats(WORD_AUDIO_DIR)
    ex_cnt, ex_mb = dir_stats(EX_AUDIO_DIR)
    im_cnt, im_mb = dir_stats(IMG_DIR)
    db_mb = DB_PATH.stat().st_size / (1024 * 1024)

    reason_counts = Counter(r.split(":", 1)[0] for _, _, r in assigned)
    entry_by_slug = {e["slug"]: e for e in all_entries}
    samples = [
        {
            "slug": ws,
            "word": entry_by_slug[ws]["word"],
            "pos": entry_by_slug[ws]["posLabel"],
            "zh": entry_by_slug[ws]["previewZh"],
            "image": f"{aid}.webp",
            "reason": r,
        }
        for ws, aid, r in assigned[:20]
    ]

    summary = {
        "totalWords": stats["totalWords"],
        "bonorcaWords": len(bonorca_entries),
        "customWords": len(custom_entries),
        "books": [{"slug": s, "name": n, "group": g, "count": c} for s, n, g, c in stats["books"]],
        "starBooks": stats["starBooks"],
        "dbSizeMB": round(db_mb, 2),
        "formsNonEmptyCount": sum(1 for e in all_entries if e["forms"]),
        "wordAudioFiles": wa_cnt,
        "wordAudioMB": round(wa_mb, 2),
        "exAudioFiles": ex_cnt,
        "exAudioMB": round(ex_mb, 2),
        "imageFiles": im_cnt,
        "imageMB": round(im_mb, 2),
        "imageMatchCount": stats["imageCount"],
        "imageMatchReasons": dict(reason_counts),
        "imageSamples": samples,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print("ALL_ASSERTIONS_PASSED")


if __name__ == "__main__":
    main()
