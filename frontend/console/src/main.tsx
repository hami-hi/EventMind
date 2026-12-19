import { ChevronDown, LogOut, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { createConsoleMock, mockUsers, scenarios, type Scenario } from '../../mocks/console/scenarios';
import { ApiError, consoleClient, requireData, WriteKeys, type Schema } from './api';
import { ConsoleDashboard } from './dashboard';
import { Brand, Empty, Failure, roles } from './ui';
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
              {Object.entries(mockUsers).map(([username, person]) => <option key={username} value={username}>
                {person.role === 'STAFF' ? person.displayName : roles[person.role]}
              </option>)}
            </select><ChevronDown size={13} /></label> : <><span className="user-name">{user.displayName}<small>{roles[user.role]}</small></span>
            <button type="button" className="icon-button exit" onClick={signOut} disabled={busy} aria-label="退出登录"><LogOut size={18} /></button></>}
        </div>}
      </div>
    </div></header>
    <main id="main" className="page">
      {restoring ? <Empty>正在检查登录状态…</Empty> : user ? <>
        {error != null && <Failure error={error} />}
        <ConsoleDashboard key={user.userId} client={client} user={user} keys={keys} scenario={scenario} />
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

createRoot(document.getElementById('root')!).render(<App />);
