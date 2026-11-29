/**
 * Собирает подарок в один самодостаточный HTML-файл: тексты, стили,
 * рендерер и все медиа встроены прямо в файл. Открывается без сайта и сети.
 */

const MEDIA_SOURCES = [
  { list: 'photos', url: 'url' },
  { list: 'categories', url: 'coverUrl' },
  { list: 'memories', url: 'photoUrl' },
];

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Не удалось прочитать медиафайл'));
    reader.readAsDataURL(blob);
  });
}

async function fetchText(path) {
  const response = await fetch(path, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Не удалось загрузить ${path}`);
  return response.text();
}

async function inlineMedia(url, onProgress) {
  if (!url || typeof url !== 'string') return url || null;
  const clean = url.split('#')[0];
  onProgress?.('Скачиваю фото и видео…');
  const response = await fetch(clean, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Не удалось скачать один из медиафайлов');
  const blob = await response.blob();
  onProgress?.('Кодирую медиа в файл…');
  return blobToDataUrl(blob);
}

function stripModuleSyntax(source) {
  return source
    .replace(/^\s*import[^\n]*;\s*$/gm, '')
    .replace(/^export\s*\{[^}]*\}\s*;\s*$/gm, '')
    .replace(/^export\s+/gm, '');
}

const PRINT_CSS = `
/* Печать / «Сохранить как PDF»: всё должно попасть на страницы целиком. */
@page { margin: 14mm; }
@media print {
  html, body { background: #fff !important; }
  *, *::before, *::after { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  .offline-print-button, .music-toggle, .lightbox, .category-chips, .gift-scroll { display: none !important; }
  .gift-hero { min-height: auto !important; page-break-after: always; break-after: page; }
  .gift-section, .memory-card, .gift-photo, .envelope-wrap, .letter-paper, .gift-finale {
    break-inside: avoid; page-break-inside: avoid;
  }
  .gift-photo img, .memory-photo img, .media-node { max-height: 70mm; object-fit: contain; }
  .gift-reveal, .reveal { opacity: 1 !important; transform: none !important; }
  a { text-decoration: none !important; }
}
`;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

/** @returns {Promise<{html: string, filename: string, mediaCount: number}>} */
export async function buildOfflineGift(data, onProgress = () => {}) {
  if (!data?.gift) throw new Error('Подарок не загружен');

  onProgress('Собираю оформление…');
  const [css, ...modules] = await Promise.all([
    fetchText('/css/styles.css'),
    ...['/js/dom.js', '/js/media.js', '/js/gift-render.js'].map(fetchText),
  ]);
  const bundle = modules.map(stripModuleSyntax).join('\n\n');

  const bundleData = JSON.parse(JSON.stringify(data));
  let mediaCount = 0;
  for (const { list, url } of MEDIA_SOURCES) {
    const items = Array.isArray(bundleData[list]) ? bundleData[list] : [];
    for (const item of items) {
      if (!item?.[url]) continue;
      item[url] = await inlineMedia(item[url], onProgress);
      mediaCount += 1;
    }
  }

  // <& заменяются на юникод-последовательности, чтобы пользовательский текст
  // не мог закрыть тег <script> внутри встроенных данных.
  const safeData = JSON.stringify(bundleData).replace(/</g, '\\u003c');
  const title = escapeHtml(bundleData.gift.title || 'Подарок для мамы');

  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>${title} — MOMENTO</title>
<style>${css}\n${PRINT_CSS}</style>
</head>
<body>
<button class="offline-print-button" type="button" onclick="window.print()" style="position:fixed;right:18px;bottom:18px;z-index:99;background:var(--wine);color:#fff;border:0;border-radius:999px;padding:12px 20px;box-shadow:var(--shadow-md);cursor:pointer">Сохранить в PDF</button>
<div id="gift-root"></div>
<script>window.__MOMENTO_DATA__ = ${safeData};<\/script>
<script>
(function () {
${bundle}
  renderGift(document.getElementById('gift-root'), window.__MOMENTO_DATA__, { showMusic: true });
})();
<\/script>
</body>
</html>`;

  const name = String(bundleData.gift.momName || 'mama')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .replace(/\s+/g, '-') || 'mama';
  return { html, filename: `momento-${name}.html`, mediaCount };
}

export function downloadHtml(html, filename) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
