// Finds where each exam starts in a PDF that holds several (e.g. "All Paper 2s 2023-2026.pdf"). Pure, no DOM.
import { detectPaperCode, isLicencePage, normalise } from "./detect";

export interface BundlePart {
  start: number; // 1-based, inclusive
  end: number;
  /** IB's number on the cover, e.g. "8823-2015" or "8823-2015M" for a markscheme; "" when none is printed. */
  ref: string;
}

// "Instructions to candidates" until 2025, "Instructions to students" from 2026.
const COVER = /\b(instructions (?:to|for) (?:candidates|students)|instrucciones para los (?:alumnos|estudiantes))\b/;
const MS_TITLE = /\b(markscheme|mark scheme|marking notes|esquema de calificacion|notas para la correccion)\b/;
// A text or source booklet belongs to the question paper before it, although it has a cover of its own.
const BOOKLET = /\b(text booklet|source booklet|resource booklet|cuadernillo de textos)\b/;
const SESSION_NUMBER = /\b((?:22|88)\d{2})\s*[–—-]\s*(\d{4}(?:\s*\/\s*\d{4})*)\s*(M)?\b/;
const DATE = /\b(may|november|mayo|noviembre)(?: de)? (20\d{2})\b/;

/** What identifies the exam a cover page belongs to, or null when the page is not a cover. */
export function coverId(page: string): { id: string; ref: string } | null {
  const t = normalise(page);
  if (isLicencePage(page) || BOOKLET.test(t)) return null;
  const date = t.match(DATE);
  const isCover = COVER.test(t) || (MS_TITLE.test(t.slice(0, 400)) && date !== null);
  if (!isCover) return null;
  const n = page.match(SESSION_NUMBER);
  if (n) {
    const ref = `${n[1]}-${n[2].replace(/\s/g, "")}${n[3] ?? ""}`;
    return { id: ref, ref };
  }
  const code = page.match(/\b[MN]\d{2}(?:\s*\/\s*[A-Z0-9]+){3,7}/);
  if (code && detectPaperCode(code[0])) return { id: code[0].replace(/\s/g, ""), ref: "" };
  // No number (older or scanned files): the title itself, e.g. "may 2022 paper 1 markscheme".
  const paper = t.match(/\b(?:paper|prueba) ([1-3] ?[ab]?)\b/);
  return date && paper ? { id: `${date[1]} ${date[2]} ${paper[1]} ${MS_TITLE.test(t) ? "ms" : ""}`, ref: "" } : null;
}

/** The exams inside a PDF, in order. One part (or none) means it is a normal single paper. */
export function findBundle(pages: string[]): BundlePart[] {
  const starts: { page: number; id: string; ref: string }[] = [];
  pages.forEach((text, i) => {
    const c = coverId(text);
    if (!c || starts[starts.length - 1]?.id === c.id) return;
    // IB's licence page comes before the cover and belongs to that paper.
    const page = i > 0 && isLicencePage(pages[i - 1]) ? i : i + 1;
    starts.push({ page, ...c });
  });
  return starts.map((s, i) => ({ start: i === 0 ? 1 : s.page, end: starts[i + 1] ? starts[i + 1].page - 1 : pages.length, ref: s.ref }));
}
