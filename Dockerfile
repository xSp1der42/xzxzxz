FROM node:22-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libssl3 \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# initdb отказывается работать от root — запускаем всё от обычного пользователя.
RUN useradd -m -u 10001 appuser && chown -R appuser:appuser /app

ENV NODE_ENV=production
ENV PORT=10000
EXPOSE 10000

USER appuser

# Всё в одном контейнере: встроенный PostgreSQL + локальное хранилище.
# Никаких внешних БД, S3 и переменных окружения не требуется.
CMD ["node", "scripts/dev-all.js"]
