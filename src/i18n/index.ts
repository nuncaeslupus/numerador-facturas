/* [data-i18n*] attributes on static HTML, filled from one dictionary per language. */
import es, { type Dict } from "./es";

export type { Dict };

// Spanish is in the static HTML, so it is always at hand; the rest load when chosen.
const LOADERS = {
  es: async () => ({ default: es }),
  ca: () => import("./ca"),
  en: () => import("./en"),
  fr: () => import("./fr"),
  it: () => import("./it"),
  de: () => import("./de"),
  pt: () => import("./pt"),
  zh: () => import("./zh"),
  ja: () => import("./ja"),
};
export type Lang = keyof typeof LOADERS;
export const LANGS = Object.keys(LOADERS) as Lang[];
export { es as DEFAULT_DICT };

export const loadLang = async (lang: Lang): Promise<Dict> => (await LOADERS[lang]()).default;

export const LANG_NAMES: Record<Lang, string> = {
  es: "Español",
  ca: "Català",
  en: "English",
  fr: "Français",
  it: "Italiano",
  de: "Deutsch",
  pt: "Português",
  zh: "中文",
  ja: "日本語",
};

/** First supported language among the browser's preferences, English otherwise. */
export function pickLang(preferred: readonly string[]): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base in LANG_NAMES) return base as Lang;
  }
  return "en";
}

/** Fill [data-i18n] text, [data-i18n-html] markup, [data-i18n-aria] labels, [data-i18n-ph] placeholders. */
export function applyLang(root: ParentNode, d: Dict): void {
  const str = (el: Element, attr: string) => d[el.getAttribute(attr) as keyof Dict] as string;
  root.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = str(el, "data-i18n")));
  root
    .querySelectorAll("[data-i18n-html]")
    .forEach((el) => (el.innerHTML = str(el, "data-i18n-html")));
  root
    .querySelectorAll("[data-i18n-aria]")
    .forEach((el) => el.setAttribute("aria-label", str(el, "data-i18n-aria")));
  root
    .querySelectorAll("[data-i18n-ph]")
    .forEach((el) => el.setAttribute("placeholder", str(el, "data-i18n-ph")));
}
