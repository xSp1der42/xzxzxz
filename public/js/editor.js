import { apiRequest, editorTokenFromUrl } from './api.js';
import { el, clear, truncate, copyText } from './dom.js';
import { renderGift, THEME_LABELS } from './gift-render.js';
import { mediaNode } from './media.js';
import { STARTER_GIFT, STARTER_LETTERS, STARTER_MEMORIES } from './sample-texts.js';
import { buildOfflineGift, downloadHtml } from './offline-export.js';

const $ = (id) => document.getElementById(id);
let token = editorTokenFromUrl();
let state = null;
let currentPanel = 'overview';
let previewHandle = null;
let uploadCategoryId = '';
let photoFilter = 'all';

const PANEL_TITLES = {
  overview: 'Общие настройки', categories: 'Категории', photos: 'Фото, GIF и видео',
  letters: 'Письма', memories: 'Воспоминания', design: 'Оформление',
  access: 'Доступ и ссылки', preview: 'Предпросмотр',
};

const DESIGN_OPTIONS = [
  { value: 'classic', label: 'Классическое письмо' },
  { value: 'rose', label: 'Розовое' },
  { value: 'vintage', label: 'Винтажное' },
  { value: 'airy', label: 'Воздушное' },
];

const THEME_STYLES = {
  rose: 'linear-gradient(135deg,#fff9f6,#e9c4ca)',
  cream: 'linear-gradient(135deg,#fbf7ef,#d9bd8e)',
  garden: 'linear-gradient(135deg,#f4f8ef,#a8c39a)',
  vintage: 'linear-gradient(135deg,#f3ece2,#c5a284)',
  minimal: 'linear-gradient(135deg,#ffffff,#dedede)',
};

if (!token) {
  $('panel-overview').innerHTML = '<div class="panel-card"><h3>Ссылка редактора не найдена</h3><p>Откройте подарок по полной ссылке редактора, присланной при создании.</p><a class="btn btn-primary btn-small" href="/">На главную</a></div>';
} else {
  start().catch((error) => {
    toast(`Не удалось загрузить редактор: ${error.message}`, true);
    setSaveStatus('error', 'Ошибка загрузки');
  });
}

async function start() {
  await reload();
  bindEvents();
  setSaveStatus('saved', 'Сохранено');
}

// ── Загрузка и сохранение ──────────────────────────────────────────────

async function reload() {
  const data = await apiRequest('/api/editor/gift', { token });
  state = data;
  updateOverviewFields();
  renderStatus();
  renderCategories();
  renderPhotos();
  renderLetters();
  renderMemories();
  renderThemes();
  renderAccess();
  renderPreview();
}

function applyBundle(data) {
  if (!data) return;
  state.gift = data.gift;
  if (Array.isArray(data.categories)) state.categories = data.categories;
  if (Array.isArray(data.photos)) state.photos = data.photos;
  if (Array.isArray(data.letters)) state.letters = data.letters;
  if (Array.isArray(data.memories)) state.memories = data.memories;
  if (data.meta) state.meta = data.meta;
  renderStatus();
  renderAccess();
}

const STATUS_LABELS = {
  draft: 'Черновик — ссылка для мамы ещё не активна',
  published: 'Ссылка для мамы активна',
  hidden: 'Ссылка для мамы отключена',
};

function renderStatus() {
  if (!state?.gift) return;
  const status = state.gift.status;
  const box = $('status-info');
  clear(box);
  box.append(
    el('strong', {}, STATUS_LABELS[status] || status),
    el('span', {}, status === 'published'
      ? 'Отправьте ссылку маме — больше никто не сможет найти подарок в каталоге или поиске.'
      : 'Выберите нужный режим кнопкой ниже.'),
  );
  $('publish-btn').disabled = status === 'published';
  $('hide-btn').disabled = status === 'hidden';
  $('draft-btn').disabled = status === 'draft';
}

function updateOverviewFields() {
  document.querySelectorAll('[data-gift-field]').forEach((input) => {
    if (document.activeElement === input) return;
    const value = state.gift[input.dataset.giftField] ?? '';
    if (input.value !== value) input.value = value;
  });
}

const pendingFields = new Map();
let saveTimer = null;
let saving = false;

function queueField(field, value) {
  pendingFields.set(field, value);
  setSaveStatus('saving', 'Сохраняем…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 750);
}

async function flushSave() {
  if (saving || !pendingFields.size || !state) return;
  clearTimeout(saveTimer);
  saving = true;
  const batch = Object.fromEntries(pendingFields);
  pendingFields.clear();
  try {
    const data = await apiRequest('/api/editor/gift', { method: 'PATCH', token, body: batch });
    applyBundle(data);
    setSaveStatus('saved', 'Сохранено');
  } catch (error) {
    for (const [key, value] of Object.entries(batch)) {
      if (!pendingFields.has(key)) pendingFields.set(key, value);
    }
    setSaveStatus('error', 'Ошибка сохранения');
    toast(`Изменения не сохранены: ${error.message}`, true);
  } finally {
    saving = false;
    if (pendingFields.size) saveTimer = setTimeout(flushSave, 900);
  }
}

function setSaveStatus(kind, label) {
  const status = $('save-status');
  status.className = `save-status ${kind}`;
  status.querySelector('.status-label').textContent = label;
}

window.addEventListener('beforeunload', (event) => {
  if (pendingFields.size || saving) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// ── Общие события ──────────────────────────────────────────────────────

function bindEvents() {
  document.querySelectorAll('[data-gift-field]').forEach((input) => {
    input.addEventListener('input', () => queueField(input.dataset.giftField, input.value));
  });
  bindExampleChip('greeting-examples', 'greeting', STARTER_GIFT.greeting);
  bindExampleChip('final-message-examples', 'finalMessage', STARTER_GIFT.finalMessage);

  $('save-now').addEventListener('click', async () => {
    await flushSave();
    if (!pendingFields.size) toast('Все изменения сохранены');
  });

  document.querySelectorAll('.editor-nav [data-panel]').forEach((button) => {
    button.addEventListener('click', () => {
      closeSidebar();
      switchPanel(button.dataset.panel);
    });
  });
  $('mobile-editor-toggle').addEventListener('click', () => $('editor-sidebar').classList.toggle('open'));

  $('publish-btn').addEventListener('click', () => changeStatus('published'));
  $('hide-btn').addEventListener('click', () => changeStatus('hidden'));
  $('draft-btn').addEventListener('click', () => changeStatus('draft'));

  // Важно: не передавать событие клика как редактируемую запись —
  // иначе modal считает её существующей и шлёт PATCH с несуществующим id.
  $('add-category').addEventListener('click', () => openCategoryModal());
  $('add-letter').addEventListener('click', () => openLetterModal());
  $('add-memory').addEventListener('click', () => openMemoryModal());

  $('choose-files').addEventListener('click', () => $('file-input').click());
  $('dropzone').addEventListener('click', (event) => {
    if (event.target.id !== 'dropzone' && event.target.tagName !== 'H4') return;
    $('file-input').click();
  });
  $('dropzone').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      $('file-input').click();
    }
  });
  $('file-input').addEventListener('change', () => uploadFiles($('file-input').files));
  ['dragenter', 'dragover'].forEach((type) => {
    $('dropzone').addEventListener(type, (event) => {
      event.preventDefault();
      $('dropzone').classList.add('active');
    });
  });
  ['dragleave', 'drop'].forEach((type) => {
    $('dropzone').addEventListener(type, (event) => {
      event.preventDefault();
      $('dropzone').classList.remove('active');
    });
  });
  $('dropzone').addEventListener('drop', (event) => uploadFiles(event.dataTransfer.files));

  $('filter-category').addEventListener('change', (event) => {
    photoFilter = event.target.value;
    renderPhotos();
  });

  $('rotate-token').addEventListener('click', rotateToken);
  $('delete-gift').addEventListener('click', deleteGift);
  $('download-offline').addEventListener('click', downloadOfflineGift);
  $('print-pdf').addEventListener('click', printGiftPdf);
  $('clear-examples').addEventListener('click', clearExamples);
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      const value = $(button.dataset.copy).textContent;
      try {
        await copyText(value);
        toast('Ссылка скопирована');
      } catch {
        toast('Не удалось скопировать — выделите ссылку вручную', true);
      }
    });
  });

  $('refresh-preview').addEventListener('click', async () => {
    await reload();
    toast('Предпросмотр обновлён');
  });

  $('modal-close').addEventListener('click', () => $('edit-modal').close());
  $('modal-cancel').addEventListener('click', () => $('edit-modal').close());
  $('edit-modal').addEventListener('click', (event) => {
    if (event.target === $('edit-modal')) $('edit-modal').close();
  });
}

function bindExampleChip(containerId, field, value) {
  const container = $(containerId);
  if (!container) return;
  container.append(el('button', {
    class: 'example-chip', type: 'button', title: 'Вставить готовый текст и изменить его',
    onClick: () => {
      const input = document.querySelector(`[data-gift-field="${field}"]`);
      input.value = value;
      queueField(field, value);
      toast('Пример вставлен — замените слова своими');
    },
  }, 'Вставить пример'));
}

function closeSidebar() {
  $('editor-sidebar').classList.remove('open');
}

function switchPanel(name) {
  currentPanel = name;
  document.querySelectorAll('.panel').forEach((panel) => panel.classList.toggle('active', panel.id === `panel-${name}`));
  document.querySelectorAll('.editor-nav button').forEach((button) => button.classList.toggle('active', button.dataset.panel === name));
  $('panel-title').textContent = PANEL_TITLES[name] || '';
  if (name === 'design') renderThemes();
  if (name === 'preview') renderPreview();
  if (name === 'access') renderAccess();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function changeStatus(status) {
  await flushSave();
  try {
    const data = await apiRequest('/api/editor/gift', { method: 'PATCH', token, body: { status } });
    applyBundle(data);
    toast(status === 'published' ? 'Ссылка для мамы активна' : status === 'hidden' ? 'Ссылка для мамы отключена' : 'Подарок в черновиках');
  } catch (error) {
    toast(`Не удалось изменить статус: ${error.message}`, true);
  }
}

// ── Категории ──────────────────────────────────────────────────────────

function renderCategories() {
  const list = $('category-list');
  clear(list);
  if (!state.categories.length) {
    list.append(emptyState('▤', 'Пока нет категорий', 'Добавьте первый раздел — например, «Наши воспоминания» или «Детство».'));
    return;
  }
  state.categories.forEach((category, index) => {
    const count = state.photos.filter((photo) => photo.categoryId === category.id).length;
    list.append(itemCard({
      index,
      total: state.categories.length,
      title: category.title,
      subtitle: `${category.description ? `${truncate(category.description, 70)} · ` : ''}${count} медиафайл(ов)`,
      thumb: category.coverUrl,
      thumbKind: category.coverKind,
      onEdit: () => openCategoryModal(category),
      onDelete: () => confirmDelete('категорию', `«${category.title}»`, async () => {
        await apiRequest(`/api/editor/categories/${category.id}`, { method: 'DELETE', token });
        await reload();
        toast('Категория удалена');
      }),
      onMove: (direction) => moveItem('categories', index, direction),
    }));
  });
}

function openCategoryModal(category = null) {
  const photoOptions = [
    { value: '', label: 'Без обложки' },
    ...state.photos.map((photo) => ({
      value: photo.id,
      label: photo.caption || `Фотография ${photo.id.slice(0, 8)}`,
    })),
  ];
  openModal({
    title: category ? 'Редактировать категорию' : 'Новая категория',
    fields: [
      { name: 'title', label: 'Название', type: 'text', required: true, maxLength: 120, value: category?.title || '', placeholder: 'Например, Семейные фотографии' },
      { name: 'description', label: 'Описание', type: 'textarea', value: category?.description || '', placeholder: 'Несколько слов об этой главе альбома' },
      { name: 'coverPhotoId', label: 'Фотография обложки', type: 'select', options: photoOptions, value: category?.coverPhotoId || '' },
    ],
    onSubmit: async (values) => {
      const body = {
        title: values.title,
        description: values.description,
        coverPhotoId: values.coverPhotoId || null,
      };
      if (category) {
        await apiRequest(`/api/editor/categories/${category.id}`, { method: 'PATCH', token, body });
      } else {
        await apiRequest('/api/editor/categories', { method: 'POST', token, body });
      }
      await reload();
      toast(category ? 'Категория обновлена' : 'Категория добавлена');
    },
  });
}

// ── Фотографии ─────────────────────────────────────────────────────────

function renderPhotos() {
  const uploadSelect = $('upload-category');
  const previousUpload = uploadSelect.value || uploadCategoryId;
  clear(uploadSelect);
  uploadSelect.append(el('option', { value: '' }, 'Без категории'));
  state.categories.forEach((category) => uploadSelect.append(el('option', { value: category.id }, category.title)));
  uploadSelect.value = state.categories.some((category) => category.id === previousUpload) ? previousUpload : '';
  uploadCategoryId = uploadSelect.value;

  const filterSelect = $('filter-category');
  const previousFilter = filterSelect.value || photoFilter;
  clear(filterSelect);
  filterSelect.append(el('option', { value: 'all' }, 'Все фотографии'));
  state.categories.forEach((category) => filterSelect.append(el('option', { value: category.id }, category.title)));
  filterSelect.value = previousFilter === 'all' || state.categories.some((category) => category.id === previousFilter) ? previousFilter : 'all';
  photoFilter = filterSelect.value;

  const grid = $('photo-grid');
  clear(grid);
  const visible = state.photos.filter((photo) => photoFilter === 'all' || photo.categoryId === photoFilter);
  if (!visible.length) {
    grid.append(el('div', { class: 'empty-state', style: { gridColumn: '1 / -1' } }, [
      el('div', { class: 'empty-icon' }, '▧'),
      el('h4', {}, state.photos.length ? 'В этой категории пока пусто' : 'Медиафайлов пока нет'),
      el('p', {}, 'Загрузите фото, гифку или видео — они сохранятся в облачном хранилище и будут доступны с любого устройства.'),
    ]));
    return;
  }

  visible.forEach((photo) => {
    const globalIndex = state.photos.findIndex((item) => item.id === photo.id);
    const captionInput = el('input', {
      type: 'text', maxlength: '300', value: photo.caption || '', placeholder: 'Подпись…',
      'aria-label': 'Подпись к фотографии',
    });
    captionInput.addEventListener('change', async () => {
      try {
        await apiRequest(`/api/editor/photos/${photo.id}`, { method: 'PATCH', token, body: { caption: captionInput.value } });
        await reload();
      } catch (error) {
        toast(`Не удалось сохранить подпись: ${error.message}`, true);
      }
    });
    const categorySelect = el('select', { 'aria-label': 'Категория фотографии' });
    categorySelect.append(el('option', { value: '' }, 'Без категории'));
    state.categories.forEach((category) => categorySelect.append(el('option', {
      value: category.id, selected: category.id === photo.categoryId,
    }, category.title)));
    categorySelect.value = photo.categoryId || '';
    categorySelect.addEventListener('change', async () => {
      try {
        await apiRequest(`/api/editor/photos/${photo.id}`, {
          method: 'PATCH', token, body: { categoryId: categorySelect.value || null },
        });
        await reload();
        toast('Категория фотографии изменена');
      } catch (error) {
        toast(`Не удалось изменить категорию: ${error.message}`, true);
      }
    });

    grid.append(el('div', { class: 'photo-card' }, [
      mediaNode(photo, {
        alt: photo.caption || 'Момент из подарка', frame: true, controls: true,
      }),
      el('div', { class: 'photo-card-body' }, [
        captionInput,
        el('div', { class: 'photo-card-meta' }, [
          categorySelect,
          el('div', { class: 'photo-card-actions' }, [
            iconButton('↑', 'Переместить выше', () => moveItem('photos', globalIndex, -1), globalIndex === 0),
            iconButton('↓', 'Переместить ниже', () => moveItem('photos', globalIndex, 1), globalIndex === state.photos.length - 1),
            iconButton('×', 'Удалить фотографию', () => confirmDelete('фотографию', '', async () => {
              await apiRequest(`/api/editor/photos/${photo.id}`, { method: 'DELETE', token });
              await reload();
              toast('Фотография удалена');
            }), false, true),
          ]),
        ]),
      ]),
    ]));
  });
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const formData = new FormData();
  files.forEach((file) => formData.append('files', file));
  formData.append('categoryId', uploadCategoryId);
  formData.append('captions', JSON.stringify(files.map(() => '')));
  $('dropzone-title').textContent = `Загружаем ${files.length} файл(ов)…`;
  try {
    await apiRequest('/api/editor/photos/upload', { method: 'POST', token, formData });
    await reload();
    toast(`Загружено файлов: ${files.length}`);
  } catch (error) {
    toast(`Ошибка загрузки: ${error.message}`, true);
  } finally {
    $('dropzone-title').textContent = 'Перетащите фото, гифку или видео сюда';
    $('file-input').value = '';
  }
}

// ── Письма ─────────────────────────────────────────────────────────────

function renderLetters() {
  const list = $('letter-list');
  clear(list);
  if (!state.letters.length) {
    list.append(emptyState('✉', 'Писем пока нет', 'Напишите первое письмо — мама сможет открыть его как настоящий конверт.'));
    return;
  }
  state.letters.forEach((letter, index) => {
    list.append(itemCard({
      index,
      total: state.letters.length,
      title: letter.title,
      subtitle: truncate(letter.body, 90) || 'Пустое письмо',
      icon: '✉',
      onEdit: () => openLetterModal(letter),
      onDelete: () => confirmDelete('письмо', `«${letter.title}»`, async () => {
        await apiRequest(`/api/editor/letters/${letter.id}`, { method: 'DELETE', token });
        await reload();
        toast('Письмо удалено');
      }),
      onMove: (direction) => moveItem('letters', index, direction),
    }));
  });
}

function openLetterModal(letter = null) {
  openModal({
    title: letter ? 'Редактировать письмо' : 'Новое письмо',
    fields: [
      { name: 'title', label: 'Заголовок', type: 'text', required: true, maxLength: 140, value: letter?.title || '', placeholder: 'Например, Письмо из детства' },
      {
        name: 'body', label: 'Текст письма', type: 'textarea', tall: true,
        value: letter?.body || '', placeholder: 'Дорогая мама…',
        examples: STARTER_LETTERS.map((item, index) => ({ label: `Пример ${index + 1}`, text: item.body })),
      },
      { name: 'design', label: 'Оформление', type: 'select', options: DESIGN_OPTIONS, value: letter?.design || 'classic' },
    ],
    onSubmit: async (values) => {
      const body = { title: values.title, body: values.body, design: values.design };
      if (letter) {
        await apiRequest(`/api/editor/letters/${letter.id}`, { method: 'PATCH', token, body });
      } else {
        await apiRequest('/api/editor/letters', { method: 'POST', token, body });
      }
      await reload();
      toast(letter ? 'Письмо обновлено' : 'Письмо добавлено');
    },
  });
}

// ── Воспоминания ───────────────────────────────────────────────────────

function renderMemories() {
  const list = $('memory-list');
  clear(list);
  if (!state.memories.length) {
    list.append(emptyState('✺', 'Воспоминаний пока нет', 'Добавьте историю с датой и фотографией — она станет отдельной карточкой в альбоме.'));
    return;
  }
  state.memories.forEach((memory, index) => {
    list.append(itemCard({
      index,
      total: state.memories.length,
      title: memory.title,
      subtitle: `${memory.date ? `${memory.date} · ` : ''}${truncate(memory.story, 80) || 'Без описания'}`,
      thumb: memory.photoUrl,
      thumbKind: memory.photoKind,
      icon: '✺',
      onEdit: () => openMemoryModal(memory),
      onDelete: () => confirmDelete('воспоминание', `«${memory.title}»`, async () => {
        await apiRequest(`/api/editor/memories/${memory.id}`, { method: 'DELETE', token });
        await reload();
        toast('Воспоминание удалено');
      }),
      onMove: (direction) => moveItem('memories', index, direction),
    }));
  });
}

function openMemoryModal(memory = null) {
  const photoOptions = [
    { value: '', label: 'Без фотографии' },
    ...state.photos.map((photo) => ({
      value: photo.id,
      label: photo.caption || `Фотография ${photo.id.slice(0, 8)}`,
    })),
  ];
  openModal({
    title: memory ? 'Редактировать воспоминание' : 'Новое воспоминание',
    fields: [
      { name: 'title', label: 'Название', type: 'text', required: true, maxLength: 140, value: memory?.title || '', placeholder: 'Например, наше первое лето' },
      { name: 'date', label: 'Дата', type: 'date', value: memory?.date || '' },
      {
        name: 'story', label: 'История', type: 'textarea', value: memory?.story || '', placeholder: 'Что тогда произошло?',
        examples: STARTER_MEMORIES.map((item, index) => ({ label: `Пример ${index + 1}`, text: item.story })),
      },
      { name: 'photoId', label: 'Фотография', type: 'select', options: photoOptions, value: memory?.photoId || '' },
    ],
    onSubmit: async (values) => {
      const body = {
        title: values.title, story: values.story,
        date: values.date || null, photoId: values.photoId || null,
      };
      if (memory) {
        await apiRequest(`/api/editor/memories/${memory.id}`, { method: 'PATCH', token, body });
      } else {
        await apiRequest('/api/editor/memories', { method: 'POST', token, body });
      }
      await reload();
      toast(memory ? 'Воспоминание обновлено' : 'Воспоминание добавлено');
    },
  });
}

// ── Оформление ─────────────────────────────────────────────────────────

function renderThemes() {
  const grid = $('theme-grid');
  clear(grid);
  Object.entries(THEME_LABELS).forEach(([key, label]) => {
    const card = el('button', {
      class: `theme-card${state.gift.theme === key ? ' selected' : ''}`,
      type: 'button',
      onClick: async () => {
        if (state.gift.theme === key) return;
        try {
          const data = await apiRequest('/api/editor/gift', { method: 'PATCH', token, body: { theme: key } });
          applyBundle(data);
          renderThemes();
          renderPreview();
          toast('Оформление изменено');
        } catch (error) {
          toast(`Не удалось сменить тему: ${error.message}`, true);
        }
      },
    }, [
      el('div', { class: 'theme-preview', style: { background: THEME_STYLES[key] } }, [
        el('span', {}, label.split(' ')[0]),
      ]),
      el('strong', {}, label),
      el('small', {}, state.gift.theme === key ? 'Выбрана сейчас' : 'Нажмите, чтобы выбрать'),
    ]);
    grid.append(card);
  });
}

// ── Доступ ─────────────────────────────────────────────────────────────

function renderAccess() {
  if (!state?.meta) return;
  const momUrl = state.meta.momUrl || state.meta.publicUrl;
  $('editor-link').textContent = state.meta.editorUrl;
  $('public-link').textContent = momUrl;
  $('token-hint').textContent = `Текущий токен редактора заканчивается на «${state.meta.editorTokenHint}». После замены старая ссылка перестанет работать.`;
  $('open-public').href = momUrl;
}

async function rotateToken() {
  confirmAction({
    title: 'Создать новую ссылку редактора?',
    message: 'Старая ссылка сразу перестанет действовать. Сохраните новую ссылку в надёжном месте.',
    submitLabel: 'Создать новую ссылку',
    onConfirm: async () => {
      const result = await apiRequest('/api/editor/gift/rotate-editor-token', { method: 'POST', token });
      token = result.editorToken;
      history.replaceState({}, '', result.editorUrl);
      sessionStorage.setItem('momento_last_editor_token', token);
      await reload();
      try {
        await copyText(result.editorUrl);
        toast('Новая ссылка редактора создана и скопирована');
      } catch {
        toast('Новая ссылка создана — скопируйте её из раздела «Доступ»');
      }
    },
  });
}

function deleteGift() {
  confirmAction({
    title: 'Удалить подарок навсегда?',
    message: 'Будут удалены все фотографии, письма и воспоминания. Это действие нельзя отменить.',
    submitLabel: 'Удалить подарок',
    danger: true,
    onConfirm: async () => {
      await apiRequest('/api/editor/gift', { method: 'DELETE', token });
      sessionStorage.removeItem('momento_last_editor_token');
      window.location.assign('/');
    },
  });
}

async function clearExamples() {
  const lists = ['categories', 'letters', 'memories'];
  const count = lists.reduce((total, name) => total + state[name].length, 0);
  if (!count) {
    toast('Примеров уже нет');
    return;
  }
  confirmAction({
    title: 'Удалить все примеры?',
    message: `Будут удалены разделы, письма и воспоминания (${count} записей). Фотографии не тронутся.`,
    submitLabel: 'Удалить примеры',
    danger: true,
    onConfirm: async () => {
      for (const name of lists) {
        for (const item of [...state[name]]) {
          await apiRequest(`/api/editor/${name}/${item.id}`, { method: 'DELETE', token });
        }
      }
      await reload();
      toast('Примеры удалены — добавьте свои разделы');
    },
  });
}

async function printGiftPdf() {
  // Окно открываем синхронно, иначе браузер может заблокировать его как всплывающее.
  // Оно ведёт на отдельную страницу с CSP, разрешающим встроенный рендерер подарка.
  const win = window.open('/print.html', '_blank');
  if (!win) {
    toast('Разрешите всплывающие окна для этого сайта, чтобы сохранить PDF', true);
    return;
  }
  const button = $('print-pdf');
  const original = button.textContent;
  button.disabled = true;
  try {
    await waitForPrintWindow(win);
    await flushSave();
    const { html } = await buildOfflineGift(state, (message) => {
      button.textContent = message;
    });
    if (win.closed) throw new Error('Окно печати было закрыто');
    win.postMessage({ type: 'momento-print:html', html }, window.location.origin);
    win.focus();
  } catch (error) {
    win.close();
    toast(`Не удалось подготовить PDF: ${error.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function waitForPrintWindow(win) {
  return new Promise((resolve, reject) => {
    const origin = window.location.origin;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Окно печати не загрузилось'));
    }, 10_000);

    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    }
    function onMessage(event) {
      if (event.source !== win || event.origin !== origin) return;
      if (event.data?.type !== 'momento-print:ready') return;
      cleanup();
      resolve();
    }

    window.addEventListener('message', onMessage);
  });
}

async function downloadOfflineGift() {
  const button = $('download-offline');
  const hint = $('offline-hint');
  const original = button.textContent;
  button.disabled = true;
  try {
    await flushSave();
    const { html, filename, mediaCount } = await buildOfflineGift(state, (message) => {
      button.textContent = message;
    });
    downloadHtml(html, filename);
    hint.textContent = `Готово: ${filename}. Медиафайлов внутри: ${mediaCount}. Отправьте файл маме.`;
    toast('Офлайн-подарок скачан');
  } catch (error) {
    toast(`Не удалось собрать файл: ${error.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

// ── Предпросмотр ───────────────────────────────────────────────────────

function renderPreview() {
  if (!state) return;
  previewHandle?.destroy();
  previewHandle = renderGift($('preview-root'), {
    gift: state.gift, categories: state.categories, photos: state.photos,
    letters: state.letters, memories: state.memories,
  }, { preview: true, showMusic: false });
  $('preview-theme').textContent = THEME_LABELS[state.gift.theme] || 'Нежная розовая';
}

// ── Общие UI-компоненты ────────────────────────────────────────────────

function itemCard({ index, total, title, subtitle, thumb, thumbKind, icon, onEdit, onDelete, onMove }) {
  const thumbnail = thumb
    ? mediaNode({ url: thumb, kind: thumbKind }, { className: 'item-thumb', alt: '' })
    : el('div', { class: 'item-thumb letter' }, icon || '✦');
  return el('div', { class: 'item-card' }, [
    el('span', { class: 'position-badge' }, String(index + 1)),
    thumbnail,
    el('div', { class: 'item-info' }, [
      el('strong', { text: title }),
      el('span', { text: subtitle }),
    ]),
    el('div', { class: 'item-actions' }, [
      iconButton('↑', 'Выше', () => onMove(-1), index === 0),
      iconButton('↓', 'Ниже', () => onMove(1), index === total - 1),
      iconButton('✎', 'Редактировать', onEdit),
      iconButton('×', 'Удалить', onDelete, false, true),
    ]),
  ]);
}

function iconButton(symbol, label, onClick, disabled = false, danger = false) {
  return el('button', {
    class: `btn-icon${danger ? ' danger' : ''}`, type: 'button', title: label,
    'aria-label': label, disabled, onClick,
  }, symbol);
}

function emptyState(icon, title, description) {
  return el('div', { class: 'empty-state' }, [
    el('div', { class: 'empty-icon', 'aria-hidden': 'true' }, icon),
    el('h4', {}, title),
    el('p', {}, description),
  ]);
}

async function moveItem(collection, index, direction) {
  const target = index + direction;
  const items = state[collection];
  if (target < 0 || target >= items.length) return;
  const ids = items.map((item) => item.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  try {
    await apiRequest(`/api/editor/${collection}/reorder`, { method: 'POST', token, body: { ids } });
    await reload();
  } catch (error) {
    toast(`Не удалось изменить порядок: ${error.message}`, true);
  }
}

function openModal({ title, fields = [], message = '', submitLabel = 'Сохранить', danger = false, onSubmit }) {
  const dialog = $('edit-modal');
  $('modal-heading').textContent = title;
  $('modal-error').textContent = '';
  const container = $('modal-fields');
  clear(container);
  if (message) container.append(el('p', { style: { color: 'var(--muted)', marginTop: '0' }, text: message }));

  const inputs = {};
  if (fields.length) {
    const grid = el('div', { class: 'form-grid' });
    fields.forEach((field) => {
      const wrapper = el('div', { class: `field${field.type === 'textarea' ? ' wide' : ''}` });
      wrapper.append(el('label', { for: `modal-${field.name}` }, field.label));
      let input;
      if (field.type === 'textarea') {
        input = el('textarea', { class: `textarea${field.tall ? ' tall' : ''}`, id: `modal-${field.name}`, maxlength: String(field.maxLength || 8000) });
        input.value = field.value || '';
      } else if (field.type === 'select') {
        input = el('select', { class: 'select', id: `modal-${field.name}` });
        field.options.forEach((option) => input.append(el('option', { value: option.value }, option.label)));
        input.value = field.value || '';
      } else {
        input = el('input', { class: 'input', id: `modal-${field.name}`, type: field.type || 'text', maxlength: String(field.maxLength || 200) });
        input.value = field.value || '';
        if (field.type === 'date') input.max = '9999-12-31';
      }
      if (field.required) input.required = true;
      if (field.placeholder) input.placeholder = field.placeholder;
      inputs[field.name] = input;
      wrapper.append(input);
      if (field.examples?.length) {
        wrapper.append(el('div', { class: 'example-chips' }, field.examples.map((example) => el('button', {
          class: 'example-chip', type: 'button', title: 'Вставить текст-пример',
          onClick: () => {
            input.value = example.text;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          },
        }, example.label))));
      }
      grid.append(wrapper);
    });
    container.append(grid);
  }

  const submit = $('modal-submit');
  submit.textContent = submitLabel;
  submit.className = `btn btn-small ${danger ? '' : 'btn-primary'}`;
  if (danger) submit.style.background = '#a33446';
  else submit.style.background = '';

  const form = $('modal-form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    $('modal-error').textContent = '';
    const values = {};
    Object.entries(inputs).forEach(([name, input]) => { values[name] = input.value; });
    try {
      await onSubmit(values);
      dialog.close();
    } catch (error) {
      $('modal-error').textContent = error.message || 'Не удалось сохранить';
    } finally {
      submit.disabled = false;
    }
  };
  dialog.showModal();
}

function confirmDelete(noun, name, onConfirm) {
  confirmAction({
    title: `Удалить ${noun}?`,
    message: name ? `${name} будет удалён(а) без возможности восстановления.` : 'Это действие нельзя отменить.',
    submitLabel: 'Удалить',
    danger: true,
    onConfirm,
  });
}

function confirmAction({ title, message, submitLabel, danger, onConfirm }) {
  openModal({ title, message, submitLabel, danger, onSubmit: onConfirm });
}

function toast(message, isError = false) {
  const item = el('div', { class: `toast${isError ? ' error' : ''}`, text: message });
  $('toast-stack').append(item);
  setTimeout(() => item.remove(), 4200);
}
