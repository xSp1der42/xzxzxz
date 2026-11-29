import { el } from './dom.js';

/** Тип медиа определяется из данных подарка, а не из расширения файла. */
export function mediaKind(photo) {
  const kind = String(photo?.kind || '');
  if (kind === 'gif' || photo?.mimeType === 'image/gif') return 'gif';
  if (kind === 'video' || String(photo?.mimeType || '').startsWith('video/')) return 'video';
  return 'image';
}

/**
 * Один узел для фото, GIF и видео. GIF остаётся анимированным, видео —
 * настоящим <video> с управлением в полноэкранном просмотре.
 */
export function mediaNode(photo, options = {}) {
  const { className = '', alt = '', controls = false, lazy = true, frame = false } = options;
  const kind = mediaKind(photo);
  const classes = ['media-node', `media-${kind}`, className].filter(Boolean).join(' ');
  let node;

  if (kind === 'video') {
    node = el('video', {
      class: classes,
      // Фрагмент помогает показать первый кадр без автовоспроизведения.
      src: frame ? `${photo.url}#t=0.1` : photo.url,
      preload: 'metadata',
      playsinline: true,
      muted: frame,
      controls,
      'aria-label': alt || 'Видео из альбома',
    });
  } else {
    node = el('img', {
      class: classes,
      src: photo.url,
      alt,
      loading: lazy ? 'lazy' : 'eager',
    });
  }

  if (!frame) return node;

  const badge = kind === 'image' ? null : el('span', {
    class: `media-badge media-badge-${kind}`,
    'aria-hidden': 'true',
  }, kind === 'gif' ? 'GIF' : '▶');
  return el('span', { class: `media-frame media-frame-${kind}` }, [node, badge]);
}
