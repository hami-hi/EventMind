import { useState } from 'react';
import type { Schema } from './api';
import { LoadState, Panel, record, records, Reload, text } from './field-common';
import { formatDate } from './ui';

const labels: Record<string, string> = {
  incidentId: '事件', taskId: '任务', jobId: '规划任务', runId: '运行编号', requestId: '请求编号',
  candidateId: '候选', approvalId: '审批记录', publicationId: '发布记录', notificationId: '投递编号',
  entryId: '现场记录', targetId: '关联对象', actorId: '操作者', reportedBy: '上报人', staffId: '执行人',
  recipientId: '接收人', planVersionId: '计划版本', basePlanVersionId: '基线版本',
  resourceSnapshotId: '资源快照', ruleVersionId: '规则版本', fromVenueId: '原场地', toVenueId: '目标场地',
  kind: '记录类型', status: '状态', stage: '阶段', errorCode: '故障原因', failureCode: '失败原因',
  provider: '模型来源', model: '模型', version: '版本', attempts: '投递次数', note: '反馈说明',
  description: '说明', comment: '处理意见', decision: '决定', reason: '原因', title: '标题',
  occurredAt: '发生时间', reportedAt: '上报时间', decidedAt: '审批时间', createdAt: '记录时间',
  startAt: '开始时间', endAt: '结束时间', startedAt: '运行开始', finishedAt: '运行结束', publishedAt: '发布时间',
};

const values: Record<string, string> = {
  APPROVE: '批准', REJECT: '驳回', OK: '成功', DEGRADED: '已降级', FAILED: '失败', DELIVERED: '已投递',
  SUCCEEDED: '已生成候选', QUEUED: '排队中', RUNNING: '运行中', NO_FEASIBLE_SOLUTION: '无解',
  DELAY: '延期', CANCEL: '取消', RESOLUTION: '无解处置', PENDING_REVIEW: '待评审',
  APPROVED: '已批准', REJECTED: '已驳回', DISPATCH: '主动派单', ASSIGNED: '已分配',
  ACCEPTED: '已接收', ARRIVED: '已到岗', COMPLETED: '已完成', REASSIGNED: '已改派', EXCEPTION: '异常反馈',
  ANNOUNCEMENT: '公告已发布', DRAFT: '公告草稿', SUBSTITUTION_PROPOSED: '待审替补', NO_SUBSTITUTE: '无替补',
  SUBSTITUTION_APPROVED: '替补已批准', SUBSTITUTION_REJECTED: '替补已驳回',
};

const sections = [
  ['incidents', '异常事件', 'incidentId'], ['jobs', '规划任务与原始快照', 'jobId'], ['stages', 'Agent 运行', 'runId'],
  ['candidates', '候选方案', 'candidateId'], ['approvals', '审批记录', 'approvalId'],
  ['publications', '版本发布与差异', 'publicationId'], ['deliveries', '投递记录', 'notificationId'],
  ['tasks', '派单记录', 'taskId'], ['entries', '反馈、替补与人工处置', 'entryId'], ['audits', '操作审计', 'requestId'],
] as const;

function scalar(value: unknown, field: string): string {
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'number') return String(value);
  const str = text(value);
  if (!str) return '—';
  if (field.endsWith('At') && !Number.isNaN(Date.parse(str))) return formatDate(str);
  return Object.hasOwn(values, str) ? values[str]! : str;
}

function RecordFacts({ row, keys }: { row: Record<string, unknown>; keys: string[] }) {
  const fields = keys.filter((key) => row[key] !== undefined && row[key] !== null);
  return fields.length ? <dl className="field-facts">{fields.map((key) => (
    <div key={key}><dt>{labels[key] ?? key}</dt><dd>{scalar(row[key], key)}</dd></div>
  ))}</dl> : null;
}

function VersionChange({ row }: { row: Record<string, unknown> }) {
  const previous = record(row.previous);
  const published = record(row.published);
  const prevVenue = record(previous.venue);
  const nextVenue = record(published.venue);
  if (!text(published.planVersionId)) return null;
  return <p>V{scalar(previous.version, 'version')} {text(prevVenue.name) ?? text(prevVenue.venueId)} → V{scalar(published.version, 'version')} {text(nextVenue.name) ?? text(nextVenue.venueId)}</p>;
}

export function FieldHistory({ history, loading, error, refresh }: {
  history?: Schema['OperationHistory']; loading: boolean; error: unknown; refresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  return <Panel title="业务历史" intro="按活动追查异常、规划、审批与现场执行"
    action={<Reload busy={loading} refresh={refresh} label="刷新业务历史" />}>
    {(!history || error != null) && <LoadState loading={loading} error={error} empty="暂无业务历史。" />}
    {history && <>
      <label className="field compact-field">查找关联记录
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="事件、任务、版本或人员编号" />
      </label>
      {sections.map(([name, title, id]) => {
        const rows = records(history[name]).filter((row) => !term || JSON.stringify(row).toLocaleLowerCase().includes(term));
        return <details key={name} className="history-group" open={term ? true : undefined}>
          <summary>{title}（{rows.length}）</summary>
          {rows.length === 0 && <p className="meta">暂无符合条件的记录。</p>}
          {rows.map((row, index) => {
            const details = record(row.details);
            const modelRun = record(row.modelRun);
            return <article className="candidate" key={`${text(row[id]) ?? title}-${index}`}>
              <h3>{text(row[id]) ?? title}{(text(row.kind) || text(row.status)) && ` · ${scalar(row.kind ?? row.status, 'status')}`}</h3>
              {name === 'publications' && <VersionChange row={row} />}
              <RecordFacts row={row} keys={Object.keys(labels).filter((key) => key !== id)} />
              <RecordFacts row={details} keys={Object.keys(labels)} />
              <RecordFacts row={modelRun} keys={['provider', 'model', 'status', 'errorCode']} />
              <details><summary>完整记录与关联字段</summary><pre className="record-json">{JSON.stringify(row, null, 2)}</pre></details>
            </article>;
          })}
        </details>;
      })}
    </>}
  </Panel>;
}
