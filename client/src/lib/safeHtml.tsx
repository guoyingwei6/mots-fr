import type { ReactNode } from "react";
import { extractFrenchLookupTerm } from "./french";

const FRENCH_WORD_RE =
  /[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+)*/g;
const HTML_TOKEN_RE = /(<\/?b\s*>|<[^>]+>)/gi;

type ParsedToken =
  | { kind: "text"; value: string }
  | { kind: "word"; raw: string; term: string };

interface ParsedSegment {
  bold: boolean;
  tokens: ParsedToken[];
}

const PARSE_CACHE_MAX = 256;
const parseCache = new Map<string, ParsedSegment[]>();

function tokenizeFrenchText(text: string): ParsedToken[] {
  if (!text) return [];
  const out: ParsedToken[] = [];
  let lastIndex = 0;
  FRENCH_WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FRENCH_WORD_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    if (start > lastIndex) {
      out.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    const term = extractFrenchLookupTerm(raw);
    if (term.length >= 2) {
      out.push({ kind: "word", raw, term });
    } else {
      out.push({ kind: "text", value: raw });
    }
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    out.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return out;
}

function parseSafeBoldHtml(html: string): ParsedSegment[] {
  const cached = parseCache.get(html);
  if (cached) return cached;

  const parts = html.split(HTML_TOKEN_RE);
  const segments: ParsedSegment[] = [];
  let inBold = false;
  let boldBuffer: string[] = [];

  const flushBold = () => {
    if (boldBuffer.length > 0) {
      segments.push({
        bold: true,
        tokens: tokenizeFrenchText(boldBuffer.join("")),
      });
      boldBuffer = [];
    }
  };

  for (const part of parts) {
    if (!part) continue;
    const lower = part.toLowerCase();
    if (/^<b\s*>$/.test(lower)) {
      if (inBold) {
        flushBold();
      }
      inBold = true;
      continue;
    }
    if (/^<\/b\s*>$/.test(lower)) {
      flushBold();
      inBold = false;
      continue;
    }
    if (/^<[^>]+>$/.test(part)) {
      continue;
    }
    if (inBold) {
      boldBuffer.push(part);
    } else {
      segments.push({ bold: false, tokens: tokenizeFrenchText(part) });
    }
  }

  flushBold();

  if (parseCache.size >= PARSE_CACHE_MAX) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(html, segments);
  return segments;
}

function renderTokens(
  tokens: ParsedToken[],
  keyPrefix: string,
  onLookupWord?: (term: string) => void
): ReactNode[] {
  if (!onLookupWord) {
    let plain = "";
    for (const tok of tokens) {
      plain += tok.kind === "text" ? tok.value : tok.raw;
    }
    return plain ? [plain] : [];
  }
  const out: ReactNode[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === "text") {
      out.push(tok.value);
    } else {
      out.push(
        <span
          key={`${keyPrefix}-w-${i}`}
          role="button"
          tabIndex={0}
          className="mots-link-word"
          onClick={(e) => {
            e.stopPropagation();
            onLookupWord(tok.term);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onLookupWord(tok.term);
            }
          }}
        >
          {tok.raw}
        </span>
      );
    }
  }
  return out;
}

/**
 * Safely renders example sentence HTML where only <b>...</b> tags are converted
 * to React <strong> elements and all other HTML tags are stripped as plain text.
 * Optionally wraps French word tokens for one-click global lookup.
 */
export function renderSafeBoldHtml(
  html: string,
  highlightClass = "ex-highlight",
  onLookupWord?: (term: string) => void
): ReactNode[] {
  if (!html) return [];
  const segments = parseSafeBoldHtml(html);
  const nodes: ReactNode[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.bold) {
      nodes.push(
        <strong key={`b-${i}`} className={highlightClass}>
          {renderTokens(seg.tokens, `b-${i}`, onLookupWord)}
        </strong>
      );
    } else {
      nodes.push(...renderTokens(seg.tokens, `t-${i}`, onLookupWord));
    }
  }
  return nodes;
}
