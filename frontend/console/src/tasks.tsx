import { Check, ClipboardCheck, MapPin, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, requireData, type ConsoleClient, type Schema, type WriteKeys } from './api';
import { Empty, Failure } from './ui';

export function Tasks({ client, keys, user, item }: {
  client: ConsoleClient; keys: WriteKeys; user: Schema['SessionUser']; item: Schema['ActivityWithPlan'];
}) {
  const activityId = item.activity.activityId;
  const [items, setItems] = useState<Schema['Task'][]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [feedbackError, setFeedbackError] = useState<unknown>();
  const [pending, setPending] = useState<string>();

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(undefined);
    try {
      const result = requireData(await client.GET('/me/tasks', { signal }));
      if (!signal?.aborted) setItems(result.items.filter((task) => task.activityId === activityId));
    } catch (problem) { if (!signal?.aborted) setError(problem); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [activityId, client]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function arrive(task: Schema['Task']) {
    if (pending || task.status !== 'ASSIGNED') return;
    const body = { status: 'ARRIVED', expectedVersion: task.version } satisfies Schema['FeedbackInput'];
    const write = keys.headers(user.role, 'submitTaskFeedback', task.taskId, body);
    setPending(task.taskId);
    setFeedbackError(undefined);
    try {
      const updated = requireData(await client.POST('/activities/{activityId}/tasks/{taskId}/feedback', {
        params: { path: { activityId, taskId: task.taskId }, header: write.headers }, body,
      }));
      write.complete();
      setItems((current) => current.map((entry) => entry.taskId === updated.taskId ? updated : entry));
    } catch (problem) {
      setFeedbackError(problem);
      if (problem instanceof ApiError && [403, 404, 409].includes(problem.status)) await load();
    } finally { setPending(undefined); }
  }

  const ordered = [...items].sort((left, right) => Number(left.status === 'ARRIVED') - Number(right.status === 'ARRIVED')
    || left.taskId.localeCompare(right.taskId));
  return <section id="tasks" className="panel" aria-labelledby="tasks-title">
    <div className="panel-heading"><div><span className="section-icon mint"><ClipboardCheck size={19} /></span>
      <div><h2 id="tasks-title">我的任务</h2><p>{items.length} 条本活动派单</p></div></div>
      <button type="button" className="icon-button" disabled={loading || Boolean(pending)} aria-label="刷新任务" onClick={() => void load()}><RefreshCw size={17} /></button>
    </div>
    <div className="panel-body task-list">
      {error != null && <Failure error={error} />}
      {feedbackError != null && <Failure error={feedbackError} />}
      {error == null && !items.length && <Empty>{loading ? '正在读取本人任务…' : '当前活动还未向你派发任务。'}</Empty>}
      {ordered.map((task) => <article className="candidate" key={task.taskId}>
        <div className="candidate-heading"><h3><MapPin size={17} /> {task.title}</h3><span className={`pill ${task.status === 'ARRIVED' ? 'pill-active' : 'pill-muted'}`}>
          {task.status === 'ARRIVED' ? '已到岗' : '待到岗'}</span></div>
        <p className="meta">会场 {task.venueId === item.publishedPlan.venue.venueId ? item.publishedPlan.venue.name : task.venueId} · 发布计划 <code>{task.planVersionId}</code></p>
        {task.status === 'ASSIGNED' ? <button type="button" className="primary" disabled={loading || Boolean(pending) || error != null} onClick={() => void arrive(task)}>
          {pending === task.taskId ? '正在反馈…' : '确认到岗'}</button> : <p className="result" role="status"><Check size={16} /> 到岗已记录</p>}
      </article>)}
    </div>
  </section>;
}
