# YouGile ↔ GitLab Task Tracker Bridge

Статус: проектное решение для реализации MVP  
Стек: TypeScript, Node.js, NestJS, React, Vite  
Режим: двусторонняя синхронизация, без БД, Redis и внешней очереди

## 1. Назначение

Сервис принимает webhooks о создании и изменении YouGile Task или GitLab Issue, получает актуальный объект через REST API, преобразует управляемые поля и создаёт либо обновляет связанный объект во второй системе. Тот же процесс отдаёт web UI и защищённый BFF-интерфейс для просмотра проектов, досок, задач, диаграммы Ганта и аналитики текущего состояния YouGile.

Экранные требования, матрица паритета просмотра и UI-критерии приёмки вынесены в [функциональную спецификацию web UI](ui-specification.md).

Связь и служебное состояние синхронизации хранятся только в YouGile Task и GitLab Issue. Экземпляр сервиса можно перезапустить без восстановления локального состояния.

## 2. Цели и границы MVP

В MVP входят:

- создание GitLab Issue из YouGile Task;
- создание YouGile Task из GitLab Issue;
- двустороннее обновление названия, описания, состояния и срока;
- необязательное сопоставление исполнителей через конфигурацию;
- проверка подлинности webhooks;
- защита от повторной доставки, повторного создания и циклических обновлений;
- повторяемые исходящие запросы, структурированные логи, health endpoints и метрики;
- конфигурация и секреты только через переменные окружения;
- встроенная read-only SPA на React/TypeScript, отдаваемая NestJS;
- проекты и доски YouGile, kanban-представление, список задач, карточка задачи, фильтры и поиск;
- диаграмма Ганта по `deadline.startDate`/`deadline.deadline`;
- графики текущего состояния: задачи по колонкам, выполненные/активные, просроченные и загрузка по исполнителям;
- переход из задачи к связанному GitLab Issue, если служебная связь существует.

Не входят в MVP:

- синхронизация комментариев, вложений, чек-листов, времени и подзадач;
- удаление объектов во второй системе;
- историческая массовая миграция;
- интерактивное разрешение конфликтов;
- гарантия exactly-once между несколькими одновременно активными репликами;
- хранение аудита внутри сервиса;
- полное воспроизведение всех функций интерфейса YouGile, которые отсутствуют в публичном REST API;
- редактирование, drag-and-drop, комментарии и загрузка файлов из нового UI в первой версии;
- исторические trend/burndown-графики, для которых требуется сохранять снимки во времени;
- offline-режим и долговечный server-side cache.

Удаление в источнике не должно автоматически удалять объект-пару. Оно логируется как неподдерживаемое событие. Политику архивирования/закрытия следует согласовать отдельно.

## 3. Подтверждённые ограничения API

1. YouGile REST API v2 использует `Authorization: Bearer <key>`, ограничивает частоту запросов значением 50 в минуту на компанию и предоставляет `POST /tasks`, `GET /tasks/{id}`, `PUT /tasks/{id}`. В `CreateTaskDto` есть `idempotencyKey`: повторный запрос с тем же ключом возвращает ранее созданную задачу. У задачи доступны `title`, `description`, `completed`, `deadline`, `assigned`, пользовательские `stickers` и `extensionData`. См. [официальную документацию YouGile REST API v2](https://yougile.com/api-v2) и [руководство для коробочной версии](https://docs.yougile.com/docs/admin-guide-linux/api/).
2. Подписка YouGile задаётся URL, шаблоном события и фильтрами. Для задач доступны события семейства `task-*`, однако официальная схема `CreateWebhookDto` не содержит webhook secret или пользовательских заголовков. Это влияет на выбранный способ проверки секрета.
3. GitLab Issues API предоставляет создание и обновление issue через `POST /projects/:id/issues` и `PUT /projects/:id/issues/:issue_iid`; состояние меняется через `state_event=close|reopen`. См. [GitLab Issues API](https://docs.gitlab.com/api/issues/).
4. GitLab Issue Hook содержит `project.id`, `object_attributes.iid`, `action`, состояние и изменённые поля. События issue включают открытие, обновление, закрытие и повторное открытие. См. [GitLab webhook events](https://docs.gitlab.com/user/project/integrations/webhook_events/).
5. GitLab передаёт постоянный для повторных доставок идентификатор в `webhook-id`/`Idempotency-Key`. В GitLab 19.0+ доступна HMAC-SHA256 подпись; legacy secret передаётся открытым значением в `X-Gitlab-Token`. См. [GitLab webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/).

Подробные выдержки и ссылки собраны в [исследовании API](research/integration-api-research.md).

## 4. Основные проектные решения

### 4.1. Webhook — сигнал, REST API — источник истины

Тело webhook используется только для аутентификации, маршрутизации и извлечения идентификатора. Перед преобразованием сервис всегда запрашивает текущую версию объекта через API источника.

Это уменьшает зависимость от различий версий webhook payload, объединяет несколько быстро следующих событий и не позволяет устаревшему повторному webhook откатить объект к старому состоянию.

### 4.2. Выполнение внутри HTTP-запроса

Без долговечной очереди ответ `2xx` до завершения синхронизации создаёт окно потери события при падении процесса. Поэтому MVP обрабатывает событие синхронно и отвечает успехом только после подтверждения целевой системой.

Исходящие таймауты и число повторов должны укладываться в таймаут отправителя webhook. Если это невозможно обеспечить в эксплуатации, следующая версия потребует разрешения на долговечную очередь.

### 4.3. Доставка at-least-once, эффект effectively-once

Webhooks могут повторяться. Корректность строится не на локальном списке обработанных событий, а на:

- детерминированной связи внутри объектов;
- `idempotencyKey` при создании YouGile Task;
- поиске точного маркера перед созданием GitLab Issue;
- сравнении канонического состояния до `PUT`;
- служебном хеше применённого состояния;
- локальном keyed mutex и небольшом in-memory TTL-кеше только как оптимизации.

Кеш не является источником истины и может быть утрачен при рестарте.

### 4.4. Одна активная реплика в MVP

GitLab Issues API не документирует идемпотентный ключ создания issue. Две реплики могут одновременно выполнить `search → not found → create` для одной YouGile Task. Без общего хранилища или распределённой блокировки полностью закрыть эту гонку нельзя.

Поэтому production-конфигурация MVP должна использовать `replicas: 1`. Сервис остаётся stateless; ограничение относится только к конкурентной обработке. Для active-active потребуется одно из следующего:

- разрешить внешнюю координацию/очередь;
- получить подтверждённый GitLab-механизм атомарной идемпотентности;
- принять редкий риск дубля и выполнять reconciliation.

### 4.5. UI читает live-состояние через BFF

Браузер не обращается к YouGile напрямую и никогда не получает `YOUGILE_API_TOKEN`. NestJS предоставляет небольшой read-only BFF-интерфейс, который агрегирует YouGile Projects, Boards, Columns, Tasks, Users и Stickers в собственную стабильную модель представления.

UI не является отдельной копией данных. Источником истины остаётся YouGile REST API, а полученный снимок существует только:

- в памяти текущего HTTP-запроса;
- в необязательном коротком in-memory cache для объединения одинаковых запросов;
- в памяти браузера до обновления страницы.

Независимые реплики могут иметь разные краткоживущие кеши: они не участвуют в синхронизации и не влияют на корректность. Каждый ответ содержит `generatedAt` и `sourceUpdatedAt`, если источник предоставляет timestamp, чтобы UI мог показать свежесть данных.

Из-за лимита YouGile 50 запросов в минуту на компанию BFF обязан объединять параллельные одинаковые запросы, ограничивать конкуренцию, поддерживать пагинацию и возвращать `429/503` с понятным состоянием UI вместо бесконтрольного fan-out.

## 5. Модель связи

### 5.1. YouGile Task

На каждой синхронизируемой доске создаётся отдельный пользовательский стикер типа «свободное текстовое поле». Его ID задаётся в `YOUGILE_LINK_STICKER_ID`.

Значение:

```text
ttb:v1:{"gitlabProjectId":"123","gitlabIssueIid":42,"appliedHash":"sha256:<base64url>"}
```

Почему отдельный стикер:

- поле хранится внутри задачи и доступно через Task API;
- пользовательское описание не приходится загрязнять служебным текстом;
- связь можно увидеть и восстановить вручную;
- фильтр/парсер может строго отличить служебное значение от пользовательских данных.

Если задача перемещается на доску, где этот стикер недоступен, синхронизация останавливается с диагностируемой ошибкой конфигурации. До разработки нужно проверить на тестовой компании максимальную длину значения и поведение стикера при перемещении между досками.

`extensionData` рассматривается как запасной вариант, но не выбран по умолчанию: официальная схема описывает его лишь как «данные расширений» и не фиксирует правила слияния, лимит размера и пользовательскую доступность.

### 5.2. GitLab Issue

В конец `description` добавляется один HTML-комментарий:

```html
<!-- ttb:v1 {"yougileTaskId":"4f6f0391-0f94-4d30-9b0e-99430a36d4fb","appliedHash":"sha256:<base64url>"} -->
```

Парсер должен:

- принимать только версию `v1` и строгую схему JSON;
- требовать ровно один валидный маркер;
- сохранять весь пользовательский текст и заменять только маркер;
- считать несколько разных маркеров конфликтом;
- не доверять project ID из входящего URL, если он не входит в разрешённую конфигурацию.

Удалённый или повреждённый маркер — не повод молча создать новый объект. Сервис сначала выполняет поиск/восстановление связи, а при неоднозначности возвращает ошибку и пишет событие `link_conflict`.

### 5.3. Канонический хеш

`appliedHash` — SHA-256 от канонического представления управляемых полей самого объекта, в маркере которого он записан.

Канонизация обязана быть общей и детерминированной:

- фиксированный порядок ключей;
- Unicode без изменения регистра и содержимого;
- `undefined` преобразуется в `null`;
- окончания строк нормализуются в `\n`;
- служебный маркер удаляется из описания до вычисления;
- исполнители сортируются по стабильному ID;
- даты приводятся к формату целевого домена до хеширования.

Пример канонической модели:

```ts
type CanonicalWorkItem = {
  title: string;
  description: string | null;
  status: 'open' | 'closed';
  dueDate: string | null; // YYYY-MM-DD
  assigneeKeys: string[];
};
```

Если текущий хеш источника совпадает с `appliedHash`, событие вызвано состоянием, которое уже применил bridge, либо не меняет управляемые поля. Оно завершается как `ignored_already_applied`.

## 6. Правила преобразования

| Каноническое поле | YouGile | GitLab | Правило |
|---|---|---|---|
| `title` | `title` | `title` | Двусторонне, с проверкой непустого значения и лимитов API |
| `description` | `description` | `description` без HTML-маркера | Двусторонне; bridge меняет только пользовательскую часть и свой маркер |
| `status` | `completed` | `state` / `state_event` | `true ↔ closed`, `false ↔ opened`; для update использовать `close`/`reopen` |
| `dueDate` | `deadline.deadline`, Unix ms | `due_date`, `YYYY-MM-DD` | Преобразование в `SYNC_TIMEZONE`; время YouGile при обратной записи не восстанавливается |
| `assigneeKeys` | `assigned[]` | `assignees[].id` | Только через явный `USER_MAPPING_JSON`; неизвестных пользователей не удалять и логировать |

Поля, не перечисленные в таблице, bridge не изменяет. В частности, GitLab labels, milestone, confidential, weight и пользовательские стикеры YouGile остаются владельцу соответствующей системы.

Потеря точности deadline неизбежна: GitLab `due_date` хранит дату без времени. Если важны время и часовой пояс, поле следует исключить из двусторонней записи или дополнить отдельным согласованным форматом.

## 7. Алгоритмы синхронизации

### 7.1. Общий pipeline

```text
authenticate → validate envelope → check scope → GET source/link
  → lock(sorted source + target keys) → GET fresh source
  → parse link/hash → ignore or reconcile
  → GET/search target → map → diff → POST/PUT if needed
  → update source marker/hash → respond 2xx
```

Первый `GET` нужен только для определения ключей блокировки. После захвата блокировок источник обязательно читается снова. Для связанной пары обе стороны блокируются в лексикографически стабильном порядке, поэтому встречные события одной пары не выполняются одновременно и не создают deadlock. Для ещё не связанного объекта используется только source key. Все решения принимаются по свежим данным API, а не по порядку получения webhook.

### 7.2. YouGile Task → GitLab Issue

1. Проверить секрет URL, схему события и разрешённую область YouGile.
2. Получить Task по ID.
3. Посчитать хеш управляемых полей. При совпадении с `appliedHash` завершить без записи.
4. Если в стикере есть GitLab reference, получить issue по `projectId + issueIid` и проверить обратный маркер.
5. Если связи нет, выполнить поиск issue во всех состояниях через `GET /projects/:id/issues?scope=all&state=all&search=<task-id>&in=description`, затем строго проверить HTML-маркер каждого результата.
6. При одном совпадении восстановить стикер YouGile. При нескольких — остановиться с `link_conflict`.
7. Если совпадений нет, создать issue с пользовательскими полями и маркером, содержащим Task ID и хеш целевого состояния.
8. При неопределённом результате `POST` (например, timeout после отправки) сначала повторить поиск маркера и лишь затем решать, нужен ли новый `POST`.
9. Записать/обновить стикер Task с GitLab reference и хешем текущего состояния Task.

### 7.3. GitLab Issue → YouGile Task

1. Проверить HMAC или legacy token, допустимый возраст подписи, тип `Issue Hook` и `project.id`.
2. Получить issue по API.
3. Посчитать хеш управляемых полей без служебного комментария. При совпадении с маркером завершить без записи.
4. Если есть `yougileTaskId`, получить Task и проверить обратную ссылку.
5. Если связи нет, создать Task с детерминированным ключом:

   ```text
   ttb:gitlab:<project-id>:<global-issue-id>
   ```

   Повторная доставка должна использовать тот же ключ.
6. Уже в create payload записать стикер с GitLab reference и хешем целевого состояния YouGile.
7. Добавить/обновить HTML-маркер GitLab с Task ID и хешем текущего состояния issue.

### 7.4. Обновление связанной пары

1. Получить оба объекта.
2. Проверить симметрию ссылок. Несовпадающая пара — конфликт, а не автоматическое перепривязывание.
3. Преобразовать источник в каноническую модель и затем в patch цели.
4. Сравнить только управляемые поля. Не отправлять пустой `PUT`.
5. При изменении цели записать в её маркер хеш нового целевого состояния тем же запросом.
6. Только после успеха цели обновить `appliedHash` источника. Если этот последний запрос упал, повторное событие безопасно: diff цели будет пустым, после чего маркер источника восстановится.

### 7.5. Конфликты

MVP использует политику `event-source-wins`: свежая версия объекта, webhook которого обрабатывается, побеждает для управляемых полей.

API не предоставляют общей условной записи по ETag/версии, поэтому одновременное ручное редактирование обоих объектов может привести к last-write-wins. Сервис обязан минимизировать окно гонки повторным `GET` непосредственно перед diff, но не должен заявлять строгую защиту от потерянного обновления.

## 8. Защита webhook endpoints

### 8.1. GitLab

Предпочтительный режим для GitLab 19.0+ — signing token:

- сохранить raw body в NestJS (`rawBody: true`);
- получить `webhook-id`, `webhook-timestamp`, `webhook-signature`;
- отклонить timestamp старше `GITLAB_WEBHOOK_MAX_AGE_SECONDS` и слишком далёкий в будущем;
- построить сообщение `<id>.<timestamp>.<raw-body>`;
- удалить `whsec_` у signing token, base64-декодировать ключ и проверить HMAC-SHA256;
- сравнить подпись constant-time и поддержать несколько значений `v1,...` в заголовке.

Для GitLab до появления signing token используется точное constant-time сравнение `X-Gitlab-Token` с `GITLAB_WEBHOOK_SECRET`. Этот режим проверяет источник по секрету, но не подписывает тело и не защищает от replay самостоятельно.

### 8.2. YouGile

Так как официальный create-webhook контракт не позволяет задать secret/header, callback регистрируется как:

```text
https://bridge.example.com/webhooks/yougile/<high-entropy-secret>
```

Контроллер сравнивает сегмент с `YOUGILE_WEBHOOK_SECRET` constant-time до бизнес-обработки. Требования:

- минимум 32 случайных байта, base64url/hex;
- только HTTPS;
- прокси, APM и access logs не должны сохранять полный URL;
- NestJS-логгер не пишет route params;
- ротация выполняется созданием новой подписки и последующим удалением старой;
- при доступности на инфраструктуре дополнительно применяются IP allowlist или mTLS, но они не заменяют секрет.

Это компромисс API YouGile: URL фактически является bearer credential. Ограничение должно быть принято до реализации.

### 8.3. Общие меры

- лимит размера тела запроса;
- DTO/schema validation с запретом неизвестных критичных полей;
- allowlist project/company/column IDs;
- rate limiting входящих endpoints на уровне ingress;
- секреты и токены никогда не возвращаются клиенту и не попадают в логи;
- исходящие base URLs задаются доверенной конфигурацией, а не webhook payload;
- разные API tokens для production и тестового окружения, минимально необходимые права;
- ротация токенов через secret manager и перезапуск deployment.

### 8.4. Доступ к UI и BFF

`YOUGILE_API_TOKEN` принадлежит серверу и никогда не попадает в JavaScript bundle, HTML, browser storage или BFF response.

Production поддерживает два режима:

- `oidc` — SPA проходит Authorization Code + PKCE, BFF проверяет bearer JWT по issuer/audience/JWKS и использует только claims для аудита/политики доступа;
- `trusted-proxy` — аутентификацию выполняет ingress/SSO proxy, а BFF доверяет identity header только от явно разрешённого proxy CIDR и после удаления одноимённого входящего заголовка на ingress.

`disabled` допустим только для локальной разработки и должен запрещаться env-схемой при `NODE_ENV=production`.

Дополнительные требования:

- UI и BFF работают same-origin; CORS по умолчанию выключен;
- доступ к project/board проверяется на каждом запросе, а не только при загрузке меню;
- описания, имена и значения стикеров считаются недоверенными пользовательскими данными;
- внешние ссылки используют `rel="noopener noreferrer"`;
- read-only endpoints принимают только `GET/HEAD`; будущие mutations потребуют CSRF-защиты или bearer-only модели и отдельного threat review;
- ошибки BFF не возвращают upstream response body, токены или stack trace.

## 9. Ошибки, повторы и HTTP-ответы

| Ситуация | Действие | Ответ webhook |
|---|---|---|
| Неверный секрет/подпись | Не обрабатывать, security log без секрета | `401` |
| Невалидный JSON/DTO | Не обрабатывать | `400` |
| Событие вне scope/неподдерживаемое поле | Логировать как ignored | `204` |
| Уже применённое состояние | Ничего не записывать | `204` |
| Успешное создание/обновление | Записать результат | `200` |
| Повреждённая/несимметричная связь | Не перепривязывать автоматически | `409` |
| `429`, timeout, `502/503/504` целевого API после исчерпания retry | Ошибка, чтобы отправитель мог повторить | `503` |
| Неретраебельный `4xx` целевого API | Логировать sanitized response | `422` |
| Неожиданная ошибка | Correlation ID, stack только во внутренний log | `500` |

Исходящий retry:

- exponential backoff с full jitter;
- повторять network errors, `429`, `502`, `503`, `504`;
- учитывать `Retry-After`;
- не повторять `400`, `401`, `403`, `404`, `409`, `422` без отдельной политики;
- `PUT` повторять с тем же рассчитанным patch;
- YouGile `POST /tasks` повторять с тем же `idempotencyKey`;
- GitLab `POST /issues` после неясного исхода предварять reconciliation-поиском.

## 10. Архитектура NestJS

```text
src/
  app.module.ts
  bootstrap.ts
  config/
    configuration.ts
    env.schema.ts
  webhooks/
    gitlab-webhook.controller.ts
    yougile-webhook.controller.ts
    guards/
    dto/
  sync/
    sync-orchestrator.service.ts
    canonical-work-item.ts
    link-metadata.ts
    content-hash.ts
    keyed-mutex.ts
    policies/
  gitlab/
    gitlab.gateway.ts
    gitlab.mapper.ts
    gitlab.types.ts
  yougile/
    yougile.gateway.ts
    yougile.mapper.ts
    yougile.types.ts
  workspace-read-model/
    workspace-query.ts
    workspace-read-model.service.ts
    board-snapshot.ts
    task-details.ts
    request-coalescer.ts
  ui/
    ui.controller.ts
    ui-auth.guard.ts
    dto/
  observability/
    logger.ts
    metrics.controller.ts
  health/
    health.controller.ts
frontend/
  src/
    app/
    features/boards/
    features/tasks/
    features/gantt/
    features/analytics/
    shared/api/
  vite.config.ts
```

Зависимости направлены внутрь:

```text
Webhook controllers → SyncOrchestrator → GitLab/YouGile ports
                                      → mapper + link codec + hash policy
React SPA → UI controller → WorkspaceReadModel → YouGile port
Adapters implement ports and own HTTP/auth/retry details
```

Требования к границам модулей:

- контроллер не содержит маппинг или вызовы нескольких gateway;
- mapper — чистая функция без HTTP и env;
- codec маркеров — единственное место, которое читает/меняет служебные значения;
- gateway возвращает типизированные доменные ошибки и не логирует payload целиком;
- orchestrator владеет порядком записи, reconciliation и конфликтной политикой.

### 10.1. WorkspaceReadModel как глубокий module

Seam между UI и YouGile располагается на `WorkspaceQuery`. Его Interface должен быть малым и скрывать пагинацию, последовательность запросов, rate limit, нормализацию, дедупликацию справочников и краткоживущий cache:

```ts
interface WorkspaceQuery {
  listProjects(): Promise<ProjectSummary[]>;
  listBoards(projectId: string): Promise<BoardSummary[]>;
  getBoardSnapshot(query: BoardSnapshotQuery): Promise<BoardSnapshot>;
  getTaskDetails(taskId: string): Promise<TaskDetails>;
}
```

`YouGileWorkspaceAdapter` — Adapter на этом seam. Контроллеры и React-код не должны знать DTO внешнего провайдера или самостоятельно собирать доску из нескольких запросов. В тестах используется in-memory Adapter с тем же Interface.

Удаление `WorkspaceReadModel` должно заставить размазать по контроллерам и UI знания о Projects, Boards, Columns, Tasks, Users, Stickers, пагинации и лимитах. Это подтверждает, что module имеет достаточную глубину и обеспечивает locality изменений YouGile API.

### 10.2. BFF Interface

Все endpoints same-origin, read-only и находятся под `/api/ui`:

| Endpoint | Назначение |
|---|---|
| `GET /api/ui/bootstrap` | Пользователь, доступные capabilities, timezone и версия UI-контракта |
| `GET /api/ui/projects` | Доступные проекты YouGile |
| `GET /api/ui/projects/:projectId/boards` | Доски выбранного проекта |
| `GET /api/ui/boards/:boardId/snapshot` | Колонки, страница задач, справочники исполнителей/стикеров и агрегаты |
| `GET /api/ui/tasks/:taskId` | Полная карточка задачи и ссылка на GitLab |

Query-параметры snapshot: `cursor`, `limit`, `columnId`, `assigneeId`, `completed`, `overdue`, `search`. Сервер проверяет лимиты, project/board access и не принимает произвольный upstream URL.

Основной контракт:

```ts
type BoardSnapshot = {
  version: 'v1';
  generatedAt: string;
  project: { id: string; title: string };
  board: { id: string; title: string };
  columns: Array<{ id: string; title: string; position: number }>;
  tasks: {
    items: UiTask[];
    nextCursor: string | null;
    total?: number;
  };
  users: Array<{ id: string; displayName: string; avatarUrl: string | null }>;
  stickers: Array<{ id: string; title: string; type: string }>;
  aggregates: CurrentStateAggregates;
};
```

Контракт версионируется независимо от YouGile. Поля с пользовательским HTML/Markdown возвращаются как текст; безопасное преобразование и sanitization выполняются в одном frontend module.

### 10.3. Представления UI

Первая read-only версия содержит:

1. Навигацию «проект → доска» и сохранение выбора в URL.
2. Kanban-доску с колонками, виртуализацией длинных списков, исполнителями, deadline и основными стикерами.
3. Табличный список задач с сортировкой, фильтрами и поиском.
4. Карточку задачи: описание, состояние, исполнители, deadline, чек-листы/стикеры, дочерние задачи, ссылка на GitLab. Поле показывается только если оно доступно в публичном API.
5. Диаграмму Ганта:
   - `deadline.startDate + deadline.deadline` образуют интервал;
   - только `deadline.deadline` отображается как milestone;
   - задачи без дат попадают в «Без плановых дат», а не получают выдуманную дату;
   - timezone берётся из `SYNC_TIMEZONE` и показывается пользователю.
6. Графики текущего снимка: распределение по колонкам, выполненные/активные, просроченные, задачи по исполнителям и ближайшие deadlines.

Исторические графики не могут быть точными без сохранения снимков. UI не должен называть текущий срез «динамикой», строить фиктивный burndown или восстанавливать прошлые состояния из webhook-логов.

Для каждой страницы обязательны loading, empty, partial/error и stale states. При ошибке обновления браузер может оставить последний снимок в памяти и явно показать время его получения; сохранять его как серверный источник истины нельзя.

### 10.4. Раздача frontend

Frontend собирается Vite как статический bundle и включается в тот же container image. NestJS:

- отдаёт versioned assets с долгим `Cache-Control: public, immutable`;
- отдаёт `index.html` с `no-cache` и SPA fallback только вне `/api`, `/webhooks`, `/health`, `/metrics`;
- не встраивает API tokens или webhook secrets в frontend environment;
- выставляет Content Security Policy, `X-Content-Type-Options`, `Referrer-Policy` и same-origin cookies/requests;
- сжимает статические assets на ingress или заранее создаёт Brotli/Gzip variants.

## 11. Конфигурация через env

Обязательные переменные:

```dotenv
NODE_ENV=production
PORT=3000
LOG_LEVEL=info
PUBLIC_BASE_URL=https://bridge.example.com

YOUGILE_API_BASE_URL=https://yougile.com/api-v2
YOUGILE_API_TOKEN=secret
YOUGILE_WEBHOOK_SECRET=at-least-32-random-bytes
YOUGILE_LINK_STICKER_ID=uuid
YOUGILE_DEFAULT_COLUMN_ID=uuid
YOUGILE_ALLOWED_COLUMN_IDS=uuid-1,uuid-2

GITLAB_API_BASE_URL=https://gitlab.example.com/api/v4
GITLAB_API_TOKEN=secret
GITLAB_PROJECT_ID=123
GITLAB_WEBHOOK_AUTH_MODE=signing
GITLAB_WEBHOOK_SIGNING_SECRET=whsec_base64value
GITLAB_WEBHOOK_MAX_AGE_SECONDS=300

SYNC_TIMEZONE=Asia/Novosibirsk
USER_MAPPING_JSON={"yougile-user-uuid":51}

HTTP_TIMEOUT_MS=5000
RETRY_MAX_ATTEMPTS=3
RETRY_BASE_DELAY_MS=200
IN_MEMORY_DEDUPE_TTL_SECONDS=300

UI_ENABLED=true
UI_AUTH_MODE=oidc
UI_OIDC_ISSUER=https://id.example.com
UI_OIDC_AUDIENCE=task-tracker-bridge
UI_OIDC_CLIENT_ID=task-tracker-bridge-ui
UI_OIDC_JWKS_URI=https://id.example.com/.well-known/jwks.json
UI_CACHE_TTL_SECONDS=15
UI_MAX_PAGE_SIZE=200
UI_REQUEST_CONCURRENCY=4
```

Для legacy GitLab задаются `GITLAB_WEBHOOK_AUTH_MODE=legacy-token` и `GITLAB_WEBHOOK_SECRET` вместо signing secret.

Для `UI_AUTH_MODE=trusted-proxy` OIDC-переменные заменяются на `UI_TRUSTED_PROXY_CIDRS` и `UI_IDENTITY_HEADER`. Приложение должно валидировать env до открытия порта: URL, enum, диапазоны чисел, UUID, JSON-схему user mapping, минимальную энтропию секретов и непротиворечивость webhook/UI auth mode. Необязательная переменная не должна молча менять семантику при опечатке. `UI_AUTH_MODE=disabled` вместе с `NODE_ENV=production` является ошибкой старта.

Для нескольких пар project/board после MVP одиночные переменные заменяются версионированным `SYNC_ROUTES_JSON`; нельзя добавлять набор несвязанных CSV mapping-переменных без общей схемы.

## 12. Логирование и наблюдаемость

Логи — JSON в stdout. Рекомендуемые поля:

```json
{
  "level": "info",
  "event": "sync_completed",
  "correlationId": "...",
  "deliveryId": "...",
  "direction": "gitlab_to_yougile",
  "sourceRef": "gitlab:123:42",
  "targetRef": "yougile:uuid",
  "operation": "update",
  "result": "changed",
  "durationMs": 184,
  "attempts": 1
}
```

Запрещено логировать:

- API/webhook tokens и подписи;
- полный callback URL YouGile;
- заголовки авторизации;
- полные description, webhook body и ответы с пользовательским содержимым;
- `USER_MAPPING_JSON`, если он содержит персональные данные.

Метрики:

- `webhook_received_total{provider,event}`;
- `sync_completed_total{direction,result}`;
- `sync_duration_seconds{direction}`;
- `outbound_requests_total{provider,operation,status_class}`;
- `outbound_retries_total{provider,reason}`;
- `link_conflicts_total{direction}`;
- `webhook_auth_failures_total{provider}`;
- `inflight_syncs`;
- `ui_requests_total{route,status_class}`;
- `ui_snapshot_duration_seconds{view}`;
- `ui_snapshot_tasks{board}` с контролем cardinality или без board label в больших инсталляциях;
- `ui_cache_requests_total{result=hit|miss|coalesced}`;
- `yougile_rate_limit_remaining` либо локальная оценка бюджета запросов.

UI access log содержит request/correlation ID, обезличенный subject ID, route template, status, duration, число возвращённых задач и cache result. Он не содержит поисковую строку, название/описание задачи, bearer token или полный query string.

Endpoints:

- `GET /health/live` — процесс отвечает;
- `GET /health/ready` — env валиден и приложение готово принимать запросы, без обязательного запроса наружу;
- `GET /metrics` — только внутри инфраструктуры или с отдельной защитой.

## 13. Тестовая стратегия

### Unit

- строгий parse/render обоих маркеров, сохранение пользовательского описания;
- канонизация и стабильность SHA-256;
- все правила mapping, null/empty, timezone и неизвестные assignees;
- diff не затрагивает неуправляемые поля;
- классификация ошибок и retry policy;
- constant-time проверки через функциональные сценарии;
- `WorkspaceReadModel`: объединение страниц, стабильный порядок колонок, дедупликация users/stickers и вычисление aggregates;
- правила Gantt для интервала, milestone, отсутствующих дат и timezone;
- фильтры snapshot и запрет доступа к project/board вне разрешённого scope.

### Contract/fixtures

- реальные обезличенные webhook payload обеих систем;
- create/get/update ответы REST API;
- разные GitLab actions и версии заголовков;
- payload YouGile для `task-created`, `task-updated`, `task-moved`, `task-renamed`;
- schema drift приводит к контролируемой ошибке, а не частичной записи;
- fixtures Projects, Boards, Columns, `/task-list`, Users и Stickers для read model;
- отсутствующее в API поле корректно превращается в capability=false, а не ломает весь UI-контракт.

### Integration/e2e

- создание в обоих направлениях;
- два одинаковых webhook создают один целевой объект;
- timeout после успешного create не создаёт второй объект;
- исходящая запись вызывает обратный webhook, но второй `PUT` отсутствует;
- повреждённая и двойная ссылка даёт conflict;
- рестарт между событиями не меняет результат;
- `429` и `503` повторяются, `401/403/422` — нет;
- неверная подпись, устаревший timestamp и изменённое raw body отклоняются;
- одновременные события одного объекта сериализуются keyed mutex;
- NestJS отдаёт SPA и не применяет SPA fallback к `/api`, `/webhooks` и `/health`;
- BFF не возвращает API token и отклоняет неавторизованный/чужой project/board;
- одинаковые параллельные snapshot-запросы объединяются в один upstream fan-out;
- `429` YouGile превращается в диагностируемое UI-состояние с retry hint;
- XSS payload в title/description/sticker отображается как текст или проходит sanitization;
- board/list/Gantt/charts показывают согласованные totals для одного fixture snapshot.

### Frontend

- component tests: loading, empty, error, stale и partial-capability states;
- keyboard navigation и базовая accessibility-проверка kanban/list/task dialog;
- визуальные regression snapshots основных экранов;
- browser e2e: выбор проекта/доски, фильтр, открытие карточки, переход board → Gantt → analytics, ссылка GitLab;
- performance test для доски согласованного максимального размера с виртуализацией списков.

### Обязательный sandbox spike до production

Официальная YouGile OpenAPI-схема описывает создание подписки, но не фиксирует формат исходящего payload и гарантии повторной доставки. На тестовой компании нужно записать и утвердить fixtures для каждого используемого события, проверить:

- присутствие стабильного Task ID;
- какие события вызывает изменение стикера через API;
- порядок и возможные повторы событий;
- таймаут, retry и условие отключения webhook;
- работу фильтра `location` при перемещении задачи;
- лимит/экранирование свободного текстового стикера.

На тестовом GitLab также нужно подтвердить, что project issue search находит UUID внутри HTML-комментария. Если нет, reconciliation должен выполнять пагинированный просмотр issue либо перейти на заранее согласованный индексируемый маркер.

До завершения spike типы YouGile webhook считаются внешним контрактом с открытыми вопросами.

## 14. Развёртывание

- один активный экземпляр MVP;
- rolling strategy с `maxSurge: 0` либо `Recreate`, чтобы не было двух активных реплик в окно deploy;
- graceful shutdown: перестать принимать новые webhooks, дождаться in-flight операций до ограниченного timeout;
- TLS завершается на ingress; запросы от ingress к приложению идут по доверенной сети;
- egress разрешён только к настроенным YouGile/GitLab hosts;
- секреты поступают из secret manager как env, а не хранятся в образе или репозитории;
- алерты на рост `5xx`, auth failures, `link_conflict`, `429`, latency и отсутствие успешных webhooks;
- внешние централизованные логи — единственный долговечный технический аудит;
- frontend build создаётся отдельным build stage и копируется в runtime image без Node.js dev dependencies;
- ingress направляет `/`, `/assets/*` и `/api/ui/*` в тот же deployment, но применяет разные cache/auth/rate-limit policies;
- readiness не выполняет полный snapshot YouGile и не расходует квоту; отдельный synthetic monitor периодически открывает тестовую доску через BFF;
- UI cache остаётся in-memory и очищается при deploy; это не считается потерей данных.

## 15. План реализации

1. Sandbox spike YouGile и фиксация webhook/read-model fixtures.
2. Каркас NestJS, строгая env validation, structured logger, health endpoints.
3. GitLab и YouGile gateways с типами, timeout, retry и sanitized errors.
4. Каноническая модель, mapper, link codecs и content hash.
5. GitLab webhook auth (signing + legacy), YouGile URL-secret guard и DTO validation.
6. Orchestrator для create/update/reconciliation в обоих направлениях.
7. Keyed mutex, in-memory delivery cache и rate limiter YouGile.
8. Unit, contract и e2e tests; проверка сценариев timeout/duplicate/loop.
9. Реализовать `WorkspaceQuery` и YouGile Adapter: проекты, доски, колонки, задачи, users/stickers, pagination и aggregates.
10. Добавить UI authentication/authorization, request coalescing, короткий cache и `/api/ui` endpoints.
11. Создать React/TypeScript/Vite SPA и общий типизированный BFF client.
12. Реализовать project/board navigation, kanban, list, task details и GitLab link.
13. Реализовать Gantt и текущие analytics-проекции без псевдоисторических данных.
14. Добавить accessibility, virtualization, frontend/component/browser e2e и security tests.
15. Встроить frontend bundle в NestJS image, настроить CSP/cache/fallback и synthetic monitor.
16. Настроить webhooks, canary UI на тестовых проектах, затем production rollout.

## 16. Критерии приёмки

- Создание объекта в любой системе приводит ровно к одной видимой связанной сущности в штатном однорепличном режиме.
- Оба объекта содержат взаимно согласованные служебные идентификаторы.
- Повторная доставка после рестарта не создаёт дубль.
- Обратный webhook от записи bridge не порождает бесконечную последовательность обновлений.
- Если управляемые поля уже совпадают, REST update не вызывается.
- Неверный секрет/подпись отклоняется до вызова внешних API.
- Все env проверяются при старте; секреты и пользовательские описания отсутствуют в логах.
- Retry выполняется только для классифицированных временных ошибок и сохраняет idempotency/reconciliation.
- Ошибочная или неоднозначная связь не исправляется молча и видна в логах/метриках.
- Все обязательные unit, contract и e2e сценарии проходят в CI.
- Один deployment отдаёт SPA и BFF; browser bundle не содержит YouGile/GitLab/webhook secrets.
- Пользователь видит разрешённые проекты, доски и актуальные задачи в kanban и table views.
- Board snapshot имеет явное время получения, cursor pagination и не создаёт неограниченный upstream fan-out.
- Gantt корректно различает interval, milestone и задачу без дат в заданном timezone.
- Графики отражают один текущий snapshot и не обозначаются как историческая динамика.
- Фильтры и totals согласованы между kanban, list, Gantt и analytics для одного snapshot.
- UI имеет loading, empty, error и stale states и остаётся пригодным для клавиатурной навигации.
- Неавторизованный пользователь и пользователь без доступа к project/board не получают данные через BFF.
- Доска согласованного максимального размера укладывается в целевые latency и memory limits благодаря pagination/virtualization.

## 17. Открытые решения перед production

1. Подтвердить поддерживаемую версию GitLab: signing token или legacy token.
2. Утвердить однорепличный режим MVP либо осознанно принять риск дублей active-active.
3. Создать и закрепить `YOUGILE_LINK_STICKER_ID` на всех досках scope.
4. Утвердить, синхронизируется ли deadline с потерей времени.
5. Передать таблицу пользователей или исключить assignees из MVP.
6. Определить действия для deleted/archived/moved-out-of-scope событий.
7. Завершить YouGile sandbox spike и зафиксировать фактические webhook payload/retry semantics.
8. Подтвердить, что первый UI-релиз read-only; mutations и drag-and-drop требуют отдельной спецификации конфликтов и прав.
9. Выбрать production auth mode: OIDC или trusted SSO proxy, и определить project/board authorization policy.
10. Согласовать максимальный размер доски, page size и SLO загрузки kanban/Gantt.
11. Утвердить список YouGile-полей, которые обязательны для «паритета просмотра», и отметить недоступные через API capabilities.
12. Решить, нужны ли настоящие исторические графики. Положительный ответ конфликтует с запретом долговечного хранилища и требует пересмотра архитектурного ограничения.
