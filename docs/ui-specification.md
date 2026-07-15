# Web UI: функциональная спецификация

Статус: требования к первому read-only релизу  
Frontend: React, TypeScript, Vite  
Backend for Frontend: NestJS, same-origin `/api/ui`  
Источник данных: YouGile REST API через server-side token

## 1. Цель

Пользователь открывает task-tracker-bridge в браузере и получает единое read-only представление рабочих данных YouGile: проекты, доски, задачи, сроки, исполнители, пользовательские атрибуты, диаграмму Ганта и графики текущего состояния. Для синхронизированных задач UI показывает ссылку на GitLab Issue.

UI не заменяет YouGile как систему редактирования в первом релизе. Изменения выполняются в YouGile или GitLab и появляются после обновления live-снимка.

## 2. Принятые ограничения

- БД, Redis и долговечный cache не используются.
- Браузер не вызывает YouGile напрямую и не получает API token.
- Первый релиз read-only. Drag-and-drop, создание/редактирование задач, комментарии и файлы требуют отдельной спецификации.
- Показываются поля, доступные текущему server-side YouGile API key через публичный REST API.
- Точное визуальное копирование YouGile не требуется; требуется функциональный паритет просмотра согласованных данных.
- Исторические графики невозможны без сохранения прошлых снимков. В MVP аналитика строится по одному текущему snapshot.

Ограничения API и их источники приведены в [исследовании](research/integration-api-research.md#4-данные-для-web-ui).

## 3. Информационная архитектура

| Route | Экран |
|---|---|
| `/` | Переход к последнему доступному проекту/доске либо выбор workspace |
| `/projects` | Список разрешённых проектов |
| `/projects/:projectId/boards` | Доски проекта |
| `/projects/:projectId/boards/:boardId?view=kanban` | Kanban |
| `/projects/:projectId/boards/:boardId?view=list` | Таблица задач |
| `/projects/:projectId/boards/:boardId?view=gantt` | Диаграмма Ганта |
| `/projects/:projectId/boards/:boardId?view=analytics` | Графики текущего snapshot |
| `/tasks/:taskId` | Карточка задачи или modal route поверх текущего view |

Выбранный view, фильтры, сортировка и идентификаторы project/board хранятся в URL, чтобы ссылку можно было открыть повторно. Секреты и bearer tokens в URL не сохраняются.

## 4. Общий layout

- Верхняя панель: название приложения, project/board selector, время получения snapshot, кнопка обновления, пользователь/выход.
- Переключатель view: Kanban, Список, Гант, Аналитика.
- Панель фильтров: строка поиска, колонка, исполнитель, состояние, deadline/overdue и значения поддерживаемых стикеров.
- Основная область выбранного view.
- Карточка задачи открывается без потери текущих фильтров и позиции прокрутки.

Обязательные состояния каждого view:

- initial loading со skeleton без скачка layout;
- empty workspace/board/filter result;
- unauthorized/forbidden;
- upstream rate limited/unavailable с retry hint;
- stale snapshot с явным `generatedAt`;
- capability unavailable, если поле отсутствует в REST API;
- partial dictionaries: задача отображается даже при недоступном avatar/sticker title с fallback ID.

## 5. Экраны

### 5.1. Projects и Boards

Проект показывает название и доступные доски. Доска показывает название и, если snapshot уже загружен, количество видимых активных/выполненных задач.

Пользователь не может подставить чужой ID в URL: BFF повторно проверяет project/board access и возвращает `403` либо `404` без раскрытия существования закрытого ресурса согласно принятой security policy.

### 5.2. Kanban

- Колонки идут в порядке YouGile.
- Задача находится в колонке по `columnId`.
- Карточка показывает title, ID задачи, исполнителей, deadline, completed/overdue и согласованный набор стикеров.
- Выполненные/архивные задачи визуально отличаются и могут быть скрыты фильтром.
- Длинные колонки виртуализируются; загрузка следующей страницы не меняет порядок уже показанных задач.
- Read-only карточка не имеет drag handle и не создаёт ложного ощущения возможности перемещения.

### 5.3. Список

Колонки по умолчанию:

- ID;
- название;
- колонка;
- состояние;
- исполнители;
- начало;
- deadline;
- просрочка;
- пользовательские стикеры, включённые в конфигурацию;
- ссылка GitLab.

Доступны сортировка по title/column/deadline/state и те же фильтры, что в Kanban. При экспорте в будущем должны применяться текущие фильтры и авторизация; CSV не входит в первый релиз.

### 5.4. Карточка задачи

Показывает все доступные read-only поля:

- системный и проектный ID;
- title и description;
- project/board/column;
- completed, archived, deleted при доступности;
- исполнители;
- deadline/start date и признак времени;
- пользовательские стикеры;
- checklists;
- subtasks/parent link при доступности;
- time tracking/timer/stopwatch как значения, без управления;
- ссылка на GitLab Issue из служебного маркера;
- время создания/завершения/архивирования, если API вернуло значение.

HTML/Markdown description считается недоверенным. Он либо показывается plain text, либо проходит один централизованный sanitizer с запрещёнными scripts, inline event handlers, unsafe URLs и произвольными embeds.

### 5.5. Диаграмма Ганта

Строка соответствует задаче, а шкала — датам в `SYNC_TIMEZONE`.

| Данные задачи | Отображение |
|---|---|
| Есть `startDate` и `deadline` | Интервал от начала до срока |
| Есть только `deadline` | Milestone в дату срока |
| Нет обеих дат | Секция «Без плановых дат» |
| Deadline прошёл, задача не completed | Просроченный цвет/маркер |
| Задача completed | Отдельный завершённый стиль |

Gantt поддерживает диапазоны неделя/месяц/квартал, горизонтальную прокрутку, переход к сегодняшнему дню, zoom и те же фильтры, что другие views. UI не подставляет creation date вместо отсутствующего `startDate`.

Зависимости между задачами не рисуются, пока API-контракт и бизнес-правила явно не определят их источник.

### 5.6. Аналитика текущего snapshot

Первый релиз показывает:

- задачи по колонкам;
- активные и выполненные;
- просроченные и со сроком в ближайшие N дней;
- задачи по исполнителям;
- задачи без исполнителя;
- задачи без плановых дат;
- распределение по выбранным пользовательским стикерам.

Все графики получают агрегаты из того же snapshot/filter state, что Kanban/List/Gantt. Заголовок экрана и tooltip явно указывают «по состоянию на `<generatedAt>`».

Не входят без долговечного хранилища:

- burndown;
- cumulative flow во времени;
- trend throughput/lead time;
- изменение загрузки по дням;
- сравнение прошлых снимков.

## 6. Матрица паритета просмотра

| Возможность/данные YouGile | MVP | Примечание |
|---|---:|---|
| Проекты и доски | Да | Только доступные API key и текущему UI user policy |
| Колонки и задачи | Да | Pagination и virtualization обязательны |
| Название/описание/ID | Да | Description sanitization |
| Completed/archived/deleted | Да, если API вернуло | Deleted по умолчанию скрыт |
| Исполнители | Да | Справочник пользователей, fallback ID |
| Deadline/start date | Да | Основа Gantt |
| Пользовательские стикеры | Да | Поддерживаемые типы должны быть описаны capabilities |
| Checklists/subtasks | Да, если API вернуло | Read-only в карточке |
| Timer/stopwatch/time tracking | Read-only | Без live-ticking при отсутствии надёжного source timestamp |
| Чат задачи и сообщения | Позже | Нужны отдельная пагинация, privacy и sanitization |
| Файлы/вложения | Позже | Нужны auth-safe download proxy и content security |
| Создание/редактирование | Нет | Отдельная mutation/conflict specification |
| Drag-and-drop | Нет | Отдельная mutation/conflict specification |
| Автоматизации/настройка доски | Нет | Не является задачей read-only bridge UI |
| Историческая аналитика | Нет | Требует долговечного хранилища |

Если обязательное поле отсутствует в API конкретной редакции YouGile, BFF выставляет capability=false, UI скрывает или блокирует функцию и показывает объяснение. Нельзя молча показывать пустое значение как реальный ноль.

## 7. BFF-контракт

Endpoints и `BoardSnapshot` определены в [техническом проекте](technical-design.md#102-bff-interface). Дополнительные правила:

- контракт имеет версию `v1`;
- внешний YouGile DTO не проходит в browser без нормализации;
- cursor является непрозрачной строкой и не содержит token/PII;
- `limit` ограничивается `UI_MAX_PAGE_SIZE`;
- один snapshot использует согласованный набор filters;
- aggregates считаются по тому же набору задач, либо response явно сообщает `aggregatesScope=loadedPage|fullFilter`;
- request coalescing объединяет только запросы одного auth scope и одинаковых normalized parameters;
- cache key включает subject/access scope, company/project/board и filters, чтобы исключить утечку между пользователями.

## 8. Frontend modules

```text
app/            routing, auth, error boundary, providers
boards/         project/board navigation and BoardSnapshot loading
kanban/         read-only columns and virtualized cards
task-list/      table, sorting and visible columns
task-details/   task modal/page and safe description rendering
gantt/          date projection, scale and virtualized rows
analytics/      current-snapshot charts
filters/        one shared filter state and URL codec
shared/api/     typed BFF client only
```

Kanban, List, Gantt и Analytics не загружают собственные несовместимые копии board data. Они получают один `BoardSnapshot` и общий filter model. Это обеспечивает одинаковые totals и уменьшает расход API-квоты.

## 9. Безопасность

- Production требует OIDC или trusted SSO proxy; disabled auth запрещён.
- YouGile/GitLab tokens и webhook secrets отсутствуют в bundle, source maps и runtime config endpoint.
- BFF проверяет доступ к каждому project/board/task.
- UI работает same-origin; CORS выключен по умолчанию.
- CSP запрещает inline scripts и недоверенные frame/object sources.
- Пользовательский текст экранируется; ссылки проверяются по протоколу.
- Source maps production либо не публикуются, либо доступны только авторизованному observability storage.
- Логи не содержат title, description, search query, bearer token и полный URL.

## 10. Нефункциональные требования

Целевые значения должны быть подтверждены после измерения sandbox-доски:

- initial shell отображается без данных YouGile;
- один пользовательский запрос не создаёт неограниченное число upstream-запросов;
- board с согласованным максимальным числом задач остаётся управляемым благодаря pagination/virtualization;
- переключение view по уже загруженному snapshot не выполняет повторный upstream fetch;
- фильтрация загруженного snapshot реагирует без заметной задержки;
- приложение адаптируется к desktop/tablet; сложный Gantt на узком mobile может переходить в упрощённый list;
- ключевые сценарии соответствуют WCAG 2.1 AA: keyboard navigation, focus, contrast, labels и reduced motion.

## 11. Критерии приёмки UI

1. Авторизованный пользователь выбирает доступный project/board и видит задачи в правильных колонках.
2. Одинаковый filter state даёт согласованные задачи и totals в Kanban, List, Gantt и Analytics.
3. Карточка показывает все доступные согласованные поля и GitLab link без раскрытия служебного секрета.
4. Задачи с интервалом, одним deadline и без дат корректно отображаются в Gantt.
5. Analytics явно обозначена как текущий snapshot и не содержит фиктивной истории.
6. Обновление страницы не требует локальной/серверной БД и получает актуальные данные YouGile.
7. `429`, timeout и частично отсутствующие справочники дают диагностируемое состояние, а не пустую доску.
8. Пользователь без доступа не получает project/board/task через прямой BFF URL.
9. XSS fixtures в description/stickers не выполняют код.
10. Production bundle не содержит API/webhook credentials.
11. Длинные колонки и Gantt используют virtualization и проходят согласованный performance test.
12. Основные сценарии проходят keyboard и automated accessibility checks.

## 12. Открытые вопросы

1. Подтвердить OIDC или trusted-proxy auth и правила доступа к проектам.
2. Утвердить максимальный размер доски и целевые SLO.
3. Согласовать обязательный набор пользовательских стикеров и их визуализацию.
4. Определить, нужны ли чаты/сообщения и вложения в следующей read-only фазе.
5. Подтвердить, что mutation-функции не входят в первый релиз.
6. Если нужна историческая аналитика, отдельно разрешить долговечное хранилище и определить retention/privacy.
