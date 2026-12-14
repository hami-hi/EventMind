import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import Ajv from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import spec from '../../../contracts/openapi.json'
import { createSession } from '@/shared/auth/session'
import { handlers } from '@/mocks'
import { demo } from './state'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
beforeEach(() => {
  sessionStorage.clear()
  history.replaceState(null, '', '/')
})

const ajv = addFormats(new Ajv({ strict: false }))
ajv.addSchema({ components: spec.components }, 'urn:eventmind:api')
const base = 'http://localhost/api/v1'
const activity = 'act-demo-01'
const check = '/activities/{activityId}/check-ins'
const valid = { qrToken: 'demo-qr-act-demo-01' }
const participant = 'demo-participant'
const ids = new Set<string>()

async function call(route: keyof typeof spec.paths, status: number, token?: string,
                    body?: object, activityId = activity) {
  const method = body || route === '/auth/logout' ? 'post' : 'get'
  const response = await fetch(base + route.replace('{activityId}', activityId), {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(status)
  expect(response.headers.get('X-EventMind-Source')).toBe('mock')
  const id = response.headers.get('X-Request-Id')!
  expect(id).toBeTruthy()
  expect(ids.has(id)).toBe(false)
  ids.add(id)
  const operation = spec.paths[route] as Record<string, {responses: Record<number, {
    content?: {'application/json': {schema: {$ref: string}}}
  }>}>
  const contract = operation[method].responses[status]
  expect(contract).toBeDefined()
  if (!contract.content) {
    expect(await response.text()).toBe('')
    return
  }
  const json = await response.json()
  const ref = contract.content['application/json'].schema.$ref
  expect(ajv.validate('urn:eventmind:api' + ref, json), ajv.errorsText()).toBe(true)
  if (status >= 400) expect(json.requestId).toBe(id)
  return json
}

const login = (username = participant) => call('/auth/login', 200, undefined, { username, password: 'example-only' })
it('登录、恢复、注销和过期均校验当前令牌', async () => {
  const { accessToken, user } = await login()
  expect(await call('/me', 200, accessToken)).toEqual(user)
  await call('/auth/logout', 204, accessToken)
  expect((await call('/me', 401, accessToken)).code).toBe('UNAUTHENTICATED')
  const next = await login()
  demo.expireSession()
  expect((await call('/activities', 401, next.accessToken)).code).toBe('UNAUTHENTICATED')
})

it('V1 无通知，发布后活动和通知同时切到 V2，重复发布不重复通知', async () => {
  const { accessToken: token } = await login()
  const plans = spec.paths['/activities'].get.responses[200].content['application/json'].examples
  expect(await call('/activities', 200, token)).toEqual(plans.beforeApproval.value)
  expect(await call('/me/notifications', 200, token)).toEqual({ items: [] })
  demo.publishV2()
  demo.publishV2()
  expect(await call('/activities', 200, token)).toEqual(plans.afterApproval.value)
  expect(await call('/me/notifications', 200, token)).toEqual(
    spec.paths['/me/notifications'].get.responses[200].content['application/json'].examples.default.value)
  demo.reset()
  expect(await call('/activities', 200, token)).toEqual(plans.beforeApproval.value)
})

it('跨版本、重新登录后重扫保留回执，其他用户独立签到', async () => {
  const { accessToken: token } = await login()
  const first = await call(check, 201, token, valid)
  expect(first).toEqual(spec.paths[check].post.responses[201].content['application/json'].examples.default.value)
  demo.publishV2()
  await call('/auth/logout', 204, token)
  const again = await call(check, 200, (await login()).accessToken, valid)
  expect(again).toEqual({ ...first, alreadyCheckedIn: true })
  const other = await call(check, 201, (await login('other')).accessToken, valid)
  expect(other.checkInId).not.toBe(first.checkInId)
})

it.each([['invalid-qr', 'INVALID_QR'], ['closed-qr', 'CHECK_IN_CLOSED']])(
  '%s 在首签前后均被拒绝，不产生签到记录', async (qrToken, code) => {
    const { accessToken: token } = await login()
    expect((await call(check, 422, token, { qrToken })).code).toBe(code)
    await call(check, 201, token, valid)
    expect((await call(check, 422, token, { qrToken })).code).toBe(code)
  })

it('身份、角色、活动范围和请求体校验', async () => {
  const { accessToken: denied } = await login('demo-forbidden')
  expect((await call('/activities', 403, denied)).code).toBe('FORBIDDEN')
  expect((await call('/me/notifications', 403, denied)).code).toBe('FORBIDDEN')
  for (const token of [denied, (await login('demo-commander')).accessToken])
    expect((await call(check, 403, token, valid)).code).toBe('FORBIDDEN')
  const { accessToken } = await login()
  expect((await call(check, 403, accessToken, valid, 'other')).code).toBe('FORBIDDEN')
  expect((await call(check, 401, undefined, valid)).code).toBe('UNAUTHENTICATED')
  expect((await call(check, 400, accessToken, { ...valid, extra: true })).code).toBe('INVALID_REQUEST')
})

it('共享客户端经 MSW 恢复会话、签到并处理过期回跳', async () => {
  const auth = createSession()
  await auth.login({ username: participant, password: 'demo' })
  expect((await auth.restoreSession())?.role).toBe('PARTICIPANT')
  const submit = () => auth.api.post(check, { path: { activityId: activity }, body: valid })
  const first = await submit()
  expect(first.alreadyCheckedIn).toBe(false)
  expect(await submit()).toEqual({ ...first, alreadyCheckedIn: true })
  history.replaceState(null, '', '/portal?from=scan')
  demo.expireSession()
  await expect(auth.restoreSession()).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' })
  expect(location.pathname).toBe('/login')
  await auth.login({ username: participant, password: 'demo' })
  expect(location.search).toBe('?from=scan')
})
