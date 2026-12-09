// Owner-side processing: hash + analyse in a Web Worker, text via pdf.js (its own worker), upload to the private bucket.
import JSZip from "jszip";
import { tr } from "./i18n";
import type { Analysis, WorkerRequest } from "./analyse.worker";
import { BUCKET } from "./config";
import { db, findMarkscheme, findPapersFor, type Paper } from "./data";
import { findBundle } from "./lib/bundle";
import { splitMarkscheme } from "./lib/markscheme";
import type { Detected } from "./lib/detect";
import { cleanBody } from "./lib/snippet";
import { extractPages, loadPaperBytes, openPdf } from "./pdf";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

type Req = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;
function call<T>(msg: Req, transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./analyse.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (e.data.error) p?.reject(new Error(e.data.error));
      else p?.resolve(e.data.result);
    };
  }
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ ...msg, id }, transfer);
  });
}

export interface InputFile {
  name: string;
  bytes: () => Promise<ArrayBuffer>;
}

/** Expands chosen files/folders: PDFs as-is, .zip files unpacked (PDFs inside only). */
export async function expandFiles(files: File[]): Promise<InputFile[]> {
  const out: InputFile[] = [];
  for (const f of files) {
    const name = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (/\.zip$/i.test(f.name)) {
      const zip = await JSZip.loadAsync(f);
      zip.forEach((path, entry) => {
        if (!entry.dir && /\.pdf$/i.test(path) && !path.includes("__MACOSX")) {
          out.push({ name: path, bytes: () => entry.async("arraybuffer") });
        }
      });
    } else if (/\.pdf$/i.test(f.name)) {
      out.push({ name, bytes: () => f.arrayBuffer() });
    }
  }
  return out;
}

export type FileResult = { name: string; status: "added" | "duplicate" | "error" | "split"; message?: string; needsReview?: boolean; parts?: number };

/**
 * Saves a paper's questions, keeping the ids of questions that still exist (same number), so homework,
 * progress and markscheme mappings survive a re-split. Auto tags are replaced; questions that disappeared are deleted.
 */
async function saveQuestions(paperId: string, analysis: Analysis): Promise<void> {
  const client = db();
  const numbers = analysis.questions.map((q) => q.number);
  const { data: old, error: oldErr } = await client.from("questions").select("id, number").eq("paper_id", paperId);
  if (oldErr) throw oldErr;
  const gone = (old ?? []).filter((r: { number: number }) => !numbers.includes(r.number)).map((r: { id: string }) => r.id);
  if (gone.length) {
    const { error } = await client.from("questions").delete().in("id", gone);
    if (error) throw error;
  }
  if (!analysis.questions.length) return;
  const { data, error } = await client
    .from("questions")
    .upsert(
      analysis.questions.map((q) => ({
        paper_id: paperId,
        number: q.number,
        label: q.label,
        start_page: q.startPage,
        end_page: q.endPage,
        marks: q.marks,
        page_level: q.pageLevel,
        body: cleanBody(q.text),
      })),
      { onConflict: "paper_id,number" },
    )
    .select("id, number");
  if (error) throw error;
  const idByNumber = new Map((data ?? []).map((r: { id: string; number: number }) => [r.number, r.id]));
  const ids = [...idByNumber.values()];
  // Only automatic tags are redone; tags you added or checked yourself stay.
  const { error: delTags } = await client.from("question_tags").delete().in("question_id", ids).eq("source", "auto");
  if (delTags) throw delTags;
  const { data: mine } = await client.from("question_tags").select("question_id, topic").in("question_id", ids).eq("source", "owner");
  const kept = new Set((mine ?? []).map((r: { question_id: string; topic: string }) => `${r.question_id}|${r.topic}`));
  const tags = analysis.questions.flatMap((q) =>
    q.tags.map((t) => ({ question_id: idByNumber.get(q.number), topic: t.topic, confidence: t.confidence, source: "auto" })),
  ).filter((t) => !kept.has(`${t.question_id}|${t.topic}`));
  if (tags.length) {
    const { error: tagErr } = await client.from("question_tags").insert(tags);
    if (tagErr) throw tagErr;
  }
}

function needsReview(d: Detected): boolean {
  return !d.subject || !d.year || !d.paperNumber || !d.session;
}

/** Uploads one PDF and saves its details and questions. `fallback` fills in details the PDF doesn't state. */
async function storePaper(name: string, bytes: ArrayBuffer | Uint8Array, hash: string, pages: string[], part?: { fallback: Partial<Detected>; unsure: boolean }): Promise<FileResult> {
  // A part of a merged file is read from its own pages only: the merged file's name ("2023-2026") says nothing about it.
  let analysis = await call<Analysis>({ type: "analyse", name: part ? "" : name, pages });
  const d = { ...analysis.detected };
  if (part) {
    d.subject ??= part.fallback.subject ?? null;
    d.level ??= part.fallback.level ?? null;
    d.paperNumber ??= part.fallback.paperNumber ?? null;
    // Topics depend on the subject, so tag again when it came from the fallback.
    if (d.subject !== analysis.detected.subject) analysis = await call<Analysis>({ type: "analyse", name: "", pages, override: d });
  }
  const review = needsReview(d) || Boolean(part?.unsure) || (part !== undefined && d.subject !== null && analysis.detected.subject === null);

  const path = `${hash}.pdf`;
  const client = db();
  const up = await client.storage.from(BUCKET).upload(path, new Blob([bytes as BlobPart], { type: "application/pdf" }), {
    upsert: true,
    contentType: "application/pdf",
  });
  if (up.error) throw up.error;

  const { data, error } = await client
    .from("papers")
    .insert({
      storage_path: path,
      file_hash: hash,
      original_name: name,
      subject: d.subject,
      level: d.level,
      year: d.year,
      session: d.session,
      timezone: d.timezone,
      paper_number: d.paperNumber,
      paper_part: d.paperPart,
      kind: d.kind,
      page_count: pages.length,
      needs_review: review,
    })
    .select("*")
    .single();
  if (error) throw error;
  await saveQuestions(data.id, analysis);
  // Pair with the markscheme (or paper) if it is already in the library; never fails the upload.
  await linkMarkscheme(data as Paper, pages).catch(() => 0);
  return { name, status: "added", needsReview: review };
}

const hashOf = (bytes: ArrayBuffer) => call<string>({ type: "hash", bytes });

/**
 * Splits a PDF that holds several exams and adds each one as its own paper. Returns null when it is a normal single
 * paper (or can't be split, e.g. a protected PDF). Adding the same merged file again skips the parts already there.
 */
async function addParts(name: string, bytes: ArrayBuffer, hash: string, pages: string[], known: Set<string>, onStatus?: (msg: string) => void): Promise<FileResult[] | null> {
  const parts = findBundle(pages);
  if (parts.length < 2) return null;
  const { PDFDocument } = await import("pdf-lib");
  let source;
  try {
    source = await PDFDocument.load(bytes.slice(0));
  } catch {
    return null;
  }
  const texts = parts.map((p) => pages.slice(p.start - 1, p.end));
  const found: Detected[] = [];
  for (const t of texts) found.push((await call<Analysis>({ type: "analyse", name: "", pages: t })).detected);
  // The merged file usually holds one subject: a cover that doesn't name it takes the subject of the others.
  const subjects = new Set(found.map((d) => d.subject).filter((s) => s !== null));
  const fromName = (await call<Analysis>({ type: "analyse", name, pages: [] })).detected;
  const fallback: Partial<Detected> = {
    subject: subjects.size === 1 ? [...subjects][0] : fromName.subject,
    level: fromName.level,
    paperNumber: fromName.paperNumber,
  };
  // Two exams with the same details (covers often don't print the timezone) need you to say which is which.
  const key = (d: Detected) => [d.kind, d.year, d.session, d.timezone, d.paperNumber ?? fallback.paperNumber, d.paperPart, d.level].join("|");
  // Splitting a part again keeps the page numbers of the original merged file.
  const again = name.match(/^(.*) \(pages (\d+)-\d+[^)]*\)\.pdf$/i);
  const base = again?.[1] ?? name.replace(/\.pdf$/i, "");
  const offset = again ? Number(again[2]) - 1 : 0;
  const results: FileResult[] = [];
  for (let i = 0; i < parts.length; i++) {
    const { start, end, ref } = parts[i];
    const partName = `${base} (pages ${start + offset}-${end + offset}${ref ? `, IB ${ref}` : ""}).pdf`;
    onStatus?.(`${name}: ${tr("splitting, paper", "dividiendo, examen")} ${i + 1} / ${parts.length}`);
    // Named after the merged file and its pages, so the same part always gets the same fingerprint.
    const partHash = await hashOf(new TextEncoder().encode(`${hash}:${start}-${end}`).buffer as ArrayBuffer);
    if (known.has(partHash)) {
      results.push({ name: partName, status: "duplicate" });
      continue;
    }
    try {
      const out = await PDFDocument.create();
      const copied = await out.copyPages(source, Array.from({ length: end - start + 1 }, (_, k) => start - 1 + k));
      copied.forEach((p) => out.addPage(p));
      const unsure = found.some((d, k) => k !== i && key(d) === key(found[i]));
      results.push(await storePaper(partName, await out.save(), partHash, texts[i], { fallback, unsure }));
      known.add(partHash);
    } catch (e) {
      results.push({ name: partName, status: "error", message: e && typeof e === "object" && "message" in e ? String(e.message) : String(e) });
    }
  }
  return results;
}

async function processOne(file: InputFile, knownHashes: Set<string>, onStatus?: (msg: string) => void): Promise<FileResult[]> {
  const bytes = await file.bytes();
  const hash = await hashOf(bytes.slice(0));
  if (knownHashes.has(hash)) return [{ name: file.name, status: "duplicate" }];
  knownHashes.add(hash);

  const doc = await openPdf(bytes);
  const pages = await extractPages(doc, (i, n, ocr) => {
    if (ocr) onStatus?.(`${file.name}: ${tr("reading scanned page", "leyendo página escaneada")} ${i} / ${n}`);
  });
  await doc.loadingTask.destroy();
  const parts = await addParts(file.name, bytes, hash, pages, knownHashes, onStatus);
  if (parts) return [{ name: file.name, status: "split", parts: parts.length }, ...parts];
  return [await storePaper(file.name, bytes, hash, pages)];
}

/**
 * Splits a merged file that is already in the library. The merged entry is removed only after every exam in it was
 * added. Returns how many papers it became (0 = it is a single paper).
 */
export async function splitExisting(p: Paper, pages: string[], known: Set<string>): Promise<number> {
  const bytes = await loadPaperBytes(p.storage_path);
  const parts = await addParts(p.original_name, bytes, p.file_hash, pages, known);
  if (!parts) return 0;
  const failed = parts.find((r) => r.status === "error");
  if (failed) throw new Error(`${failed.name}: ${failed.message}`);
  const { error } = await db().from("papers").delete().eq("id", p.id);
  if (error) throw error;
  await db().storage.from(BUCKET).remove([p.storage_path]);
  return parts.length;
}

/** Processes files two at a time; calls onProgress after each file. */
export async function processFiles(
  files: InputFile[],
  existingHashes: string[],
  onProgress: (done: number, total: number, last: FileResult) => void,
  onStatus?: (msg: string) => void,
): Promise<FileResult[]> {
  const known = new Set(existingHashes);
  const results: FileResult[] = [];
  let next = 0;
  let done = 0;
  const runner = async () => {
    while (next < files.length) {
      const f = files[next++];
      let r: FileResult[];
      try {
        r = await processOne(f, known, onStatus);
      } catch (e) {
        console.error("Upload failed:", f.name, e);
        const msg =
          e instanceof Error
            ? e.message
            : e && typeof e === "object" && "message" in e
              ? String((e as { message: unknown }).message)
              : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
        r = [{ name: f.name, status: "error", message: msg || "unknown error" }];
      }
      results.push(...r);
      onProgress(++done, files.length, r[0]);
    }
  };
  await Promise.all([runner(), runner()]);
  return results;
}

/** Re-splits and re-tags a paper with its current (owner-corrected) details. Replaces its questions and tags. */
export async function reanalyse(p: Paper): Promise<number> {
  const bytes = await loadPaperBytes(p.storage_path);
  const doc = await openPdf(bytes);
  const pages = await extractPages(doc);
  await doc.loadingTask.destroy();
  const analysis = await call<Analysis>({
    type: "analyse",
    name: p.original_name,
    pages,
    override: {
      subject: p.subject as Detected["subject"],
      paperNumber: p.paper_number,
      kind: p.kind,
    },
  });
  await saveQuestions(p.id, analysis);
  return analysis.questions.length;
}

/** Fills in the search text of a paper's existing questions (no re-split, tags and ids untouched). */
export async function refreshSearchText(p: Paper): Promise<number> {
  const bytes = await loadPaperBytes(p.storage_path);
  const doc = await openPdf(bytes);
  const pages = await extractPages(doc);
  await doc.loadingTask.destroy();
  const analysis = await call<Analysis>({ type: "analyse", name: p.original_name, pages, override: { subject: p.subject as Detected["subject"], paperNumber: p.paper_number, kind: p.kind } });
  let n = 0;
  for (const q of analysis.questions) {
    const { error, count } = await db().from("questions").update({ body: cleanBody(q.text) }, { count: "exact" }).eq("paper_id", p.id).eq("number", q.number);
    if (error) throw error;
    n += count ?? 0;
  }
  return n;
}

async function pageTexts(p: Paper): Promise<string[]> {
  const doc = await openPdf(await loadPaperBytes(p.storage_path));
  const pages = await extractPages(doc);
  await doc.loadingTask.destroy();
  return pages;
}

/**
 * Splits the markscheme of a paper/markscheme pair by the paper's question numbers and stores each question's
 * markscheme pages. Ranges the owner corrected by hand are kept. Returns how many questions were mapped.
 */
export async function linkMarkscheme(p: Paper, pages?: string[]): Promise<number> {
  if (p.kind === "prerelease") return 0;
  if (p.kind === "markscheme") {
    let n = 0;
    let own = pages;
    for (const paper of await findPapersFor(p)) {
      // A paper that has a markscheme of exactly its own level keeps that one.
      if ((await findMarkscheme(paper))?.id !== p.id) continue;
      own ??= await pageTexts(p);
      n += await linkPair(paper, p, own);
    }
    return n;
  }
  const ms = await findMarkscheme(p);
  return ms ? linkPair(p, ms, await pageTexts(ms)) : 0;
}

async function linkPair(paper: Paper, ms: Paper, msPages: string[]): Promise<number> {
  const client = db();
  const { data: qs, error } = await client.from("questions").select("id, number, page_level").eq("paper_id", paper.id);
  if (error) throw error;
  const numbered = (qs ?? []).filter((q: { page_level: boolean }) => !q.page_level) as { id: string; number: number }[];
  if (!numbered.length) return 0;
  const ids = numbered.map((q) => q.id);
  const { data: existing, error: exErr } = await client.from("markscheme_ranges").select("question_id, source").in("question_id", ids);
  if (exErr) throw exErr;
  const byOwner = new Set((existing ?? []).filter((r: { source: string }) => r.source === "owner").map((r: { question_id: string }) => r.question_id));
  const { error: delErr } = await client.from("markscheme_ranges").delete().in("question_id", ids).eq("source", "auto");
  if (delErr) throw delErr;
  const map = splitMarkscheme(msPages, numbered.map((q) => q.number));
  const rows = numbered
    .filter((q) => map.has(q.number) && !byOwner.has(q.id))
    .map((q) => ({ question_id: q.id, markscheme_id: ms.id, start_page: map.get(q.number)!.start, end_page: map.get(q.number)!.end, source: "auto" }));
  if (rows.length) {
    const { error: upErr } = await client.from("markscheme_ranges").upsert(rows);
    if (upErr) throw upErr;
  }
  return rows.length;
}

/**
 * Re-reads a paper's details (year, session, level, paper number, timezone, subject) from the PDF itself and fills in
 * the ones that are still empty. Details you set by hand are kept. Then pairs it with its markscheme.
 * Returns true when something was filled in.
 */
export async function redetect(p: Paper, known: Set<string> = new Set()): Promise<boolean> {
  const bytes = await loadPaperBytes(p.storage_path);
  const doc = await openPdf(bytes);
  const pages = await extractPages(doc);
  await doc.loadingTask.destroy();
  // A file with several exams in it becomes one paper per exam.
  if (await splitExisting(p, pages, known)) return true;
  const a = await call<Analysis>({ type: "analyse", name: p.original_name, pages });
  const d = a.detected;
  // Scanned papers uploaded before OCR existed have no questions yet: split them now.
  if (a.questions.length) {
    const { count } = await db().from("questions").select("id", { count: "exact", head: true }).eq("paper_id", p.id);
    if (!count) await saveQuestions(p.id, a);
  }
  const merged: Detected = {
    subject: (p.subject as Detected["subject"]) ?? d.subject,
    level: (p.level as Detected["level"]) ?? d.level,
    year: p.year ?? d.year,
    session: (p.session as Detected["session"]) ?? d.session,
    timezone: (p.timezone as Detected["timezone"]) ?? d.timezone,
    paperNumber: p.paper_number ?? d.paperNumber,
    paperPart: p.paper_part ?? d.paperPart,
    // The PDF's own pages beat a misleading file name (e.g. a question paper saved as "..._markscheme.pdf").
    kind: d.kindFromPdf && d.kind !== p.kind ? d.kind : p.kind === "paper" && d.kind !== "paper" ? d.kind : p.kind,
  };
  if (merged.kind !== p.kind) {
    // It was filed as the wrong kind: its questions were saved for that kind (markschemes are not tagged), and any
    // question pages it gave out as "markscheme" are wrong. Re-save the questions and drop those links.
    if (p.kind === "markscheme") {
      const { error: rErr } = await db().from("markscheme_ranges").delete().eq("markscheme_id", p.id);
      if (rErr) throw rErr;
    }
    await saveQuestions(p.id, a);
  }
  const changed =
    merged.subject !== p.subject || merged.level !== p.level || merged.year !== p.year || merged.session !== p.session ||
    merged.timezone !== p.timezone || merged.paperNumber !== p.paper_number || merged.paperPart !== p.paper_part || merged.kind !== p.kind;
  const row = {
    subject: merged.subject, level: merged.level, year: merged.year, session: merged.session, timezone: merged.timezone,
    paper_number: merged.paperNumber, paper_part: merged.paperPart, kind: merged.kind, needs_review: needsReview(merged),
  };
  const { data, error } = await db().from("papers").update(row).eq("id", p.id).select("*").single();
  if (error) throw error;
  await linkMarkscheme(data as Paper, merged.kind === "markscheme" ? pages : undefined).catch(() => 0);
  return changed;
}
