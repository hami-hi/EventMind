import { Check, ClipboardCheck, MapPin, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, requireData, type ConsoleClient, type Schema, type WriteKeys } from './api';
import { Empty, Failure } from './ui';
import { FormDialog, formText } from './field-common';

export const taskStatus: Record<Schema['Task']['status'], string> = {
  ASSIGNED: '待接收', ACCEPTED: '已接收', ARRIVED: '已到岗', COMPLETED: '已完成', REASSIGNED: '已改派',
};

const transitions: Record<Schema['Task']['status'], Schema['FeedbackInput']['status'][]> = {
  ASSIGNED: ['ACCEPTED', 'ARRIVED', 'EXCEPTION'], ACCEPTED: ['ARRIVED', 'EXCEPTION'],
  ARRIVED: ['COMPLETED', 'EXCEPTION'], COMPLETED: [], REASSIGNED: [],
};

const actions: Record<Schema['FeedbackInput']['status'], string> = {
  ACCEPTED: '接收任务', ARRIVED: '确认到岗', COMPLETED: '提交完成', EXCEPTION: '上报异常',
};

export function Tasks({ client, keys, user, item }: {
  client: ConsoleClient; keys: WriteKeys; user: Schema['SessionUser']; item: Schema['ActivityWithPlan'];
}) {
  const activityId = item.activity.activityId;
  const [items, setItems] = useState<Schema['Task'][]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [feedbackError, setFeedbackError] = useState<unknown>();
  const [pending, setPending] = useState<string>();
  const [form, setForm] = useState<{ task: Schema['Task']; action: 'COMPLETED' | 'EXCEPTION' }>();
  const [receipt, setReceipt] = useState<{ taskId: string; incidentId: string }>();
  const [notices, setNotices] = useState<Record<string, string>>({});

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

  async function feedback(task: Schema['Task'], status: Schema['FeedbackInput']['status'], note = '') {
    if (pending || !transitions[task.status].includes(status)) return;
    const body = { status, expectedVersion: task.version, ...(note ? { note } : {}) } satisfies Schema['FeedbackInput'];
    const write = keys.headers(user.role, 'submitTaskFeedback', task.taskId, body);
    setPending(task.taskId);
    setFeedbackError(undefined);
    try {
      const updated = requireData(await client.POST('/activities/{activityId}/tasks/{taskId}/feedback', {
        params: { path: { activityId, taskId: task.taskId }, header: write.headers }, body,
      }));
      write.complete();
      setItems((current) => current.map((entry) => entry.taskId === updated.taskId ? updated : entry));
      if (updated.incidentId) setReceipt({ taskId: updated.taskId, incidentId: updated.incidentId });
      if (note && status === 'COMPLETED') setNotices((previous) => ({ ...previous, [task.taskId]: note }));
    } catch (problem) {
      setFeedbackError(problem);
      if (problem instanceof ApiError && [403, 404, 409].includes(problem.status)) {
        setForm(undefined);
        await load();
      }
      throw problem;
    } finally { setPending(undefined); }
  }

  const ordered = [...items].sort((left, right) => Number(transitions[right.status].length > 0) - Number(transitions[left.status].length > 0)
    || left.taskId.localeCompare(right.taskId));
  return <section id="tasks" className="panel" aria-labelledby="tasks-title">
    <div className="panel-heading"><div><span className="section-icon mint"><ClipboardCheck size={19} /></span>
      <div><h2 id="tasks-title">我的任务</h2><p>{items.length} 条本活动派单</p></div></div>
      <button type="button" className="icon-button" disabled={loading || Boolean(pending)} aria-label="刷新任务" onClick={() => void load()}><RefreshCw size={17} /></button>
    </div>
    <div className="panel-body task-list">
      {error != null && <Failure error={error} />}
      {feedbackError != null && !form && <Failure error={feedbackError} />}
      {error == null && !items.length && <Empty>{loading ? '正在读取本人任务…' : '当前活动还未向你派发任务。'}</Empty>}
      {ordered.map((task) => <article className="candidate" key={task.taskId}>
        <div className="candidate-heading"><h3><MapPin size={17} /> {task.title}</h3><span className={`pill ${['ARRIVED', 'COMPLETED'].includes(task.status) ? 'pill-active' : 'pill-muted'}`}>
          {taskStatus[task.status]}</span></div>
        <p className="meta">任务 <code>{task.taskId}</code> · 会场 {task.venueId === item.publishedPlan.venue.venueId ? item.publishedPlan.venue.name : task.venueId} · 发布计划 <code>{task.planVersionId}</code></p>
        {receipt?.taskId === task.taskId && <p className="result" role="status"><Check size={16} /> 异常已上报 <code>{receipt.incidentId}</code></p>}
        {notices[task.taskId] && <p className="meta">完成说明 · {notices[task.taskId]}</p>}
        {task.status === 'ARRIVED' && <p className="result" role="status"><Check size={16} /> 到岗已记录</p>}
        {transitions[task.status].length > 0 && <div className="actions field-actions">
          {transitions[task.status].map((action) => <button key={action} type="button" className={action === 'EXCEPTION' ? undefined : 'primary'}
            disabled={loading || Boolean(pending) || error != null || task.planVersionId !== item.publishedPlan.planVersionId}
            onClick={() => {
              if (action === 'COMPLETED' || action === 'EXCEPTION') setForm({ task, action });
              else void feedback(task, action).catch(() => {});
            }}>{actions[action]}</button>)}
        </div>}
      </article>)}
    </div>
    {form && <FormDialog title={actions[form.action]} close={() => setForm(undefined)} submitLabel={actions[form.action]}
      save={async (data) => {
        const note = formText(data, 'note');
        if (form.action === 'EXCEPTION' && !note) throw new Error('请填写现场异常说明。');
        await feedback(form.task, form.action, note);
      }}>
      <p className="meta">{form.task.title} · 活动 {activityId} · 任务 {form.task.taskId}</p>
      <label>{form.action === 'EXCEPTION' ? '现场异常说明' : '完成说明（可选）'}
        <textarea name="note" rows={4} maxLength={500} required={form.action === 'EXCEPTION'} />
      </label>
    </FormDialog>}
  </section>;
}
