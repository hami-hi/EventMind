import { Activity, ChevronDown, LogOut, Radio, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { createConsoleMock, mockUsers, scenarios, type Scenario } from '../../mocks/console/scenarios';
import { ApiError, consoleClient, requireData, WriteKeys, type ConsoleClient, type Schema } from './api';
import { Incidents } from './incidents';
import { Planning } from './planning';
import { Tasks } from './tasks';
import { Brand, Empty, Failure, roles, Summary } from './ui';
import './styles.css';

const sessionKey = 'eventmind.console.token';
const query = new URLSearchParams(window.location.search);
const mode = query.get('mock');
const scenario = mode && Object.hasOwn(scenarios, mode) ? mode as Scenario : undefined;
const transport = scenario ? createConsoleMock(scenario) : window.fetch.bind(window);

function App() {
  const token = useRef(scenario ? undefined : sessionStorage.getItem(sessionKey) ?? undefined);
  const [user, setUser] = useState<Schema['SessionUser']>();
  const [restoring, setRestoring] = useState(Boolean(token.current || scenario));
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const keys = useMemo(() => new WriteKeys(), []);
  const clear = useCallback(() => {
    token.current = undefined;
    if (!scenario) sessionStorage.removeItem(sessionKey);
    keys.clear();
    setUser(undefined);
  }, [keys]);
  const client = useMemo(() => consoleClient(transport, () => token.current, () => {
    clear();
    setError(new ApiError(401, { code: 'UNAUTHENTICATED', message: '请重新登录', requestId: '' }));
  }), [clear]);

  const signIn = useCallback(async (body: Schema['LoginInput']) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = requireData(await client.POST('/auth/login', { body }));
      keys.clear();
      token.current = next.accessToken;
      if (!scenario) sessionStorage.setItem(sessionKey, next.accessToken);
      setUser(next.user);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }, [client, keys]);

  useEffect(() => {
    async function restore() {
      try {
        if (scenario) await signIn({ username: 'demo-commander', password: 'mock-only' });
        else if (token.current) setUser(requireData(await client.GET('/me')));
      } catch (problem) { clear(); setError(problem); }
      finally { setRestoring(false); }
    }
    void restore();
  }, [clear, client, signIn]);

  async function signOut() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await client.POST('/auth/logout');
      if (result.response.ok || result.response.status === 401) clear();
      else requireData(result);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  return <>
    <a className="skip-link" href="#main">跳到主要内容</a>
    <header className="topbar"><div className="topbar-inner"><Brand />
      <div className="topbar-actions">
        {scenario ? <><label className="topbar-select"><span className="sr-only">演示场景</span>
          <select value={scenario} onChange={(event) => { window.location.search = `mock=${event.target.value}`; }}>
            {Object.entries(scenarios).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select><ChevronDown size={13} /></label><a className="switch-mode" href="?">真实接口</a></>
          : <a className="switch-mode" href="?mock=success">打开模拟演示</a>}
        {user && <div className="user-control">
          {scenario ? <label className="topbar-select role-select"><span className="sr-only">演示角色</span>
            <select disabled={busy} value={Object.entries(mockUsers).find(([, person]) => person.userId === user.userId)?.[0]}
              onChange={(event) => void signIn({ username: event.target.value, password: 'mock-only' })}>
              {Object.entries(mockUsers).map(([username, person]) => <option key={username} value={username}>{roles[person.role]}</option>)}
            </select><ChevronDown size={13} /></label> : <><span className="user-name">{user.displayName}<small>{roles[user.role]}</small></span>
            <button type="button" className="icon-button exit" onClick={signOut} disabled={busy} aria-label="退出登录"><LogOut size={18} /></button></>}
        </div>}
      </div>
    </div></header>
    <main id="main" className="page">
      {restoring ? <Empty>正在检查登录状态…</Empty> : user ? <>
        {error != null && <Failure error={error} />}
        <Dashboard key={user.userId} client={client} user={user} keys={keys} />
      </> : <Login signIn={signIn} error={error} busy={busy} />}
    </main>
  </>;
}

function Login({ signIn, busy, error }: { signIn: (input: Schema['LoginInput']) => Promise<void>; busy: boolean; error: unknown }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void signIn({ username: String(fields.get('username')).trim(), password: String(fields.get('password')) });
  }
  return <section className="login panel"><span className="section-icon mint"><ShieldCheck size={21} /></span>
    <h1>登录现场指挥台</h1><p>使用团队提供的账号查看活动和处理现场异常。</p>
    <form className="form" onSubmit={submit}>
      <label>账号<input name="username" autoComplete="username" required maxLength={128} /></label>
      <label>密码<input name="password" autoComplete="current-password" required type="password" /></label>
      {error != null && <Failure error={error} />}
      <button className="primary" type="submit" disabled={busy}>{busy ? '登录中…' : '登录'}</button>
    </form>
  </section>;
}

function Dashboard({ client, user, keys }: { client: ConsoleClient; user: Schema['SessionUser']; keys: WriteKeys }) {
  const [items, setItems] = useState<Schema['ActivityWithPlan'][]>([]);
  const [chosen, setChosen] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(undefined);
    try {
      const result = requireData(await client.GET('/activities', { signal }));
      if (!signal?.aborted) setItems(result.items);
    } catch (problem) { if (!signal?.aborted) setError(problem); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [client]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const item = items.find(({ activity }) => activity.activityId === chosen) ?? items[0];
  return <>
    <div className="page-title"><div><div className="title-context"><Radio size={15} /> 现场运营</div><h1>现场指挥台</h1></div>
      <div className="actions page-actions">{scenario && <span className="pill pill-demo"><span className="dot" /> 模拟数据</span>}
        {item && <label className="field activity-select"><span className="sr-only">切换活动</span>
          <select value={item.activity.activityId} onChange={(event) => setChosen(event.target.value)}>
            {items.map(({ activity }) => <option key={activity.activityId} value={activity.activityId}>{activity.name}</option>)}
          </select></label>}
        <button type="button" className="icon-button" aria-label="刷新活动" disabled={loading} onClick={() => void load()}><RefreshCw size={17} /></button>
      </div>
    </div>
    {error != null && <Failure error={error} />}
    {item ? <><Summary item={item} />{user.role === 'STAFF'
      ? <Tasks key={item.activity.activityId} item={item} client={client} user={user} keys={keys} />
      : <Workspace key={item.activity.activityId} item={item} client={client} user={user} keys={keys} refreshActivities={load} />}</> :
      error == null && <section className="panel"><Empty>{loading ? '正在读取授权活动…' : '当前账号没有可访问的活动。'}</Empty></section>}
  </>;
}

function Workspace({ item, client, user, keys, refreshActivities }: {
  item: Schema['ActivityWithPlan']; client: ConsoleClient; user: Schema['SessionUser']; keys: WriteKeys;
  refreshActivities: () => Promise<void>;
}) {
  const canView = user.role === 'COMMANDER' || user.role === 'VENUE_MANAGER';
  const [items, setItems] = useState<Schema['Incident'][]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((count) => count + 1), []);
  const activityId = item.activity.activityId;

  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    client.GET('/activities/{activityId}/incidents', { params: { path: { activityId } }, signal: controller.signal })
      .then(requireData).then((result) => { if (!controller.signal.aborted) setItems(result.items); })
      .catch((problem: unknown) => { if (!controller.signal.aborted) setError(problem); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [activityId, canView, client, reload]);

  const incident = items.find((entry) => entry.incidentId === selected) ?? items[0];
  return canView ? <div className="workspace">
    <Incidents items={items} selectedId={incident?.incidentId ?? ''} choose={setSelected} refresh={refresh}
      error={error} loading={loading} client={client} item={item} user={user} keys={keys} />
    <Planning client={client} item={item} user={user} keys={keys} incident={incident} mock={Boolean(scenario)}
      defaultReject={scenario === 'reject'} refreshActivities={refreshActivities} refreshIncidents={refresh} />
  </div> : <section className="panel"><Empty><Activity size={19} /> 当前角色无权使用异常与规划工作台。</Empty></section>;
}

createRoot(document.getElementById('root')!).render(<App />);
