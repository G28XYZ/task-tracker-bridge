# Исследование API YouGile, GitLab и NestJS

Дата проверки: 2026-07-15  
Назначение: фактическая база для `docs/technical-design.md`  
Метод: только первичные источники — официальная OpenAPI-схема, официальная документация и спецификация webhook.

## Краткий вывод

Двусторонний stateless bridge реализуем, но с двумя существенными ограничениями:

1. YouGile предоставляет идемпотентное создание Task, но его публичная схема регистрации webhook не предоставляет secret или custom header. Секрет придётся включать в callback URL и считать его bearer credential.
2. GitLab предоставляет стабильный ID повторной webhook-доставки, а в новых версиях — HMAC-подпись, но Issues API не документирует idempotency key для создания issue. Без общей блокировки строгую защиту от гонки нескольких реплик доказать нельзя.

## 1. YouGile REST API v2

Основные источники:

- [интерактивная документация YouGile REST API v2](https://yougile.com/api-v2);
- [официальная OpenAPI JSON-схема](https://yougile.com/api-json);
- [официальное руководство YouGile для коробочной версии](https://docs.yougile.com/docs/admin-guide-linux/api/).

### 1.1. Аутентификация и лимиты

Официальная документация требует передавать API key как `Authorization: Bearer <key>`. Ключ не ограничен сроком или общим числом запросов, но действует ограничение не более 50 запросов в минуту на компанию. У одного аккаунта может быть не более 30 активных ключей. Источник: [YouGile REST API v2, раздел «Как использовать»](https://yougile.com/api-v2) и [руководство администратора](https://docs.yougile.com/docs/admin-guide-linux/api/).

Практическое следствие: bridge нужен локальный rate limiter, а его бюджет должен учитывать `GET` перед каждым преобразованием, reconciliation и `PUT` служебного маркера.

### 1.2. Операции с задачами

OpenAPI описывает:

- `POST /api-v2/tasks` — создать Task;
- `GET /api-v2/tasks/{id}` — получить Task;
- `PUT /api-v2/tasks/{id}` — изменить Task.

`TaskDto`, `CreateTaskDto` и `UpdateTaskDto` содержат нужные для MVP поля: `title`, `description`, `completed`, `assigned`, `deadline`, `stickers`. Также присутствует объект `extensionData`, описанный как данные расширения. Источник: [официальная OpenAPI-схема YouGile](https://yougile.com/api-json), paths `/api-v2/tasks`, `/api-v2/tasks/{id}` и соответствующие schemas.

У `CreateTaskDto` есть `idempotencyKey`: описание схемы обещает, что повторный запрос с тем же ключом вернёт уже созданную задачу. Это позволяет безопасно строить ключ из стабильного GitLab identity, например `ttb:gitlab:<project-id>:<global-issue-id>`. Источник: [OpenAPI schema `CreateTaskDto`](https://yougile.com/api-json).

Пользовательские стикеры представлены объектом `stickerId → value`. Для свободного текстового поля допускается произвольная строка; значения `-` и `empty` имеют специальный смысл удаления и пустого стикера. Поэтому отдельный текстовый стикер подходит для хранения ссылки при условии предварительной проверки его лимита длины и доступности на всех синхронизируемых досках. Источник: [OpenAPI schemas `TaskDto`, `CreateTaskDto`, `UpdateTaskDto`](https://yougile.com/api-json).

### 1.3. Подписки на события

OpenAPI описывает создание и управление подписками:

- `POST /api-v2/webhooks`;
- `GET /api-v2/webhooks`;
- `PUT /api-v2/webhooks/{id}`.

`CreateWebhookDto` требует `url`, `event`, `filters`. В описании `event` указан формат `<тип_объекта>-<событие>` и поддержка JavaScript regexp. Для объектов `task` перечислены `created`, `deleted`, `restored`, `moved`, `renamed`, `updated`; пример `task-*` подписывает на все события задач. Источник: [OpenAPI schemas `CreateWebhookDto`, `WebhookDto`, `UpdateWebhookDto`](https://yougile.com/api-json).

В `CreateWebhookDto` нет поля secret, подписи или custom headers. Следовательно, официальный публичный контракт не даёт способа потребовать отдельный auth header от YouGile. Безопасный доступный вариант — высокоэнтропийный секрет в HTTPS callback URL, constant-time проверка на входе и полное маскирование URL в access/APM/application logs. Это вывод из отсутствия соответствующих полей в [официальной OpenAPI-схеме](https://yougile.com/api-json), а не заявленная YouGile схема аутентификации webhook.

`WebhookDto` содержит `lastSuccess`, `failuresSinceLastSuccess`, `disabled`, но OpenAPI не описывает исходящий request body, delivery ID, подпись, таймаут, график retry или точное условие отключения подписки. Источник: [OpenAPI schema `WebhookDto`](https://yougile.com/api-json). Эти свойства нельзя превращать в неподтверждённые гарантии доставки.

### 1.4. Что обязательно проверить на sandbox

Публичная спецификация не отвечает на следующие вопросы:

- точная схема payload событий `task-created`, `task-updated`, `task-moved`, `task-renamed`;
- есть ли стабильный уникальный delivery/event ID;
- какие изменения Task через REST порождают какие webhook;
- retry interval, timeout и условие disable;
- порядок и возможная коалесценция событий;
- лимит значения свободного текстового стикера;
- сохранение стикера при перемещении между досками;
- семантика merge/replace у `extensionData`.

До фиксации обезличенных реальных fixtures эти свойства должны считаться неизвестными.

## 2. GitLab REST API и webhooks

Основные источники:

- [GitLab Issues API](https://docs.gitlab.com/api/issues/);
- [GitLab webhook events](https://docs.gitlab.com/user/project/integrations/webhook_events/);
- [GitLab webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/).

### 2.1. Issues API

Официальный API предоставляет:

- `POST /projects/:id/issues` для создания;
- `GET /projects/:id/issues/:issue_iid` для получения;
- `PUT /projects/:id/issues/:issue_iid` для обновления.

Для MVP поддерживаются `title`, `description`, `due_date`, `assignee_ids`, а закрытие и повторное открытие выполняются через `state_event=close|reopen`. `description` ограничен 1 048 576 символами, `due_date` имеет формат `YYYY-MM-DD`. Источник: [GitLab Issues API, Create/Update an issue](https://docs.gitlab.com/api/issues/).

Project issue list поддерживает `search`, параметр `in`, `scope` и `state`. Это позволяет искать UUID из служебного маркера, после чего обязательно точно разобрать найденные descriptions, а не доверять полнотекстовому совпадению. Источник: [GitLab Issues API, List project issues](https://docs.gitlab.com/api/issues/).

Create Issue endpoint не документирует общий idempotency key. Параметр `iid` доступен только с повышенными правами администратора или owner и не является переносимой заменой идемпотентности. Поэтому вывод о невозможности строгого exactly-once create между несколькими репликами основан на публичном контракте [Create an issue](https://docs.gitlab.com/api/issues/).

### 2.2. Issue Hook

Work item/issue events отправляются при создании, редактировании, закрытии и повторном открытии. Для Issue заголовок имеет значение `X-Gitlab-Event: Issue Hook`; payload содержит `project.id`, `object_attributes.id`, `object_attributes.iid`, `state`, `action`, а также `changes`. Документированные `action`: `open`, `close`, `reopen`, `update`. Источник: [GitLab webhook events, Work item events](https://docs.gitlab.com/user/project/integrations/webhook_events/).

Практическое следствие: webhook достаточно для маршрутизации, но bridge всё равно должен читать свежий issue через REST, чтобы повтор старого payload не откатил состояние.

### 2.3. Дубликаты и идентификаторы доставки

GitLab прямо требует от receiver учитывать возможные дубликаты, в том числе после timeout. В delivery headers доступны:

- `Idempotency-Key` — уникальный ID, одинаковый для повторных доставок;
- `webhook-id` — тот же стабильный message ID в новых версиях;
- `X-Gitlab-Webhook-UUID` — ID конкретной доставки;
- `X-Gitlab-Event-UUID` — общий ID для рекурсивных webhooks.

Источник: [GitLab webhooks, Webhook receiver requirements и Delivery headers](https://docs.gitlab.com/user/project/integrations/webhooks/).

Без долговечного хранилища message ID можно держать только в ограниченном in-memory TTL-кеше. Поэтому он является оптимизацией, а не основой корректности; основа — маркер объекта, хеш состояния, diff и reconciliation.

### 2.4. Проверка подлинности

Для новых GitLab webhooks официальная документация рекомендует signing token. В GitLab 19.0 signing token введён, а в 19.1 стал generally available. GitLab следует Standard Webhooks и передаёт:

- `webhook-id`;
- `webhook-timestamp`;
- `webhook-signature` в формате одного или нескольких `v1,<base64-signature>`.

Подписывается строка `<message-id>.<timestamp>.<raw-body>` алгоритмом HMAC-SHA256. Ключ получают, удалив префикс `whsec_` из signing token и base64-декодировав остаток. Источник: [GitLab webhooks, Signing tokens](https://docs.gitlab.com/user/project/integrations/webhooks/).

Legacy secret передаётся как открытое значение `X-Gitlab-Token`; документация считает его более слабым вариантом. Во время миграции GitLab может передавать одновременно signing и legacy headers. Источник: [GitLab webhooks, Create a webhook и Backward compatibility](https://docs.gitlab.com/user/project/integrations/webhooks/).

Receiver должен проверять подпись по raw bytes, сравнивать constant-time и ограничивать возраст `webhook-timestamp`. Проверка timestamp — проектная защита от replay; конкретное окно задаёт bridge, а не GitLab.

### 2.5. Поведение receiver

GitLab рекомендует отвечать быстро `200`/`201`, учитывать дубликаты и не возвращать объёмный body. Медленные или нестабильные endpoints могут быть временно или постоянно отключены. Источник: [GitLab webhooks, Webhook receiver requirements и Auto-disabled webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/).

Это конфликтует с запретом долговечной очереди: ранний `2xx` допускает потерю события при падении процесса. Для MVP выбран синхронный путь с жёстким outbound timeout; если он не укладывается в webhook timeout, потребуется пересмотреть запрет очереди.

## 3. NestJS

Основные источники:

- [NestJS Raw Body](https://docs.nestjs.com/faq/raw-body);
- [NestJS Validation](https://docs.nestjs.com/techniques/validation);
- [NestJS Configuration](https://docs.nestjs.com/techniques/configuration).

NestJS позволяет включить доступ к raw request body через `NestFactory.create(AppModule, { rawBody: true })`, что необходимо для проверки GitLab HMAC по исходным байтам. Источник: [NestJS Raw Body](https://docs.nestjs.com/faq/raw-body).

Глобальный `ValidationPipe` поддерживает преобразование DTO, `whitelist` и отклонение неизвестных полей через `forbidNonWhitelisted`; эти опции подходят для проверки webhook envelope после аутентификации. Источник: [NestJS Validation](https://docs.nestjs.com/techniques/validation).

`@nestjs/config` поддерживает загрузку env и пользовательскую validate-функцию/схему на старте. Проектное требование — завершать процесс до открытия порта при отсутствии секретов, неверных URL, enum, UUID или mapping JSON. Источник: [NestJS Configuration](https://docs.nestjs.com/techniques/configuration).

## 4. Данные для web UI

Официальная OpenAPI-схема YouGile содержит read endpoints для Projects, Boards, Columns, Tasks/`task-list`, Users и пользовательских Stickers. Этого достаточно, чтобы BFF построил read-only project/board navigation, kanban, список задач и справочники отображения. Источник: [официальная OpenAPI-схема YouGile, раздел `paths`](https://yougile.com/api-json).

`TaskDto` содержит `columnId`, `title`, `description`, `completed`, `assigned`, `deadline`, `checklists`, `stickers`, `subtasks`, `idTaskCommon` и `idTaskProject`. `Deadline` содержит deadline, необязательную дату начала и признак времени; эти поля являются основанием для Gantt interval/milestone. Наличие поля в DTO не гарантирует, что оно всегда заполнено или что UI YouGile и REST API имеют полный функциональный паритет. Источник: [OpenAPI schemas `TaskDto` и `Deadline`](https://yougile.com/api-json).

Схема не предоставляет отдельного read-model endpoint «полная доска»: BFF должен агрегировать несколько ресурсов и учитывать pagination. При лимите 50 запросов в минуту на компанию наивный browser fan-out неприемлем; нужен server-side rate limiter, объединение одинаковых запросов и короткий недолговечный cache. Источник лимита: [YouGile REST API v2](https://yougile.com/api-v2).

В исследованной публичной схеме нет ресурса исторических snapshots/изменений, достаточного для точного burndown, cumulative flow или тренда количества задач во времени. Без собственной долговечной записи UI может честно показывать только графики текущего состояния и отдельные timestamps, доступные в текущих Task DTO. Это вывод из состава [официальной OpenAPI-схемы](https://yougile.com/api-json), а не гарантия отсутствия такой возможности в других редакциях YouGile.

YouGile API token должен оставаться на backend: официальный контракт использует bearer credential для вызова API и не предусматривает выдачу ограниченного browser token для этого bridge. Следовательно, frontend должен получать нормализованные DTO через защищённый same-origin BFF. Источник механизма авторизации: [YouGile REST API v2](https://yougile.com/api-v2).

## 5. Выводы для проектирования

| Вопрос | Подтверждённый механизм | Ограничение |
|---|---|---|
| Связь объектов | YouGile text sticker + GitLab description marker | Маркер может удалить пользователь; нужен repair/conflict flow |
| GitLab → YouGile create | YouGile `idempotencyKey` | Ключ должен быть детерминированным |
| YouGile → GitLab create | Search exact marker before/after `POST` | Нет атомарности между search и create |
| Повтор webhook | GitLab delivery ID + object hash/diff | YouGile delivery ID не документирован |
| Остановка цикла | `appliedHash` внутри обоих объектов + no-op diff | Hash нужно обновлять только после успешной цели |
| GitLab auth | HMAC signing token; legacy header fallback | Signing token зависит от версии GitLab |
| YouGile auth | Secret в HTTPS callback URL | Нативный webhook secret/header не документирован |
| Горизонтальное масштабирование | Stateless replicas технически возможны | Для строгой duplicate protection MVP — одна активная реплика |
| UI boards/tasks | Projects + Boards + Columns + Task list | Требуются BFF aggregation, pagination и rate limiting |
| Gantt | `deadline.startDate` и `deadline.deadline` | Задачи без дат нельзя искусственно размещать на шкале |
| Текущие графики | Агрегация одного board snapshot | Исторические тренды требуют долговечного хранилища |
| Browser security | Server-side YouGile bearer token | Токен нельзя включать в SPA; нужен защищённый BFF |

## 6. Не выдавать за гарантии

Следующие утверждения не подтверждены публичными первичными источниками и не должны попадать в реализацию без sandbox-теста или ответа vendor support:

- YouGile гарантированно повторяет webhook до успеха;
- webhook YouGile имеет уникальный delivery ID или подпись;
- payload YouGile всегда содержит полный Task;
- свободный текстовый стикер имеет достаточный для выбранного JSON лимит;
- GitLab issue search гарантированно индексирует текст внутри HTML-комментария;
- active-active без общего состояния никогда не создаёт два GitLab Issue;
- одновременные правки в обеих системах можно разрешить без потери данных по timestamp webhook;
- публичный REST API позволяет воспроизвести весь интерфейс и все права YouGile один в один;
- исторические графики можно корректно восстановить только из текущего состояния задач.
