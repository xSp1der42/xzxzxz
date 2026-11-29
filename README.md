# MOMENTO

**«Самые тёплые моменты заслуживают вечности»**

Платформа персональных цифровых подарков для мам: конструктор фотоальбома с категориями, письмами, воспоминаниями, темами оформления и уникальными ссылками.

Это рабочий MVP: данные и файлы сохраняются на сервере, подарки независимы друг от друга. Подарок **не публикуется в каталог**: он открывается только по случайной ссылке, которую вы отправляете маме. Страницы помечены `noindex`, поисковики их не добавляют.

---

## 1. Архитектура

```
Браузер (HTML5 + CSS3 + Vanilla JS, без фреймворков)
   │
   ├── GET  /                       главная
   ├── GET  /gift/:slug             страница подарка по ссылке для мамы
   └── GET  /editor/:editorToken    редактор
          │
          ▼
Node.js + Express REST API
   │
   ├── PostgreSQL                   подарки, категории, фото, письма, воспоминания
   └── S3-compatible storage        фотографии (MinIO / AWS S3 / R2 / B2)
```

Принципы:

- Фотографии **не** хранятся в базе и **не** хранятся только в браузере. В PostgreSQL лежит только `storage_key`.
- Браузер получает временные подписанные URL на изображения; bucket может быть приватным.
- В базе хранится **только SHA-256 хеш** токена редактора. Сам токен показывается один раз при создании/ротации.
- Идентификатор ссылки для мамы — 12 случайных байт (96 бит), токен редактора — 32 байта (256 бит). Никаких последовательных ID в ссылках.
- Каждый запрос к редактору проверяет токен на сервере; API чтения отдаёт только whitelist полей подарков с активной ссылкой и заголовок `X-Robots-Tag: noindex`.

---

## 2. Быстрый старт (рекомендуется: Docker Compose)

Нужны Docker и Docker Compose.

```bash
cd momento
cp .env.example .env
# При желании замените MEDIA_SIGNING_SECRET и SESSION_SECRET на случайные строки.
docker compose up -d --build
```

Откройте:

- сайт — <http://localhost:3000>
- MinIO Console — <http://localhost:9001> (`minioadmin` / `minioadmin`)
- API проверки — <http://localhost:3000/api/gifts> (должен вернуть 404/405, но не ошибку подключения к БД)

Если вы заходите на сайт не с того же компьютера, где запущен MinIO, задайте в `.env`:

```env
APP_BASE_URL=http://192.168.1.10:3000
S3_PUBLIC_ENDPOINT=http://192.168.1.10:9000
```

Иначе браузер не сможет загрузить подписанные ссылки на фотографии.

Остановка:

```bash
docker compose down
# с удалением данных:
docker compose down -v
```

---

## 3. Локальный запуск без Docker

### 3.1 PostgreSQL

Нужен PostgreSQL 14+. Создайте базу и пользователя:

```sql
CREATE USER momento WITH PASSWORD 'momento';
CREATE DATABASE momento OWNER momento;
```

Примените схему:

```bash
npm install
npm run db:migrate
```

### 3.2 Хранилище

**Вариант А — MinIO локально.** Запустите MinIO, создайте bucket `momento` и укажите в `.env`:

```env
STORAGE_DRIVER=s3
S3_BUCKET=momento
S3_ENDPOINT=http://localhost:9000
S3_PUBLIC_ENDPOINT=http://localhost:9000
S3_ACCESS_KEY_ID=minioadmin
S3_SECRET_ACCESS_KEY=minioadmin
S3_FORCE_PATH_STYLE=true
```

**Вариант Б — локальная папка (только для разработки).** Файлы всё равно сохраняются вне базы, но не в S3:

```env
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=./storage/media
MEDIA_SIGNING_SECRET=любая-длинная-случайная-строка
```

### 3.3 Запуск сервера

```bash
cp .env.example .env     # отредактируйте значения
npm run dev              # с автоперезапуском
# или
npm start
```

---

## 4. Переменные окружения

| Переменная | Назначение | Пример |
|---|---|---|
| `PORT` | Порт приложения | `3000` |
| `APP_BASE_URL` | Публичный адрес для генерации ссылок | `https://momento.ru` |
| `DATABASE_URL` | Подключение к PostgreSQL | `postgres://user:pass@host:5432/momento` |
| `STORAGE_DRIVER` | `s3` или `local` | `s3` |
| `S3_BUCKET` | Имя bucket | `momento` |
| `S3_REGION` | Регион | `us-east-1` |
| `S3_ENDPOINT` | Внутренний адрес S3/MinIO | `http://minio:9000` |
| `S3_PUBLIC_ENDPOINT` | Адрес S3 для браузера | `https://s3.example.com` |
| `S3_FORCE_PATH_STYLE` | Path-style адресация (нужна для MinIO/R2) | `true` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Ключи хранилища | — |
| `SIGNED_URL_TTL` | Срок жизни подписанных URL, сек | `86400` |
| `MEDIA_SIGNING_SECRET` | Секрет подписи локальных URL | `openssl rand -hex 32` |
| `MAX_UPLOAD_BYTES` | Максимальный размер файла | `12582912` |
| `MAX_FILES_PER_UPLOAD` | Файлов за один запрос | `10` |
| `MAX_PHOTOS_PER_GIFT` | Фото на один подарок | `200` |

Для AWS S3 оставьте `S3_ENDPOINT` и `S3_PUBLIC_ENDPOINT` пустыми — SDK использует стандартные адреса. Ключи можно передавать через IAM-роль, не указывая в `.env`.

---

## 5. Как пользоваться сервисом

1. На главной нажмите **«Создать подарок»**.
2. Откроется редактор по секретной ссылке вида `/editor/<43 символа>`. **Сохраните эту ссылку** (раздел «Доступ и ссылки»).
3. Заполните имя мамы, отправителя, заголовок, поздравление и финальное послание. Изменения сохраняются автоматически.
4. Добавьте категории, фото, GIF и видео (drag & drop или кнопка), письма и воспоминания. Готовые тексты-примеры можно переписать своими словами. Порядок меняется стрелками.
5. Выберите оформление и нажмите **«Активировать ссылку для мамы»**.
6. В разделе «Доступ и ссылки» скопируйте ссылку `/gift/<slug>` и отправьте её маме. Если сайт недоступен (например, без VPN в РФ), нажмите **«Скачать подарок файлом»** — получится один HTML-файл со всеми фото, GIF и видео внутри. Отправьте его маме в Telegram: подарок откроется без интернета, сайта и VPN. Кнопка **«Сохранить в PDF»** открывает тот же подарок в окне печати — выберите «Сохранить как PDF», чтобы получить файл, который принимают даже соцсети, не пропускающие HTML (видео в PDF станет кадром).

Подарок не появляется в каталоге: открыть его можно только по этой ссылке. Ссылку можно отключить, вернуть подарок в черновик, продолжить редактировать или полностью удалить вместе с файлами.

### Терминология ссылок

| Ссылка | Кому | Возможности |
|---|---|---|
| `/editor/<token>` | Создателю | Полное редактирование, активация ссылки, ротация токена, удаление |
| `/gift/<slug>` | Маме | Только просмотр по личной ссылке. Редактирование невозможно |

---

## 6. REST API

Все ответы — JSON. Ошибки: `{ "error": "..." }`.

### Создание и чтение по ссылке для мамы

| Метод | Путь | Описание |
|---|---|---|
| `POST` | `/api/gifts` | Создать подарок; возвращает `editorToken`, `editorUrl`, `momUrl` (и `publicUrl` для совместимости) |
| `GET` | `/api/public/gifts/:slug` | Получить подарок с активной ссылкой (без служебных полей) |

### Редактор (заголовок `Authorization: Bearer <editorToken>` на каждый запрос)

| Метод | Путь | Описание |
|---|---|---|
| `GET` | `/api/editor/gift` | Получить все данные подарка + метаданные ссылок |
| `PATCH` | `/api/editor/gift` | Обновить поля `momName`, `senderName`, `title`, `greeting`, `finalMessage`, `theme`, `status` |
| `DELETE` | `/api/editor/gift` | Удалить подарок и его файлы |
| `POST` | `/api/editor/gift/rotate-editor-token` | Отозвать старый и создать новый токен |
| `POST` | `/api/editor/categories` | Создать категорию |
| `PATCH` | `/api/editor/categories/:id` | Изменить категорию, включая `coverPhotoId` |
| `DELETE` | `/api/editor/categories/:id` | Удалить категорию |
| `POST` | `/api/editor/categories/reorder` | Поменять порядок: `{ "ids": [...] }` |
| `POST` | `/api/editor/photos/upload` | Multipart: `files`, `categoryId`, `captions` |
| `PATCH` | `/api/editor/photos/:id` | Подпись и категория фотографии |
| `DELETE` | `/api/editor/photos/:id` | Удалить фотографию |
| `POST` | `/api/editor/photos/reorder` | Поменять порядок фотографий |
| `POST` `/PATCH` `/DELETE` | `/api/editor/letters...` | CRUD писем |
| `POST` `/PATCH` `/DELETE` | `/api/editor/memories...` | CRUD воспоминаний |
| `POST` | `/api/editor/letters/reorder`, `/api/editor/memories/reorder` | Поменять порядок |

Пример создания:

```bash
curl -X POST https://momento.ru/api/gifts \
  -H 'Content-Type: application/json' \
  -d '{"momName":"Анна","senderName":"Саша","title":"Для мамы"}'
```

---

## 7. Безопасность

- **Токены.** 256 бит энтропии, только хеш в БД, сравнение за константное время, мгновенная ротация.
- **Изоляция.** Каждый `id` проверяется на принадлежность подарку (`WHERE id = $1 AND gift_id = $2`). Чужой подарок вернёт 404.
- **API по ссылке для мамы.** Возвращает только подарки с активной ссылкой и только разрешённые поля. Токен, хеши, статус и чужие данные не отдаются; ответы страниц и API помечены `noindex`.
- **SQL Injection.** Все запросы параметризованы; динамические имена колонок берутся только из жёстко заданных whitelist.
- **XSS.** Клиентский рендерер использует `textContent` и DOM API, а не `innerHTML` для пользовательских данных. CSP и `no-referrer` дополнительно ограничивают риск.
- **Загрузки.** Проверка MIME и реального формата через `sharp`, рекодинг в WebP, удаление метаданных, лимит размера/количества/пикселей, уникальные ключи的对象 хранилища.
- **Доступ к файлам.** Подписанные URL с HMAC (локальный режим) или presigned GET (S3). Прямой путь к файлу ничего не отдаёт без подписи.
- **Rate limiting.** Глобальный лимит + отдельные лимиты на создание, чтение, запись и загрузку.
- **Секреты.** Все ключи только на сервере, во frontend не попадают.

Токен редактора передаётся в URL, поэтому на VPS включите HTTPS и при необходимости отключите логирование полного адреса запроса в Nginx (`access_log off` для location `/editor/`), чтобы ссылка не попадала в логи.

Рекомендуется после развёртывания заменить все значения по умолчанию в `.env` и docker-compose.

---

## 8. Тесты

```bash
npm run check              # проверка синтаксиса JS
npm run test:unit          # токены, валидация, изображения, подписи, XSS-рендерер
npm run test:integration   # реальный PostgreSQL + весь REST API (embedded binary)
```

Интеграционный тест поднимает временный PostgreSQL, применяет `db/schema.sql`, запускает сервер и проверяет создание, изоляцию, загрузку фото, публикацию, ротацию токена и удаление.

---

## 9. Развёртывание на Render (без настроек)

Создайте **New Web Service** → репозиторий `xzxzxz`, ветка `main`, Language: **Docker**, Root Directory — пусто. Переменные окружения заполнять не нужно: контейнер сам поднимает PostgreSQL и хранит файлы внутри себя, а адрес ссылок берёт из `RENDER_EXTERNAL_HOSTNAME`.

⚠️ На бесплатном плане диск временный: после рестарта/простоя данные и подарки исчезнут. Для постоянного хранения используйте VPS + Docker Compose (ниже) или подключите внешние PostgreSQL и S3.

---

## 10. Развёртывание на VPS

### Вариант A — Docker Compose (проще)

1. Установите Docker и Compose плагин.
2. Скопируйте проект на сервер.
3. Создайте `.env` с **реальными** секретами и публичными адресами:

```env
APP_BASE_URL=https://momento.ru
S3_ENDPOINT=http://minio:9000
S3_PUBLIC_ENDPOINT=https://s3.momento.ru
MEDIA_SIGNING_SECRET=<openssl rand -hex 32>
SESSION_SECRET=<openssl rand -hex 32>
```

4. `docker compose up -d --build`.
5. Настройте Nginx (ниже) и HTTPS через Let's Encrypt.
6. Пробросьте `s3.momento.ru` на `localhost:9000` (или используйте Managed S3/R2 — тогда MinIO не нужен).

### Вариант B — systemd + локальные процессы

1. Установите Node.js 20+, PostgreSQL и S3-совместимое хранилище.
2. `npm ci --omit=dev`, `cp .env.example .env`, заполнить `.env`.
3. `npm run db:migrate`.
4. Создайте `/etc/systemd/system/momento.service`:

```ini
[Unit]
Description=MOMENTO
After=network.target postgresql.service

[Service]
Type=simple
User=momento
WorkingDirectory=/srv/momento
EnvironmentFile=/srv/momento/.env
ExecStart=/usr/bin/node src/server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

5. `systemctl enable --now momento`.

### Пример Nginx

```nginx
server {
    listen 80;
    server_name momento.ru;

    client_max_body_size 15m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Затем: `certbot --nginx -d momento.ru`.

### Резервные копии

```bash
# База
pg_dump "$DATABASE_URL" > momento-$(date +%F).sql

# Файлы (S3)
mc mirror local/momento ./backup-momento-media

# Файлы (локальный режим)
tar -czf media-$(date +%F).tar.gz ./storage/media
```

При восстановлении сначала поднимите БД и хранилище, затем примените `npm run db:migrate`.

---

## 11. Добавление новых тем оформления

1. Добавьте значение в `THEMES` в `src/utils/validation.js`.
2. Расширьте `CHECK` для колонки `gifts.theme` в `db/schema.sql` и выполните миграцию на сервере:

```sql
ALTER TABLE gifts DROP CONSTRAINT IF EXISTS gifts_theme_check;
ALTER TABLE gifts ADD CONSTRAINT gifts_theme_check
  CHECK (theme IN ('rose','cream','garden','vintage','minimal','НОВАЯ_ТЕМА'));
```

3. Добавьте запись в `THEME_LABELS` и `THEME_STYLES` в `public/js/gift-render.js` / `public/js/editor.js`.
4. Добавьте блок переменных в `public/css/styles.css`:

```css
.gift-page[data-theme='НОВАЯ_ТЕМА'] {
  --g-bg: ...; --g-pink: ...; --g-accent: ...; --g-wine: ...; --g-ink: ...;
}
```

---

## 12. Структура проекта

```
momento/
├── db/schema.sql              # схема PostgreSQL
├── public/
│   ├── index.html             # главная
│   ├── editor.html            # редактор
│   ├── gift.html              # страница подарка только по ссылке для мамы
│   ├── assets/                # локальные SVG-иллюстрации демо-альбома
│   ├── css/styles.css         # вся дизайн-система + 5 тем
│   └── js/
│       ├── api.js             # REST-клиент
│       ├── dom.js             # безопасные DOM-помощники
│       ├── app.js             # главная
│       ├── editor.js          # редактор, автосохранение
│       ├── gift.js            # загрузка подарка по ссылке для мамы
│       ├── gift-render.js     # общий рендерер + музыка
│       ├── media.js           # фото / анимированные GIF / видео
│       ├── offline-export.js  # экспорт подарка в один HTML без сайта
│       └── sample-texts.js    # редактируемые тексты-примеры
├── src/
│   ├── server.js              # Express, статику и API
│   ├── config.js, db.js
│   ├── routes/                # public / editor / upload
│   ├── services/              # storage / images / gifts
│   └── middleware/            # auth / security / errors
├── scripts/                   # миграция и тесты
├── docker-compose.yml
├── Dockerfile
└── .env.example
```

---

## 13. Известные ограничения MVP

- Один процесс приложения; in-memory rate limiter рассчитан на один инстанс. При горизонтальном масштабировании замените его на Redis.
- Фоновая музыка синтезируется через Web Audio API после нажатия кнопки — внешние аудиофайлы и ключи не нужны.
- Демо-иллюстрации на главной — локальные SVG, не данные пользователей.
- Восстановление удалённого подарка невозможно (удаляются и записи, и файлы).

Для коммерческой эксплуатации добавьте почтовую верификацию создателя, постоянные сессии и мониторинг — но базовая изоляция и безопасность ссылок уже реализованы.
