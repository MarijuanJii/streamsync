/* StreamSync v2.4.3 — panel-i18n.js: visible language selector for the panel.
 * Builds a <select> of the 12 native languages into .topbar-actions, persists
 * the choice in chrome.storage.local ("panelLang") and restores it on load.
 * Translations for the topbar labels come from the embedded PANEL_I18N dict
 * (chrome.i18n __MSG_ substitution follows the browser UI locale, which a
 * per-user selector cannot change). DOM-node based only — HTML sinks unused. */
'use strict';

const PANEL_I18N_LANGS = [
  ['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['pt-BR', 'Português (BR)'],
  ['es', 'Español'], ['ja', '日本語'], ['de', 'Deutsch'], ['ru', 'Русский'],
  ['fr', 'Français'], ['ko', '한국어'], ['tr', 'Türkçe'], ['id', 'Bahasa Indonesia'],
];

/* Topbar label translations: key -> lang -> text. */
const PANEL_I18N = {
  hintsTitle: {
    en: 'Hints: On — click to cycle On → Hover → Off',
    'zh-CN': '提示：开 — 点击切换 开 → 悬停 → 关',
    'zh-TW': '提示：開 — 點擊切換 開 → 懸停 → 關',
    'pt-BR': 'Dicas: Ativado — clique para alternar Ativado → Suspender → Desativado',
    es: 'Pistas: Sí — haz clic para alternar Sí → Al pasar → No',
    ja: 'ヒント：オン — クリックで オン → ホバー → オフ',
    de: 'Hinweise: Ein — Klick schaltet Ein → Hover → Aus',
    ru: 'Подсказки: Вкл — нажмите, чтобы переключить Вкл → Наведение → Выкл',
    fr: 'Indices : Activés — cliquez pour basculer Activés → Survol → Désactivés',
    ko: '힌트: 켜짐 — 클릭하여 켜짐 → 호버 → 꺼짐',
    tr: 'İpuçları: Açık — değiştirmek için tıklayın Açık → Üzerine Gel → Kapalı',
    id: 'Petunjuk: Aktif — klik untuk beralih Aktif → Arahkan → Nonaktif',
  },
  pinTitle: {
    en: 'Pin StreamSync in the sidebar',
    'zh-CN': '将 StreamSync 固定在侧边栏',
    'zh-TW': '將 StreamSync 固定在側邊欄',
    'pt-BR': 'Fixar o StreamSync na barra lateral',
    es: 'Fijar StreamSync en la barra lateral',
    ja: 'StreamSyncをサイドバーにピン留め',
    de: 'StreamSync in der Seitenleiste anheften',
    ru: 'Закрепить StreamSync в боковой панели',
    fr: 'Épingler StreamSync dans la barre latérale',
    ko: 'StreamSync를 사이드바에 고정',
    tr: 'StreamSync'i kenar çubuğuna sabitle',
    id: 'Sematkan StreamSync di bilah sisi',
  },
};

/** Translate a key for the active language (English fallback). */
function panelT(key, lang) {
  const row = PANEL_I18N[key];
  if (!row) return '';
  return row[lang] || row.en || '';
}

/** Re-apply topbar titles for the given language. */
function panelApplyLang(lang) {
  try { document.documentElement.lang = lang; } catch { /* sandbox */ }
  const hints = document.getElementById('hints-btn');
  const pin = document.getElementById('pin-btn');
  if (hints) hints.title = panelT('hintsTitle', lang);
  if (pin) pin.title = panelT('pinTitle', lang);
}

(async function panelI18nInit() {
  const actions = document.querySelector('.topbar-actions');
  if (!actions) return;
  let saved = 'en';
  try {
    const got = await chrome.storage.local.get('panelLang');
    const hit = PANEL_I18N_LANGS.find(([code]) => code === got.panelLang);
    if (hit) saved = hit[0];
  } catch { /* storage unavailable — default English */ }
  const sel = document.createElement('select');
  sel.id = 'panel-lang-select';
  sel.className = 'lang-select';
  sel.setAttribute('aria-label', 'Language');
  for (const [code, name] of PANEL_I18N_LANGS) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = name;
    sel.appendChild(opt);
  }
  sel.value = saved;
  sel.addEventListener('change', () => {
    panelApplyLang(sel.value);
    try { void chrome.storage.local.set({ panelLang: sel.value }); } catch { /* blocked */ }
  });
  actions.insertBefore(sel, actions.firstChild);
  panelApplyLang(saved);
})();
