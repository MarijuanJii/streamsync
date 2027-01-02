// ---------------------------------------------------------------------------
// v2.4.3 — plugin/stream-sync/i18n.ts: visible language selector for the panel
// header. 12 native languages, a small t(key) dictionary for the header
// labels, and a persisted selection (localStorage; the renderer is a webview).
// DOM-node based only — HTML sinks unused.
// ---------------------------------------------------------------------------

export const PLUGIN_LANGS: ReadonlyArray<readonly [string, string]> = [
  ['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['pt-BR', 'Português (BR)'],
  ['es', 'Español'], ['ja', '日本語'], ['de', 'Deutsch'], ['ru', 'Русский'],
  ['fr', 'Français'], ['ko', '한국어'], ['tr', 'Türkçe'], ['id', 'Bahasa Indonesia'],
];

const PLUGIN_LANG_KEY = 'streamsync-plugin-lang';

/** Header label translations: key -> lang -> text (English always present). */
export const PLUGIN_I18N: Record<string, Record<string, string>> = {
  hintsTitle: {
    en: 'Show or hide helper descriptions',
    'zh-CN': '显示或隐藏帮助说明',
    'zh-TW': '顯示或隱藏說明',
    'pt-BR': 'Mostrar ou ocultar descrições de ajuda',
    es: 'Mostrar u ocultar las descripciones de ayuda',
    ja: 'ヘルプ説明の表示または非表示',
    de: 'Hilfetexte ein- oder ausblenden',
    ru: 'Показывать или скрывать подсказки',
    fr: 'Afficher ou masquer les descriptions d’aide',
    ko: '도움말 설명 표시 또는 숨기기',
    tr: 'Yardım açıklamalarını göster veya gizle',
    id: 'Tampilkan atau sembunyikan deskripsi bantuan',
  },
  compactTitle: {
    en: 'Compact gaming view — hide extra sections while keeping Now Playing, reactions, queue and suggestions',
    'zh-CN': '紧凑模式 — 隐藏其他区块，保留正在播放、反应、队列和建议',
    'zh-TW': '緊湊模式 — 隱藏其他區塊，保留正在播放、反應、佇列與建議',
    'pt-BR': 'Modo compacto — oculta seções extras mantendo Tocando, reações, fila e sugestões',
    es: 'Vista compacta: oculta secciones extra y conserva Ahora suena, reacciones, cola y sugerencias',
    ja: 'コンパクト表示 — 再生中、リアクション、キュー、提案以外のセクションを非表示',
    de: 'Kompaktansicht — blendet zusätzliche Bereiche aus behält Jetzt läuft, Reaktionen, Warteschlange und Vorschläge',
    ru: 'Компактный режим — скрывает лишние разделы, оставляя «Сейчас играет», реакции, очередь и предложения',
    fr: 'Vue compacte — masque les sections inutiles en conservant En cours, réactions, file et suggestions',
    ko: '컴팩트 보기 — 지금 재생, 리액션, 대기열, 제안만 남기고 추가 섹션 숨김',
    tr: 'Kompakt görünüm — Çalan, tepkiler, sıra ve öneriler dışında kalan bölümleri gizler',
    id: 'Tampilan ringkas — sembunyikan bagian ekstra, tetap Sekarang Diputar, reaksi, antrean, dan saran',
  },
  collapseTitle: {
    en: 'Collapse panel',
    'zh-CN': '收起面板',
    'zh-TW': '收起面板',
    'pt-BR': 'Recolher painel',
    es: 'Contraer panel',
    ja: 'パネルを折りたたむ',
    de: 'Panel einklappen',
    ru: 'Свернуть панель',
    fr: 'Réduire le panneau',
    ko: '패널 접기',
    tr: 'Paneli daralt',
    id: 'Ciutkan panel',
  },
  langAria: {
    en: 'Language',
    'zh-CN': '语言',
    'zh-TW': '語言',
    'pt-BR': 'Idioma',
    es: 'Idioma',
    ja: '言語',
    de: 'Sprache',
    ru: 'Язык',
    fr: 'Langue',
    ko: '언어',
    tr: 'Dil',
    id: 'Bahasa',
  },
};

let activeLang = 'en';

/** Translate a key for the active language (English fallback, then key). */
export function t(key: string): string {
  const row = PLUGIN_I18N[key];
  if (!row) return key;
  return row[activeLang] || row.en || key;
}

/** Restore the persisted language selection (never throws). */
export function loadPluginLang(): string {
  try {
    const raw = localStorage.getItem(PLUGIN_LANG_KEY);
    if (raw && PLUGIN_LANGS.some(([code]) => code === raw)) activeLang = raw;
  } catch { /* storage unavailable — default English */ }
  return activeLang;
}

/** Persist a language selection and remember it as active. */
export function setPluginLang(lang: string): void {
  if (!PLUGIN_LANGS.some(([code]) => code === lang)) return;
  activeLang = lang;
  try { localStorage.setItem(PLUGIN_LANG_KEY, lang); } catch { /* blocked */ }
}
