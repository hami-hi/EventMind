import { beforeEach, expect, it, vi } from 'vitest'
import { ApiError, createClient } from '@/shared/api'
import { createSession } from '@/shared/auth'

const credentials = { username: 'demo', password: 'example' }
const user = { userId: '1', role: 'PARTICIPANT', displayName: '参与者', activityIds: ['act-demo-01'] }
const success = (accessToken = 'valid') => Response.json({ accessToken, user, tokenType: 'Bearer',
  expiresAt: '2030-01-01T00:00:00Z' })
const transport = vi.fn<typeof fetch>()
const client = createClient({ transport, token: () => 'valid', onUnauthorized: vi.fn() })
const headers = (i: number) => new Headers(transport.mock.calls[i][1]?.headers)
beforeEach(() => {
  transport.mockReset().mockImplementation(async () => Response.json({}))
  sessionStorage.clear()
  history.replaceState(null, '', '/')
})

it('仅私有接口携带令牌，并且 API 前缀只出现一次', async () => {
  await client.get('/me')
  await client.get('/health')
  await client.post('/auth/login', { body: credentials })
  expect(transport.mock.calls[0][0]).toBe('/api/v1/me')
  expect(headers(0).get('Authorization')).toBe('Bearer valid')
  expect(headers(1).has('Authorization')).toBe(false)
  expect(headers(2).has('Authorization')).toBe(false)
  for (const baseUrl of ['https://example.org/', 'https://example.org/api/v1/']) {
    await createClient({ baseUrl, transport, token: () => null, onUnauthorized: vi.fn() }).get('/activities')
    expect(transport.mock.lastCall?.[0]).toBe('https://example.org/api/v1/activities')
  }
})

it('仅普通写入传幂等键，签到强制只发 qrToken', async () => {
  const path = { activityId: 'a/b' }
  const idempotencyKey = 'example'
  await client.post('/activities/{activityId}/incidents', {
    path, idempotencyKey, body: { description: '停用', occurredAt: '2026-01-01T00:00:00Z' },
  })
  expect(headers(0).get('Idempotency-Key')).toBe(idempotencyKey)
  const body = { qrToken: 'abc', participantId: 'injected' }
  await client.post('/activities/{activityId}/check-ins', { path, idempotencyKey, body })
  expect(headers(1).has('Idempotency-Key')).toBe(false)
  expect(headers(1).get('Content-Type')).toBe('application/json')
  expect(transport.mock.calls[1][0]).toBe('/api/v1/activities/a%2Fb/check-ins')
  expect(transport.mock.calls[1][1]?.body).toBe('{"qrToken":"abc"}')
})

it.each([403, 409, 422])('解析 %i 业务错误并优先采用响应头追踪 ID', async status => {
  const code = status === 403 ? 'FORBIDDEN' : status === 409 ? 'PLAN_VERSION_CONFLICT' : 'INVALID_QR'
  const error = { code, message: '错误', requestId: 'body', details: { field: 'id' } }
  transport.mockResolvedValueOnce(Response.json(error, { status, headers: { 'X-Request-Id': 'header' } }))
  const result = client.get('/me')
  await expect(result).rejects.toBeInstanceOf(ApiError)
  await expect(result).rejects.toMatchObject({ ...error, status, requestId: 'header' })
})

it('401 后清理会话，登录失败不丢失原签到链接，重登后跳回', async () => {
  const target = '/check-in?activityId=a&qrToken=a%2Bb#scan'
  const auth = createSession(transport)
  transport.mockResolvedValueOnce(success())
  await auth.login(credentials)
  history.replaceState(null, '', target)
  transport.mockResolvedValueOnce(Response.json({ code: 'UNAUTHENTICATED', requestId: 'r1' }, { status: 401 }))
  await expect(auth.restoreSession()).rejects.toMatchObject({ requestId: 'r1' })
  expect(auth.getUser()).toBeNull()
  expect(location.pathname + location.search).toBe('/login')
  expect(await auth.restoreSession()).toBeNull()
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(auth.login(credentials)).rejects.toMatchObject({ status: 401 })
  transport.mockResolvedValueOnce(success('new'))
  await auth.login(credentials)
  expect(location.pathname + location.search + location.hash).toBe(target)
  await auth.api.get('/me')
  expect(headers(4).get('Authorization')).toBe('Bearer new')
})

it('刷新通过 /me 恢复身份，204 注销清理令牌', async () => {
  transport.mockResolvedValueOnce(success()).mockResolvedValueOnce(Response.json(user))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  await createSession(transport).login(credentials)
  const auth = createSession(transport)
  expect(await auth.restoreSession()).toEqual(user)
  expect(transport.mock.calls[1][0]).toBe('/api/v1/me')
  await auth.logout()
  expect(headers(2).get('Authorization')).toBe('Bearer valid')
  expect(await auth.restoreSession()).toBeNull()
  expect(auth.getUser()).toBeNull()
})

it('旧请求的 401 不清除新会话', async () => {
  const auth = createSession(transport)
  transport.mockResolvedValueOnce(success())
  await auth.login(credentials)
  let finish!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = auth.api.get('/me')
  transport.mockResolvedValueOnce(success('new'))
  await auth.login(credentials)
  finish(new Response(null, { status: 401 }))
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(auth.getUser()).toEqual(user)
})

it('拒绝缺失用户的登录响应，恢复时拒绝未知角色并清除会话', async () => {
  const auth = createSession(transport)
  transport.mockResolvedValueOnce(Response.json(null))
  await expect(auth.login(credentials)).rejects.toThrow('登录响应不完整')
  expect(await auth.restoreSession()).toBeNull()
  transport.mockResolvedValueOnce(success()).mockResolvedValueOnce(Response.json({ ...user, role: 'UNKNOWN' }))
  await auth.login(credentials)
  await expect(auth.restoreSession()).rejects.toThrow('身份信息不完整')
  expect(auth.getUser()).toBeNull()
  expect(await auth.restoreSession()).toBeNull()
})
