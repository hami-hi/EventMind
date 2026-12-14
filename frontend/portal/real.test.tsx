import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { createClient } from '@/shared/api'
import { apiBaseUrl } from '@/shared/config'
import { App } from './App'

// 仅由 tests/e2e/test_fe2_portal.py 注入一次性候选和本机隔离服务地址。
const candidateId = process.env.FE2_TEST_CANDIDATE
afterEach(cleanup)

it.skipIf(!candidateId)('真实审批发布后门户显示新地点和通知，重扫保留原回执', async () => {
  expect(apiBaseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/)
  const user = userEvent.setup()
  function visit(path: string) {
    cleanup()
    history.replaceState(null, '', path)
    render(<App />)
  }
  visit('/portal')
  await user.type(await screen.findByLabelText('账号'), 'demo-participant')
  await user.keyboard('{Tab}test-only{Enter}')
  await screen.findByText('主会场')
  expect(screen.queryByText(/MOCK 数据/)).toBeNull()

  let token: string | null = null
  const commander = createClient({ token: () => token, onUnauthorized: () => { token = null } })
  token = (await commander.post('/auth/login', {
    body: { username: 'demo-commander', password: 'test-only' },
  })).accessToken
  const approval = await commander.post('/activities/{activityId}/approvals', {
    path: { activityId: 'act-demo-01' },
    body: { candidateId: candidateId!, expectedPlanVersionId: 'plan-v1', decision: 'APPROVE' },
    idempotencyKey: 'COMMANDER:submitApproval:act-demo-01:01ARZ3NDEKTSV4RRFFQ69G5FAV',
  })
  expect(approval.publicationId).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '刷新最新安排' }))
  await screen.findByText('场地已变更，请前往备用场地 B')
  visit('/portal/notifications')
  await screen.findByText('活动已换场，请前往备用场地 B')
  screen.getByText(/校园晚会（演示） · V2/)

  async function scan(title: string) {
    visit('/portal/activities/act-demo-01/check-in?token=demo-qr-act-demo-01')
    await user.click(await screen.findByRole('button', { name: '确认签到' }))
    await screen.findByRole('heading', { name: title })
    screen.getByText(/requestId · req-/)
    return screen.getAllByRole('definition').map(cell => cell.textContent)
  }
  const first = await scan('签到成功')
  expect(first).toEqual(['备用场地 B', expect.any(String), '2026-01-10 19:30:00'])
  expect(await scan('您已完成签到（重复扫码）')).toEqual(first)
})
