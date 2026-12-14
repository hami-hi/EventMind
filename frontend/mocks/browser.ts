import { setupWorker } from 'msw/browser'
import { handlers } from './index'
import { demo } from './portal/state'

declare global {
  interface Window { __EVENTMIND_DEMO__?: typeof demo }
}

export async function startMock() {
  const worker = setupWorker(...handlers)
  await worker.start({ onUnhandledRequest: 'bypass' })
  window.__EVENTMIND_DEMO__ = demo
  console.info('[EventMind Mock] 已启用 /api/v1/*，演示控制器 window.__EVENTMIND_DEMO__')
}
