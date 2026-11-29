/** Единый клиент API. Никакие секреты во frontend не хранятся. */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, token, formData, headers: extraHeaders = {} } = options;
  const headers = { Accept: 'application/json', ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const response = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  if (response.status === 204) return null;

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const message = typeof data === 'object' && data?.error ? data.error : 'Не удалось выполнить запрос';
    const error = new Error(message);
    error.status = response.status;
    error.details = data?.details;
    throw error;
  }
  return data;
}

/** Создаёт подарок и возвращает токен редактора (показывается только один раз). */
export async function createGift(payload) {
  return apiRequest('/api/gifts', { method: 'POST', body: payload || {} });
}

export function editorTokenFromUrl() {
  const match = /^\/editor\/([^/]+)\/?$/.exec(window.location.pathname);
  return match ? decodeURIComponent(match[1]) : '';
}

export function slugFromUrl() {
  const match = /^\/gift\/([^/]+)\/?$/.exec(window.location.pathname);
  return match ? decodeURIComponent(match[1]) : '';
}
