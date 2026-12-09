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

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function cleanCueLine(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, '')
      .replace(/<\/?[^>]+>/g, '')
      .replace(/\{\\[^}]+\}/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Parse WebVTT (.vtt) or SubRip (.srt) subtitle content into clean deduplicated cues.
 * Handles rolling YouTube auto-captions cleanly by eliminating repeated prefix/line overlap.
 */
export function parseSubtitleToCues(rawContent: string): TranscriptCue[] {
  const normalized = rawContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const rawCues: TranscriptCue[] = [];

  const timeLineRe =
    /^(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (
      lines[0].startsWith('WEBVTT') ||
      lines[0].startsWith('NOTE') ||
      lines[0].startsWith('STYLE') ||
      lines[0].startsWith('Kind:') ||
      lines[0].startsWith('Language:')
    ) {
      continue;
    }

    const timeIdx = lines.findIndex((l) => timeLineRe.test(l));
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

    rawCues.push({ startSec, endSec, text: combinedText });
  }

  // Deduplicate rolling auto-caption overlap (very common on YouTube VTT auto-subs)
  const deduped: TranscriptCue[] = [];
  for (const cue of rawCues) {
    const prev = deduped[deduped.length - 1];
    if (!prev) {
      deduped.push({ ...cue });
      continue;
    }
    if (cue.text === prev.text) {
      prev.endSec = Math.max(prev.endSec, cue.endSec);
      continue;
    }
    // If the new cue starts with the exact previous cue text (progressive reveal), extend previous
    if (cue.text.startsWith(prev.text) && cue.startSec - prev.endSec <= 2.5) {
      prev.text = cue.text;
      prev.endSec = Math.max(prev.endSec, cue.endSec);
      continue;
    }
    // If previous cue ends with the start of the new cue (two-line rolling window), trim duplicate prefix
    const prevLines = prev.text.split(' ');
    const curLines = cue.text.split(' ');
    let overlapWords = 0;
    const maxCheck = Math.min(prevLines.length, curLines.length, 16);
    for (let k = maxCheck; k >= 3; k -= 1) {
      const tail = prevLines.slice(-k).join(' ');
      const head = curLines.slice(0, k).join(' ');
      if (tail === head) {
        overlapWords = k;
        break;
      }
    }
    if (overlapWords > 0) {
      const remainder = curLines.slice(overlapWords).join(' ').trim();
      if (!remainder) {
        prev.endSec = Math.max(prev.endSec, cue.endSec);
        continue;
      }
      deduped.push({ startSec: cue.startSec, endSec: cue.endSec, text: remainder });
      continue;
    }

    deduped.push({ ...cue });
  }

  return deduped;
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
  const headerLines: string[] = [];
  headerLines.push(`# ${meta.title?.trim() || 'Video Transcript'}`);
  headerLines.push('');
  if (meta.uploader) headerLines.push(`- **Author**: ${meta.uploader}`);
  if (meta.url) headerLines.push(`- **Source**: ${meta.url}`);
  if (meta.language) headerLines.push(`- **Language**: ${meta.language}`);
  headerLines.push('');
  headerLines.push('## Transcript');
  headerLines.push('');

  if (cues.length === 0) {
    return headerLines.join('\n');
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

  return [...headerLines, ...sections].join('\n\n');
}

export function formatTranscriptSrt(cues: TranscriptCue[]): string {
  return cues
    .map((cue, idx) => `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}`)
    .join('\n\n');
}
