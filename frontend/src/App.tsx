import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Board, type Project, type Snapshot, type Task, type TaskDetails, type User } from './api';

type View = 'kanban' | 'list' | 'gantt' | 'analytics';
type StatusFilter = 'all' | 'active' | 'completed' | 'overdue';

const views: ReadonlyArray<{ id: View; label: string; icon: IconName }> = [
  { id: 'kanban', label: 'Доска', icon: 'board' },
  { id: 'list', label: 'Список', icon: 'list' },
  { id: 'gantt', label: 'Гант', icon: 'gantt' },
  { id: 'analytics', label: 'Аналитика', icon: 'chart' },
];

export function App() {
  const initial = readLocation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [boards, setBoards] = useState<Board[]>([]);
  const [projectId, setProjectId] = useState(initial.projectId);
  const [boardId, setBoardId] = useState(initial.boardId);
  const [view, setView] = useState<View>(initial.view);
  const [search, setSearch] = useState(initial.search);
  const [status, setStatus] = useState<StatusFilter>(initial.status);
  const [assignee, setAssignee] = useState(initial.assignee);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [details, setDetails] = useState<TaskDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<Project[]>('/api/ui/projects', controller.signal)
      .then((items) => {
        setProjects(items);
        if (!projectId && items[0]) setProjectId(items[0].id);
      })
      .catch((cause: Error) => setError(cause.message));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    setBoards([]);
    api<Board[]>(`/api/ui/projects/${projectId}/boards`, controller.signal)
      .then((items) => {
        setBoards(items);
        const currentExists = items.some((board) => board.id === boardId);
        if (!currentExists) setBoardId(items[0]?.id ?? '');
      })
      .catch((cause: Error) => setError(cause.message));
    return () => controller.abort();
  }, [projectId]);

  const loadSnapshot = useCallback(async (keepCurrent: boolean) => {
    if (!boardId) {
      setSnapshot(null);
      setLoading(false);
      return;
    }
    if (keepCurrent) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const next = await api<Snapshot>(`/api/ui/boards/${boardId}/snapshot?limit=200`);
      setSnapshot(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось загрузить доску');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [boardId]);

  useEffect(() => {
    void loadSnapshot(false);
  }, [loadSnapshot]);

  useEffect(() => {
    if (!projectId || !boardId) return;
    const query = new URLSearchParams();
    query.set('view', view);
    if (search) query.set('search', search);
    if (status !== 'all') query.set('status', status);
    if (assignee) query.set('assignee', assignee);
    window.history.replaceState(null, '', `/projects/${projectId}/boards/${boardId}?${query.toString()}`);
  }, [projectId, boardId, view, search, status, assignee]);

  const users = useMemo(() => new Map(snapshot?.users.map((user) => [user.id, user]) ?? []), [snapshot]);
  const visibleTasks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru');
    const now = Date.now();
    return (snapshot?.tasks.items ?? []).filter((task) => {
      if (task.deleted) return false;
      if (query && ![task.title, task.description, task.idTaskCommon, task.idTaskProject, ...task.stickers.map((sticker) => `${sticker.title} ${sticker.label}`)]
        .some((value) => value?.toLocaleLowerCase('ru').includes(query))) return false;
      if (assignee && !task.assigned.includes(assignee)) return false;
      if (status === 'active' && task.completed) return false;
      if (status === 'completed' && !task.completed) return false;
      if (status === 'overdue' && (task.completed || !task.deadline || task.deadline.deadline >= now)) return false;
      return true;
    });
  }, [snapshot, search, status, assignee]);

  const openTask = async (task: Task) => {
    setSelectedTask(task);
    setDetails(null);
    setDetailsLoading(true);
    try {
      setDetails(await api<TaskDetails>(`/api/ui/tasks/${task.id}`));
    } catch {
      setDetails(null);
    } finally {
      setDetailsLoading(false);
    }
  };

  const loadMore = async () => {
    if (!snapshot?.tasks.nextCursor) return;
    setRefreshing(true);
    try {
      const next = await api<Snapshot>(`/api/ui/boards/${boardId}/snapshot?limit=200&cursor=${encodeURIComponent(snapshot.tasks.nextCursor)}`);
      setSnapshot({ ...next, tasks: { ...next.tasks, items: [...snapshot.tasks.items, ...next.tasks.items], total: snapshot.tasks.items.length + next.tasks.items.length } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось загрузить следующую страницу');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Icon name="bridge" /></div>
          <div><strong>Task Bridge</strong><span>Workspace</span></div>
        </div>

        <nav className="view-nav" aria-label="Представление доски">
          <div className="nav-caption">Представление</div>
          {views.map((item) => (
            <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="read-only"><span className="status-dot" /> Read-only режим</div>
          <div className="profile"><div className="avatar">LW</div><div><strong>Local workspace</strong><span>Development</span></div></div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="selectors">
            <label>
              <span>Проект</span>
              <select value={projectId} onChange={(event) => { setProjectId(event.target.value); setBoardId(''); }}>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
              </select>
            </label>
            <span className="selector-slash">/</span>
            <label>
              <span>Доска</span>
              <select value={boardId} onChange={(event) => setBoardId(event.target.value)}>
                {boards.map((board) => <option key={board.id} value={board.id}>{board.title}</option>)}
              </select>
            </label>
          </div>
          <div className="topbar-actions">
            {snapshot && <span className="updated">Обновлено {formatTime(snapshot.generatedAt, snapshot.timezone)}</span>}
            <button className="icon-button" aria-label="Обновить" onClick={() => void loadSnapshot(true)} disabled={refreshing}>
              <Icon name="refresh" className={refreshing ? 'spin' : ''} />
            </button>
          </div>
        </header>

        <section className="content">
          <div className="title-row">
            <div>
              <div className="eyebrow">{snapshot?.project.title ?? 'Рабочее пространство'}</div>
              <h1>{snapshot?.board.title ?? 'Выберите доску'}</h1>
              <p>{snapshot ? `${visibleTasks.length} из ${snapshot.tasks.items.length} загруженных задач` : 'Данные YouGile появятся здесь'}</p>
            </div>
            <div className="view-pills" aria-label="Представление">
              {views.map((item) => <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}><Icon name={item.icon} />{item.label}</button>)}
            </div>
          </div>

          <div className="filters">
            <label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск задач, ID и стикеров" /></label>
            <label className="filter-select"><Icon name="filter" /><select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
              <option value="all">Все состояния</option><option value="active">Активные</option><option value="completed">Выполненные</option><option value="overdue">Просроченные</option>
            </select></label>
            <label className="filter-select"><Icon name="user" /><select value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">Все исполнители</option>{snapshot?.users.map((user) => <option key={user.id} value={user.id}>{user.displayName}</option>)}
            </select></label>
            {(search || status !== 'all' || assignee) && <button className="clear-filter" onClick={() => { setSearch(''); setStatus('all'); setAssignee(''); }}>Сбросить</button>}
          </div>

          {error && <div className="notice error"><Icon name="alert" /><div><strong>Не удалось обновить данные</strong><span>{error}. {snapshot ? 'Показываем последний полученный снимок.' : 'Проверьте API-токен и повторите.'}</span></div><button onClick={() => void loadSnapshot(Boolean(snapshot))}>Повторить</button></div>}

          {loading ? <LoadingState /> : !snapshot ? <EmptyState title="Нет доступной доски" text="Проверьте доступ API-ключа YouGile к проектам и доскам." /> : visibleTasks.length === 0 ? <EmptyState title="Задачи не найдены" text="Измените фильтры или выберите другую доску." /> : (
            <>
              {view === 'kanban' && <Kanban snapshot={snapshot} tasks={visibleTasks} users={users} onOpen={openTask} />}
              {view === 'list' && <TaskList snapshot={snapshot} tasks={visibleTasks} users={users} onOpen={openTask} />}
              {view === 'gantt' && <Gantt snapshot={snapshot} tasks={visibleTasks} users={users} onOpen={openTask} />}
              {view === 'analytics' && <Analytics snapshot={snapshot} tasks={visibleTasks} users={users} />}
              {snapshot.tasks.nextCursor && <button className="load-more" disabled={refreshing} onClick={() => void loadMore()}>{refreshing ? 'Загрузка…' : 'Загрузить ещё задачи'}</button>}
            </>
          )}
        </section>
      </main>

      {selectedTask && <TaskDrawer task={selectedTask} details={details} loading={detailsLoading} users={users} timezone={snapshot?.timezone ?? 'UTC'} onClose={() => setSelectedTask(null)} />}
    </div>
  );
}

function Kanban({ snapshot, tasks, users, onOpen }: ViewProps) {
  return <div className="kanban" aria-label="Kanban доска">
    {snapshot.columns.map((column) => {
      const columnTasks = tasks.filter((task) => task.columnId === column.id);
      return <section className="kanban-column" key={column.id}>
        <header><span className={`column-color color-${column.color ?? 1}`} /><h2>{column.title}</h2><span className="count">{columnTasks.length}</span></header>
        <div className="column-cards">
          {columnTasks.map((task) => <TaskCard key={task.id} task={task} users={users} timezone={snapshot.timezone} onOpen={onOpen} />)}
          {columnTasks.length === 0 && <div className="column-empty">Нет задач</div>}
        </div>
      </section>;
    })}
  </div>;
}

function TaskCard({ task, users, timezone, onOpen }: { task: Task; users: Map<string, User>; timezone: string; onOpen: (task: Task) => void }) {
  const overdue = Boolean(!task.completed && task.deadline && task.deadline.deadline < Date.now());
  return <button className={`task-card ${task.completed ? 'completed' : ''}`} onClick={() => onOpen(task)}>
    <div className="task-card-top"><span className="task-id">{task.idTaskProject ?? task.idTaskCommon ?? shortId(task.id)}</span>{task.gitlab && <span className="gitlab-tag">GL !{task.gitlab.issueIid}</span>}</div>
    <h3>{task.title}</h3>
    {task.stickers.length > 0 && <div className="sticker-row">{task.stickers.slice(0, 3).map((sticker) => <span key={sticker.id} style={sticker.color ? { '--chip': sticker.color } as React.CSSProperties : undefined}>{sticker.label}</span>)}</div>}
    <div className="task-meta">
      <AvatarStack ids={task.assigned} users={users} />
      {task.deadline && <span className={overdue ? 'deadline overdue' : 'deadline'}><Icon name="calendar" />{formatDate(task.deadline.deadline, timezone)}</span>}
      {task.completed && <span className="done"><Icon name="check" />Готово</span>}
    </div>
  </button>;
}

function TaskList({ snapshot, tasks, users, onOpen }: ViewProps) {
  const columns = new Map(snapshot.columns.map((column) => [column.id, column.title]));
  const [sort, setSort] = useState<'title' | 'column' | 'state' | 'deadline'>('title');
  const sorted = [...tasks].sort((left, right) => {
    if (sort === 'column') return (columns.get(left.columnId ?? '') ?? '').localeCompare(columns.get(right.columnId ?? '') ?? '', 'ru');
    if (sort === 'state') return Number(left.completed) - Number(right.completed);
    if (sort === 'deadline') return (left.deadline?.deadline ?? Number.POSITIVE_INFINITY) - (right.deadline?.deadline ?? Number.POSITIVE_INFINITY);
    return left.title.localeCompare(right.title, 'ru');
  });
  return <div className="table-wrap"><table className="task-table"><thead><tr><th><button onClick={() => setSort('title')}>Задача {sort === 'title' && '↑'}</button></th><th><button onClick={() => setSort('column')}>Колонка {sort === 'column' && '↑'}</button></th><th><button onClick={() => setSort('state')}>Состояние {sort === 'state' && '↑'}</button></th><th>Исполнители</th><th><button onClick={() => setSort('deadline')}>Срок {sort === 'deadline' && '↑'}</button></th><th>GitLab</th></tr></thead><tbody>
    {sorted.map((task) => <tr key={task.id} onClick={() => onOpen(task)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter') onOpen(task); }}>
      <td><span className="table-id">{task.idTaskProject ?? task.idTaskCommon ?? shortId(task.id)}</span><strong>{task.title}</strong></td>
      <td>{task.columnId ? columns.get(task.columnId) ?? '—' : '—'}</td>
      <td><StatusBadge task={task} /></td>
      <td><AvatarStack ids={task.assigned} users={users} /></td>
      <td>{task.deadline ? formatDate(task.deadline.deadline, snapshot.timezone) : <span className="muted">Не задан</span>}</td>
      <td>{task.gitlab ? <span className="gitlab-tag">!{task.gitlab.issueIid}</span> : <span className="muted">—</span>}</td>
    </tr>)}
  </tbody></table></div>;
}

function Gantt({ snapshot, tasks, users, onOpen }: ViewProps) {
  const dated = tasks.filter((task) => task.deadline);
  const undated = tasks.filter((task) => !task.deadline);
  const points = dated.flatMap((task) => [task.deadline!.startDate ?? task.deadline!.deadline, task.deadline!.deadline]);
  const day = 86_400_000;
  const start = points.length ? Math.min(...points) - day : Date.now() - 7 * day;
  const end = points.length ? Math.max(...points) + day : Date.now() + 21 * day;
  const span = Math.max(end - start, day);
  return <div className="gantt-panel">
    <div className="gantt-head"><div><strong>План работ</strong><span>Часовой пояс: {snapshot.timezone}</span></div><div className="gantt-range"><span>{formatDate(start, snapshot.timezone)}</span><span>{formatDate(end, snapshot.timezone)}</span></div></div>
    <div className="gantt-grid">
      {dated.map((task) => {
        const taskStart = task.deadline!.startDate ?? task.deadline!.deadline;
        const width = task.deadline!.startDate ? Math.max(1.5, ((task.deadline!.deadline - taskStart) / span) * 100) : 1.5;
        const left = ((taskStart - start) / span) * 100;
        return <button className="gantt-row" key={task.id} onClick={() => onOpen(task)}>
          <div className="gantt-label"><strong>{task.title}</strong><span><AvatarStack ids={task.assigned} users={users} /> {formatDate(task.deadline!.deadline, snapshot.timezone)}</span></div>
          <div className="gantt-track"><span className={`gantt-bar ${task.completed ? 'completed' : task.deadline!.deadline < Date.now() ? 'overdue' : ''} ${!task.deadline!.startDate ? 'milestone' : ''}`} style={{ left: `${left}%`, width: `${width}%` }} /></div>
        </button>;
      })}
    </div>
    {undated.length > 0 && <div className="undated"><h3>Без плановых дат <span>{undated.length}</span></h3><div>{undated.map((task) => <button key={task.id} onClick={() => onOpen(task)}>{task.title}</button>)}</div></div>}
  </div>;
}

function Analytics({ snapshot, tasks, users }: Omit<ViewProps, 'onOpen'>) {
  const active = tasks.filter((task) => !task.completed).length;
  const completed = tasks.length - active;
  const overdue = tasks.filter((task) => !task.completed && task.deadline && task.deadline.deadline < Date.now()).length;
  const upcoming = tasks.filter((task) => !task.completed && task.deadline && task.deadline.deadline >= Date.now() && task.deadline.deadline <= Date.now() + 7 * 86_400_000).length;
  const maxColumn = Math.max(1, ...snapshot.columns.map((column) => tasks.filter((task) => task.columnId === column.id).length));
  const assigneeCounts = [...users.values()].map((user) => ({ user, count: tasks.filter((task) => task.assigned.includes(user.id)).length })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 6);
  return <div className="analytics">
    <div className="analytics-note">Текущий снимок · {new Date(snapshot.generatedAt).toLocaleString('ru-RU')} · без исторической динамики</div>
    <div className="metric-grid">
      <Metric label="Всего задач" value={tasks.length} tone="ink" icon="stack" />
      <Metric label="В работе" value={active} tone="blue" icon="progress" />
      <Metric label="Выполнено" value={completed} tone="green" icon="check" />
      <Metric label="Просрочено" value={overdue} tone="red" icon="alert" />
      <Metric label="Срок ≤ 7 дней" value={upcoming} tone="amber" icon="calendar" />
    </div>
    <div className="chart-grid">
      <section className="chart-card"><header><div><h2>Задачи по колонкам</h2><p>Распределение загруженных задач</p></div></header><div className="bar-chart">
        {snapshot.columns.map((column) => { const count = tasks.filter((task) => task.columnId === column.id).length; return <div className="bar-item" key={column.id}><span>{column.title}</span><div><i style={{ width: `${(count / maxColumn) * 100}%` }} /></div><strong>{count}</strong></div>; })}
      </div></section>
      <section className="chart-card"><header><div><h2>Загрузка команды</h2><p>Задачи по исполнителям</p></div></header><div className="people-chart">
        {assigneeCounts.length ? assigneeCounts.map(({ user, count }) => <div key={user.id}><Avatar ids={[user.id]} users={users} /><span>{user.displayName}</span><i style={{ width: `${Math.max(8, (count / Math.max(...assigneeCounts.map((item) => item.count))) * 100)}%` }} /><strong>{count}</strong></div>) : <div className="chart-empty">Нет назначенных задач</div>}
      </div></section>
    </div>
  </div>;
}

function Metric({ label, value, tone, icon }: { label: string; value: number; tone: string; icon: IconName }) {
  return <div className={`metric ${tone}`}><div><span>{label}</span><strong>{value}</strong></div><div className="metric-icon"><Icon name={icon} /></div></div>;
}

function TaskDrawer({ task, details, loading, users, timezone, onClose }: { task: Task; details: TaskDetails | null; loading: boolean; users: Map<string, User>; timezone: string; onClose: () => void }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  return <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="task-drawer" role="dialog" aria-modal="true" aria-label={task.title}>
      <header><div><span className="task-id">{task.idTaskProject ?? task.idTaskCommon ?? shortId(task.id)}</span><StatusBadge task={task} /></div><button className="icon-button" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button></header>
      <div className="drawer-body">
        <h2>{task.title}</h2>
        <div className="drawer-path">{details ? `${details.project.title} / ${details.board.title} / ${details.column?.title ?? 'Без колонки'}` : 'Загрузка расположения…'}</div>
        <section className="detail-grid">
          <div><span>Исполнители</span><strong>{task.assigned.length ? task.assigned.map((id) => users.get(id)?.displayName ?? shortId(id)).join(', ') : 'Не назначены'}</strong></div>
          <div><span>Срок</span><strong>{task.deadline ? formatDate(task.deadline.deadline, timezone) : 'Не задан'}</strong></div>
          <div><span>Начало</span><strong>{task.deadline?.startDate ? formatDate(task.deadline.startDate, timezone) : 'Не задано'}</strong></div>
          <div><span>Создана</span><strong>{formatDate(task.createdAt, timezone)}</strong></div>
        </section>
        {task.stickers.length > 0 && <section className="drawer-section"><h3>Поля</h3><div className="field-list">{task.stickers.map((sticker) => <div key={sticker.id}><span>{sticker.title}</span><strong>{sticker.label}</strong></div>)}</div></section>}
        <section className="drawer-section"><h3>Описание</h3><div className="description">{task.description || 'Описание отсутствует'}</div></section>
        {loading && <div className="details-loading">Загружаем подробности…</div>}
        {details?.checklists.map((checklist, index) => <section className="drawer-section" key={`${checklist.title}-${index}`}><h3>{checklist.title}</h3><div className="checklist">{checklist.items.map((item, itemIndex) => <div key={`${item.title}-${itemIndex}`}><span className={item.isCompleted ? 'checked' : ''}><Icon name="check" /></span>{item.title}</div>)}</div></section>)}
        {details?.timeTracking && <section className="drawer-section"><h3>Учёт времени</h3><div className="time-card"><span>План: {details.timeTracking.plan} ч</span><span>Факт: {details.timeTracking.work} ч</span></div></section>}
      </div>
      <footer>
        {details?.gitlabWebUrl ? <a className="primary-action" href={details.gitlabWebUrl} target="_blank" rel="noreferrer"><Icon name="external" />Открыть GitLab Issue</a> : task.gitlab ? <span className="gitlab-reference">GitLab Issue !{task.gitlab.issueIid}</span> : <span className="muted">Задача не связана с GitLab</span>}
      </footer>
    </aside>
  </div>;
}

function StatusBadge({ task }: { task: Task }) {
  const overdue = !task.completed && task.deadline && task.deadline.deadline < Date.now();
  if (task.completed) return <span className="status-badge completed"><Icon name="check" />Выполнено</span>;
  if (overdue) return <span className="status-badge overdue"><Icon name="alert" />Просрочено</span>;
  return <span className="status-badge active"><span />В работе</span>;
}

function AvatarStack({ ids, users }: { ids: string[]; users: Map<string, User> }) {
  if (!ids.length) return <span className="no-assignee"><Icon name="user" /></span>;
  return <span className="avatar-stack">{ids.slice(0, 3).map((id) => <Avatar key={id} ids={[id]} users={users} />)}{ids.length > 3 && <i>+{ids.length - 3}</i>}</span>;
}

function Avatar({ ids, users }: { ids: string[]; users: Map<string, User> }) {
  const user = users.get(ids[0] ?? '');
  return <span className="mini-avatar" title={user?.displayName ?? ids[0]}>{initials(user?.displayName ?? ids[0] ?? '?')}</span>;
}

function LoadingState() {
  return <div className="loading-board">{[1, 2, 3].map((column) => <div key={column}><span /><i />{[1, 2, 3].map((card) => <b key={card} />)}</div>)}</div>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><div><Icon name="inbox" /></div><h2>{title}</h2><p>{text}</p></div>;
}

type ViewProps = { snapshot: Snapshot; tasks: Task[]; users: Map<string, User>; onOpen: (task: Task) => void };
type IconName = 'bridge' | 'board' | 'list' | 'gantt' | 'chart' | 'refresh' | 'search' | 'filter' | 'user' | 'calendar' | 'check' | 'alert' | 'stack' | 'progress' | 'close' | 'external' | 'inbox';

function Icon({ name, className }: { name: IconName; className?: string }) {
  const paths: Record<IconName, React.ReactNode> = {
    bridge: <><path d="M4 12h5m6 0h5M9 7v10m6-10v10"/><path d="M6 7h12l2 5-2 5H6l-2-5 2-5Z"/></>,
    board: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/></>,
    list: <><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></>,
    gantt: <><path d="M4 5v15h17"/><path d="M7 9h6M10 13h8M6 17h9"/></>,
    chart: <><path d="M4 19V9m6 10V5m6 14v-7m5 7V3"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 0-2 5"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    filter: <path d="M4 5h16l-6 7v5l-4 2v-7L4 5Z"/>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    alert: <><path d="M12 4 3 20h18L12 4Z"/><path d="M12 9v5m0 3h.01"/></>,
    stack: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5m-18 4 9 5 9-5"/></>,
    progress: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    close: <path d="M6 6l12 12M18 6 6 18"/>,
    external: <><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6H5V6h6"/></>,
    inbox: <><path d="M4 4h16v14H4z"/><path d="M4 14h5l2 2h2l2-2h5"/></>,
  };
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function readLocation() {
  const match = window.location.pathname.match(/^\/projects\/([^/]+)\/boards\/([^/]+)/);
  const query = new URLSearchParams(window.location.search);
  const requestedView = query.get('view');
  const requestedStatus = query.get('status');
  return {
    projectId: match?.[1] ?? '',
    boardId: match?.[2] ?? '',
    view: (views.some((item) => item.id === requestedView) ? requestedView : 'kanban') as View,
    search: query.get('search') ?? '',
    status: (['active', 'completed', 'overdue'].includes(requestedStatus ?? '') ? requestedStatus : 'all') as StatusFilter,
    assignee: query.get('assignee') ?? '',
  };
}

function formatDate(value: number, timezone: string): string {
  return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', timeZone: timezone }).format(value);
}

function formatTime(value: string, timezone: string): string {
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(value));
}

function initials(value: string): string {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase('ru')).join('') || '?';
}

function shortId(value: string): string {
  return value.slice(0, 8).toUpperCase();
}
