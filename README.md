# Task Tracker Bridge

Stateless NestJS-сервис для двусторонней синхронизации YouGile Task и GitLab Issue через REST API и webhooks.

## Реализовано

- создание и обновление в обоих направлениях;
- связь через текстовый стикер YouGile и HTML-маркер GitLab;
- защита от циклов через SHA-256 хеш управляемого состояния;
- `idempotencyKey` при создании YouGile Task;
- reconciliation-поиск перед повторным созданием GitLab Issue;
- GitLab signing token и legacy `X-Gitlab-Token`;
- высокоэнтропийный секрет в callback URL YouGile;
- строгая env validation, retry временных HTTP-ошибок и JSON-логи;
- health endpoints.

Полное проектное решение: [docs/technical-design.md](docs/technical-design.md).  
Проверенные API-факты и открытые вопросы: [docs/research/integration-api-research.md](docs/research/integration-api-research.md).

## Запланированный web UI

Сервис должен отдавать React/TypeScript SPA и защищённый same-origin BFF. Первый UI-релиз read-only:

- выбор проекта и доски YouGile;
- kanban и табличное представление задач;
- карточка задачи и ссылка на связанный GitLab Issue;
- фильтры, поиск и сортировка;
- диаграмма Ганта по датам YouGile;
- графики текущего состояния доски.

YouGile API token остаётся только на backend. UI получает нормализованный `BoardSnapshot`, а не вызывает YouGile напрямую. Исторические trend/burndown-графики не входят в stateless-вариант: для них потребуется долговечное хранение снимков, что противоречит текущему запрету БД/Redis.

Архитектура UI/BFF, endpoints, безопасность, тестирование и критерии приёмки описаны в разделах 4.5, 8.4, 10.1–10.4 и 15–17 [технического проекта](docs/technical-design.md). Экраны и функциональный паритет детализированы в [UI-спецификации](docs/ui-specification.md).

## Локальный запуск

Требуется Node.js 20 или новее.

```bash
npm install
cp .env.example .env
# заполнить .env реальными тестовыми значениями
set -a && source .env && set +a
npm run start:dev
```

Проверка:

```bash
npm run build
npm test
npx tsc -p tsconfig.json --noEmit
```

## Webhook endpoints

- GitLab: `POST /webhooks/gitlab`;
- YouGile: `POST /webhooks/yougile/<YOUGILE_WEBHOOK_SECRET>`;
- liveness: `GET /health/live`;
- readiness: `GET /health/ready`.

Для GitLab нужно включить Issue events. В режиме `signing` сервис проверяет Standard Webhooks HMAC по raw body; в режиме `legacy-token` — заголовок `X-Gitlab-Token`.

Для YouGile следует зарегистрировать `task-*` с фильтром по синхронизируемым location/columns. Публичная OpenAPI-схема YouGile не фиксирует исходящий payload, поэтому до production нужно получить реальные обезличенные fixtures и при необходимости адаптировать `src/webhooks/webhook.schemas.ts`.

## Управляемые поля

| YouGile | GitLab |
|---|---|
| `title` | `title` |
| `description` | `description` без служебного маркера |
| `completed` | `state` |
| `deadline.deadline` | `due_date` |
| сопоставленные `assigned[]` | сопоставленные `assignees[]` |

Неизвестные исполнители второй системы сохраняются. Остальные поля bridge не изменяет.

## Эксплуатационные ограничения MVP

- Использовать одну активную реплику. GitLab Issues API не предоставляет документированный атомарный idempotency key для create issue.
- Не логировать полный YouGile callback URL: его сегмент является bearer credential.
- Закрепить `YOUGILE_LINK_STICKER_ID` на всех досках из scope.
- Проверить на sandbox фактические YouGile payload, retry, timeout и лимит текстового стикера.
- Сервис обрабатывает webhook синхронно, поскольку долговечной очереди по требованиям нет.
