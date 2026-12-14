import { useState, useSyncExternalStore } from 'react'
import type { Schema } from '@/shared/api'
import { login, session } from './session'
export * from './session'

export function useUser() {
  return useSyncExternalStore(session.subscribe, session.getUser)
}

export function LoginForm({ onLogin = login }: {
  onLogin?: (credentials: Schema['LoginInput']) => Promise<unknown>
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  return <form aria-label="登录" aria-busy={pending} onSubmit={async event => {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      await onLogin({ username: String(data.get('username')), password: String(data.get('password')) })
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试')
    } finally {
      setPending(false)
    }
  }}>
    <label>账号<input name="username" autoComplete="username" maxLength={64} required /></label>
    <label>密码<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={pending}>{pending ? '正在登录…' : '登录'}</button>
  </form>
}

type Role = Schema['SessionUser']['role']
const destinations = {
  VENUE_MANAGER: ['/console/incidents', '异常上报'],
  COMMANDER: ['/console', '指挥台'],
  STAFF: ['/console/tasks', '我的任务'],
  PARTICIPANT: ['/portal', '参与者门户'],
} satisfies Record<Role, [string, string]>

export function RoleNav({ role, links = destinations }: {
  role: Role, links?: Record<Role, readonly [string, string]>
}) {
  const [href, label] = links[role]
  return <nav aria-label="角色导航">
    <a href={href} aria-current={(location.pathname === href || (location.pathname === '/' && role === 'PARTICIPANT')) ? 'page' : undefined}>{label}</a>
    <a href="/portal/notifications" aria-current={location.pathname === '/portal/notifications' ? 'page' : undefined}>我的通知</a>
  </nav>
}
