from sqlalchemy import select

from backend.core.db import Activity, Reservation, User, now, uid
from backend.core.services import (Problem, audit, get_candidate_for_decision, read_planning_snapshot,
                                   record_candidate_decision, validate_venue)
from .models import Approval, Publication, Task


def publish(tx, activity_id, snapshot, proposal, approval):
    """使用调用方的事务，版本、占用、发布和派单一并提交。"""
    activity = tx.get(Activity, activity_id)
    plan = snapshot["plan"]
    venue_id = proposal["to_venue_id"]
    venue = next(v for v in snapshot["venues"] if v["venue_id"] == venue_id)
    reservation = tx.get(Reservation, (activity_id, plan["venue_id"], plan["start_at"]),
                         with_for_update=True)
    if not reservation or reservation.end_at != plan["end_at"]:
        raise Problem(409, "PLAN_VERSION_CONFLICT", "原场地占用已改变")
    reservation.venue_id = venue_id
    previous = activity.published
    current = dict(plan_version_id=uid("plan"), version=previous["version"] + 1,
                   venue=dict(venue_id=venue_id, name=venue["name"]), published_at=approval.decided_at,
                   announcement=f"活动已换场，请前往{venue['name']}")
    activity.published = current
    staff = tx.get(User, "demo-staff")
    if not staff or staff.role != "STAFF" or activity_id not in staff.activities:
        raise Problem(503, "TEMPORARILY_UNAVAILABLE", "未配置本活动引导员")
    guests = tx.scalars(select(User).where(User.role == "PARTICIPANT"))
    recipients = [staff.id] + [u.id for u in guests if activity_id in u.activities]
    publication = Publication(id=uid("pub"), activity_id=activity_id, approval_id=approval.id,
                              version=current["version"], previous=previous, published=current,
                              recipients=recipients)
    tx.add(publication)
    tx.add(Task(id=uid("task"), publication_id=publication.id, activity_id=activity_id,
                staff_id=staff.id, plan_version_id=current["plan_version_id"], venue_id=venue_id,
                title=f"到{venue['name']}引导入场", status="ASSIGNED", version=1))
    return dict(publication_id=publication.id, published_plan_version_id=current["plan_version_id"])


def decide(tx, actor, activity_id, body, trace):
    candidate = get_candidate_for_decision(tx, activity_id, body.candidate_id)
    if candidate["status"] != "PENDING_REVIEW":
        raise Problem(409, "CANDIDATE_ALREADY_DECIDED", "候选已处理")
    snapshot = read_planning_snapshot(tx, activity_id)
    if not (body.expected_plan_version_id == candidate["base_plan_version_id"]
            == snapshot["plan"]["plan_version_id"]):
        raise Problem(409, "PLAN_VERSION_CONFLICT", "计划已更新，请刷新")
    approval = Approval(id=uid("appr"), activity_id=activity_id, actor_id=actor.id,
                        candidate_id=body.candidate_id, decision=body.decision,
                        comment=body.comment, decided_at=now())
    result = dict(approval_id=approval.id, candidate_id=body.candidate_id,
                  decision=body.decision, decided_at=approval.decided_at)
    if body.decision == "APPROVE":
        proposal = {k: candidate[k] for k in ("to_venue_id", "start_at", "end_at")}
        check = validate_venue(snapshot, proposal)
        if not check["passed"]:
            raise Problem(422, "RULE_VIOLATION", "场地条件已变化，请重新规划",
                          {"violations": check["violations"]})
        result.update(publish(tx, activity_id, snapshot, proposal, approval))
    record_candidate_decision(tx, activity_id, body.candidate_id, "PENDING_REVIEW", body.decision)
    tx.add(approval)
    audit(tx, activity_id, actor.id, body.decision, approval.id, trace)
    return result
