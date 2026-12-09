// The courses this app is for: one level per subject and only the papers that course sits.
// Change these when what you teach changes.
import type { SubjectId } from "./detect";

export interface Course {
  /** "SL" or "HL", or null to show both levels. */
  level: "SL" | "HL" | null;
  papers: number[];
  /** Official exam length in minutes per paper (reading time not included), when known. */
  examMinutes: Partial<Record<number, number>>;
  /** Official total marks per paper, when known. */
  examMarks?: Partial<Record<number, number>>;
}

export const COURSES: Record<SubjectId, Course> = {
  business: { level: "HL", papers: [1, 2, 3], examMinutes: { 1: 90, 2: 105, 3: 75 }, examMarks: { 1: 30, 2: 50, 3: 25 } },
  "math-ai": { level: "SL", papers: [1, 2], examMinutes: { 1: 90, 2: 90 }, examMarks: { 1: 80, 2: 80 } },
  psychology: { level: "HL", papers: [1, 2, 3], examMinutes: {} },
  sehs: { level: "SL", papers: [1, 2], examMinutes: {} },
  "spanish-b": { level: "SL", papers: [1, 2], examMinutes: {} },
  "english-a-ll": { level: "HL", papers: [1, 2], examMinutes: {} },
};

/** True when a paper belongs to the course (unknown level counts as a match; "HL/SL" papers match both). */
export function inCourse(p: { subject: string | null; level: string | null; paper_number: number | null }): boolean {
  const c = p.subject ? COURSES[p.subject as SubjectId] : undefined;
  if (!c) return true;
  if (c.level && p.level && !p.level.includes(c.level)) return false;
  if (p.paper_number != null && !c.papers.includes(p.paper_number)) return false;
  return true;
}

/** English Paper 2 has no markscheme of its own, so a missing one is normal there. */
export function expectsMarkscheme(p: { subject: string | null; paper_number: number | null }): boolean {
  return !(p.subject === "english-a-ll" && p.paper_number === 2);
}

/** Splits one subject's files into its papers ("Paper 1A", "Paper 1B", "Paper 2"), in order; unknown paper last. */
export function groupByPaper<T extends { paper_number: number | null; paper_part?: string | null }>(files: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const f of files) {
    const k = f.paper_number ? `Paper ${f.paper_number}${f.paper_part ?? ""}` : "Paper ?";
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const rank = (k: string) => (k === "Paper ?" ? "Paper ~" : k);
  return [...groups.entries()].sort((a, b) => (rank(a[0]) < rank(b[0]) ? -1 : 1));
}

export const courseLabel = (subject: string): string => {
  const c = COURSES[subject as SubjectId];
  return c?.level ?? "";
};
