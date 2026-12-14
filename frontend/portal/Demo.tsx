import { useState } from 'react'

export function Demo({ refresh }: { refresh: () => void }) {
  const [open, setOpen] = useState(false)
  const demo = window.__EVENTMIND_DEMO__
  if (!demo) return null
  function trigger(action: () => void) {
    action()
    setOpen(false)
    refresh()
  }
  return <aside aria-label="模拟数据工具">
    {open && <div className="tools">
      <strong>MOCK 数据 · V{demo.version}</strong>
      <button disabled={demo.version === 2} onClick={() => trigger(demo.publishV2)}>触发 V2 换场生效</button>
      <button onClick={() => trigger(demo.expireSession)}>模拟 401 过期</button>
      <button onClick={() => trigger(demo.reset)}>重置演示</button>
      <strong>扫码签到测试</strong>
      {[
        ['正常签到', 'demo-qr-act-demo-01'], ['无效码', 'invalid-qr'],
        ['窗口关闭', 'closed-qr'], ['403 无权限', 'demo-qr-act-demo-01'],
      ].map(([name, token]) => <a key={name}
        href={'/portal/activities/' + (name.startsWith('403') ? 'act-denied' : 'act-demo-01') + '/check-in?token=' + token}>
        {name}
      </a>)}
    </div>}
    <button className="toggle" aria-expanded={open} onClick={() => setOpen(!open)}>MOCK 数据 {open ? '×' : '＋'}</button>
  </aside>
}
