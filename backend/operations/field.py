"""按活动提供指挥端操作与参与者查询。"""
from contextlib import contextmanager
from datetime import UTC
from typing import Literal
from urllib.parse import urlencode, quote

from fastapi import APIRouter, Request
from pydantic import AwareDatetime, Field
from sqlalchemy import select

from backend.core.db import (Activity, Audit, Candidate, IncidentRow, PlanningJob, StageRun,
                             User, now, transaction, uid)
from backend.core.request_helpers import Body, authenticate, once, wire
from backend.core.services import Problem, audit, record, require_access
from backend.planning.agents.plan.run import compare_venues
from .models import Approval, CheckIn, Publication, Task
from .records import Delivery, LogEntry, Settings, deliver, log, notify, staff_for
from .substitution import decide_substitution, propose

field = APIRouter(prefix="/activities/{activity_id}")


@contextmanager
def scope(request, aid, role="COMMANDER"):
    write = request.method != "GET"
    with transaction(request.app.state.engine, write) as tx:
        actor, _ = authenticate(tx, request)
        require_access(actor, [role], aid)
        activity = tx.get(Activity, aid, with_for_update=write)
        if not activity:
            raise Problem(404, "NOT_FOUND", "活动不存在")
        yield tx, actor, activity


def change(request, aid, op, body, action):
    with scope(request, aid) as (tx, actor, activity):
        def perform():
            result = action(tx, actor, activity)
            audit(tx, aid, actor.id, op, aid, request.state.trace)
            return result
        return wire(once(tx, request, actor, op, aid, body.model_dump(mode="json"), perform))


def window(tx, activity):
    settings = tx.get(Settings, activity.id)
    # 保留原课堂链接。其他活动必须由负责人先开通签到。
    token = "demo-qr-act-demo-01" if activity.id == "act-demo-01" else None
    if settings:
        token = settings.qr_token
    return (token, (settings and settings.opens_at) or activity.info["start_at"],
            (settings and settings.closes_at) or activity.info["end_at"])


def receipt(row, duplicate):
    return dict(check_in_id=row.id, activity_id=row.activity_id, checked_in_at=row.checked_in_at,
                status="CHECKED_IN", already_checked_in=duplicate)


def settings_view(tx, activity):
    cfg = tx.get(Settings, activity.id)
    token, start, end = window(tx, activity)
    staff = tx.scalars(select(User).where(User.role == "STAFF").order_by(User.id))
    ids = [u.id for u in staff if activity.id in u.activities]
    return dict(staff_ids=ids, staff_id=cfg.staff_id if cfg else None, opens_at=start, closes_at=end,
                qr_token=token, check_in_path=("/portal/activities/" + quote(activity.id, safe="") +
                "/check-in?" + urlencode({"token": token})) if token else None)


class Setup(Body):
    staff_id: str | None = Field(None, min_length=1, max_length=128)
    opens_at: AwareDatetime
    closes_at: AwareDatetime
    rotate: bool = False


@field.get("/operations")
def get_settings(activity_id: str, request: Request):
    with scope(request, activity_id) as (tx, _, activity):
        return wire(settings_view(tx, activity))


@field.post("/operations")
def configure(activity_id: str, body: Setup, request: Request):
    def save(tx, actor, activity):
        if body.opens_at >= body.closes_at:
            raise Problem(400, "INVALID_REQUEST", "签到结束时间必须晚于开始时间")
        cfg = tx.get(Settings, activity_id)
        if not cfg:
            cfg = Settings(activity_id=activity_id, qr_token=window(tx, activity)[0] or uid("qr"))
            tx.add(cfg)
        if body.staff_id:
            cfg.staff_id = staff_for(tx, activity_id, body.staff_id).id
        if body.rotate:
            cfg.qr_token = uid("qr")
        cfg.opens_at = body.opens_at.astimezone(UTC).isoformat()
        cfg.closes_at = body.closes_at.astimezone(UTC).isoformat()
        tx.flush()
        return settings_view(tx, activity)
    return change(request, activity_id, "configureOperations", body, save)


@field.get("/check-ins")
def summary(activity_id: str, request: Request):
    with scope(request, activity_id) as (tx, _, activity):
        rows = list(tx.scalars(select(CheckIn).where(CheckIn.activity_id == activity_id)
                               .order_by(CheckIn.checked_in_at, CheckIn.id)))
        return wire(dict(count=len(rows), items=[dict(participant_id=r.participant_id,
                         check_in_id=r.id, checked_in_at=r.checked_in_at) for r in rows]))


@field.get("/check-ins/me")
def mine(activity_id: str, request: Request):
    with scope(request, activity_id, "PARTICIPANT") as (tx, actor, _):
        row = tx.get(CheckIn, (activity_id, actor.id))
        return wire(dict(receipt=receipt(row, True) if row else None))


class Dispatch(Body):
    staff_id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=120, pattern=r"\S")
    expected_plan_version_id: str = Field(min_length=1, max_length=128)


@field.post("/tasks", status_code=201)
def dispatch(activity_id: str, body: Dispatch, request: Request):
    def assign(tx, actor, activity):
        staff = staff_for(tx, activity_id, body.staff_id)
        plan = activity.published
        if plan["plan_version_id"] != body.expected_plan_version_id:
            raise Problem(409, "PLAN_VERSION_CONFLICT", "计划已更新，请刷新")
        # 手动派单的发布来源为本次下达记录，自动派单的来源为换场发布记录。
        key = uid("task")
        entry = log(tx, actor, activity_id, key, "DISPATCH", staff_id=staff.id,
                    plan_version_id=body.expected_plan_version_id, title=body.title)
        task = Task(id=key, publication_id=entry["entry_id"], activity_id=activity_id,
                    staff_id=staff.id, plan_version_id=body.expected_plan_version_id,
                    venue_id=plan["venue"]["venue_id"], title=body.title, status="ASSIGNED", version=1)
        tx.add(task)
        notify(tx, activity_id, task.publication_id, task.plan_version_id, [staff.id],
               f"新任务（{plan['venue']['name']}）{task.title}", getattr(request.app.state, "delivery_hook", None))
        return task.view()
    return change(request, activity_id, "dispatchTask", body, assign)


@field.get("/tasks")
def overview(activity_id: str, request: Request):
    with scope(request, activity_id) as (tx, _, activity):
        tasks = tx.scalars(select(Task).where(Task.activity_id == activity_id).order_by(Task.id))
        return wire(dict(items=[dict(t.view(), staff_id=t.staff_id, note=t.note,
                         current=t.plan_version_id == activity.published["plan_version_id"]
                         and t.status != "REASSIGNED") for t in tasks]))


class Absence(Body):
    task_id: str = Field(min_length=1, max_length=128)
    expected_version: int = Field(ge=1, strict=True)
    comment: str = Field(min_length=1, max_length=500, pattern=r"\S")


class SubstituteDecision(Body):
    entry_id: str = Field(min_length=1, max_length=128)
    decision: Literal["APPROVE", "REJECT"]
    staff_id: str | None = Field(None, min_length=1, max_length=128)
    comment: str | None = Field(None, max_length=500)


@field.post("/substitutions", status_code=201)
def suggest_substitute(activity_id: str, body: Absence, request: Request):
    return change(request, activity_id, "suggestSubstitute", body,
                  lambda tx, actor, activity: propose(tx, actor, activity, body))


@field.post("/substitutions/decisions", status_code=201)
def review_substitute(activity_id: str, body: SubstituteDecision, request: Request):
    return change(request, activity_id, "reviewSubstitute", body,
                  lambda tx, actor, activity: decide_substitution(
                      tx, actor, activity, body, getattr(request.app.state, "delivery_hook", None)))


def task_incident(tx, actor, task, note, trace):
    if not (note or "").strip():
        raise Problem(400, "INVALID_REQUEST", "请填写现场异常说明")
    key = uid("incident")
    stamp = now()
    # 工作人员只报告现象，不修改场地可用性。负责人可用此编号请求规划。
    tx.add(IncidentRow(data=dict(incident_id=key, activity_id=task.activity_id, type="TASK_EXCEPTION",
           task_id=task.id, plan_version_id=task.plan_version_id, venue_id=task.venue_id,
           description=note, reported_by=actor.id, occurred_at=stamp, reported_at=stamp,
           risk_severity="UNKNOWN", risk_tags=[])))
    audit(tx, task.activity_id, actor.id, "reportTaskIncident", key, trace)
    return key


@field.get("/deliveries")
def deliveries(activity_id: str, request: Request, status: Literal["FAILED", "DELIVERED"] | None = None):
    with scope(request, activity_id) as (tx, _, activity):
        query = select(Delivery).where(Delivery.activity_id == activity_id)
        if status:
            query = query.where(Delivery.status == status)
        return wire(dict(items=[r.view() for r in tx.scalars(query.order_by(Delivery.created_at.desc()))]))


class Retry(Body):
    notification_id: str = Field(min_length=1, max_length=128)


@field.post("/deliveries/retry")
def retry(activity_id: str, body: Retry, request: Request):
    def send(tx, actor, activity):
        row = tx.get(Delivery, body.notification_id, with_for_update=True)
        if not row or row.activity_id != activity_id:
            raise Problem(404, "NOT_FOUND", "未找到本活动投递")
        deliver(row, getattr(request.app.state, "delivery_hook", None))
        return row.view()
    return change(request, activity_id, "retryDelivery", body, send)


class Resolution(Body):
    job_id: str = Field(min_length=1, max_length=128)
    decision: Literal["DELAY", "CANCEL"]
    comment: str = Field(min_length=1, max_length=500, pattern=r"\S")


@field.post("/resolutions", status_code=201)
def resolve(activity_id: str, body: Resolution, request: Request):
    def save(tx, actor, activity):
        job = record(tx, "job", activity_id, body.job_id)
        if job.status != "NO_FEASIBLE_SOLUTION" or job.base_plan_version_id != activity.published["plan_version_id"]:
            raise Problem(409, "PLAN_VERSION_CONFLICT", "仅当前版本无解时可记录人工意见")
        return log(tx, actor, activity_id, job.id, "RESOLUTION", decision=body.decision, comment=body.comment)
    return change(request, activity_id, "recordResolution", body, save)


class Announcement(Body):
    message: str = Field(min_length=1, max_length=500, pattern=r"\S")
    publish: bool


@field.post("/announcements", status_code=201)
def announce(activity_id: str, body: Announcement, request: Request):
    def save(tx, actor, activity):
        return log(tx, actor, activity_id, activity.published["plan_version_id"],
                   "ANNOUNCEMENT" if body.publish else "DRAFT", message=body.message)
    return change(request, activity_id, "postAnnouncement", body, save)


@field.get("/announcements")
def announcements(activity_id: str, request: Request):
    with transaction(request.app.state.engine) as tx:
        actor, _ = authenticate(tx, request)
        require_access(actor, ["COMMANDER", "PARTICIPANT"], activity_id)
        kinds = ["ANNOUNCEMENT", "DRAFT"] if actor.role == "COMMANDER" else ["ANNOUNCEMENT"]
        rows = tx.scalars(select(LogEntry).where(LogEntry.activity_id == activity_id,
                          LogEntry.kind.in_(kinds)).order_by(LogEntry.created_at.desc()))
        return wire(dict(items=[r.view() for r in rows]))


@field.get("/history")
def history(activity_id: str, request: Request):
    with scope(request, activity_id) as (tx, _, activity):
        def rows(model):
            return tx.scalars(select(model).where(model.activity_id == activity_id).order_by(model.id))

        candidates = [r.data for r in rows(Candidate)]
        by_id = {r["candidate_id"]: r for r in candidates}
        jobs = []
        for row in rows(PlanningJob):
            job = dict(row.data, snapshot=row.snapshot)
            if row.status in ("SUCCEEDED", "NO_FEASIBLE_SOLUTION"):
                ranked = [by_id[key] for key in job["candidate_ids"] if key in by_id]
                job["comparison"] = compare_venues(row.snapshot, job["excluded_venues"], ranked)
            jobs.append(job)
        return wire(dict(
            incidents=[r.data for r in rows(IncidentRow)],
            jobs=jobs, stages=[r.data for r in rows(StageRun)], candidates=candidates,
            approvals=[dict(approval_id=r.id, candidate_id=r.candidate_id, actor_id=r.actor_id,
                       comment=r.comment, decision=r.decision, decided_at=r.decided_at) for r in rows(Approval)],
            publications=[dict(publication_id=r.id, approval_id=r.approval_id, previous=r.previous,
                          published=r.published, recipients=r.recipients) for r in rows(Publication)],
            deliveries=[r.view() for r in rows(Delivery)],
            tasks=[dict(r.view(), staff_id=r.staff_id, publication_id=r.publication_id) for r in rows(Task)],
            entries=[r.view() for r in tx.scalars(select(LogEntry).where(LogEntry.activity_id == activity_id)
                     .order_by(LogEntry.created_at, LogEntry.id))],
            audits=[r.data for r in rows(Audit)]))
