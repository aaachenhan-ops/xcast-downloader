export interface TranscriptCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptMeta {
  title?: string;
  uploader?: string;
  url?: string;
  language?: string;
}

function parseTimestampToSeconds(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return m * 60 + s;
  }
  return Number(cleaned) || 0;
}

function formatSecClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatSrtTime(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (full, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    if (named) {
      const mapped = NAMED_HTML_ENTITIES[named.toLowerCase()];
      if (mapped !== undefined) return mapped;
    }
    return full;
  });
}

function cleanCueLine(raw: string): string {
  // Strip only known WebVTT/SRT/ASS formatting tags so prose angle brackets
  // such as "x < 5 and y > 3" or "Array<string>" remain intact.
  const stripped = raw
    .replace(/<\d{1,}:\d{2}(?::\d{2})?[.,]\d{1,3}>/g, '')
    .replace(/<\/?(?:c|v|i|b|u|s|ruby|rt|lang|font|span|br)(?:[.\s/][^>]*)?>/gi, '')
    .replace(/\{\\[^}]+\}/g, '');
  return decodeHtmlEntities(stripped).replace(/\s+/g, ' ').trim();
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

function isWordBoundaryExtend(prevText: string, nextText: string): boolean {
  if (!nextText.startsWith(prevText)) return false;
  if (nextText.length === prevText.length) return true;
  const lastPrev = prevText[prevText.length - 1];
  const nextChar = nextText[prevText.length];
  // Prevent merging unrelated words like "Hi" -> "History is amazing" or "No" -> "Nothing happened"
  if (/[A-Za-z0-9]/.test(lastPrev) && /[A-Za-z0-9]/.test(nextChar)) {
    return false;
  }
  if (CJK_CHAR_RE.test(lastPrev) && CJK_CHAR_RE.test(nextChar) && prevText.length < 2) {
    return false;
  }
  return true;
}

interface InternalCue extends TranscriptCue {
  lines: string[];
}

/**
 * Parse WebVTT (.vtt) or SubRip (.srt) subtitle content into clean deduplicated cues.
 * Handles rolling YouTube auto-captions (English & CJK) cleanly by eliminating line-level,
 * word-level, and CJK character-level overlap without corrupting normal text.
 */
export function parseSubtitleToCues(rawContent: string): TranscriptCue[] {
  const normalized = rawContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n[ \t]*\n+/);
  const rawCues: InternalCue[] = [];

  const timeLineRe =
    /^(\d{1,}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const first = lines[0];
    const isHeaderOrComment =
      first === 'WEBVTT' ||
      /^WEBVTT[\s\t]/.test(first) ||
      first === 'NOTE' ||
      /^NOTE[\s\t]/.test(first) ||
      first === 'STYLE' ||
      /^STYLE[\s\t]/.test(first) ||
      first === 'REGION' ||
      /^REGION[\s\t]/.test(first) ||
      first.startsWith('Kind:') ||
      first.startsWith('Language:');

    const timeIdx = lines.findIndex((l) => timeLineRe.test(l));
    if (isHeaderOrComment && timeIdx === -1) {
      continue;
    }
    if (
      first === 'WEBVTT' ||
      /^WEBVTT[\s\t]/.test(first) ||
      first === 'NOTE' ||
      /^NOTE[\s\t]/.test(first) ||
      first === 'STYLE' ||
      /^STYLE[\s\t]/.test(first) ||
      first === 'REGION' ||
      /^REGION[\s\t]/.test(first)
    ) {
      continue;
    }
    if (timeIdx === -1) continue;
    const match = lines[timeIdx].match(timeLineRe);
    if (!match) continue;

    const startSec = parseTimestampToSeconds(match[1]);
    const endSec = Math.max(startSec, parseTimestampToSeconds(match[2]));
    const textLines = lines
      .slice(timeIdx + 1)
      .map(cleanCueLine)
      .filter(Boolean);

    if (textLines.length === 0) continue;
    const combinedText = textLines.join(' ').trim();
    if (!combinedText) continue;

    rawCues.push({ startSec, endSec, text: combinedText, lines: textLines });
  }

  // Deduplicate rolling auto-caption overlap (English & CJK YouTube VTT auto-subs)
  const deduped: InternalCue[] = [];
  for (const cue of rawCues) {
    const prev = deduped[deduped.length - 1];
    if (!prev) {
      deduped.push({ startSec: cue.startSec, endSec: cue.endSec, text: cue.text, lines: [...cue.lines] });
      continue;
    }
    if (cue.text === prev.text) {
      prev.endSec = Math.max(prev.endSec, cue.endSec);
      continue;
    }

    const gap = cue.startSec - prev.endSec;

    // 1. Line-level rolling window dedup (exact match between tail lines of prev and head lines of cur)
    let lineOverlap = 0;
    const maxLineCheck = Math.min(prev.lines.length, cue.lines.length);
    for (let k = maxLineCheck; k >= 1; k -= 1) {
      let allMatch = true;
      for (let j = 0; j < k; j += 1) {
        if (prev.lines[prev.lines.length - k + j] !== cue.lines[j]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        lineOverlap = k;
        break;
      }
    }

    if (lineOverlap > 0) {
      // Progressive multi-line reveal: new cue contains all of prev.lines plus additional line(s)
      if (lineOverlap === prev.lines.length && cue.lines.length > prev.lines.length && gap <= 2.5) {
        prev.lines = [...cue.lines];
        prev.text = cue.lines.join(' ').trim();
        prev.endSec = Math.max(prev.endSec, cue.endSec);
        continue;
      }
      const remainderLines = cue.lines.slice(lineOverlap);
      if (remainderLines.length === 0) {
        // Short transition cue repeating tail line(s) of prev
        prev.endSec = Math.max(prev.endSec, cue.endSec);
        continue;
      }
      deduped.push({
        startSec: cue.startSec,
        endSec: cue.endSec,
        text: remainderLines.join(' ').trim(),
        lines: remainderLines,
      });
      continue;
    }

    // 2. Single-line progressive reveal with strict word/CJK boundary check
    if (gap <= 2.5 && isWordBoundaryExtend(prev.text, cue.text)) {
      prev.text = cue.text;
      prev.lines = [...cue.lines];
      prev.endSec = Math.max(prev.endSec, cue.endSec);
      continue;
    }

    // 3. Word-level rolling suffix-prefix overlap (handles single-line cues & 2+ word overlaps)
    const prevWords = prev.text.split(' ');
    const curWords = cue.text.split(' ');
    let overlapWords = 0;
    const maxWordCheck = Math.min(prevWords.length, curWords.length, 16);
    for (let k = maxWordCheck; k >= 2; k -= 1) {
      const tail = prevWords.slice(-k).join(' ');
      const head = curWords.slice(0, k).join(' ');
      if (tail === head && (k >= 3 || tail.length >= 6)) {
        overlapWords = k;
        break;
      }
    }
    if (overlapWords > 0) {
      const remainder = curWords.slice(overlapWords).join(' ').trim();
      if (!remainder) {
        prev.endSec = Math.max(prev.endSec, cue.endSec);
        continue;
      }
      deduped.push({
        startSec: cue.startSec,
        endSec: cue.endSec,
        text: remainder,
        lines: [remainder],
      });
      continue;
    }

    // 4. CJK character-level rolling suffix-prefix overlap (for spaceless single-line CJK captions)
    if (CJK_CHAR_RE.test(prev.text) && CJK_CHAR_RE.test(cue.text)) {
      const maxCharCheck = Math.min(prev.text.length, cue.text.length, 60);
      let overlapChars = 0;
      for (let len = maxCharCheck; len >= 4; len -= 1) {
        if (prev.text.endsWith(cue.text.slice(0, len))) {
          overlapChars = len;
          break;
        }
      }
      if (overlapChars > 0) {
        const remainder = cue.text.slice(overlapChars).trim();
        if (!remainder) {
          prev.endSec = Math.max(prev.endSec, cue.endSec);
          continue;
        }
        deduped.push({
          startSec: cue.startSec,
          endSec: cue.endSec,
          text: remainder,
          lines: [remainder],
        });
        continue;
      }
    }

    deduped.push({ startSec: cue.startSec, endSec: cue.endSec, text: cue.text, lines: [...cue.lines] });
  }

  return deduped.map(({ startSec, endSec, text }) => ({ startSec, endSec, text }));
}

export function formatTranscriptPlainText(cues: TranscriptCue[]): string {
  if (cues.length === 0) return '';
  const paragraphs: string[] = [];
  let bucket: string[] = [];
  let bucketStart = cues[0].startSec;

  for (const cue of cues) {
    if (bucket.length > 0 && (cue.startSec - bucketStart >= 45 || bucket.join(' ').length >= 260)) {
      paragraphs.push(bucket.join(' '));
      bucket = [];
      bucketStart = cue.startSec;
    }
    bucket.push(cue.text);
  }
  if (bucket.length > 0) {
    paragraphs.push(bucket.join(' '));
  }
  return paragraphs.join('\n\n');
}

export function formatTranscriptMarkdown(cues: TranscriptCue[], meta: TranscriptMeta = {}): string {
  const headerParts: string[] = [`# ${meta.title?.trim() || 'Video Transcript'}`];
  const metaLines: string[] = [];
  if (meta.uploader) metaLines.push(`- **Author**: ${meta.uploader}`);
  if (meta.url) metaLines.push(`- **Source**: ${meta.url}`);
  if (meta.language) metaLines.push(`- **Language**: ${meta.language}`);
  if (metaLines.length > 0) {
    headerParts.push(metaLines.join('\n'));
  }
  headerParts.push('## Transcript');

  if (cues.length === 0) {
    return headerParts.join('\n\n');
  }

  const sections: string[] = [];
  let bucket: string[] = [];
  let bucketStart = cues[0].startSec;

  for (const cue of cues) {
    if (bucket.length > 0 && (cue.startSec - bucketStart >= 35 || bucket.join(' ').length >= 220)) {
      sections.push(`**[${formatSecClock(bucketStart)}]** ${bucket.join(' ')}`);
      bucket = [];
      bucketStart = cue.startSec;
    }
    bucket.push(cue.text);
  }
  if (bucket.length > 0) {
    sections.push(`**[${formatSecClock(bucketStart)}]** ${bucket.join(' ')}`);
  }

  return [...headerParts, ...sections].join('\n\n');
}

export function formatTranscriptSrt(cues: TranscriptCue[]): string {
  return cues
    .map((cue, idx) => `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}`)
    .join('\n\n');
}
