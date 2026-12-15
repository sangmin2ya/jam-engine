// Editor UI language.
//
// Korean is the source language: UI code calls t('한국어 문구') and the Korean text is the key.
// Every other language is a JSON file in ./locales (see locales/README.md). Drop in a new
// `<code>.json` and it shows up in Settings → Language after rebuilding the editor.
// A key missing from a locale falls back to Korean, so new strings never break the UI.
//
// The language is read once at startup (module-level labels such as shortcut names use it),
// so switching reloads the editor.

type LocaleFile = { _name?: string } & Record<string, string>;

const files = import.meta.glob<LocaleFile>('./locales/*.json', { eager: true, import: 'default' });

export const LOCALES: { code: string; name: string; dict: Record<string, string> }[] = [
  { code: 'ko', name: '한국어', dict: {} },
  ...Object.entries(files).map(([path, data]) => {
    const code = path.match(/([^/]+)\.json$/)![1];
    return { code, name: data._name ?? code, dict: data };
  }),
];

export type Lang = string;

function initialLang(): Lang {
  if (typeof window === 'undefined') return 'ko'; // unit tests (node)
  try {
    const saved = JSON.parse(localStorage.getItem('jam.lang') ?? 'null');
    if (LOCALES.some((l) => l.code === saved)) return saved;
  } catch {}
  const nav = (navigator.language ?? '').toLowerCase();
  return LOCALES.find((l) => nav.startsWith(l.code))?.code ?? (LOCALES.some((l) => l.code === 'en') ? 'en' : 'ko');
}

export const lang: Lang = initialLang();
const dict = LOCALES.find((l) => l.code === lang)?.dict ?? {};
if (typeof document !== 'undefined') document.documentElement.lang = lang;

/** translate a Korean UI string; `{name}` placeholders are filled from `vars` */
export function t(ko: string, vars?: Record<string, string | number>): string {
  let s = dict[ko] || ko;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export function setLang(next: Lang) {
  if (next === lang) return;
  localStorage.setItem('jam.lang', JSON.stringify(next));
  (window as any).__jamSkipUnloadGuard = true; // the caller already confirmed discarding unsaved work
  location.reload();
}
