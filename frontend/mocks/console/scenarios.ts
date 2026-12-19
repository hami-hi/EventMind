import contract from '../../../contracts/openapi.json';
import type { Schema } from '../../console/src/api';
import { createFieldMock, MockOperationError } from '../../console/src/mock-operations';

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
  'demo-staff': { userId: 'demo-staff', displayName: '演示工作人员', role: 'STAFF' },
  'staff-03': { userId: 'staff-03', displayName: '演示替补人员', role: 'STAFF' },
} as const satisfies Record<string, Omit<Schema['SessionUser'], 'activityIds'>>;

export function createConsoleMock(scenario: Scenario): typeof fetch {
  const activities = sample<Schema['ActivityList']>('/activities', 'get', 200, 'beforeApproval');
  const activity = activities.items[0]!;
  activity.publishedPlan.venue.name = '主会场';
  const activityId = activity.activity.activityId;
  const incidents = sample<Schema['IncidentList']>('/activities/{activityId}/incidents', 'get', 200);
  const jobs = new Map<string, { job: Schema['Job']; fetched: number; ruleVersionId: string }>();
  const candidates = new Map<string, Schema['Candidate']>();
  const approvals: Record<string, unknown>[] = [];
  const publications: Record<string, unknown>[] = [];
  const sessions = new Map<string, Schema['SessionUser']>();
  const written = new Map<string, { body: string; send: () => Response }>();

  const error = (status: number, code: Schema['Error']['code'], message: string) =>
    Response.json({ code, message, requestId: 'req-console-mock' }, { status, headers: { 'X-Request-Id': 'req-console-mock' } });
  const ok = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers });
  const forbidden = () => error(403, 'FORBIDDEN', '当前角色无此权限');
  const venueNames: Record<string, string> = { 'venue-a': '备用场地 A', 'venue-b': '备用场地 B', 'venue-c': '备用场地 C', 'venue-main': '主会场' };
  const field = createFieldMock(activity, incidents, () => ({
    candidates: [...candidates.values()], approvals, publications,
    jobs: [...jobs.values()].map(({ job, ruleVersionId }) => {
      const comparison = [
        ...job.candidateIds.flatMap((id, index) => {
          const candidate = candidates.get(id);
          return candidate ? [{ venueId: candidate.toVenueId, name: candidate.toVenueName, candidateId: id,
            rank: index + 1, feasible: true, status: candidate.status, spareCapacity: candidate.venueCapacity - candidate.expectedAttendees,
            reason: candidate.reason }] : [];
        }),
        ...job.excludedVenues.map((venue) => ({ venueId: venue.venueId, name: venueNames[venue.venueId],
          feasible: false, reason: venue.message })),
      ];
      return { ...job, comparison, snapshot: { ruleVersionId,
        plan: { startAt: activity.activity.startAt, endAt: activity.activity.endAt },
        venues: comparison.map(({ venueId, name }) => ({ venueId, name })),
        reservations: [{ venueId: 'venue-a', activityId: 'act-lecture', startAt: activity.activity.startAt, endAt: activity.activity.endAt }],
      } };
    }),
  }));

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
    if (path === '/me/tasks' && request.method === 'GET') return user.role === 'STAFF' ? ok(field.myTasks(user.userId)) : forbidden();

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
    if (!post) {
      const result = field.read(route, new URL(request.url).searchParams);
      if (result !== undefined) return user.role === 'COMMANDER' ? ok(result) : forbidden();
      return error(404, 'NOT_FOUND', '对象不存在');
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
        const backupIds = ['venue-b', 'venue-c', 'venue-main'].filter((id) => id !== activity.publishedPlan.venue.venueId).slice(0, 2);
        job.candidateIds = backupIds.map((venueId, index) => {
          const candidate = { ...fixture, jobId: job.jobId, candidateId: `cand-mock-${jobs.size + 1}-${index + 1}`,
            basePlanVersionId: job.basePlanVersionId, fromVenueId: activity.publishedPlan.venue.venueId,
            toVenueId: venueId, toVenueName: venueNames[venueId]!, venueCapacity: 1000 + index * 200,
            reason: `保持原时段 · 场地有空余容量 · 第 ${index + 1} 选` };
          candidates.set(candidate.candidateId, candidate);
          return candidate.candidateId;
        });
      }
      incident.riskSeverity = incident.type === 'VENUE_UNAVAILABLE' ? 'HIGH' : 'UNKNOWN';
      incident.riskTags = incident.type === 'VENUE_UNAVAILABLE' ? ['场地停用', '当前会场受影响'] : [];
      jobs.set(job.jobId, { job, fetched: 0, ruleVersionId: 'rules-v1' });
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
      approval.approvalId = `appr-mock-${approvals.length + 1}`;
      if (approved) {
        const previous = activity.publishedPlan;
        const version = previous.version + 1;
        const publicationId = `pub-mock-${version}`;
        const planVersionId = `plan-v${version}`;
        activity.publishedPlan = {
          planVersionId, version, venue: { venueId: candidate.toVenueId, name: candidate.toVenueName },
          publishedAt: approval.decidedAt, announcement: `活动已换至${candidate.toVenueName}，时间照旧。`,
        };
        approval.publishedPlanVersionId = planVersionId;
        approval.publicationId = publicationId;
        publications.push({ publicationId, approvalId: approval.approvalId, previous, published: activity.publishedPlan });
        field.addTask(field.staff(), `到${candidate.toVenueName}引导入场`, publicationId);
      }
      approvals.push({ ...approval, actorId: user.userId, comment: payload.comment });
      return remember(201, approval);
    }
    try {
      const taskRoute = /^tasks\/([^/]+)\/feedback$/.exec(route);
      if (taskRoute) {
        if (user.role !== 'STAFF') return forbidden();
        return remember(200, field.feedback(taskRoute[1]!, user.userId, JSON.parse(body) as Schema['FeedbackInput']));
      }
      if (user.role !== 'COMMANDER') return forbidden();
      const output = field.write(route, user.userId, body);
      if (output) return remember(...output);
    } catch (problem) {
      if (problem instanceof MockOperationError) return error(problem.status, problem.code, problem.message);
      if (problem instanceof SyntaxError) return error(400, 'INVALID_REQUEST', '请求内容无效');
      throw problem;
    }
    return error(404, 'NOT_FOUND', '对象不存在');
  };
}
