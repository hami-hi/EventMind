import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { loadEnv } from 'vite'

const spec = JSON.parse(await readFile(new URL('../../contracts/openapi.json', import.meta.url), 'utf8'))
const ajv = addFormats(new Ajv({ strict: false }))
ajv.addSchema({ components: spec.components }, 'urn:eventmind:api')
const env = loadEnv('development', process.cwd(), ['API_PROXY_TARGET', 'VITE_API_BASE_URL', 'SMOKE_'])
const base = new URL(env.SMOKE_BASE_URL || env.VITE_API_BASE_URL || '/api/v1',
  env.API_PROXY_TARGET || 'http://127.0.0.1:8000')
base.pathname = base.pathname.replace(/\/+$/, '')
if (!base.pathname.endsWith('/api/v1')) base.pathname = base.pathname.replace(/\/$/, '') + '/api/v1'
const activityId = env.SMOKE_ACTIVITY_ID || 'act-demo-01'
let token

async function request(route, expected, body) {
  const method = body ? 'post' : 'get'
  const path = route.replace('{activityId}', encodeURIComponent(activityId))
  const operation = spec.paths[route][method]
  const check = (schema, data) => {
    if (!ajv.validate('urn:eventmind:api' + schema.$ref, data))
      throw new Error(path + ' 不符合契约：' + ajv.errorsText())
  }
  if (body) check(operation.requestBody.content['application/json'].schema, body)
  const response = await fetch(base.href + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(body),
  })
  const id = response.headers.get('X-Request-Id')
  console.log(method.toUpperCase(), path, response.status, 'requestId', id)
  assert.notEqual(response.headers.get('X-EventMind-Source'), 'mock', '拒绝 Mock 响应')
  assert.ok(id && id.length <= 128, '缺失或无效的 X-Request-Id')
  const result = await response.json()
  if (response.status !== expected) {
    const reason = response.status === 200 && expected === 201 ? '已有签到，请使用未签到的测试账号或新建隔离库' : result?.code
    throw new Error(path + ' 预期 ' + expected + '，实际 ' + response.status + ' ' + (reason || ''))
  }
  check(operation.responses[expected].content['application/json'].schema, result)
  return result
}

async function smoke() {
  const password = env.SMOKE_PASSWORD
  assert.ok(password, '请通过进程环境或 .env.development.local 提供 SMOKE_PASSWORD')
  console.log('联调目标', base.origin + base.pathname, '将写入测试签到记录')
  const login = await request('/auth/login', 200, { username: env.SMOKE_USERNAME || 'demo-participant', password })
  token = login.accessToken
  const me = await request('/me', 200)
  assert.equal(me.userId, login.user.userId)
  assert.equal(me.role, 'PARTICIPANT')
  assert.ok(me.activityIds.includes(activityId), '参与者无该活动权限')
  const activities = await request('/activities', 200)
  const plan = activities.items.find(row => row.activity.activityId === activityId)?.publishedPlan
  assert.ok(plan, '目标活动未发布或不可见')
  console.log('已发布版本', plan.planVersionId, '场地', plan.venue.venueId)
  const notifications = await request('/me/notifications', 200)
  console.log('本人通知数', notifications.items.length)
  const path = '/activities/{activityId}/check-ins'
  const body = { qrToken: env.SMOKE_QR_TOKEN || 'demo-qr-act-demo-01' }
  const first = await request(path, 201, body)
  assert.equal(first.activityId, activityId)
  assert.equal(first.alreadyCheckedIn, false)
  const repeat = await request(path, 200, body)
  assert.deepEqual(repeat, { ...first, alreadyCheckedIn: true }, '重扫回执不一致')
  console.log('通过：首签与重扫的 checkInId、checkedInAt 一致')
}

smoke().catch(error => {
  console.error(error.message, error.cause?.code || '')
  process.exitCode = 1
})
