"""现场审批、个人任务、通知与签到。"""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import Field
from sqlalchemy import select

from backend.core.request_helpers import Body, authenticate, once, wire
from backend.core.db import Activity, digest, transaction, uid
from backend.core.services import Problem, audit, require_access
from .approvals import decide
from .records import Delivery, log
from .field import field, window, receipt, task_incident
from .models import CheckIn, Publication, Task

router = APIRouter(prefix="/api/v1")
router.include_router(field)


class ApprovalInput(Body):
    candidate_id: str = Field(min_length=1, max_length=128)
    expected_plan_version_id: str = Field(min_length=1, max_length=128)
    decision: Literal["APPROVE", "REJECT"]
    comment: str | None = Field(default=None, min_length=1, max_length=500)


class FeedbackInput(Body):
    status: Literal["ACCEPTED", "ARRIVED", "COMPLETED", "EXCEPTION"]
    expected_version: int = Field(ge=1, strict=True)
    note: str | None = Field(default=None, min_length=1, max_length=500)


class CheckInInput(Body):
    qr_token: str = Field(min_length=1, max_length=512)


@router.post("/activities/{activity_id}/approvals", status_code=201)
def approve(activity_id: str, body: ApprovalInput, request: Request):
    with transaction(request.app.state.engine, True) as tx:
        actor, _ = authenticate(tx, request)
        require_access(actor, ["COMMANDER"], activity_id)
        if body.decision == "REJECT" and not (body.comment or "").strip():
            raise Problem(400, "INVALID_REQUEST", "驳回时请填写意见")
        return wire(once(tx, request, actor, "submitApproval", activity_id, body.model_dump(),
                         lambda: decide(tx, actor, activity_id, body, request.state.trace,
                                        getattr(request.app.state, "delivery_hook", None))))


@router.get("/me/tasks")
def tasks(request: Request):
    with transaction(request.app.state.engine) as tx:
        actor, _ = authenticate(tx, request)
        if actor.role != "STAFF":
            raise Problem(403, "FORBIDDEN", "仅工作人员可查看任务")
        rows = tx.scalars(select(Task).where(Task.staff_id == actor.id,
                                             Task.activity_id.in_(actor.activities))
                          .order_by(Task.status.desc(), Task.id))
        active = {a.id: a.published["plan_version_id"] for a in tx.scalars(
            select(Activity).where(Activity.id.in_(actor.activities)))}
        return wire(dict(items=[row.view() for row in rows
                                if row.plan_version_id == active.get(row.activity_id)
                                and row.status != "REASSIGNED"]))


@router.post("/activities/{activity_id}/tasks/{task_id}/feedback")
def feedback(activity_id: str, task_id: str, body: FeedbackInput, request: Request):
    with transaction(request.app.state.engine, True) as tx:
        actor, _ = authenticate(tx, request)
        require_access(actor, ["STAFF"], activity_id)
        task = tx.get(Task, task_id, with_for_update=True)
        if not task or task.activity_id != activity_id or task.staff_id != actor.id:
            raise Problem(404, "NOT_FOUND", "未找到本人任务")

        def update():
            if task.version != body.expected_version:
                raise Problem(409, "TASK_VERSION_CONFLICT", "请刷新任务")
            if tx.get(Activity, activity_id, with_for_update=True).published["plan_version_id"] != task.plan_version_id:
                raise Problem(409, "PLAN_VERSION_CONFLICT", "计划已更新，请查看新任务")
            transitions = {"ASSIGNED": {"ACCEPTED", "ARRIVED"}, "ACCEPTED": {"ARRIVED"},
                           "ARRIVED": {"COMPLETED"}}
            incident_id = None
            if body.status == "EXCEPTION" and task.status in transitions:
                incident_id = task_incident(tx, actor, task, body.note, request.state.trace)
            elif body.status in transitions.get(task.status, set()):
                task.status, task.note = body.status, body.note
            else:
                raise Problem(409, "INVALID_TASK_TRANSITION", "当前任务状态不支持该操作")
            task.version += 1
            log(tx, actor, activity_id, task.id, body.status, note=body.note, version=task.version,
                incident_id=incident_id, plan_version_id=task.plan_version_id)
            audit(tx, activity_id, actor.id, body.status, task_id, request.state.trace)
            return dict(task.view(), incident_id=incident_id) if incident_id else task.view()

        return wire(once(tx, request, actor, "submitTaskFeedback", task_id, body.model_dump(), update))


@router.get("/me/notifications")
def notifications(request: Request):
    with transaction(request.app.state.engine) as tx:
        actor, _ = authenticate(tx, request)
        rows = tx.scalars(select(Publication).where(Publication.activity_id.in_(actor.activities)))
        deliveries = list(tx.scalars(select(Delivery).where(Delivery.recipient_id == actor.id,
                                                             Delivery.activity_id.in_(actor.activities))))
        known = {item.source_id for item in deliveries}
        items = [item.notice() for item in deliveries if item.status == "DELIVERED"]
        # 兼容迁移前的发布记录，失败的投递不能从旧视图绕过。
        for row in rows:
            if row.id not in known and actor.id in row.recipients:
                plan = row.published
                items.append(dict(notification_id=digest([row.id, actor.id]), activity_id=row.activity_id,
                                  publication_id=row.id, plan_version_id=plan["plan_version_id"],
                                  message=plan["announcement"], created_at=plan["published_at"]))
        items.sort(key=lambda item: item["notification_id"])
        items.sort(key=lambda item: item["created_at"], reverse=True)
        return wire(dict(items=items))


@router.post("/activities/{activity_id}/check-ins", status_code=201)
def check_in(activity_id: str, body: CheckInInput, request: Request, response: Response):
    with transaction(request.app.state.engine, True) as tx:
        # 写事务鉴权会锁住本人记录，数据库复合主键同时保证换场后不重复计数。
        actor, _ = authenticate(tx, request)
        require_access(actor, ["PARTICIPANT"], activity_id)
        activity = tx.get(Activity, activity_id)
        if not activity:
            raise Problem(404, "NOT_FOUND", "活动不存在")
        token, start, end = window(tx, activity)
        if not token or body.qr_token != token:
            raise Problem(422, "INVALID_QR", "活动二维码无效")
        stamp = request.app.state.clock()
        parse = datetime.fromisoformat
        if not parse(start) <= parse(stamp) < parse(end):
            raise Problem(422, "CHECK_IN_CLOSED", "当前不在签到时间内")
        row = tx.get(CheckIn, (activity_id, actor.id), with_for_update=True)
        duplicate = row is not None
        if duplicate:
            response.status_code = 200
        else:
            row = CheckIn(activity_id=activity_id, participant_id=actor.id,
                          id=uid("chk"), checked_in_at=stamp)
            tx.add(row)
            audit(tx, activity_id, actor.id, "CHECK_IN", row.id, request.state.trace)
        return wire(receipt(row, duplicate))
