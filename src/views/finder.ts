import { COURSES, groupByPaper, inCourse } from "../lib/courses";
import { isOwner, loadMyProgress, loadPapers, loadPrereleases, loadSubjectQuestions, paperDetails, paperLabel, type Paper, subjectName, type Progress, type Question } from "../data";
import { lang, tr } from "../i18n";
import { bestMatch, sameExam, SUBJECTS, type SubjectId } from "../lib/detect";
import { confidenceHint, matchLabel } from "../lib/tagger";
import { TOPIC_MAPS, tagId, type Topic } from "../lib/topics";
import { practiceBar, selection } from "./practice";
import { h, section, spinner } from "../ui";
import { homeworkBanner } from "./homework";

const filters = { subject: "" as string, topic: "" as string, paper: "", from: "", to: "", hideLow: false, mode: "topic" as "topic" | "papers" };
const cache = new Map<string, Question[]>();
const preCache = new Map<string, Paper[]>();

export function topicName(t: Topic): string {
  return lang === "es" && t.nameEs ? t.nameEs : t.name;
}

export async function subjectQuestions(subject: string): Promise<Question[]> {
  if (!cache.has(subject)) cache.set(subject, await loadSubjectQuestions(subject));
  return cache.get(subject)!;
}
/** Pre-release statements of a subject (one request per subject); they always belong to Paper 1. */
async function subjectPrereleases(subject: string): Promise<Paper[]> {
  if (!preCache.has(subject)) {
    const list = await loadPrereleases(subject).catch(() => [] as Paper[]);
    preCache.set(subject, list.map((p) => ({ ...p, paper_number: 1 })));
  }
  return preCache.get(subject)!;
}
export function clearQuestionCache(): void {
  cache.clear();
  preCache.clear();
}

export async function finderView(root: HTMLElement): Promise<void> {
  const subjectSelect = h("select", { "aria-label": tr("Subject", "Asignatura") },
    h("option", { value: "" }, tr("Choose a subject", "Elige una asignatura")),
    ...SUBJECTS.map((s) => h("option", { value: s.id, selected: filters.subject === s.id }, subjectName(s.id))),
  );
  const body = h("div");
  subjectSelect.addEventListener("change", () => {
    filters.subject = subjectSelect.value;
    filters.topic = "";
    void renderSubject(body);
  });
  const banner = h("div");
  void homeworkBanner().then((b) => banner.replaceChildren(b));
  const modeBtn = (m: "topic" | "papers", label: string) =>
    h("button", { class: `btn btn-small ${filters.mode === m ? "" : "btn-secondary"}`, onclick: () => { filters.mode = m; void finderView(root); } }, label);
  root.replaceChildren(
    banner,
    h("h1", {}, filters.mode === "papers" ? tr("Full papers", "Exámenes completos") : tr("Find questions by topic", "Buscar preguntas por tema")),
    h("div", { class: "row" }, subjectSelect, modeBtn("topic", tr("By topic", "Por tema")), modeBtn("papers", tr("Full papers", "Exámenes completos"))),
    body,
    filters.mode === "topic" ? practiceBar() : "",
  );
  await renderSubject(body);
}

async function renderSubject(body: HTMLElement): Promise<void> {
  if (!filters.subject) {
    body.replaceChildren(h("p", { class: "muted" }, tr("Pick a subject to see its syllabus topics.", "Elige una asignatura para ver los temas del programa.")));
    return;
  }
  if (filters.mode === "papers") return renderPapers(body);
  body.replaceChildren(spinner(tr("Loading questions…", "Cargando preguntas…")));
  const [questions, progress, pre] = await Promise.all([subjectQuestions(filters.subject), loadMyProgress(), subjectPrereleases(filters.subject)]);
  const topics = TOPIC_MAPS[filters.subject as SubjectId];
  const side = h("nav", { class: "topics card" });
  const list = h("div", { class: "questions" });
  const draw = () => {
    side.replaceChildren(...topicList(topics, questions, progress, draw));
    list.replaceChildren(...questionList(questions, progress, topics, draw, pre));
  };
  draw();
  body.replaceChildren(h("div", { class: "finder" }, side, list));
}

function tagsFor(q: Question, code: string) {
  return (q.question_tags ?? []).find((t) => t.topic === tagId(filters.subject, code));
}

function topicList(topics: Topic[], qs: Question[], progress: Map<string, Progress>, redraw: () => void): HTMLElement[] {
  const groups = new Map<string, Topic[]>();
  for (const t of topics) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  return [...groups.entries()].map(([group, ts]) =>
    h("div", { class: "topic-group" }, h("h3", {}, group),
      ...ts.map((t) => {
        const matching = qs.filter((q) => tagsFor(q, t.code) && inCourse(q.papers!));
        const done = matching.filter((q) => progress.get(q.id)?.done).length;
        return h("button", {
          class: `topic${filters.topic === t.code ? " active" : ""}`,
          onclick: () => { filters.topic = t.code; redraw(); },
        }, h("span", {}, `${t.code.includes(".") && /^\d/.test(t.code) ? t.code + " " : ""}${topicName(t)}`), h("span", { class: "muted small" }, matching.length ? `${done}/${matching.length}` : "0"));
      }),
    ),
  );
}

function questionList(qs: Question[], progress: Map<string, Progress>, topics: Topic[], redraw: () => void, pre: Paper[]): HTMLElement[] {
  if (!filters.topic) return [h("p", { class: "muted" }, tr("Choose a topic.", "Elige un tema."))];
  const topic = topics.find((t) => t.code === filters.topic)!;
  const input = (key: "from" | "to", ph: string) => {
    const el = h("input", { type: "number", placeholder: ph, value: filters[key], class: "year-input", "aria-label": ph });
    el.addEventListener("change", () => { filters[key] = el.value; redraw(); });
    return el;
  };
  const sel = (key: "paper", label: string, opts: string[]) => {
    const el = h("select", { "aria-label": label }, h("option", { value: "" }, label), ...opts.map((o) => h("option", { value: o, selected: filters[key] === o }, o)));
    el.addEventListener("change", () => { filters[key] = el.value; redraw(); });
    return el;
  };
  const low = h("input", { type: "checkbox", checked: filters.hideLow });
  low.addEventListener("change", () => { filters.hideLow = low.checked; redraw(); });

  const matches = qs
    .map((q) => ({ q, tag: tagsFor(q, topic.code) }))
    .filter(({ q, tag }) => {
      const p = q.papers!;
      if (!tag) return false;
      if (filters.hideLow && tag.source === "auto" && confidenceHint(tag.confidence) === "low") return false;
      if (!inCourse(p)) return false;
      if (filters.paper && String(p.paper_number) !== filters.paper) return false;
      if (filters.from && (p.year ?? 0) < Number(filters.from)) return false;
      if (filters.to && (p.year ?? 9999) > Number(filters.to)) return false;
      return true;
    })
    .sort((a, b) => (b.q.papers!.year ?? 0) - (a.q.papers!.year ?? 0) || a.q.number - b.q.number);

  return [
    h("h2", {}, topicName(topic)),
    h("div", { class: "row filters" },
      sel("paper", tr("Any paper", "Cualquier prueba"), (COURSES[filters.subject as SubjectId]?.papers ?? [1, 2, 3]).map(String)),
      input("from", tr("From year", "Desde")),
      input("to", tr("To year", "Hasta")),
      h("label", { class: "check" }, low, tr("Hide weak topic matches", "Ocultar encajes débiles")),
    ),
    matches.length
      ? h("ul", { class: "qlist" }, ...matches.map(({ q, tag }) => {
          const box = h("input", { type: "checkbox", checked: selection.has(q.id), "aria-label": tr("Add to practice set", "Añadir a la práctica") });
          box.addEventListener("change", () => {
            if (box.checked) selection.set(q.id, q);
            else selection.delete(q.id);
            practiceBar();
          });
          const hint = tag!.source === "owner" ? "owner" : confidenceHint(tag!.confidence);
          const pr = progress.get(q.id);
          const statement = q.papers!.paper_number === 1 ? bestMatch(q.papers!, pre) : null;
          return h("li", { class: "qrow" }, box,
            h("a", { href: `#/q/${q.id}` },
              h("strong", {}, `${paperLabel(q.papers!)} · ${q.page_level ? tr("page", "pág.") + " " + q.start_page : "Q" + q.label}`),
              h("span", { class: "muted small" }, ` · ${q.marks != null ? `${q.marks} ${tr("marks", "puntos")}` : ""}`),
            ),
            // Only you see this: how sure the automatic tagger is that the question is on this topic (not difficulty).
            isOwner() ? h("span", { class: `badge conf-${hint}`, title: tr("How sure the automatic tagging is that this question is on this topic. Not difficulty.", "Seguridad del etiquetado automático de que la pregunta es de este tema. No es la dificultad.") }, tr(matchLabel(hint), matchLabel(hint, true))) : "",
            pr?.done ? h("span", { class: "badge badge-ok" }, pr.score != null ? `✓ ${pr.score}${q.marks ? "/" + q.marks : ""}` : "✓") : "",
            statement ? h("a", { class: "btn btn-small btn-secondary", href: `#/paper/${statement.id}`, target: "_blank", rel: "noopener" }, tr("Open pre-release statement", "Abrir declaración de pre-publicación")) : "",
          );
        }))
      : h("p", { class: "muted" }, tr("No questions match.", "Ninguna pregunta coincide.")),
  ];
}

/** Full papers of the chosen subject (your level and papers only), newest first, each with its markscheme status. */
async function renderPapers(body: HTMLElement): Promise<void> {
  body.replaceChildren(spinner(tr("Loading papers…", "Cargando exámenes…")));
  const all = await loadPapers();
  const papers = all.filter((p) => p.subject === filters.subject && p.kind === "paper" && inCourse(p));
  const markschemes = all.filter((p) => p.kind === "markscheme" && p.subject === filters.subject);
  if (!papers.length) {
    body.replaceChildren(h("p", { class: "muted" }, tr("No papers for this subject yet.", "Aún no hay exámenes de esta asignatura.")));
    return;
  }
  const groups = groupByPaper(papers);
  body.replaceChildren(...groups.map(([paper, files]) =>
    section(`full:${filters.subject}:${paper}`, groups.length === 1, "card",
      [h("strong", {}, paper), h("span", { class: "muted" }, ` · ${files.length}`)], ...paperYears(files, markschemes))));
}

function paperYears(papers: Paper[], markschemes: Paper[]): HTMLElement[] {
  const byYear = new Map<string, Paper[]>();
  for (const p of papers) byYear.set(String(p.year ?? "?"), [...(byYear.get(String(p.year ?? "?")) ?? []), p]);
  return [...byYear.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([year, ps]) =>
    h("div", { class: "year" }, h("h3", {}, year),
      h("ul", { class: "qlist" }, ...ps
        .sort((a, b) => (a.session ?? "").localeCompare(b.session ?? "") || (a.timezone ?? "").localeCompare(b.timezone ?? ""))
        .map((p) => h("li", { class: "paper-row" },
          h("div", {}, h("strong", {}, paperLabel(p)), p.title?.trim() ? h("div", { class: "small muted" }, paperDetails(p)) : ""),
          h("span", {}, markschemes.some((m) => sameExam(p, m)) ? "" : h("span", { class: "badge" }, tr("No markscheme", "Sin esquema"))),
          h("span", { class: "paper-actions" },
            h("a", { class: "btn btn-small", href: `#/full/${p.id}` }, tr("Exam conditions", "Condiciones de examen")),
            h("a", { class: "btn btn-small btn-secondary", href: `#/paper/${p.id}` }, tr("Just view", "Solo ver")),
          ),
        ))),
    ));
}
