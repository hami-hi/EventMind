import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LoginForm, RoleNav } from '@/shared/auth'

afterEach(cleanup)
it('键盘可登录，失败有文字提示且保留账号', async () => {
  const keyboard = userEvent.setup()
  const login = vi.fn().mockRejectedValue(new Error('账号或密码错误'))
  render(<LoginForm onLogin={login} />)
  await keyboard.tab()
  const account = screen.getByLabelText('账号') as HTMLInputElement
  expect(document.activeElement).toBe(account)
  await keyboard.keyboard('demo{Tab}example{Enter}')
  expect(login).toHaveBeenCalledWith({ username: 'demo', password: 'example' })
  expect((await screen.findByRole('alert')).textContent).toBe('账号或密码错误')
  expect(account.value).toBe('demo')
})

it.each([
  ['COMMANDER', '指挥台'], ['PARTICIPANT', '参与者门户'],
  ['STAFF', '我的任务'], ['VENUE_MANAGER', '异常上报'],
] as const)('%s 可按 Tab 依次访问角色入口和通知', async (role, name) => {
  const keyboard = userEvent.setup()
  render(<RoleNav role={role} />)
  await keyboard.tab()
  expect(document.activeElement).toBe(screen.getByRole('link', { name }))
  await keyboard.tab()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '我的通知' }))
})
