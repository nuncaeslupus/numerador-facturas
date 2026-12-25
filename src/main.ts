import "./style.css";
import { planBatch, type Batch, type BatchFile } from "./batch";
import { NumberingError, formatNumber } from "./format";
import {
  DEFAULT_DICT,
  LANG_NAMES,
  applyLang,
  loadLang,
  pickLang,
  type Dict,
  type Lang,
} from "./i18n";
import { addInOrder, sortFiles, splitDuplicates, type SortBy } from "./order";
import { zipFiles } from "./output";
import {
  PT_PER_MM,
  offsetsToPoint,
  pointToOffsets,
  type FromX,
  type FromY,
  type Size,
} from "./position";
import type { FontName, ReadPdf, StampOptions } from "./stamp";

const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

// The PDF engines (pdf.js for the preview, pdf-lib for stamping) are the bulk of
// the bundle but are only needed once there are files to work with. Load them on
// demand, memoised, so an idle landing page ships little more than the UI.
let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
function getPdfjs(): Promise<typeof import("pdfjs-dist")> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, { default: workerUrl }] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs;
  })();
  pdfjsPromise.catch(() => (pdfjsPromise = null)); // a failed download can be tried again
  return pdfjsPromise;
}

let stampPromise: Promise<typeof import("./stamp")> | null = null;
function getStamp(): Promise<typeof import("./stamp")> {
  stampPromise ??= import("./stamp");
  stampPromise.catch(() => (stampPromise = null));
  return stampPromise;
}

// ---------- language ----------

const LANG_KEY = "numerador-facturas:lang";
let T: Dict = DEFAULT_DICT;

function savedLang(): string | null {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

const langSelect = document.getElementById("lang") as HTMLSelectElement;
for (const [code, name] of Object.entries(LANG_NAMES)) langSelect.add(new Option(name, code));

/** Shows the page in the language chosen in the picker; keeps the current one if it cannot load. */
async function applyChosenLang(): Promise<void> {
  const lang = langSelect.value as Lang;
  let dict: Dict;
  try {
    dict = await loadLang(lang);
  } catch (e) {
    console.error(e);
    if (langSelect.value === lang) langSelect.value = document.documentElement.lang;
    return;
  }
  if (langSelect.value !== lang) return; // another one was chosen meanwhile
  T = dict;
  document.documentElement.lang = lang;
  document.title = T.docTitle;
  document.querySelector('meta[name="description"]')!.setAttribute("content", T.description);
  applyLang(document, T);
}

langSelect.value = savedLang() ?? pickLang(navigator.languages);
if (!(langSelect.value in LANG_NAMES)) langSelect.value = "en";
// Not awaited: until it loads the page works in Spanish, and no file dropped meanwhile is lost.
void applyChosenLang().then(() => {
  applyTheme(savedTheme());
  refresh();
});
langSelect.addEventListener("change", async () => {
  await applyChosenLang();
  try {
    localStorage.setItem(LANG_KEY, langSelect.value);
  } catch {
    // ponytail: without storage the choice lasts until reload
  }
  applyTheme(savedTheme());
  refresh();
});

// ---------- theme ----------

const THEME_KEY = "numerador-facturas:theme";
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

function applyTheme(theme: string | null): void {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  const dark = theme ? theme === "dark" : darkQuery.matches;
  const button = document.getElementById("theme")!;
  button.textContent = dark ? "☀" : "☾";
  button.setAttribute("aria-label", dark ? T.toLight : T.toDark);
}

function savedTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

applyTheme(savedTheme());
darkQuery.addEventListener("change", () => applyTheme(savedTheme()));
document.getElementById("theme")!.addEventListener("click", () => {
  const next =
    document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && darkQuery.matches)
      ? "light"
      : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ponytail: without storage the choice lasts until reload
  }
  applyTheme(next);
});
const STORAGE_KEY = "numerador-facturas:v1";

interface Entry extends BatchFile, ReadPdf {
  file: File;
  lastModified: number;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const select = (id: string) => $<HTMLSelectElement>(id);

let entries: Entry[] = [];
let current: Entry | undefined; // the one in the preview
let manualOrder = false; // the user has moved a row

// ---------- settings ----------

// "end" is left out on purpose: it depends on how many files there were that day.
const SETTINGS = [
  "template",
  "start",
  "fromX",
  "xMm",
  "fromY",
  "yMm",
  "font",
  "sizePt",
  "color",
  "boxColor",
  "boxPadMm",
];
const CHECKS = ["background", "zip", "merge"];

// The font list comes from pdf-lib. To keep that engine off the landing path,
// show the saved (or default) font right away and fill the full list only when
// the dropdown is first opened — so the page loads without pdf-lib's weight.
const fontSelect = select("font");
let savedFont = "Helvetica";
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as { font?: unknown };
  if (typeof saved.font === "string" && saved.font) savedFont = saved.font;
} catch {
  // ponytail: corrupt or blocked storage just means the default font
}
fontSelect.add(new Option(savedFont.replace(/-/g, " "), savedFont));
fontSelect.value = savedFont;

let fontsLoaded = false;
async function loadFontOptions(): Promise<void> {
  if (fontsLoaded) return;
  fontsLoaded = true;
  const { FONTS } = await getStamp();
  const chosen = fontSelect.value;
  fontSelect.replaceChildren();
  for (const f of FONTS) fontSelect.add(new Option(f.replace(/-/g, " "), f));
  fontSelect.value = [...fontSelect.options].some((o) => o.value === chosen) ? chosen : "Helvetica";
}
// Opening the dropdown (pointer or keyboard) brings in the full list.
fontSelect.addEventListener("pointerdown", () => void loadFontOptions());
fontSelect.addEventListener("focus", () => void loadFontOptions());

function loadSettings(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      string | boolean
    >;
    for (const k of SETTINGS)
      if (typeof saved[k] === "string") ($(k) as HTMLInputElement).value = saved[k];
    for (const k of CHECKS) if (typeof saved[k] === "boolean") input(k).checked = saved[k];
  } catch {
    // ponytail: corrupt or blocked storage just means defaults
  }
}

function saveSettings(): void {
  const data: Record<string, string | boolean> = {};
  for (const k of SETTINGS) data[k] = ($(k) as HTMLInputElement).value;
  for (const k of CHECKS) data[k] = input(k).checked;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

loadSettings();

function stampOptions(): StampOptions {
  return {
    fromX: select("fromX").value as FromX,
    xMm: Number(input("xMm").value) || 0,
    fromY: select("fromY").value as FromY,
    yMm: Number(input("yMm").value) || 0,
    font: select("font").value as FontName,
    sizePt: Number(input("sizePt").value) || 11,
    color: input("color").value,
    background: input("background").checked,
    boxColor: input("boxColor").value,
    boxPadMm: Number(input("boxPadMm").value) || 0,
  };
}

// What was typed can fail to be a number at all ("1e"); NaN gets it reported, not ignored.
const optionalNumber = (id: string) => {
  const { value, validity, valueAsNumber } = input(id);
  return value === "" && !validity.badInput ? undefined : valueAsNumber;
};
const names = (list: Entry[]) => list.map((e) => e.name);

function explain(e: unknown): string {
  if (!(e instanceof NumberingError)) {
    console.error(e);
    return T.failedRun;
  }
  const message = T[e.key] as string | ((...args: number[]) => string);
  return typeof message === "string" ? message : message(...e.args);
}

/** What the current files and settings would produce. Throws when they cannot be numbered. */
async function currentBatch(): Promise<{ batch: Batch<Entry>; offPage: Entry[] }> {
  const batch = planBatch(entries, {
    template: input("template").value,
    start: optionalNumber("start"),
    end: optionalNumber("end"),
    bundle: T.bundle,
  });
  // Only worth loading pdf-lib once there is something to number.
  const offPage = batch.items.length
    ? await (await getStamp()).findOffPage(batch.items, stampOptions())
    : [];
  return { batch, offPage };
}

// ---------- file list ----------

// Passwords that have opened a file this session, tried on later locked files
// so each distinct one is asked only once. In memory only — never stored, gone
// on reload or Clear.
let knownPasswords: string[] = [];

/** Asks for a password on the page, hidden as it is typed. Empty when the user skips the file. */
function askPassword(name: string, wrong: boolean): Promise<string> {
  const dialog = $<HTMLDialogElement>("passwordDialog");
  const field = input("password");
  $("passwordLabel").textContent = T.askPassword(name, wrong);
  field.value = "";
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => {
        resolve(dialog.returnValue === "ok" ? field.value : "");
        field.value = "";
      },
      { once: true },
    );
  });
}
$("passwordForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  $<HTMLDialogElement>("passwordDialog").close("ok");
});
$("passwordSkip").addEventListener("click", () => $<HTMLDialogElement>("passwordDialog").close(""));

async function readEntry(file: File): Promise<Entry> {
  const { readPdf } = await getStamp();
  const raw = new Uint8Array(await file.arrayBuffer());
  const base = { file, name: file.name, lastModified: file.lastModified };
  // No password, then every one already gathered this session, then ask until one fits.
  for (const password of ["", ...knownPasswords]) {
    const pdf = await readPdf(raw, password);
    if (pdf !== "lockedPdf") return toEntry(pdf);
  }
  for (let retry = false; ; retry = true) {
    const asked = await askPassword(file.name, retry);
    if (!asked) return toEntry("lockedPdf");
    const pdf = await readPdf(raw, asked);
    if (pdf === "lockedPdf") continue;
    if (!knownPasswords.includes(asked)) knownPasswords.push(asked);
    return toEntry(pdf);
  }

  function toEntry(pdf: Awaited<ReturnType<typeof readPdf>>): Entry {
    return typeof pdf === "string"
      ? { ...base, bytes: raw, pages: [], signed: false, problem: pdf }
      : { ...base, ...pdf };
  }
}

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

async function readFiles(files: File[]): Promise<void> {
  const pdfs = files.filter(isPdf);
  const { fresh, repeated } = splitDuplicates(
    entries.filter((e) => !e.problem).map((e) => e.file),
    pdfs,
  );
  setStatus(T.reading(fresh.length));
  await getStamp(); // if it cannot load, that is not the files' fault
  const added: Entry[] = [];
  for (const f of fresh) {
    try {
      added.push(await readEntry(f)); // one password at a time
    } catch (e) {
      // The browser could not read it: moved, deleted or without permission.
      console.error(e);
      const base = { file: f, name: f.name, lastModified: f.lastModified };
      added.push({
        ...base,
        bytes: new Uint8Array(),
        pages: [],
        signed: false,
        problem: "invalidPdf",
      });
    }
  }
  // Choosing a file that could not be read again is a new try: it replaces the old row.
  const retried = splitDuplicates(
    fresh,
    entries.filter((e) => e.problem).map((e) => e.file),
  ).repeated;
  entries = entries.filter((e) => !retried.includes(e.file));
  if (current && !entries.includes(current)) current = undefined;
  entries = addInOrder(entries, added, select("sortBy").value as SortBy, manualOrder);
  current ??= entries[0];
  const ignored = files.length - pdfs.length;
  setStatus(
    [
      ...(repeated.length ? [T.duplicates(repeated.map((f) => f.name))] : []),
      ...(ignored ? [T.ignored(ignored)] : []),
    ].join(" "),
  );
  refresh();
}

// One batch of files after another: two at once would both ask for passwords and miss repeats.
let reading = Promise.resolve();
let unread = 0; // batches still being read: numbering now would leave them out
function addFiles(files: Iterable<File>): void {
  const list = [...files]; // now: the browser empties its own list later
  if (!list.length) return;
  $("continue").hidden = true;
  unread++;
  $<HTMLButtonElement>("run").disabled = true;
  reading = reading
    .then(() => readFiles(list))
    .catch((e: unknown) => {
      console.error(e);
      setStatus(T.failed(list.map((f) => f.name).join(", ")));
    })
    .finally(() => {
      unread--;
      refresh();
    });
}

const sizeLabel = (s: Size) => {
  const w = Math.round(s.width);
  const h = Math.round(s.height);
  return w === 210 && h === 297 ? "A4" : `${w}×${h} mm`;
};

function move(from: number, to: number): void {
  if (to < 0 || to >= entries.length) return;
  const [e] = entries.splice(from, 1);
  entries.splice(to, 0, e);
  manualOrder = true;
  refresh();
}

function removeAt(i: number): void {
  const [gone] = entries.splice(i, 1);
  if (current === gone) current = entries[i] ?? entries.at(-1);
  refresh();
}

function clearFiles(): void {
  entries = [];
  current = undefined;
  manualOrder = false;
  knownPasswords = []; // forget collected passwords on a deliberate reset
}

let listSeq = 0;
let running = false;

async function renderList(): Promise<void> {
  const seq = ++listSeq;
  const list = $<HTMLOListElement>("list");
  let result: Awaited<ReturnType<typeof currentBatch>> | undefined;
  let problem = "";
  try {
    result = await currentBatch();
  } catch (e) {
    problem = explain(e);
  }
  if (seq !== listSeq) return; // a later refresh is on its way
  const items = result?.batch.items ?? [];
  const offPage = result?.offPage ?? [];
  const numbers = new Map(items.map((i) => [i.file, i.number]));
  list.replaceChildren(
    ...entries.map((e, i) => {
      const li = document.createElement("li");
      li.draggable = true;
      li.className =
        (e.problem || offPage.includes(e) ? "error " : "") + (e === current ? "current" : "");
      li.innerHTML = `
        <span class="num"></span>
        <button type="button" class="name link"></button>
        <span class="meta"></span>
        <span class="actions">
          <button type="button" data-act="up" data-i18n-aria="up">↑</button>
          <button type="button" data-act="down" data-i18n-aria="down">↓</button>
          <button type="button" data-act="del" data-i18n-aria="remove">✕</button>
        </span>`;
      li.querySelector(".num")!.textContent = numbers.get(e) ?? "—";
      li.querySelector(".name")!.textContent = e.name;
      li.querySelector(".meta")!.textContent = e.problem
        ? T[e.problem]
        : [
            T.pages(e.pages.length),
            sizeLabel(e.pages[0]),
            ...(offPage.includes(e) ? [T.offPage] : []),
            ...(e.signed ? [T.signed] : []),
          ].join(" · ");
      li.addEventListener("click", (ev) => {
        const act = (ev.target as HTMLElement).dataset.act;
        if (act === "up") move(i, i - 1);
        else if (act === "down") move(i, i + 1);
        else if (act === "del") removeAt(i);
        else if ((ev.target as HTMLElement).closest(".name")) {
          current = e;
          refresh();
        }
      });
      li.addEventListener("dragstart", (ev) => ev.dataTransfer!.setData("text/plain", String(i)));
      li.addEventListener("dragover", (ev) => ev.preventDefault());
      li.addEventListener("drop", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.dataTransfer!.files.length) return addFiles(ev.dataTransfer!.files);
        const from = ev.dataTransfer!.getData("text/plain");
        if (/^\d+$/.test(from) && Number(from) < entries.length) move(Number(from), i);
      });
      return li;
    }),
  );

  applyLang(list, T);

  const skipped = entries.filter((e) => e.problem);
  $("skipped").hidden = skipped.length === 0;
  $("skipped").textContent = T.skipped(names(skipped));
  $("offPage").hidden = offPage.length === 0;
  $("offPage").textContent = T.offPages(names(offPage));
  $("count").hidden = entries.length === 0;
  $("count").textContent = T.fileCount(entries.length);

  const rangeEl = $("range");
  rangeEl.classList.toggle("bad", !!problem);
  if (problem) rangeEl.textContent = problem;
  else if (items.length)
    rangeEl.textContent = T.range(items.length, items[0].number, items.at(-1)!.number);
  else
    rangeEl.textContent = T.example(
      formatNumber(input("template").value, optionalNumber("start") ?? 1),
    );
  $<HTMLButtonElement>("run").disabled =
    running ||
    unread > 0 ||
    items.length === 0 ||
    offPage.length > 0 ||
    (!input("zip").checked && !input("merge").checked);
}

// ---------- preview ----------

let renderSeq = 0;

async function renderPreview(): Promise<void> {
  const seq = ++renderSeq;
  const e = current;
  $("previewName").textContent = e
    ? `${entries.indexOf(e) + 1}/${entries.length} · ${e.name}`
    : T.noFiles;
  if (!e || e.problem) {
    $("sheet").replaceChildren();
    return;
  }
  try {
    await drawPreview(e, seq);
  } catch (error) {
    console.error(error);
    if (seq !== renderSeq) return;
    const p = document.createElement("p");
    p.className = "hint bad";
    p.textContent = T.failed(e.name);
    $("sheet").replaceChildren(p);
  }
}

async function drawPreview(e: Entry, seq: number): Promise<void> {
  const sheet = $("sheet");
  // With a wrong format or range, already explained beside the fields, show the page as it is.
  const text = await currentBatch().then(
    ({ batch }) => batch.items.find((i) => i.file === e)?.number,
    () => undefined,
  );
  const [pdfjs, { stampPdf }] = await Promise.all([getPdfjs(), getStamp()]);
  const bytes = text ? await stampPdf(e.bytes, text, stampOptions()) : e.bytes;
  if (seq !== renderSeq) return;
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    cMapUrl: `${ASSETS}cmaps/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
  });
  const doc = await task.promise;
  const cssWidth = sheet.clientWidth;
  // ponytail: renders every page at once; lazy rendering if long files get slow
  const canvases: HTMLCanvasElement[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (cssWidth / base.width) * devicePixelRatio });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = `${cssWidth}px`;
    // Displayed page size in mm, so a click maps to this page's own dimensions.
    canvas.dataset.w = String(base.width / PT_PER_MM);
    canvas.dataset.h = String(base.height / PT_PER_MM);
    await page.render({ canvas, viewport }).promise;
    canvases.push(canvas);
  }
  await task.destroy();
  if (seq !== renderSeq) return;
  sheet.replaceChildren(...canvases);
}

$("sheet").addEventListener("click", (ev) => {
  const canvas = ev.target as HTMLElement;
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const size = { width: Number(canvas.dataset.w), height: Number(canvas.dataset.h) };
  const rect = canvas.getBoundingClientRect();
  const point = {
    x: ((ev.clientX - rect.left) / rect.width) * size.width,
    y: ((ev.clientY - rect.top) / rect.height) * size.height,
  };
  const o = pointToOffsets(
    point,
    size,
    select("fromX").value as FromX,
    select("fromY").value as FromY,
  );
  input("xMm").value = String(o.xMm);
  input("yMm").value = String(o.yMm);
  refresh();
});

// Switching a reference edge keeps the number where it is on the page being previewed.
for (const id of ["fromX", "fromY"]) {
  let previous = select(id).value;
  select(id).addEventListener("change", () => {
    const size = current?.pages[0];
    if (size) {
      const before = { ...stampOptions(), [id]: previous };
      const o = pointToOffsets(
        offsetsToPoint(before, size),
        size,
        select("fromX").value as FromX,
        select("fromY").value as FromY,
      );
      input("xMm").value = String(o.xMm);
      input("yMm").value = String(o.yMm);
    }
    previous = select(id).value;
    refresh();
  });
}

function step(by: number): void {
  if (current) current = entries[entries.indexOf(current) + by] ?? current;
  refresh();
}
$("prev").addEventListener("click", () => step(-1));
$("next").addEventListener("click", () => step(1));

// ---------- output ----------

function download(data: Uint8Array, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function setStatus(msg: string): void {
  $("status").textContent = msg;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Offers the next number of the series for another batch. */
function offerToContinue(template: string, next: number): void {
  const button = $("continue");
  button.hidden = false;
  button.textContent = T.continueFrom(formatNumber(template, next));
  button.onclick = () => {
    clearFiles();
    input("start").value = String(next);
    input("end").value = "";
    button.hidden = true;
    setStatus("");
    refresh();
  };
}

$("run").addEventListener("click", async () => {
  if (running || unread) return;
  running = true;
  $<HTMLButtonElement>("run").disabled = true;
  $("continue").hidden = true;
  let working = "";
  try {
    const template = input("template").value;
    const [wantZip, wantMerge] = [input("zip").checked, input("merge").checked];
    const opts = stampOptions();
    const { batch, offPage } = await currentBatch();
    const { items, skipped, bundle } = batch;
    if (!items.length || offPage.length) return;
    const { stampPdf, mergePdfs } = await getStamp();
    const stamped: { name: string; data: Uint8Array }[] = [];
    for (const [i, { file, number, output }] of items.entries()) {
      setStatus(T.stamping(i + 1, items.length));
      working = file.name;
      stamped.push({ name: output, data: await stampPdf(file.bytes, number, opts) });
    }
    working = "";
    if (wantMerge) setStatus(T.merging);
    const merged = wantMerge && (await mergePdfs(stamped.map((s) => s.data)));
    if (wantZip) download(zipFiles(stamped), `${bundle}.zip`, "application/zip");
    if (merged) {
      // Browsers can drop a second download that starts on top of the first.
      if (wantZip) await pause(1000);
      download(merged, `${bundle}.pdf`, "application/pdf");
    }
    const [first, last] = [items[0].number, items.at(-1)!.number];
    setStatus(
      T.done(items.length, first, last) + (skipped.length ? T.notNumbered(names(skipped)) : ""),
    );
    offerToContinue(template, batch.start + items.length);
  } catch (e) {
    if (working) console.error(e);
    setStatus(T.error(working ? T.failed(working) : explain(e)));
  } finally {
    running = false;
    void renderList();
  }
});

// ---------- wiring ----------

let timer = 0;
function refresh(): void {
  saveSettings();
  void renderList();
  clearTimeout(timer);
  timer = window.setTimeout(() => void renderPreview(), 120);
}

input("files").addEventListener("change", () => {
  addFiles(input("files").files ?? []);
  input("files").value = "";
});
const drop = $("drop");
drop.addEventListener("dragover", (ev) => {
  ev.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (ev) => {
  ev.preventDefault();
  drop.classList.remove("over");
  addFiles(ev.dataTransfer?.files ?? []);
});
// Dropped anywhere else, the browser would open the PDF and lose the list.
for (const type of ["dragover", "drop"]) window.addEventListener(type, (ev) => ev.preventDefault());
select("sortBy").addEventListener("change", () => {
  entries = sortFiles(entries, select("sortBy").value as SortBy);
  manualOrder = false;
  refresh();
});
$("clear").addEventListener("click", () => {
  clearFiles();
  $("continue").hidden = true;
  setStatus("");
  refresh();
});
for (const id of [...SETTINGS.filter((k) => k !== "fromX" && k !== "fromY"), "end", ...CHECKS])
  $(id).addEventListener("input", refresh);
window.addEventListener("resize", () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void renderPreview(), 200);
});

refresh();
