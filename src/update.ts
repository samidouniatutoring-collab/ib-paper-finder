// Makes sure an open or restored window doesn't keep running an old version of the app (Safari can bring back a
// saved copy of the page when the app is reopened).
import { tr } from "./i18n";
import { h } from "./ui";

/** The main script of a built page, e.g. "main-sbCUXooN.js"; its name changes with every version. */
export function mainScript(html: string): string | null {
  return html.match(/assets\/(main-[\w-]+\.js)/)?.[1] ?? null;
}

const RELOADED = "pf-reloaded-for";
const EVERY = 5 * 60_000;
let lastCheck = 0;

async function newVersion(): Promise<string | null> {
  const running = mainScript([...document.scripts].map((s) => s.src).join("\n"));
  const res = await fetch(`${import.meta.env.BASE_URL}?v=${Date.now()}`, { cache: "no-store" });
  const live = res.ok ? mainScript(await res.text()) : null;
  return running && live && live !== running ? live : null;
}

function showBar(): void {
  if (document.querySelector(".update-bar")) return;
  document.body.prepend(h("div", { class: "update-bar", role: "status" },
    tr("There's a new version of the app.", "Hay una nueva versión de la aplicación."), " ",
    h("button", { class: "btn btn-small", onclick: () => location.reload() }, tr("Update", "Actualizar"))));
}

/** On opening: reload straight away (once per version). Later: only offer it, so nothing you're typing or uploading is lost. */
async function check(opening: boolean): Promise<void> {
  if (navigator.onLine === false || (!opening && Date.now() - lastCheck < EVERY)) return;
  lastCheck = Date.now();
  const live = await newVersion().catch(() => null);
  if (!live) return;
  if (opening) {
    try {
      if (sessionStorage.getItem(RELOADED) !== live) {
        sessionStorage.setItem(RELOADED, live);
        location.reload();
        return;
      }
    } catch {
      /* storage blocked: show the bar instead */
    }
  }
  showBar();
}

export function watchForUpdates(): void {
  void check(true);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void check(false); });
  window.addEventListener("pageshow", (e) => { if (e.persisted) void check(false); });
}
