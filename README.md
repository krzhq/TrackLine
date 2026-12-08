# Trackline

Trackline помогает добровольцам и координатору организовать поиск человека: собрать команду, отметить территорию на карте и обмениваться сообщениями и фотографиями. Общая карта показывает отметки и обследованные участки, а проверка заявок координатором помогает отделять действующие поиски от неподтверждённых.

## Возможности

- Пошаговая заявка и одобрение или отклонение главным координатором.
- Список доступных поисков, присоединение к команде и уведомления.
- Не более трёх незавершённых поисков одновременно.
- Отдельная карта 2ГИС для каждого поиска: точки, области и обследованные участки.
- Общий чат, личный чат автора с координатором, комментарии и фотографии к отметкам.
- Профиль участника и переключение между поисками.

## Структура

Один проект Next.js 15 + React 19 + TypeScript. Интерфейс находится в `app/` и `components/`, HTTP API — в `app/api/`, работа с базой — в `lib/local/`.

Данные хранятся в PostgreSQL по `DATABASE_URL`. Если эта переменная отсутствует, при локальной разработке используется `.data/trackline.sqlite`. На хостинге PostgreSQL обязателен. Аккаунты приложения находятся в `public.users`; вход работает через HTTP-only cookie. Карта и чаты обновляются HTTP-запросами каждые четыре секунды.

## Локальный запуск

Нужен Node.js 24.

```bash
npm ci
```

Скопируйте `.env.example` в `.env.local` и заполните нужные значения. В PowerShell:

```powershell
Copy-Item .env.example .env.local
npm.cmd run dev
```

Если `.env.local` уже настроен, сохраните его и просто выполните `npm run dev`.
Откройте http://localhost:3000. Остановка — Ctrl+C. Python и виртуальное окружение не требуются.

## Supabase PostgreSQL

В `DATABASE_URL` нужна строка `postgresql://...` из Supabase → Connect. Для Render используйте Session pooler. API-ключи Supabase для текущего входа и API приложения не требуются.

В Supabase SQL Editor выполните файл `supabase/trackline-public.sql`, если он есть у вас локально. Он содержит таблицы и сохранённые данные, поэтому исключён из Git. Для создания только схемы без личного дампа используйте `supabase/cloud/001_trackline.sql`.

В схеме `public` используются восемь таблиц: `users`, `sessions`, `searches`, `members`, `media`, `annotations`, `messages`, `notifications`.

Дополнительные команды выполняются вручную:

```bash
npm run db:check
npm run db:init
npm run db:import
```

`db:check` проверяет подключение; `db:init` создаёт схему и при заданном хеше — координатора; `db:import` переносит локальные данные SQLite в PostgreSQL. Обычный запуск сервера миграции не выполняет.

Единственный главный координатор — `poisk@gmail.com`. Начальный пароль задаётся хешем `TRACKLINE_COORDINATOR_PASSWORD_HASH`. При наличии готового аккаунта его пароль не меняется.

## Деплой

Приложение целиком размещается на Render: один Web Service Next.js обслуживает и интерфейс, и API. Отдельный frontend/backend-сервис не нужен. PostgreSQL размещается в Supabase; Supabase здесь используется как база данных, а не как хостинг приложения.

Подключите GitHub-репозиторий к Render и создайте Web Service из корня репозитория (Root Directory оставьте пустым). Настройки сборки и запуска:

- Runtime: Node.js 24.
- Build Command: `npm ci && npm run build`.
- Start Command: `npm run start -- --hostname 0.0.0.0 --port $PORT`.

В переменных окружения Render задайте:

- `DATABASE_URL` — строка PostgreSQL из Supabase → Connect; для Render используйте Session pooler.
- `DGIS_API_KEY` — ключ API 2ГИС.
- `TRACKLINE_COORDINATOR_PASSWORD_HASH` — при необходимости задать начальный пароль координатора.
- `FRONTEND_ORIGIN` — публичный URL Render-сервиса, если он отличается от origin запросов.
- `DATABASE_SSL_CA` — только если требуется переопределить встроенный сертификат Supabase.

SQL-схему и начальные данные настройте в Supabase согласно разделу «Supabase PostgreSQL» выше. После деплоя интерфейс и API доступны по одному публичному URL Render.

## Проверки

```bash
npm test
npm run build
```

`.env.local`, локальная база и SQL-дамп с личными данными не публикуются в Git.
