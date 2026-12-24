import { parseAttachments } from '../attachments';
import { parseTags } from '../notes/links';
import type { Note } from '../notes/types';
import type { SearchHit } from './types';

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase();
}

interface FoldedMap {
  folded: string;
  /** Índice inicial no texto original para cada caractere em `folded`. */
  origStart: number[];
  /** Índice final (exclusivo) no texto original para cada caractere em `folded`. */
  origEnd: number[];
}

function foldWithMap(text: string): FoldedMap {
  let folded = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const chLen = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + chLen);
    const norm = fold(ch);
    for (let k = 0; k < norm.length; k++) {
      folded += norm[k];
      origStart.push(i);
      origEnd.push(i + chLen);
    }
    i += chLen;
  }

  return { folded, origStart, origEnd };
}

interface ParsedQuery {
  terms: string[];
  tags: string[];
  folders: string[];
  attachments: string[];
}

function parseQuery(query: string): ParsedQuery {
  const result: ParsedQuery = { terms: [], tags: [], folders: [], attachments: [] };
  const tokenRe = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(query)) !== null) {
    if (match[1] !== undefined) {
      const phrase = fold(match[1].trim());
      if (phrase) result.terms.push(phrase);
      continue;
    }
    const raw = match[2];
    const lower = fold(raw);
    if (lower.startsWith('tag:')) {
      const val = lower.slice(4).replace(/^#/, '').trim();
      if (val) result.tags.push(val);
    } else if (lower.startsWith('pasta:')) {
      const val = lower.slice(6).trim();
      if (val) result.folders.push(val);
    } else if (lower.startsWith('anexo:')) {
      const val = lower.slice(6).trim();
      if (val) result.attachments.push(val);
    } else if (lower) {
      result.terms.push(lower);
    }
  }

  return result;
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  if (ranges.length <= 1) return ranges;
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = ranges[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function buildSnippet(body: string, terms: string[]): { snippet: string; ranges: [number, number][] } {
  const compact = body.replace(/\s+/g, ' ').trim();
  if (!compact) return { snippet: '', ranges: [] };

  const maxLen = 140;
  if (terms.length === 0) {
    const snippet = compact.length > maxLen ? `${compact.slice(0, maxLen).trimEnd()}…` : compact;
    return { snippet, ranges: [] };
  }

  const mapped = foldWithMap(compact);
  let firstOrig = -1;

  for (let i = 0; i < terms.length; i++) {
    const idx = mapped.folded.indexOf(terms[i]);
    if (idx !== -1) {
      const orig = mapped.origStart[idx];
      if (firstOrig === -1 || orig < firstOrig) firstOrig = orig;
    }
  }

  let start = 0;
  let end = compact.length;
  if (compact.length > maxLen) {
    const anchor = firstOrig === -1 ? 0 : firstOrig;
    start = Math.max(0, anchor - 45);
    end = Math.min(compact.length, start + maxLen);
    if (end - start < maxLen && start > 0) {
      start = Math.max(0, end - maxLen);
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < compact.length ? '…' : '';
  const slice = compact.slice(start, end);
  const snippet = `${prefix}${slice}${suffix}`;

  const sliceMap = foldWithMap(slice);
  const ranges: [number, number][] = [];
  const offset = prefix.length;

  for (let t = 0; t < terms.length; t++) {
    const term = terms[t];
    let pos = 0;
    while ((pos = sliceMap.folded.indexOf(term, pos)) !== -1) {
      const rStart = sliceMap.origStart[pos] + offset;
      const rEnd = sliceMap.origEnd[pos + term.length - 1] + offset;
      ranges.push([rStart, rEnd]);
      pos += Math.max(1, term.length);
    }
  }

  return { snippet, ranges: mergeRanges(ranges) };
}

export function searchNotes(notes: Note[], query: string): SearchHit[] {
  const active = notes.filter((n) => !n.deletedAt);
  const trimmed = query.trim();

  if (!trimmed) {
    return active
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
      .map((note) => {
        const { snippet, ranges } = buildSnippet(note.body, []);
        return { note, snippet, ranges };
      });
  }

  const parsed = parseQuery(trimmed);
  const hits: { hit: SearchHit; score: number }[] = [];

  for (let i = 0; i < active.length; i++) {
    const note = active[i];
    const titleFold = fold(note.title);
    const bodyFold = fold(note.body);
    const folderFold = fold(note.folder);
    const tagsFold = parseTags(note.body).map((t) => fold(t.replace(/^#/, '')));
    const attachmentsFold = parseAttachments(note.body).map((a) => fold(a.name));

    let ok = true;
    let score = 0;

    // Filtros tag:
    for (const tag of parsed.tags) {
      if (!tagsFold.some((t) => t === tag || t.startsWith(`${tag}/`))) {
        ok = false;
        break;
      }
      score += 5;
    }
    if (!ok) continue;

    // Filtros pasta:
    for (const folder of parsed.folders) {
      if (!folderFold.includes(folder)) {
        ok = false;
        break;
      }
      score += 5;
    }
    if (!ok) continue;

    // Filtros anexo:
    for (const attachment of parsed.attachments) {
      if (!attachmentsFold.some((name) => name.includes(attachment))) {
        ok = false;
        break;
      }
      score += 5;
    }
    if (!ok) continue;

    // Termos livres e frases exatas: todos precisam casar.
    for (const term of parsed.terms) {
      const inTitle = titleFold.includes(term);
      const inBody = bodyFold.includes(term);
      const inFolder = folderFold.includes(term);
      const inTag = tagsFold.some((t) => t.includes(term));
      const inAttach = attachmentsFold.some((a) => a.includes(term));

      if (!inTitle && !inBody && !inFolder && !inTag && !inAttach) {
        ok = false;
        break;
      }

      if (inTitle) score += titleFold === term ? 24 : 12;
      if (inBody) score += 2;
      if (inFolder || inTag || inAttach) score += 4;
    }
    if (!ok) continue;

    const { snippet, ranges } = buildSnippet(note.body, parsed.terms);
    hits.push({ hit: { note, snippet, ranges }, score });
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      b.hit.note.updatedAt - a.hit.note.updatedAt ||
      a.hit.note.id.localeCompare(b.hit.note.id),
  );
  return hits.map((item) => item.hit);
}
