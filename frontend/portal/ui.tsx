const paths = {
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  done: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12l3 3 7-7',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  warn: 'M12 3 1 21h22L12 3Z M12 10v4m0 3v.2',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  refresh: 'M21 11a9 9 0 1 0-2 7 M21 4v7h-7',
  scan: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M2 12h20',
  bell: 'M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4z M10 21h4',
  change: 'M3 7h17l-4-4m5 14H4l4 4',
}
export type SymbolName = keyof typeof paths
export function Icon({ name }: { name: SymbolName }) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>
}

export function time(utc: string, clockOnly = false) {
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(utc))
  return clockOnly ? parts.slice(11, 16) : parts
}

export function Trace({ id }: { id?: string }) {
  return <small className="trace">requestId · {id || '未收到响应标识'}</small>
}
