import { useCallback, useState } from 'react';
import { ApiError, requireData, type Schema } from './api';
import { taskStatus } from './tasks';
import { formatDate, Failure } from './ui';
import {
  FormDialog, formText, LoadState, Panel, record, records, Reload, text, useResource, writeActivity,
  type ActivityScope,
} from './field-common';

type Modal =
  | { kind: 'dispatch'; staffIds: string[] }
  | { kind: 'absence'; task: Schema['TaskProgress'] }
  | { kind: 'review'; entry: Schema['OperationEntry']; decision: 'APPROVE' | 'REJECT' };

const feedbackKinds = ['ACCEPTED', 'ARRIVED', 'COMPLETED', 'EXCEPTION'];
const decisionKinds = ['SUBSTITUTION_APPROVED', 'SUBSTITUTION_REJECTED'];

export function FieldTasks({ scope, history, refreshHistory, refreshActivity }: {
  scope: ActivityScope;
  history?: Schema['OperationHistory'];
  refreshHistory: () => void;
  refreshActivity: () => Promise<void>;
}) {
  const { client, item } = scope;
  const activityId = item.activity.activityId;
  const [modal, setModal] = useState<Modal>();
  const [feedback, setFeedback] = useState('');
  const [recentEntries, setRecentEntries] = useState<Schema['OperationEntry'][]>([]);
  const path = { activityId };

  const readTasks = useCallback(async (signal: AbortSignal) => requireData(await client.GET(
    '/activities/{activityId}/tasks', { params: { path: { activityId } }, signal },
  )), [activityId, client]);
  const readSettings = useCallback(async (signal: AbortSignal) => requireData(await client.GET(
    '/activities/{activityId}/operations', { params: { path: { activityId } }, signal },
  )), [activityId, client]);
  const tasks = useResource(readTasks);
  const settings = useResource(readSettings);
  const entries = [...new Map([...(history?.entries ?? []), ...recentEntries].map((entry) => [entry.entryId, entry])).values()];
  const staffIds = settings.data?.staffIds ?? [];
  const proposals = entries.filter(({ kind, entryId }) => kind === 'NO_SUBSTITUTE' ||
    (kind === 'SUBSTITUTION_PROPOSED' && !entries.some((entry) => entry.targetId === entryId && decisionKinds.includes(entry.kind))));

  function reload() {
    tasks.refresh();
    settings.refresh();
    refreshHistory();
  }

  async function save(form: FormData) {
    if (!modal) return;
    setFeedback('');
    if (modal.kind === 'dispatch') {
      const body = {
        staffId: formText(form, 'staffId'), title: formText(form, 'title'),
        expectedPlanVersionId: item.publishedPlan.planVersionId,
      } satisfies Schema['dispatchTaskInput'];
      if (!body.title || !modal.staffIds.includes(body.staffId)) throw new Error('请选择执行人并填写任务要求。');
      const result = await writeActivity(scope, 'dispatchTask', body, async (header) => requireData(await client.POST(
        '/activities/{activityId}/tasks', { params: { path, header }, body },
      )));
      setFeedback(`已派发任务 ${result.taskId}。`);
    } else if (modal.kind === 'absence') {
      const body = {
        taskId: modal.task.taskId, expectedVersion: modal.task.version, comment: formText(form, 'comment'),
      } satisfies Schema['suggestSubstituteInput'];
      if (!body.comment) throw new Error('请填写缺席说明。');
      const result = await writeActivity(scope, 'suggestSubstitute', body, async (header) => requireData(await client.POST(
        '/activities/{activityId}/substitutions', { params: { path, header }, body },
      )));
      setRecentEntries((previous) => [...previous, result]);
      setFeedback(result.kind === 'NO_SUBSTITUTE' ? '已记录缺席，当前没有空闲替补。' : '已生成替补建议，等待审批。');
    } else {
      const comment = formText(form, 'comment');
      const staffId = formText(form, 'staffId');
      if (modal.decision === 'REJECT' && !comment) throw new Error('请填写驳回意见。');
      const body = {
        entryId: modal.entry.entryId, decision: modal.decision,
        staffId: staffId || null, comment: comment || null,
      } satisfies Schema['reviewSubstituteInput'];
      const result = await writeActivity(scope, 'reviewSubstitute', body, async (header) => requireData(await client.POST(
        '/activities/{activityId}/substitutions/decisions', { params: { path, header }, body },
      )));
      setRecentEntries((previous) => [...previous, result]);
      setFeedback(result.kind === 'SUBSTITUTION_APPROVED' ? '已批准替补并重新派单。' : '已驳回替补建议。');
    }
    reload();
  }

  return <div className="stack">
    <Panel title="任务管理" intro={`当前有效计划 V${item.publishedPlan.version} · ${item.publishedPlan.venue.name}`}
      action={<div className="actions field-actions">
        <Reload busy={tasks.loading || settings.loading} refresh={reload} label="刷新任务管理" />
        <button type="button" className="primary" disabled={!staffIds.length || settings.loading || settings.error != null}
          onClick={() => setModal({ kind: 'dispatch', staffIds })}>主动派单</button>
      </div>}>
      {feedback && <p className="result" role="status">{feedback}</p>}
      {settings.error != null && <Failure error={settings.error} />}
      {settings.data && !staffIds.length && <p className="meta">该活动还没有可派单的工作人员。</p>}
      {(!tasks.data?.items.length || tasks.error != null)
        && <LoadState loading={tasks.loading} error={tasks.error} empty="当前活动没有派单记录。" />}
      {tasks.data?.items.map((task) => {
        const timeline = entries.filter((entry) => entry.targetId === task.taskId && feedbackKinds.includes(entry.kind))
          .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
        const canReplace = task.current && (task.status === 'ASSIGNED' || task.status === 'ACCEPTED');
        return <article className="candidate" key={task.taskId}>
          <div className="candidate-heading"><h3>{task.title}</h3><span className={`pill ${task.current ? 'pill-active' : 'pill-muted'}`}>{taskStatus[task.status]}{!task.current && ' · 历史'}</span></div>
          <p className="meta">执行人 {task.staffId} · 场地 {task.venueId} · 计划 {task.planVersionId} · 任务 <code>{task.taskId}</code></p>
          {task.note && <p>{task.note}</p>}
          {timeline.length > 0 && <details>
            <summary>反馈记录（{timeline.length}）</summary>
            <ul className="record-list">{timeline.map((entry) => <li key={entry.entryId}>
              <strong>{entry.kind === 'EXCEPTION' ? '现场异常' : taskStatus[entry.kind as Schema['Task']['status']]}</strong>
              <p className="meta">{formatDate(entry.createdAt)} · {entry.actorId}</p>
              {text(record(entry.details).note) && <p>{text(record(entry.details).note)}</p>}
              {text(record(entry.details).incidentId) && <p className="meta">事件 <code>{text(record(entry.details).incidentId)}</code></p>}
            </li>)}</ul>
          </details>}
          {canReplace && <button type="button" className="field-action" disabled={tasks.loading || tasks.error != null}
            onClick={() => setModal({ kind: 'absence', task })}>登记缺席并推荐替补</button>}
        </article>;
      })}
    </Panel>
    <Panel title="替补建议">
      {!proposals.length && <LoadState loading={false} error={undefined} empty="暂无待处理的替补建议。" />}
      {proposals.map((entry) => {
        const details = record(entry.details);
        const eligible = Array.isArray(details.eligible) ? details.eligible.flatMap((item) => text(item) ?? []) : [];
        const task = tasks.data?.items.find((item) => item.taskId === entry.targetId);
        const stale = task && (!task.current || task.version !== details.version);
        return <article className="candidate" key={entry.entryId}>
          <div className="candidate-heading"><h3>{entry.kind === 'NO_SUBSTITUTE' ? '暂无合适替补' : '待审批替补'}</h3>
            <span className="meta">{formatDate(entry.createdAt)}</span></div>
          <p className="meta">原任务 <code>{entry.targetId}</code> · 原执行人 {text(details.previousStaffId) ?? '未提供'}</p>
          {text(details.comment) && <p>缺席说明 · {text(details.comment)}</p>}
          <p>{text(details.reason)}</p>
          {records(details.excluded).length > 0 && <ul className="record-list">{records(details.excluded).map((person, index) =>
            <li key={text(person.staffId) ?? index}>{text(person.staffId)} · {text(person.reason)}</li>)}</ul>}
          {eligible.length > 0 && <p>推荐 {text(details.recommended) ?? eligible[0]} · 可用 {eligible.join('、')}</p>}
          {stale && entry.kind === 'SUBSTITUTION_PROPOSED' && <p className="meta">原任务已更新，请重新生成建议。</p>}
          {entry.kind === 'SUBSTITUTION_PROPOSED' && <div className="actions field-actions">
            <button type="button" disabled={!task || Boolean(stale) || !eligible.length} className="primary" onClick={() => setModal({ kind: 'review', entry, decision: 'APPROVE' })}>批准并改派</button>
            <button type="button" onClick={() => setModal({ kind: 'review', entry, decision: 'REJECT' })}>驳回建议</button>
          </div>}
        </article>;
      })}
    </Panel>
    {modal && <FormDialog title={modal.kind === 'dispatch' ? '主动派单' : modal.kind === 'absence' ? '登记人员缺席' : modal.decision === 'APPROVE' ? '确认替补改派' : '驳回替补建议'}
      close={() => setModal(undefined)} save={save} submitLabel={modal.kind === 'dispatch' ? '确认派单' : '确认提交'}
      afterError={(problem) => {
        if (problem instanceof ApiError && problem.status === 409) { reload(); void refreshActivity(); }
      }}>
      {modal.kind === 'dispatch' && <>
        <label>执行人<select name="staffId" defaultValue={settings.data?.staffId ?? ''} required>
          <option value="">请选择</option>{modal.staffIds.map((staff) => <option key={staff}>{staff}</option>)}
        </select></label>
        <label>任务要求<textarea name="title" required maxLength={120} rows={3} /></label>
        <p className="meta">任务将关联 {item.publishedPlan.planVersionId} 和当前会场。</p>
      </>}
      {modal.kind === 'absence' && <>
        <p className="meta">{modal.task.title} · {modal.task.staffId}</p>
        <label>缺席说明<textarea name="comment" required maxLength={500} rows={3} /></label>
      </>}
      {modal.kind === 'review' && <>
        {modal.decision === 'APPROVE' && <label>替补人员<select name="staffId" defaultValue={text(record(modal.entry.details).recommended) ?? ''} required>
          <option value="">请选择</option>
          {Array.isArray(record(modal.entry.details).eligible) && (record(modal.entry.details).eligible as unknown[]).flatMap((person) => {
            const id = text(person);
            return id ? [<option key={id}>{id}</option>] : [];
          })}
        </select></label>}
        <label>{modal.decision === 'REJECT' ? '驳回意见' : '改派说明（可选）'}
          <textarea name="comment" required={modal.decision === 'REJECT'} maxLength={500} rows={3} />
        </label>
      </>}
    </FormDialog>}
  </div>;
}
