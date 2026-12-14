import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { handlers } from '@/mocks'
import { demo } from '@/mocks/portal/state'
import { App } from './App'

const server = setupServer(...handlers)
const normal = '/portal/activities/act-demo-01/check-in?token=demo-qr-act-demo-01'
const user = userEvent.setup()
const statuses: number[] = []
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
  server.events.on('response:mocked', ({ response, request }) => {
    if (request.url.endsWith('/check-ins')) statuses.push(response.status)
  })
})
beforeEach(() => {
  statuses.length = 0
  sessionStorage.clear()
  window.__EVENTMIND_DEMO__ = demo
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
  delete window.__EVENTMIND_DEMO__
})
afterAll(() => server.close())

// 模拟原生链接的整页导航，保留同标签页 sessionStorage。
function visit(path: string) {
  cleanup()
  history.replaceState(null, '', path)
  render(<App />)
}
async function signIn() {
  await user.type(await screen.findByLabelText('账号'), 'demo-participant')
  await user.keyboard('{Tab}example-only{Enter}')
}
async function tools(name: string) {
  await user.click(screen.getByRole('button', { name: /MOCK 数据/ }))
  await user.click(screen.getByRole('button', { name }))
}
async function scan(title: string) {
  const submit = await screen.findByRole('button', { name: '确认签到' })
  submit.focus()
  await user.keyboard('{Enter}')
  await screen.findByRole('heading', { name: title })
  await screen.findByText(/requestId · mock-/)
  expect(screen.getByRole('link', { name: '返回门户首页' }).getAttribute('href')).toBe('/portal')
}

it('登录、刷新、发布换场、通知、首次签到、重扫、422、403 和 401 回跳', async () => {
  visit('/portal')
  await signIn()
  await screen.findByText('Main venue')
  const refresh = screen.getByRole('button', { name: '刷新最新安排' })
  refresh.focus()
  await user.keyboard('{Enter}')
  await screen.findByText('已刷新最新安排')
  await tools('触发 V2 换场生效')
  await screen.findByText('场地已变更，请前往备用场地 B')
  visit('/portal/notifications')
  await screen.findByText('请前往备用场地 B')
  screen.getByText(/校园晚会（演示） · V2/)
  screen.getByText(/2026-01-10 18:40:00/)
  await user.click(screen.getByRole('button', { name: /MOCK 数据/ }))
  const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')!
  const links = ['正常签到', '无效码', '窗口关闭', '403 无权限'].map(href)
  expect(links[0]).toBe(normal)
  visit(normal)
  await scan('签到成功')
  screen.getByText('备用场地 B')
  screen.getByText('chk-demo-01')
  screen.getByText('2026-01-10 19:00:00')
  visit(normal)
  await scan('您已完成签到（重复扫码）')
  screen.getByText('chk-demo-01')
  screen.getByText('2026-01-10 19:00:00')
  visit(links[1])
  await scan('二维码无效，请确认后重新扫码')
  visit(links[2])
  await scan('当前不在签到时间窗口内')
  visit(links[3])
  await scan('您无权查看此活动或签到')
  expect(statuses).toEqual([201, 200, 422, 422, 403])
  visit(normal)
  await screen.findByRole('button', { name: '确认签到' })
  await tools('模拟 401 过期')
  await screen.findByLabelText('账号')
  expect(location.pathname).toBe('/login')
  await signIn()
  await scan('您已完成签到（重复扫码）')
  expect(location.pathname + location.search).toBe(normal)
  await user.click(screen.getByRole('button', { name: '退出登录' }))
  await screen.findByLabelText('账号')
  expect(location.pathname).toBe('/login')
})

it('直接扫码先登录，网络失败可原地重试，保留链接并且不自动签到', async () => {
  visit(normal)
  await screen.findByLabelText('账号')
  expect(location.pathname).toBe('/login')
  await signIn()
  const submit = await screen.findByRole('button', { name: '确认签到' })
  expect(statuses).toEqual([])
  server.use(http.post('*/api/v1/activities/:id/check-ins', () => HttpResponse.error(), { once: true }))
  await user.click(submit)
  await user.click(await screen.findByRole('button', { name: '重新签到' }))
  await screen.findByText('签到成功')
  expect(location.pathname + location.search).toBe(normal)
})

it('签到请求自身返回 401 时保留编码参数及锚点，重新登录后不自动提交', async () => {
  const url = normal + '%2B%3D#entry'
  visit(url)
  await signIn()
  const submit = await screen.findByRole('button', { name: '确认签到' })
  demo.expireSession()
  await user.click(submit)
  await screen.findByLabelText('账号')
  await signIn()
  await screen.findByRole('button', { name: '确认签到' })
  expect(location.pathname + location.search + location.hash).toBe(url)
  expect(statuses).toEqual([401])
})

it('无模拟控制器时隐藏工具，未发布候选及任务不出现在门户', async () => {
  delete window.__EVENTMIND_DEMO__
  server.use(http.get('*/api/v1/activities', () => HttpResponse.json({
    items: [], candidate: '内部候选', tasks: ['内部任务'],
  })))
  visit('/')
  await signIn()
  await waitFor(() => screen.getByText('暂无已发布的活动'))
  expect(screen.queryByText(/MOCK 数据|内部候选|内部任务/)).toBeNull()
})

it('缺失发布计划、场地或日期时跳过异常项，保留正常活动', async () => {
  const { default: spec } = await import('../../contracts/openapi.json')
  const row = spec.paths['/activities'].get.responses[200].content['application/json'].examples.beforeApproval.value.items[0]
  server.use(http.get('*/api/v1/activities', () => HttpResponse.json({ items: [
    null, { ...row, publishedPlan: null, candidate: '不应显示' },
    { ...row, publishedPlan: { ...row.publishedPlan, venue: null } },
    { ...row, activity: { ...row.activity, startAt: 'bad-date' } }, row,
  ] })))
  visit('/portal')
  await signIn()
  await screen.findByText('Main venue')
  screen.getByRole('alert')
  expect(screen.queryByText('不应显示')).toBeNull()
})

it('空通知列表显示空状态，异常通知显示可刷新提示', async () => {
  visit('/portal/notifications')
  await signIn()
  await screen.findByText('暂无通知')
  server.use(http.get('*/api/v1/me/notifications', () => HttpResponse.json({ items: [null, {}] })))
  await user.click(screen.getByRole('button', { name: '刷新最新安排' }))
  await screen.findByRole('alert')
})

it('活动列表为 null 时可重试，不显示过期场地', async () => {
  server.use(http.get('*/api/v1/activities', () => HttpResponse.json(null), { once: true }))
  visit(normal)
  await signIn()
  await user.click(await screen.findByRole('button', { name: '重新加载' }))
  await screen.findByText('Main venue')
})

it('不完整回执不显示签到成功，保留追踪 ID 和重试入口', async () => {
  server.use(http.post('*/api/v1/activities/:id/check-ins', () =>
    HttpResponse.json(null, { status: 201, headers: { 'X-Request-Id': 'req-incomplete' } })))
  visit(normal)
  await signIn()
  await user.click(await screen.findByRole('button', { name: '确认签到' }))
  await screen.findByText(/req-incomplete/)
  screen.getByRole('button', { name: '重新签到' })
  expect(screen.queryByText('签到成功')).toBeNull()
})
