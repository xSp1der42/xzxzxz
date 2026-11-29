import { el, clear, formatDate } from './dom.js';
import { mediaNode, mediaKind } from './media.js';

const THEME_LABELS = {
  rose: 'Нежная розовая', cream: 'Кремовая классика', garden: 'Цветочный сад',
  vintage: 'Винтажный альбом', minimal: 'Минимализм',
};

/**
 * Один рендерер используется и для страницы подарка, и для предпросмотра
 * в редакторе — поэтому предпросмотр максимально совпадает с результатом.
 * @returns {{destroy: () => void}}
 */
export function renderGift(root, data, options = {}) {
  const gift = data?.gift || {};
  const categories = Array.isArray(data?.categories) ? data.categories : [];
  const photos = Array.isArray(data?.photos) ? data.photos : [];
  const letters = Array.isArray(data?.letters) ? data.letters : [];
  const memories = Array.isArray(data?.memories) ? data.memories : [];

  clear(root);
  root.className = 'gift-page';
  root.dataset.theme = THEME_LABELS[gift.theme] ? gift.theme : 'rose';

  const listeners = [];
  const on = (target, event, handler, opts) => {
    target.addEventListener(event, handler, opts);
    listeners.push(() => target.removeEventListener(event, handler, opts));
  };

  // ── Приветствие ──────────────────────────────────────────────────────
  const hero = el('section', { class: 'gift-hero' }, [
    el('div', { class: 'gift-hero-inner' }, [
      el('div', { class: 'gift-eyebrow' }, 'Для самого дорогого человека'),
      el('h1', {}, [
        gift.title || 'История нашей любви',
        el('span', { class: 'name' }, gift.momName || 'Мама'),
      ]),
      el('div', { class: 'gift-divider', 'aria-hidden': 'true' }),
      gift.greeting ? el('p', { class: 'gift-greeting', text: gift.greeting }) : null,
      gift.senderName ? el('p', { class: 'gift-from', text: `С любовью, ${gift.senderName}` }) : null,
    ]),
    el('div', { class: 'gift-scroll', 'aria-hidden': 'true' }, 'листайте вниз'),
  ]);
  root.append(hero);

  // ── Категории ────────────────────────────────────────────────────────
  if (categories.length) {
    const categoryCards = el('div', { class: 'memory-grid' });
    categories.forEach((category) => {
      const cover = category.coverUrl
        ? mediaNode({ url: category.coverUrl, kind: category.coverKind }, {
          className: 'memory-photo', alt: `Обложка категории «${category.title}»`, frame: true,
        })
        : el('div', { class: 'memory-photo memory-photo-placeholder', 'aria-hidden': 'true' }, '✦');
      const card = el('button', {
        class: 'memory-card gift-reveal', type: 'button',
        style: { cursor: 'pointer', textAlign: 'left', padding: '0', border: '0' },
        onClick: () => {
          setFilter(category.id);
          gallerySection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      }, [
        cover,
        el('div', { class: 'memory-body' }, [
          el('span', { class: 'memory-date' }, 'Категория'),
          el('h3', { text: category.title }),
          category.description ? el('p', { text: category.description }) : null,
        ]),
      ]);
      categoryCards.append(card);
    });

    root.append(el('section', { class: 'gift-section' }, [
      el('div', { class: 'gift-section-inner' }, [
        el('div', { class: 'gift-section-head gift-reveal' }, [
          el('span', { class: 'gift-eyebrow' }, 'Страницы альбома'),
          el('h2', {}, ['Наши ', el('span', { class: 'italic' }, 'истории')]),
          el('p', { text: 'Каждая категория — отдельная глава нашей общей истории.' }),
        ]),
        categoryCards,
      ]),
    ]));
  }

  // ── Галерея ──────────────────────────────────────────────────────────
  let activeFilter = 'all';
  const galleryGrid = el('div', { class: 'gallery-grid' });
  const chipsRow = el('div', { class: 'category-chips' });
  const chipButtons = [];

  const allChip = el('button', { class: 'category-chip active', type: 'button', onClick: () => setFilter('all') }, 'Все фотографии');
  chipButtons.push({ id: 'all', node: allChip });
  chipsRow.append(allChip);
  categories.forEach((category) => {
    const chip = el('button', { class: 'category-chip', type: 'button', onClick: () => setFilter(category.id) }, category.title);
    chipButtons.push({ id: category.id, node: chip });
    chipsRow.append(chip);
  });

  photos.forEach((photo, index) => {
    const figure = el('figure', {
      class: 'gift-photo gift-reveal',
      dataset: { photoId: photo.id, categoryId: photo.categoryId || '', kind: mediaKind(photo) },
      style: { '--tilt': `${(index % 5) - 2}deg` },
      onClick: () => openLightbox(index),
    }, [
      mediaNode(photo, { alt: photo.caption || 'Момент из альбома', frame: true }),
      photo.caption ? el('figcaption', { text: photo.caption }) : null,
    ]);
    galleryGrid.append(figure);
  });

  const gallerySection = el('section', { class: 'gift-section', id: 'gallery' }, [
    el('div', { class: 'gift-section-inner' }, [
      el('div', { class: 'gift-section-head gift-reveal' }, [
        el('span', { class: 'gift-eyebrow' }, 'Фотографии'),
        el('h2', {}, ['Моменты, ', el('span', { class: 'italic' }, 'которые остались')]),
      ]),
      photos.length ? chipsRow : null,
      photos.length ? galleryGrid : el('p', { class: 'gift-greeting' }, 'Здесь появятся ваши фотографии.'),
    ]),
  ]);
  root.append(gallerySection);

  function setFilter(id) {
    activeFilter = id;
    chipButtons.forEach(({ id: chipId, node }) => node.classList.toggle('active', chipId === id));
    [...galleryGrid.children].forEach((node) => {
      node.classList.toggle('hidden', id !== 'all' && node.dataset.categoryId !== id);
    });
  }

  // ── Полноэкранный просмотр ───────────────────────────────────────────
  let lightboxIndex = 0;
  const lightbox = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Просмотр моментов альбома' }, [
    el('button', { class: 'lb-close', type: 'button', 'aria-label': 'Закрыть', onClick: closeLightbox }, '×'),
    el('button', { class: 'lb-nav prev', type: 'button', 'aria-label': 'Предыдущий момент', onClick: () => stepLightbox(-1) }, '‹'),
    el('div', { class: 'lb-media' }),
    el('button', { class: 'lb-nav next', type: 'button', 'aria-label': 'Следующий момент', onClick: () => stepLightbox(1) }, '›'),
    el('div', { class: 'lightbox-caption' }),
  ]);
  const lbMedia = lightbox.querySelector('.lb-media');
  const lbCaption = lightbox.querySelector('.lightbox-caption');

  function visiblePhotos() {
    return photos.filter((photo) => activeFilter === 'all' || photo.categoryId === activeFilter);
  }
  function renderLightbox() {
    const list = visiblePhotos();
    const photo = list[lightboxIndex];
    if (!photo) return closeLightbox();
    lbMedia.querySelector('video')?.pause();
    clear(lbMedia);
    lbMedia.append(mediaNode(photo, {
      className: 'lb-media-node', alt: photo.caption || 'Момент из альбома', controls: true, lazy: false,
    }));
    lbCaption.textContent = photo.caption || '';
  }
  function openLightbox(index) {
    const list = visiblePhotos();
    const localIndex = list.findIndex((photo) => photo.id === photos[index]?.id);
    lightboxIndex = Math.max(0, localIndex);
    renderLightbox();
    lightbox.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function closeLightbox() {
    lbMedia.querySelector('video')?.pause();
    lightbox.classList.remove('open');
    document.body.style.overflow = '';
  }
  function stepLightbox(direction) {
    const list = visiblePhotos();
    if (!list.length) return;
    lightboxIndex = (lightboxIndex + direction + list.length) % list.length;
    renderLightbox();
  }
  on(lightbox, 'click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  const keyHandler = (event) => {
    if (!lightbox.classList.contains('open')) return;
    if (event.key === 'Escape') closeLightbox();
    if (event.key === 'ArrowRight') stepLightbox(1);
    if (event.key === 'ArrowLeft') stepLightbox(-1);
  };
  document.addEventListener('keydown', keyHandler);
  listeners.push(() => document.removeEventListener('keydown', keyHandler));
  root.append(lightbox);

  // ── Воспоминания ─────────────────────────────────────────────────────
  if (memories.length) {
    const memoryGrid = el('div', { class: 'memory-grid' });
    memories.forEach((memory) => {
      memoryGrid.append(el('article', { class: 'memory-card gift-reveal' }, [
        memory.photoUrl
          ? mediaNode({ url: memory.photoUrl, kind: memory.photoKind }, {
            className: 'memory-photo', alt: memory.title, frame: true,
          })
          : null,
        el('div', { class: 'memory-body' }, [
          memory.date ? el('span', { class: 'memory-date', text: formatDate(memory.date) }) : null,
          el('h3', { text: memory.title }),
          memory.story ? el('p', { text: memory.story }) : null,
        ]),
      ]));
    });
    root.append(el('section', { class: 'gift-section section-tint' }, [
      el('div', { class: 'gift-section-inner' }, [
        el('div', { class: 'gift-section-head gift-reveal' }, [
          el('span', { class: 'gift-eyebrow' }, 'Воспоминания'),
          el('h2', {}, ['То, что ', el('span', { class: 'italic' }, 'не забыть')]),
        ]),
        memoryGrid,
      ]),
    ]));
  }

  // ── Письма-конверты ──────────────────────────────────────────────────
  if (letters.length) {
    const shelf = el('div', { class: 'letter-shelf' });
    letters.forEach((letter, index) => {
      const envelope = el('button', {
        class: 'envelope', type: 'button', 'aria-expanded': 'false',
        'aria-label': `Открыть письмо «${letter.title}»`,
      }, [
        el('span', { class: 'envelope-label' }, [
          el('span', { class: 'sealed', text: letter.title }),
          el('small', {}, `письмо ${String(index + 1).padStart(2, '0')}`),
        ]),
      ]);
      const paper = el('div', { class: 'letter-content' }, [
        el('div', { class: 'letter-content-inner' }, [
          el('div', { class: 'letter-paper', dataset: { design: letter.design || 'classic' } }, [
            el('h3', { text: letter.title }),
            el('p', { text: letter.body }),
          ]),
        ]),
      ]);
      on(envelope, 'click', () => {
        const open = envelope.classList.toggle('open');
        paper.classList.toggle('open', open);
        envelope.setAttribute('aria-expanded', String(open));
      });
      shelf.append(el('div', { class: 'envelope-wrap gift-reveal' }, [
        envelope, paper, el('p', { class: 'envelope-hint' }, 'нажмите, чтобы открыть'),
      ]));
    });
    root.append(el('section', { class: 'gift-section' }, [
      el('div', { class: 'gift-section-inner' }, [
        el('div', { class: 'gift-section-head gift-reveal' }, [
          el('span', { class: 'gift-eyebrow' }, 'Письма'),
          el('h2', {}, ['Слова, ', el('span', { class: 'italic' }, 'которые ждали')]),
        ]),
        shelf,
      ]),
    ]));
  }

  // ── Финальное послание ───────────────────────────────────────────────
  root.append(el('section', { class: 'gift-finale' }, [
    el('div', { class: 'gift-finale-inner gift-reveal' }, [
      el('div', { class: 'heart', 'aria-hidden': 'true' }, '♥'),
      el('h2', {}, ['Для тебя, ', el('span', { class: 'italic' }, gift.momName || 'мама')]),
      gift.finalMessage ? el('p', { text: gift.finalMessage }) : null,
      gift.senderName ? el('p', { class: 'signature', text: gift.senderName }) : null,
    ]),
  ]));

  // ── Фоновая музыка (только после действия пользователя) ───────────────
  if (options.showMusic !== false) {
    const music = createMusicController();
    const button = el('button', {
      class: 'music-toggle', type: 'button', 'aria-label': 'Включить фоновую музыку', title: 'Фоновая музыка',
      onClick: async () => {
        const playing = await music.toggle();
        button.classList.toggle('playing', playing);
        button.textContent = playing ? '♫' : '♪';
        button.setAttribute('aria-label', playing ? 'Выключить фоновую музыку' : 'Включить фоновую музыку');
      },
    }, '♪');
    root.append(button);
    listeners.push(() => music.stop());
  }

  // ── Анимации появления ───────────────────────────────────────────────
  const revealNodes = root.querySelectorAll('.gift-reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, root: options.preview ? root : null, rootMargin: '0px 0px -30px 0px' });
    revealNodes.forEach((node) => observer.observe(node));
    listeners.push(() => observer.disconnect());
  } else {
    revealNodes.forEach((node) => node.classList.add('is-visible'));
  }
  // Первый экран должен быть виден сразу.
  hero.querySelectorAll('.gift-reveal').forEach((node) => node.classList.add('is-visible'));

  return {
    destroy() {
      closeLightbox();
      listeners.forEach((off) => off());
      document.body.style.overflow = '';
    },
  };
}

/** Небольшая синтезированная мелодия через Web Audio API — без внешних файлов и ключей. */
function createMusicController() {
  const notes = [261.63, 329.63, 392.0, 523.25, 392.0, 329.63, 293.66, 349.23, 440.0, 587.33, 440.0, 349.23];
  let context = null;
  let master = null;
  let timer = null;
  let step = 0;
  let playing = false;

  function ensureContext() {
    if (context) return context;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    context = new AudioContextClass();
    master = context.createGain();
    master.gain.value = 0.0001;
    master.connect(context.destination);
    return context;
  }

  function note(frequency) {
    if (!context || !master) return;
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(0.16, now + 0.06);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(now);
    oscillator.stop(now + 1.3);
  }

  return {
    async toggle() {
      const ctx = ensureContext();
      if (!ctx) return false;
      if (playing) {
        this.stop();
        return false;
      }
      await ctx.resume();
      playing = true;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.exponentialRampToValueAtTime(0.34, ctx.currentTime + 1.2);
      note(notes[step % notes.length]);
      timer = window.setInterval(() => {
        step += 1;
        note(notes[step % notes.length]);
      }, 780);
      return true;
    },
    stop() {
      playing = false;
      if (timer) window.clearInterval(timer);
      timer = null;
      if (context && master) {
        const now = context.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      }
    },
  };
}

export { THEME_LABELS };
