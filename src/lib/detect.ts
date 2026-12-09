// Detects paper details from a file name and (optionally) the first page's text. Pure, no DOM.

export type SubjectId = "business" | "math-ai" | "psychology" | "sehs" | "spanish-b" | "english-a-ll";

export const SUBJECTS: { id: SubjectId; name: string; nameEs: string }[] = [
  { id: "business", name: "Business Management", nameEs: "Gestión Empresarial" },
  { id: "math-ai", name: "Mathematics: Applications & Interpretation", nameEs: "Matemáticas: Aplicaciones e Interpretación" },
  { id: "psychology", name: "Psychology", nameEs: "Psicología" },
  { id: "sehs", name: "Sports, Exercise & Health Science", nameEs: "Ciencias del Deporte, el Ejercicio y la Salud" },
  { id: "spanish-b", name: "Spanish B", nameEs: "Español B" },
  { id: "english-a-ll", name: "English A: Language and Literature", nameEs: "Inglés A: Lengua y Literatura" },
];

export type Level = "HL" | "SL" | "HL/SL";
/** "Specimen" = the IB specimen papers of a new syllabus; their year is the first exam year. */
export type Session = "May" | "November" | "Specimen";
export type Timezone = "TZ0" | "TZ1" | "TZ2" | "TZ3";
export type Kind = "paper" | "markscheme" | "prerelease";
export type PaperPart = "A" | "B";

export interface Detected {
  subject: SubjectId | null;
  level: Level | null;
  year: number | null;
  session: Session | null;
  timezone: Timezone | null;
  paperNumber: number | null;
  /** "A"/"B" for split papers such as SEHS Paper 1A and 1B; null otherwise. */
  paperPart: PaperPart | null;
  kind: Kind;
  /** True when the kind came from the PDF's own pages (not just the file name). */
  kindFromPdf?: boolean;
}

/** Lowercase, strip accents, turn separators into single spaces. */
export function normalise(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[_\-.,()[\]/\\+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SUBJECT_PATTERNS: [SubjectId, RegExp][] = [
  ["spanish-b", /\b(spanish|espanol|lengua) b\b|\bspanish ab initio\b/],
  ["english-a-ll", /\benglish a\b.*\b(lang(uage)?|ll)\b|\blanguage (and|&) literature\b|\blang (and|&)? ?lit\b|\blengua y literatura\b/],
  ["business", /\bbusiness( management)?\b|\bbm\b|\bgestion empresarial\b/],
  ["math-ai", /\bmath(s|ematics)?\b.*\b(applications|app|ai|aplicaciones)\b|\bmaths? ai\b|\bmatematicas\b.*\baplicaciones\b/],
  ["psychology", /\bpsycholog(y|ie)\b|\bpsicologia\b/],
  ["sehs", /\bsehs\b|\bsports?\b.*\bexercise\b|\bciencias del deporte\b/],
];

function detectSubject(s: string): SubjectId | null {
  for (const [id, re] of SUBJECT_PATTERNS) if (re.test(s)) return id;
  return null;
}

function detectLevel(s: string): Level | null {
  // "HLSL" / "SLHL" is how shared markschemes are often named.
  if (/\b(hlsl|slhl|nsnm|nmns|higher and standard levels?|niveles superior y medio)\b/.test(s)) return "HL/SL";
  const hl = /\b(hl|higher level|ns|nivel superior)\b/.test(s);
  const sl = /\b(sl|standard level|nm|nivel medio)\b/.test(s);
  if (hl && sl) return "HL/SL";
  if (hl) return "HL";
  if (sl) return "SL";
  return null;
}

function detectSessionYear(s: string, strict = false): { session: Session | null; year: number | null } {
  if (strict) {
    // Specimen papers: "Specimen paper", year from "for first examinations in 2026" when printed.
    if (/\bspecimen (paper|papers|question paper|markscheme)\b/.test(s)) {
      const y = s.match(/\bfirst (?:examinations|assessment) (?:in )?((?:19|20)\d{2})\b/);
      return { session: "Specimen", year: y ? Number(y[1]) : null };
    }
    // Page text: only trust "May 2023" / "November 2022" / "mayo de 2023" (the word "may" is common English).
    const m = s.match(/\b(may|mayo|november|noviembre)(?: de)? ((?:19|20)\d{2})\b/);
    if (!m) return { session: null, year: null };
    return { session: m[1].startsWith("may") ? "May" : "November", year: Number(m[2]) };
  }
  let session: Session | null = null;
  let year: number | null = null;
  // Short codes like M23 / N22 (common IB style)
  const code = s.match(/\b([mn])(\d{2})\b/);
  if (code) {
    session = code[1] === "m" ? "May" : "November";
    year = 2000 + Number(code[2]);
  }
  const full = s.match(/\b(19|20)(\d{2})\b/);
  if (full) year = Number(full[1] + full[2]);
  if (/\b(specimens?|especimen)\b/.test(s)) session = "Specimen";
  else if (/\b(may|mayo)\b/.test(s)) session = "May";
  else if (/\b(november|nov|noviembre)\b/.test(s)) session = "November";
  return { session, year };
}

function detectTimezone(s: string): Timezone | null {
  const m = s.match(/\btz ?([0-3])\b|\btime ?zone ([0-3])\b|\bzona horaria ([0-3])\b/);
  if (!m) return null;
  return `TZ${m[1] ?? m[2] ?? m[3]}` as Timezone;
}

// "paper 1", "paper 1a", "paper 1 b", "p2", "prueba 1a" (text is already lowercased by normalise).
function matchPaper(s: string, strict: boolean): RegExpMatchArray | null {
  return strict ? s.match(/\b(?:paper|prueba) ([1-3]) ?([ab])?\b/) : s.match(/\b(?:paper|prueba|p) ?([1-3]) ?([ab])?\b/);
}
function detectPaperNumber(s: string, strict = false): number | null {
  const m = matchPaper(s, strict);
  return m ? Number(m[1]) : null;
}
function detectPaperPart(s: string, strict = false): PaperPart | null {
  const m = matchPaper(s, strict);
  return m?.[2] ? (m[2].toUpperCase() as PaperPart) : null;
}

function detectKind(s: string, strict = false): Kind {
  const re = strict
    ? /\b(markscheme|mark scheme|marking scheme|marking notes|remarques pour la notation|esquema de calificacion|notas para la correccion)\b/
    : /\b(markschemes?|mark scheme|marking scheme|ms|esquema de calificacion|esquema)\b/;
  return re.test(s)
    ? "markscheme"
    : "paper";
}

// Business Management Paper 1 pre-release statement. Page text is only trusted near the top (the title),
// because the Paper 1 exam itself can mention the pre-release statement in its instructions.
const PRERELEASE = /\b(pre ?release(d)?( statement)?|pre ?seen)\b/;
function isPrerelease(s: string, strict = false): boolean {
  if (!strict) return PRERELEASE.test(s) || /\bcase study\b/.test(s); // file name
  const title = s.slice(0, 300).split(/\binstructions (?:to|for) (?:candidates|students)\b/)[0];
  return PRERELEASE.test(title);
}

/**
 * IB paper code printed at the top of the pages, e.g. "M24/5/MATAI/SP2/ENG/TZ1/XX" (paper) or
 * ".../TZ1/XX/M" (markscheme): session + year, level (S/H/B), paper number and timezone.
 */
export interface PaperCode {
  subject: SubjectId | null;
  session: Session;
  year: number;
  level: Level | null;
  paperNumber: number | null;
  paperPart: PaperPart | null;
  timezone: Timezone | null;
  markscheme: boolean;
}
const CODE_SUBJECTS: Record<string, SubjectId> = {
  MATAI: "math-ai", MATHAI: "math-ai", BUSMT: "business", BUSMG: "business", PSYCH: "psychology",
  SPEXS: "sehs", SEHS: "sehs", SPANB: "spanish-b", ENGAL: "english-a-ll",
};
export function detectPaperCode(text: string): PaperCode | null {
  const m = text.match(/\b([MN])(\d{2})\s*\/\s*\d\s*\/\s*([A-Z]{2,8})\s*\/\s*([SHB])?P([1-3])([AB])?\s*\/\s*[A-Z]{3}(?:\s*\/\s*TZ([0-3]))?(?:\s*\/\s*XX)?(\s*\/\s*M\b)?/);
  if (!m) {
    // Covers print a session number instead, e.g. "2226 – 5218": 22 = May, 88 = November, 26 = 2026.
    // A markscheme's ends in M and can cover two papers: "2226 – 0737/0738M".
    const n = text.match(/\b(22|88)(\d{2})\s*[–—-]\s*\d{4}(?:\s*\/\s*\d{4})*(M)?\b/);
    if (!n) return null;
    return { session: n[1] === "22" ? "May" : "November", year: 2000 + Number(n[2]), subject: null, level: null, paperNumber: null, paperPart: null, timezone: null, markscheme: Boolean(n[3]) };
  }
  return {
    session: m[1] === "M" ? "May" : "November",
    year: 2000 + Number(m[2]),
    subject: CODE_SUBJECTS[m[3]] ?? null,
    level: m[4] === "S" ? "SL" : m[4] === "H" ? "HL" : m[4] === "B" ? "HL/SL" : null,
    paperNumber: Number(m[5]),
    paperPart: (m[6] as PaperPart | undefined) ?? null,
    timezone: m[7] !== undefined ? (`TZ${m[7]}` as Timezone) : null,
    markscheme: Boolean(m[8]),
  };
}

export function isLicencePage(t: string): boolean {
  return /all rights reserved/i.test(t) && /prior written permission/i.test(t) && !/instructions to (candidates|students)/i.test(t);
}

/** Drops the IB licence/copyright page that some downloads put in front of the cover. */
export function withoutLicencePages(pages: string[]): string[] {
  const kept = pages.filter((t) => !isLicencePage(t));
  return kept.length ? kept : pages;
}

/** Combine file name (preferred), the IB paper code and first-page text (fallbacks) into one result. */
export function detectPaper(fileName: string, firstPageText = ""): Detected {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const f = normalise(base);
  const t = normalise(firstPageText.slice(0, 2000));
  const code = detectPaperCode(firstPageText);
  const fy = detectSessionYear(f);
  const ty = detectSessionYear(t, true);
  // What the PDF itself says beats the file name: downloads are often misnamed (a question paper saved as
  // "..._markscheme.pdf"). Markscheme wins over pre-release, which wins over paper. A pre-release is always Paper 1.
  const fromText = kindFromContent(t, code);
  const kind: Kind =
    fromText === "markscheme"
      ? "markscheme"
      : isPrerelease(t, true)
        ? "prerelease"
        : fromText === "paper"
          ? isPrerelease(f) ? "prerelease" : "paper"
          : detectKind(f) === "markscheme"
            ? "markscheme"
            : isPrerelease(f)
              ? "prerelease"
              : "paper";
  return {
    subject: detectSubject(f) ?? code?.subject ?? detectSubject(t),
    level: detectLevel(f) ?? code?.level ?? detectLevel(t),
    year: fy.year ?? code?.year ?? ty.year,
    session: fy.session ?? code?.session ?? ty.session,
    timezone: detectTimezone(f) ?? code?.timezone ?? detectTimezone(t),
    paperNumber: kind === "prerelease" ? 1 : detectPaperNumber(f) ?? code?.paperNumber ?? detectPaperNumber(t, true),
    paperPart: kind === "prerelease" ? null : detectPaperPart(f) ?? code?.paperPart ?? detectPaperPart(t, true),
    kind,
    kindFromPdf: fromText !== null || isPrerelease(t, true),
  };
}

// Only a question paper's cover has these (markschemes have "instructions to examiners").
const PAPER_COVER =
  /\b(instructions to (?:candidates|students)|candidate session number|student session number|instrucciones para los (?:alumnos|estudiantes)|numero de convocatoria del alumno)\b/;

/**
 * Paper or markscheme, judged only from the PDF's first pages; null when they don't say.
 * The word "markscheme" or the "/M" page code means markscheme; the candidate cover box, the instructions to
 * candidates, the session number ("2226 – 5218") or a page code without "/M" means question paper.
 */
export function kindFromContent(t: string, code: PaperCode | null): "paper" | "markscheme" | null {
  if (detectKind(t, true) === "markscheme" || code?.markscheme) return "markscheme";
  if (code || PAPER_COVER.test(t)) return "paper";
  return null;
}

export interface ExamDetails {
  subject: string | null;
  level: string | null;
  year: number | null;
  session: string | null;
  timezone: string | null;
  paper_number: number | null;
  paper_part?: string | null;
}

/** Which exam a file belongs to, without its level (see sameExam for how levels are compared). */
export function examKey(p: ExamDetails): string {
  return [p.subject, p.year, p.session, p.timezone ?? "TZ0", p.paper_number, p.paper_part ?? ""].join("|");
}

/** IB often prints one "HL/SL" markscheme for separate HL and SL papers, so "HL/SL" fits both. HL never fits SL. */
export function levelFits(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  return (a === "HL/SL" && b !== null) || (b === "HL/SL" && a !== null);
}

/** True when a markscheme (or pre-release statement) belongs to a paper. The same rule is in schema.sql: same_exam(). */
export function sameExam(a: ExamDetails, b: ExamDetails): boolean {
  return examKey(a) === examKey(b) && levelFits(a.level, b.level);
}

/** The file that belongs to `p`: one with exactly its level first, then a shared "HL/SL" one. */
export function bestMatch<T extends ExamDetails>(p: ExamDetails, files: T[]): T | null {
  const fits = files.filter((f) => sameExam(p, f));
  return fits.find((f) => f.level === p.level) ?? fits[0] ?? null;
}

/**
 * The case study (pre-release statement) of a Paper 1. Like sameExam, but a case study with no timezone printed was
 * given to every timezone of that session. The same rule is in schema.sql: same_exam().
 */
export function caseStudyFor<T extends ExamDetails>(p: ExamDetails, caseStudies: T[]): T | null {
  if (p.paper_number !== 1) return null;
  const zone = (x: ExamDetails) => x.timezone ?? "TZ0";
  const fits = caseStudies.filter((c) =>
    (zone(c) === zone(p) || zone(c) === "TZ0" || zone(p) === "TZ0") &&
    sameExam(p, { ...c, timezone: p.timezone, paper_number: 1, paper_part: p.paper_part }));
  return bestMatch(p, fits) ?? fits.find((c) => c.level === p.level) ?? fits[0] ?? null;
}
