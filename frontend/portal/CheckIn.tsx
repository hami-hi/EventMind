import { validReceipt } from '@/shared/api/guards'
import { useState } from 'react'
import { api } from '@/shared/auth'
import { ApiError, type Schema } from '@/shared/api'
import { Icon, time, Trace, type SymbolName } from './ui'

type Result = { icon: SymbolName; title: string; requestId?: string; receipt?: Schema['CheckIn']; retry?: boolean }

function failure(error: unknown): Result {
  const requestId = error instanceof ApiError ? error.requestId : undefined
  if (error instanceof ApiError) {
    if (error.status === 403) return { icon: 'lock', title: '您无权查看此活动或签到', requestId }
    if (error.code === 'INVALID_QR') return { icon: 'warn', title: '二维码无效，请确认后重新扫码', requestId }
    if (error.code === 'CHECK_IN_CLOSED') return { icon: 'clock', title: '当前不在签到时间窗口内', requestId }
  }
  return { icon: 'warn', title: '未能确认签到结果，请重试', retry: true, requestId }
}

export function CheckIn({ activityId, activity }: {
  activityId: string; activity?: Schema['ActivityWithPlan']
}) {
  const qrToken = new URLSearchParams(location.search).get('token')
  const [result, setResult] = useState<Result | null>(!qrToken || !activityId
    ? { icon: 'warn', title: '二维码无效，请确认后重新扫码' } : null)
  const [pending, setPending] = useState(false)
  async function submit() {
    if (pending || !qrToken) return
    setPending(true)
    let status = 0
    let requestId: string | undefined
    try {
      const receipt = await api.post('/activities/{activityId}/check-ins', {
        path: { activityId }, body: { qrToken },
        onResponse: response => {
          status = response.status
          requestId = response.headers.get('X-Request-Id') ?? undefined
        },
      })
      if (!validReceipt(receipt, activityId, status))
        throw new ApiError(status, 'HTTP_ERROR', '签到回执不完整', requestId)
      setResult({ icon: 'done', title: receipt.alreadyCheckedIn ? '您已完成签到（重复扫码）' : '签到成功',
        receipt, requestId })
    } catch (error) {
      const problem = failure(error)
      setResult({ ...problem, requestId: problem.requestId ?? requestId })
    } finally {
      setPending(false)
    }
  }
  const receipt = result?.receipt
  return <section className="sheet">
    <div role="status" aria-live="polite">
      <span className={'symbol ' + (result && !receipt ? 'attention' : '')}>
        <Icon name={result?.icon ?? 'scan'} />
      </span>
      <h1>{result?.title ?? '确认签到'}</h1>
      <p>{activity?.activity.name ?? '活动编号 · ' + activityId}</p>
      <dl>
        {activity && <><dt>当前场地</dt><dd>{activity.publishedPlan.venue.name}</dd></>}
        {receipt && <>
          <dt>回执 ID</dt><dd>{receipt.checkInId}</dd>
          <dt>签到时间</dt><dd>{time(receipt.checkedInAt)}</dd>
        </>}
      </dl>
      {result && <Trace id={result.requestId} />}
    </div>
    {(!result || result.retry) && <button className="primary" disabled={pending} onClick={submit}>
      {pending ? '正在签到…' : result ? '重新签到' : '确认签到'}
    </button>}
    <a className="secondary" href="/portal">返回门户首页</a>
  </section>
}
