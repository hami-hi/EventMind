import contract from '../../../contracts/openapi.json';
import type { Schema } from '../../console/src/api';

type ContractPath = keyof typeof contract.paths;

export function sample<T>(path: ContractPath, method: string, status: number, name = 'default'): T {
  // These examples come from the same contract used to generate the UI types.
  const operations = contract.paths[path] as Record<string, {
    responses: Record<number, { content: { 'application/json': { examples: Record<string, { value: unknown }> } } }>;
  }>;
  const example = operations[method]?.responses[status]?.content['application/json'].examples[name];
  if (!example) throw new Error(`Missing OpenAPI example: ${method} ${path} ${status} ${name}`);
  return structuredClone(example.value) as T;
}

export const scenarios = {
  success: '换场成功',
  'no-solution': '无可用场地',
  reject: '驳回方案',
  forbidden: '审批越权',
} as const;

export type Scenario = keyof typeof scenarios;

export const mockUsers = {
  'demo-commander': { userId: 'user-commander', displayName: '演示指挥负责人', role: 'COMMANDER' },
  'demo-venue-manager': { userId: 'user-venue', displayName: '演示场地管理员', role: 'VENUE_MANAGER' },
  'demo-staff': { userId: 'user-staff', displayName: '演示工作人员', role: 'STAFF' },
} as const satisfies Record<string, Omit<Schema['SessionUser'], 'activityIds'>>;

export function createConsoleMock(scenario: Scenario): typeof fetch {
  const activities = sample<Schema['ActivityList']>('/activities', 'get', 200, 'beforeApproval');
  const activity = activities.items[0]!;
  activity.publishedPlan.venue.name = '主会场';
  const activityId = activity.activity.activityId;
  const incidents = sample<Schema['IncidentList']>('/activities/{activityId}/incidents', 'get', 200);
  const jobs = new Map<string, { job: Schema['Job']; fetched: number }>();
  const candidates = new Map<string, Schema['Candidate']>();
  const tasks: Schema['Task'][] = [];
  const sessions = new Map<string, Schema['SessionUser']>();
  const written = new Map<string, { body: string; send: () => Response }>();

  const error = (status: number, code: Schema['Error']['code'], message: string) =>
    Response.json({ code, message, requestId: 'req-console-mock' }, { status, headers: { 'X-Request-Id': 'req-console-mock' } });
  const ok = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers });
  const forbidden = () => error(403, 'FORBIDDEN', '当前角色无此权限');

  return async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname.replace(/^\/api\/v1/, '');
    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
    if (path === '/auth/login' && request.method === 'POST') {
      const { username } = await request.json() as Schema['LoginInput'];
      const person = mockUsers[username as keyof typeof mockUsers];
      if (!person) return error(401, 'INVALID_CREDENTIALS', '请选择演示账号');
      const user = { ...person, activityIds: [activityId] };
      const accessToken = crypto.randomUUID();
      sessions.set(accessToken, user);
      return ok({ accessToken, tokenType: 'Bearer', expiresAt: new Date(Date.now() + 3600000).toISOString(), user } satisfies Schema['Session']);
    }
    const user = sessions.get(token);
    if (!user) return error(401, 'UNAUTHENTICATED', '请先登录');
    if (path === '/me') return ok(user);
    if (path === '/auth/logout') { sessions.delete(token); return new Response(null, { status: 204 }); }
    if (path === '/activities') return ok(activities);
    if (path === '/me/tasks' && request.method === 'GET') return user.role === 'STAFF' ? ok({ items: tasks }) : forbidden();

    const prefix = `/activities/${activityId}/`;
    if (!path.startsWith(prefix)) return error(404, 'NOT_FOUND', '对象不存在');
    const route = path.slice(prefix.length);
    const post = request.method === 'POST';
    if (!post && route === 'incidents') return user.role === 'STAFF' ? forbidden() : ok(incidents);
    if (!post && route.startsWith('planning-jobs/')) {
      if (user.role !== 'COMMANDER') return forbidden();
      const entry = jobs.get(route.slice('planning-jobs/'.length));
      if (!entry) return error(404, 'NOT_FOUND', '规划任务不存在');
      if (entry.fetched++ === 0) return ok({ ...entry.job, status: 'RUNNING', candidateIds: [], excludedVenues: [] });
      return ok(entry.job);
    }
    if (!post && route.startsWith('candidates/')) {
      if (user.role !== 'COMMANDER') return forbidden();
      const candidate = candidates.get(route.slice('candidates/'.length));
      return candidate ? ok(candidate) : error(404, 'NOT_FOUND', '候选不存在');
    }

    const body = await request.text();
    const key = request.headers.get('Idempotency-Key');
    if (!key) return error(400, 'INVALID_REQUEST', '缺少幂等键');
    const scope = `${user.userId}:${path}:${key}`;
    const replay = written.get(scope);
    if (replay) return replay.body === body ? replay.send() : error(409, 'IDEMPOTENCY_CONFLICT', '同一请求键的内容已变化');
    const remember = (status: number, result: unknown, headers?: HeadersInit) => {
      const snapshot = structuredClone(result);
      const send = () => ok(snapshot, status, headers);
      written.set(scope, { body, send });
      return send();
    };

    if (post && route === 'incidents') {
      if (user.role !== 'VENUE_MANAGER') return forbidden();
      const payload = JSON.parse(body) as Schema['IncidentInput'];
      const source = sample<Schema['IncidentList']>('/activities/{activityId}/incidents', 'get', 200).items[0]!;
      const incident = { ...source, ...payload, incidentId: `incident-mock-${incidents.items.length + 1}`,
        venueId: activity.publishedPlan.venue.venueId, reportedAt: new Date().toISOString(), reportedBy: user.userId };
      incidents.items.unshift(incident);
      return remember(201, incident);
    }
    if (post && route === 'planning-jobs') {
      if (user.role !== 'COMMANDER') return forbidden();
      const { incidentId } = JSON.parse(body) as Schema['JobInput'];
      const incident = incidents.items.find((item) => item.incidentId === incidentId);
      if (!incident) return error(404, 'NOT_FOUND', '异常不存在');
      const job = sample<Schema['Job']>('/activities/{activityId}/planning-jobs/{jobId}', 'get', 200,
        scenario === 'no-solution' ? 'noFeasible' : 'success');
      Object.assign(job, { jobId: `job-mock-${jobs.size + 1}`, incidentId, basePlanVersionId: activity.publishedPlan.planVersionId });
      if (job.status === 'SUCCEEDED') {
        const fixture = sample<Schema['Candidate']>('/activities/{activityId}/candidates/{candidateId}', 'get', 200);
        const candidate = { ...fixture, jobId: job.jobId, candidateId: `cand-mock-${jobs.size + 1}`,
          basePlanVersionId: job.basePlanVersionId, fromVenueId: activity.publishedPlan.venue.venueId };
        candidates.set(candidate.candidateId, candidate);
        job.candidateIds = [candidate.candidateId];
      }
      incident.riskSeverity = 'HIGH';
      incident.riskTags = ['场地停用', '当前会场受影响'];
      jobs.set(job.jobId, { job, fetched: 0 });
      const accepted = { jobId: job.jobId, incidentId, basePlanVersionId: job.basePlanVersionId, status: 'QUEUED' } satisfies Schema['JobAccepted'];
      return remember(202, accepted, { Location: `/api/v1/${prefix.slice(1)}planning-jobs/${job.jobId}` });
    }
    if (post && route === 'approvals') {
      if (user.role !== 'COMMANDER' || scenario === 'forbidden') return forbidden();
      const payload = JSON.parse(body) as Schema['ApprovalInput'];
      const candidate = candidates.get(payload.candidateId);
      if (!candidate) return error(404, 'NOT_FOUND', '候选方案不存在');
      if (candidate.status !== 'PENDING_REVIEW') return error(409, 'CANDIDATE_ALREADY_DECIDED', '候选已审批');
      if (activity.publishedPlan.planVersionId !== payload.expectedPlanVersionId) return error(409, 'PLAN_VERSION_CONFLICT', '基线已变化');
      if (payload.decision === 'REJECT' && !payload.comment?.trim()) return error(400, 'INVALID_REQUEST', '请填写驳回意见');
      const approved = payload.decision === 'APPROVE';
      candidate.status = approved ? 'APPROVED' : 'REJECTED';
      const approval = sample<Schema['Approval']>('/activities/{activityId}/approvals', 'post', 201, approved ? 'approved' : 'rejected');
      approval.candidateId = candidate.candidateId;
      approval.approvalId = `appr-mock-${jobNumber(candidate.jobId)}`;
      if (approved) {
        activity.publishedPlan = sample<Schema['ActivityList']>('/activities', 'get', 200, 'afterApproval').items[0]!.publishedPlan;
        const fixture = sample<Schema['TaskList']>('/me/tasks', 'get', 200).items[0]!;
        tasks.push({ ...fixture, taskId: `tsk-mock-${tasks.length + 1}`, planVersionId: activity.publishedPlan.planVersionId });
      }
      return remember(201, approval);
    }
    const taskRoute = /^tasks\/([^/]+)\/feedback$/.exec(route);
    if (post && taskRoute) {
      if (user.role !== 'STAFF') return forbidden();
      const task = tasks.find((entry) => entry.taskId === taskRoute[1]);
      if (!task) return error(404, 'NOT_FOUND', '任务不存在');
      const payload = JSON.parse(body) as Schema['FeedbackInput'];
      if (task.version !== payload.expectedVersion) return error(409, 'TASK_VERSION_CONFLICT', '任务版本已更新');
      if (task.status !== 'ASSIGNED' || payload.status !== 'ARRIVED') return error(409, 'INVALID_TASK_TRANSITION', '无效的任务状态变化');
      task.status = 'ARRIVED';
      task.version++;
      return remember(200, task);
    }
    return error(404, 'NOT_FOUND', '对象不存在');
  };
}

function jobNumber(jobId: string) { return jobId.split('-').at(-1); }
