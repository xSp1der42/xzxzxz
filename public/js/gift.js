import { apiRequest, slugFromUrl } from './api.js';
import { renderGift } from './gift-render.js';
import { el } from './dom.js';

const root = document.getElementById('gift-root');
const slug = slugFromUrl();

if (!slug) {
  showError('Ссылка на подарок некорректна');
} else {
  try {
    const data = await apiRequest(`/api/public/gifts/${encodeURIComponent(slug)}`);
    renderGift(root, data);
    document.title = `${data.gift?.momName ? `Для ${data.gift.momName}` : 'Подарок'} — MOMENTO`;
  } catch (error) {
    showError(error.status === 404
      ? 'Подарок не найден или ссылка для мамы пока не активна'
      : `Не удалось загрузить подарок: ${error.message}`);
  }
}

function showError(message) {
  root.replaceChildren(el('div', { class: 'gift-error' }, [
    el('div', {}, [
      el('h1', {}, 'MOMENTO'),
      el('p', { text: message }),
      el('a', { class: 'btn btn-ghost', href: '/' }, 'На главную'),
    ]),
  ]));
}
