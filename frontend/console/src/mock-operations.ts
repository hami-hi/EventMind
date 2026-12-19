import samples from '../../mocks/operations.json';
import type { Schema } from './api';

export class MockOperationError extends Error {
  constructor(readonly status: number, readonly code: Schema['Error']['code'], message: string) {
    super(message);
  }
}

const invalid = (message: string) => new MockOperationError(400, 'INVALID_REQUEST', message);
const notFound = (message: string) => new MockOperationError(404, 'NOT_FOUND', message);
const stale = () => new MockOperationError(409, 'TASK_VERSION_CONFLICT', '任务已更新，请刷新');
const timestamp = () => new Date().toISOString();
const uid = (prefix: string) => `${prefix}-mock-${crypto.randomUUID()}`;

function publicTask({ staffId: _staff, note: _note, current: _current, ...task }: Schema['TaskProgress']): Schema['Task'] {
  return task;
}

export function createFieldMock(
  activity: Schema['ActivityWithPlan'], incidents: Schema['IncidentList'],
  getPlanning: () => Record<'jobs' | 'candidates' | 'approvals' | 'publications', Record<string, unknown>[]>,
) {
  const activityId = activity.activity.activityId;
  let settings: Schema['Operations'] = { ...structuredClone(samples.getOperations), staffIds: ['demo-staff', 'staff-03'] };
  const tasks: Schema['TaskProgress'][] = [];
  const entries: Schema['OperationEntry'][] = [];
  const deliveries = structuredClone(samples.listDeliveries.items) as Schema['Delivery'][];
  const draftAnnouncements = structuredClone(samples.listAnnouncements.items) as unknown as Schema['OperationEntry'][];
  const attendance: Schema['Attendance'] = structuredClone(samples.getAttendance);

  function log(actorId: string, targetId: string, kind: string, details: Record<string, unknown>) {
    const entry: Schema['OperationEntry'] = {
      entryId: uid('entry'), actorId, targetId, kind, createdAt: timestamp(),
      details: details as Schema['OperationEntry']['details'],
    };
    entries.push(entry);
    return entry;
  }

  function addTask(staffId: string, title: string, publicationId: string) {
    const task: Schema['TaskProgress'] = {
      taskId: uid('task'), activityId, planVersionId: activity.publishedPlan.planVersionId,
      venueId: activity.publishedPlan.venue.venueId, staffId, title, status: 'ASSIGNED', version: 1, current: true, note: null,
    };
    tasks.push(task);
    deliveries.push({
      notificationId: uid('notification'), activityId, publicationId, planVersionId: task.planVersionId,
      recipientId: staffId, message: title, createdAt: timestamp(), status: 'DELIVERED', attempts: 1,
    });
    return publicTask(task);
  }

  const active = (task: Schema['TaskProgress']) => task.planVersionId === activity.publishedPlan.planVersionId && task.status !== 'REASSIGNED';
  const replaceable = (task: Schema['TaskProgress']) => active(task) && (task.status === 'ASSIGNED' || task.status === 'ACCEPTED');

  function myTasks(staffId: string) {
    return { items: tasks.filter((task) => task.staffId === staffId && active(task)).map(publicTask) };
  }

  function feedback(taskId: string, actorId: string, body: Schema['FeedbackInput']) {
    const task = tasks.find((item) => item.taskId === taskId && item.staffId === actorId);
    if (!task) throw notFound('未找到本人任务');
    if (task.version !== body.expectedVersion || task.planVersionId !== activity.publishedPlan.planVersionId) throw stale();
    const allowed: Partial<Record<Schema['Task']['status'], Schema['FeedbackInput']['status'][]>> = {
      ASSIGNED: ['ACCEPTED', 'ARRIVED', 'EXCEPTION'], ACCEPTED: ['ARRIVED', 'EXCEPTION'], ARRIVED: ['COMPLETED', 'EXCEPTION'],
    };
    if (!allowed[task.status]?.includes(body.status)) {
      throw new MockOperationError(409, 'INVALID_TASK_TRANSITION', '当前任务状态不支持该操作');
    }
    let incidentId: string | undefined;
    if (body.status === 'EXCEPTION') {
      if (!body.note?.trim()) throw invalid('请填写现场异常说明');
      incidentId = uid('incident');
      incidents.items.unshift({
        incidentId, activityId, taskId, planVersionId: task.planVersionId, type: 'TASK_EXCEPTION',
        venueId: task.venueId, description: body.note, reportedBy: actorId,
        occurredAt: timestamp(), reportedAt: timestamp(), riskSeverity: 'UNKNOWN', riskTags: [],
      });
    } else {
      task.status = body.status;
      task.note = body.note ?? null;
    }
    task.version++;
    log(actorId, taskId, body.status, { ...(incidentId ? { incidentId } : {}), note: body.note, version: task.version, planVersionId: task.planVersionId });
    return { ...publicTask(task), ...(incidentId ? { incidentId } : {}) };
  }

  function read(route: string, query: URLSearchParams) {
    switch (route) {
      case 'operations': return settings;
      case 'tasks': return { items: tasks.map((task) => ({ ...task, current: active(task) })) };
      case 'check-ins': return attendance;
      case 'history': return {
        ...structuredClone(samples.getOperationHistory), ...getPlanning(),
        incidents: incidents.items, tasks, entries, deliveries,
      };
      case 'deliveries': return { items: deliveries.filter((delivery) => !query.get('status') || query.get('status') === delivery.status) };
      case 'announcements': return { items: [...draftAnnouncements, ...entries.filter((entry) => ['ANNOUNCEMENT', 'DRAFT'].includes(entry.kind))].reverse() };
    }
  }

  function configure(body: Schema['configureOperationsInput']) {
    if (!(Date.parse(body.opensAt) < Date.parse(body.closesAt))) throw invalid('签到窗口无效');
    if (body.staffId && !settings.staffIds.includes(body.staffId)) throw invalid('请选择本活动人员');
    const qrToken = body.rotate ? uid('qr') : settings.qrToken;
    settings = { ...settings, staffId: body.staffId ?? settings.staffId, opensAt: body.opensAt, closesAt: body.closesAt,
      qrToken, checkInPath: qrToken ? `/portal/activities/${activityId}/check-in?token=${encodeURIComponent(qrToken)}` : null };
    return settings;
  }

  function suggest(actorId: string, body: Schema['suggestSubstituteInput']) {
    const task = tasks.find((item) => item.taskId === body.taskId);
    if (!task) throw notFound('未找到本活动任务');
    if (!replaceable(task) || task.version !== body.expectedVersion) throw stale();
    if (!body.comment?.trim()) throw invalid('请填写缺席说明');
    const excluded = settings.staffIds.flatMap((staffId) => {
      if (staffId === task.staffId) return [{ staffId, reason: '缺席' }];
      return tasks.some((other) => other.staffId === staffId && active(other) && other.status !== 'COMPLETED')
        ? [{ staffId, reason: '已有同时段任务' }] : [];
    });
    const eligible = settings.staffIds.filter((staffId) => !excluded.some((person) => person.staffId === staffId));
    return log(actorId, task.taskId, eligible.length ? 'SUBSTITUTION_PROPOSED' : 'NO_SUBSTITUTE', {
      eligible, excluded, recommended: eligible[0] ?? null, previousStaffId: task.staffId, version: task.version,
      comment: body.comment, reason: eligible.length ? '属于本活动且时段空闲' : '没有空闲替补，需人工协调',
    });
  }

  function review(actorId: string, body: Schema['reviewSubstituteInput']) {
    const entry = entries.find((item) => item.entryId === body.entryId && item.kind === 'SUBSTITUTION_PROPOSED');
    if (!entry) throw notFound('未找到替补建议');
    if (entries.some((item) => item.targetId === entry.entryId && /^SUBSTITUTION_(APPROVED|REJECTED)$/.test(item.kind))) {
      throw new MockOperationError(409, 'CANDIDATE_ALREADY_DECIDED', '建议已处理');
    }
    if (body.decision === 'REJECT') {
      if (!body.comment?.trim()) throw invalid('请填写驳回意见');
      return log(actorId, entry.entryId, 'SUBSTITUTION_REJECTED', { comment: body.comment });
    }
    const details: Record<string, unknown> = entry.details;
    const staffId = body.staffId ?? details.recommended;
    if (typeof staffId !== 'string' || !Array.isArray(details.eligible) || !details.eligible.includes(staffId)) {
      throw invalid('请选择建议中的可用人员');
    }
    const task = tasks.find((item) => item.taskId === entry.targetId);
    if (!task || !replaceable(task) || task.version !== details.version ||
      tasks.some((item) => active(item) && item.staffId === staffId && item.status !== 'COMPLETED')) throw stale();
    task.status = 'REASSIGNED';
    task.version++;
    const replacement = addTask(staffId, task.title, entry.entryId);
    if (settings.staffId === task.staffId) settings.staffId = staffId;
    return log(actorId, entry.entryId, 'SUBSTITUTION_APPROVED', {
      previousTaskId: task.taskId, taskId: replacement.taskId, staffId, comment: body.comment,
    });
  }

  function write(route: string, actorId: string, raw: string): [number, unknown] | undefined {
    const body: unknown = JSON.parse(raw);
    switch (route) {
      case 'operations': return [200, configure(body as Schema['configureOperationsInput'])];
      case 'tasks': {
        const input = body as Schema['dispatchTaskInput'];
        if (!input.title?.trim() || !settings.staffIds.includes(input.staffId)) throw invalid('请提供任务及有效人员');
        if (input.expectedPlanVersionId !== activity.publishedPlan.planVersionId) {
          throw new MockOperationError(409, 'PLAN_VERSION_CONFLICT', '有效计划已更新');
        }
        const entry = log(actorId, activity.publishedPlan.planVersionId, 'DISPATCH', input);
        return [201, addTask(input.staffId, input.title, entry.entryId)];
      }
      case 'substitutions': return [201, suggest(actorId, body as Schema['suggestSubstituteInput'])];
      case 'substitutions/decisions': return [201, review(actorId, body as Schema['reviewSubstituteInput'])];
      case 'resolutions': {
        const input = body as Schema['recordResolutionInput'];
        const job = getPlanning().jobs.find((item) => item.jobId === input.jobId);
        if (!job || job.status !== 'NO_FEASIBLE_SOLUTION' || job.basePlanVersionId !== activity.publishedPlan.planVersionId) {
          throw new MockOperationError(409, 'PLAN_VERSION_CONFLICT', '仅当前计划的无解任务可登记人工意见');
        }
        if (!input.comment?.trim()) throw invalid('请填写人工意见');
        return [201, log(actorId, input.jobId, 'RESOLUTION', { decision: input.decision, comment: input.comment })];
      }
      case 'announcements': {
        const input = body as Schema['postAnnouncementInput'];
        if (!input.message?.trim()) throw invalid('请填写公告内容');
        return [201, log(actorId, activity.publishedPlan.planVersionId, input.publish ? 'ANNOUNCEMENT' : 'DRAFT', { message: input.message })];
      }
      case 'deliveries/retry': {
        const input = body as Schema['retryDeliveryInput'];
        const delivery = deliveries.find((item) => item.notificationId === input.notificationId);
        if (!delivery) throw notFound('未找到本活动投递');
        if (delivery.status === 'FAILED') {
          delivery.status = 'DELIVERED';
          delivery.attempts++;
        }
        return [200, delivery];
      }
    }
  }

  return { addTask, feedback, myTasks, read, write, staff: () => settings.staffId ?? 'demo-staff' };
}
