"""真实 API 验证候选、替补与跨活动通知隔离。"""
from fastapi.testclient import TestClient

from backend.core.db import Activity, Reservation, User, Venue, transaction
from backend.core.test_platform import ACT, INCIDENT, REPORT, call, login, plan
from backend.operations.test_field import TASK, post
from backend.operations.test_flow import APPROVE, PATH, app, proposal


def member(tx, name, role="STAFF", aid="act-demo-01"):
    tx.add(User(id="demo-" + name, role=role, activities=[aid], venues=[],
                password_hash=tx.get(User, "demo-staff").password_hash))


def test_rank_and_approve_second_candidate(app):
    with TestClient(app) as c:
        with transaction(app.state.engine, True) as tx:
            tx.add(Venue(id="venue-c", name="小礼堂", capacity=820))
        boss = login(c, "commander")
        event = call(c, "POST", ACT + "/incidents", 201, login(c, "venue-manager"), INCIDENT, REPORT)
        job = plan(c, boss, event["incidentId"])
        first, second = job["candidateIds"]
        rows = [call(c, "GET", ACT + "/candidates/" + key, 200, boss) for key in (first, second)]
        assert [row["toVenueId"] for row in rows] == ["venue-c", "venue-b"]
        assert "20座" in rows[0]["reason"] and "200座" in rows[1]["reason"]
        data = dict(candidateId=second, expectedPlanVersionId="plan-v1", decision="APPROVE")
        call(c, "POST", PATH, 201, boss, data, APPROVE)
        call(c, "POST", PATH, 409, boss, dict(data, candidateId=first), APPROVE[:-1]+"X")
        history = call(c, "GET", ACT + "/history", 200, boss)
        chosen, = [r for r in history["jobs"][0]["comparison"] if r["selected"]]
        assert chosen["rank"] == 2 and chosen["candidateId"] == second


def test_substitution_approval_and_replay(app):
    with TestClient(app) as c:
        with transaction(app.state.engine, True) as tx:
            member(tx, "w2")
            member(tx, "w3")
        boss, staff = login(c, "commander"), login(c, "staff")
        original = post(c, boss, "/tasks", "dispatchTask", TASK)
        post(c, boss, "/tasks", "dispatchTask", dict(TASK, staffId="demo-w2"), 201, "W")
        absence = dict(taskId=original["taskId"], expectedVersion=1, comment="临时缺席")
        suggestion = post(c, boss, "/substitutions", "suggestSubstitute", absence)
        assert suggestion["details"]["eligible"] == ["demo-w3"]
        assert len(suggestion["details"]["excluded"]) == 2
        assert call(c, "GET", "/me/tasks", 200, staff)["items"] == [original]
        decision = dict(entryId=suggestion["entryId"], decision="APPROVE")
        path = "/substitutions/decisions"
        post(c, boss, path, "reviewSubstitute", dict(decision, staffId="demo-w2"), 400)
        approved = post(c, boss, path, "reviewSubstitute", decision)
        assert approved == post(c, boss, path, "reviewSubstitute", decision)
        post(c, boss, path, "reviewSubstitute", decision, 409, "W")
        new, = call(c, "GET", "/me/tasks", 200, login(c, "w3"))["items"]
        assert new["taskId"] == approved["details"]["taskId"]
        assert not call(c, "GET", "/me/tasks", 200, staff)["items"]
        rows = call(c, "GET", ACT + "/tasks", 200, boss)["items"]
        assert any(t["status"] == "REASSIGNED" and not t["current"] for t in rows)


def test_no_substitute_and_busy_at_review(app):
    with TestClient(app) as c:
        boss = login(c, "commander")
        task = post(c, boss, "/tasks", "dispatchTask", TASK)
        data = dict(taskId=task["taskId"], expectedVersion=1, comment="缺席")
        assert post(c, boss, "/substitutions", "suggestSubstitute", data)["kind"] == "NO_SUBSTITUTE"
        with transaction(app.state.engine, True) as tx:
            member(tx, "w3")
        row = post(c, boss, "/substitutions", "suggestSubstitute", data, 201, "W")
        post(c, boss, "/tasks", "dispatchTask", dict(TASK, staffId="demo-w3"), 201, "X")
        decision = dict(entryId=row["entryId"], decision="APPROVE")
        post(c, boss, "/substitutions/decisions", "reviewSubstitute", decision, 409)
        rejected = post(c, boss, "/substitutions/decisions", "reviewSubstitute",
                        dict(decision, decision="REJECT", comment="重新安排"))
        assert rejected["kind"] == "SUBSTITUTION_REJECTED"


def test_shared_venue_alert_only_for_affected_commander(app):
    with TestClient(app) as c:
        with transaction(app.state.engine, True) as tx:
            lecture = tx.get(Activity, "act-lecture")
            lecture.published = dict(lecture.published, venue=dict(venue_id="venue-main", name="主会场"))
            tx.get(Reservation, (lecture.id, "venue-a", lecture.info["start_at"])).venue_id = "venue-main"
            member(tx, "manager2", "COMMANDER", lecture.id)
            member(tx, "guest2", "PARTICIPANT", lecture.id)
        boss, body = proposal(c)
        other = login(c, "manager2")
        assert not call(c, "GET", "/me/notifications", 200, other)["items"]
        call(c, "POST", PATH, 201, boss, body, APPROVE)
        notice, = call(c, "GET", "/me/notifications", 200, other)["items"]
        assert notice["activityId"] == "act-lecture" and notice["planVersionId"] == "plan-lecture-v1"
        assert not call(c, "GET", "/me/notifications", 200, login(c, "guest2"))["items"]
        call(c, "GET", ACT + "/history", 403, other)
