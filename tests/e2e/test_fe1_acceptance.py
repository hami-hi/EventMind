"""FE-1 phase-two acceptance against the real API and a temporary database."""

import socket
from threading import Thread
import time

import httpx
import pytest
import uvicorn

from backend.core.api import create_app
from backend.core.db import User, Venue, transaction
from backend.core.test_platform import ACT, INCIDENT, PLAN, REPORT, call, login


ACTIVITY = "act-demo-01"
V1 = "plan-v1"
APPROVALS = ACT + "/approvals"


@pytest.fixture
def field_api(tmp_path):
    app = create_app(tmp_path / "fe1.db", demo_password="test-only")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", ws="none"))
        thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            assert server.started, "FastAPI 启动失败"
            with httpx.Client(base_url=url, trust_env=False) as client:
                yield client, app.state.engine
        finally:
            server.should_exit = True
            thread.join(timeout=5)


def write_key(role, operation, resource=ACTIVITY, *, attempt=1):
    prefix = PLAN.rsplit(":", 1)[-1][:-3]
    return f"{role}:{operation}:{resource}:{prefix}{attempt:03d}"


def dispatch(client, commander, staff_id, attempt):
    return call(client, "POST", ACT + "/tasks", 201, commander,
                {"staffId": staff_id, "title": "入口引导", "expectedPlanVersionId": V1},
                write_key("COMMANDER", "dispatchTask", attempt=attempt))


def start_planning(client, commander, incident_id, attempt):
    queued = call(client, "POST", ACT + "/planning-jobs", 202, commander, {"incidentId": incident_id},
                  write_key("COMMANDER", "createPlanningJob", attempt=attempt))
    path = ACT + "/planning-jobs/" + queued["jobId"]
    until = time.monotonic() + 10
    while time.monotonic() < until:
        job = call(client, "GET", path, 200, commander)
        if job["status"] not in ("QUEUED", "RUNNING"):
            return job
        time.sleep(0.05)
    pytest.fail(f"规划任务未进入终态 {queued['jobId']}")


def published_plan(client, token):
    return next(item["publishedPlan"] for item in call(client, "GET", "/activities", 200, token)["items"]
                if item["activity"]["activityId"] == ACTIVITY)


def test_fe1_substitution_and_task_feedback(field_api):
    client, engine = field_api
    with transaction(engine, True) as tx:
        password_hash = tx.get(User, "demo-staff").password_hash
        for name in ("demo-w2", "demo-w3"):
            tx.add(User(id=name, role="STAFF", password_hash=password_hash, activities=[ACTIVITY], venues=[]))

    commander = login(client, "commander")
    original = login(client, "staff")
    busy = login(client, "w2")
    substitute = login(client, "w3")
    old_task = dispatch(client, commander, "demo-staff", 1)
    assert dispatch(client, commander, "demo-staff", 1) == old_task
    dispatch(client, commander, "demo-w2", 2)

    suggestion = call(client, "POST", ACT + "/substitutions", 201, commander,
                      {"taskId": old_task["taskId"], "expectedVersion": 1, "comment": "临时缺席"},
                      write_key("COMMANDER", "suggestSubstitute"))
    details = suggestion["details"]
    assert details["eligible"] == ["demo-w3"] and details["recommended"] == "demo-w3"
    assert {row["staffId"]: row["reason"] for row in details["excluded"]} == {
        "demo-staff": "缺席", "demo-w2": "已有同时段任务",
    }

    route = ACT + "/substitutions/decisions"
    body = {"entryId": suggestion["entryId"], "decision": "APPROVE", "staffId": "demo-w3"}
    review_key = write_key("COMMANDER", "reviewSubstitute")
    approved = call(client, "POST", route, 201, commander, body, review_key)
    assert call(client, "POST", route, 201, commander, body, review_key) == approved
    assert not call(client, "GET", "/me/tasks", 200, original)["items"]
    new_task, = call(client, "GET", "/me/tasks", 200, substitute)["items"]
    assert new_task["taskId"] == approved["details"]["taskId"]
    assert approved["details"]["previousTaskId"] == old_task["taskId"]
    assert new_task["planVersionId"] == V1
    old_id = old_task["taskId"]
    old_path = f"{ACT}/tasks/{old_id}/feedback"
    old_error = call(client, "POST", old_path, 409, original, {"status": "ARRIVED", "expectedVersion": 2},
                     write_key("STAFF", "submitTaskFeedback", old_id))
    assert old_error["code"] == "INVALID_TASK_TRANSITION"

    task_id = new_task["taskId"]
    path = f"{ACT}/tasks/{task_id}/feedback"
    accept = {"status": "ACCEPTED", "expectedVersion": 1}
    accept_key = write_key("STAFF", "submitTaskFeedback", task_id)
    assert call(client, "POST", path, 404, busy, accept, accept_key)["code"] == "NOT_FOUND"
    assert call(client, "POST", path, 200, substitute, accept, accept_key)["status"] == "ACCEPTED"
    arrive = {"status": "ARRIVED", "expectedVersion": 2}
    arrive_key = write_key("STAFF", "submitTaskFeedback", task_id, attempt=2)
    assert call(client, "POST", path, 200, substitute, arrive, arrive_key)["status"] == "ARRIVED"
    report = {"status": "EXCEPTION", "expectedVersion": 3, "note": "入口通道积水"}
    report_key = write_key("STAFF", "submitTaskFeedback", task_id, attempt=3)
    receipt = call(client, "POST", path, 200, substitute, report, report_key)
    assert receipt == call(client, "POST", path, 200, substitute, report, report_key)
    assert receipt["status"] == "ARRIVED"
    event, = call(client, "GET", ACT + "/incidents", 200, commander)["items"]
    assert event["incidentId"] == receipt["incidentId"] and event["taskId"] == task_id
    assert event["reportedBy"] == "demo-w3"
    completed = call(client, "POST", path, 200, substitute,
                     {"status": "COMPLETED", "expectedVersion": 4, "note": "引导完成"},
                     write_key("STAFF", "submitTaskFeedback", task_id, attempt=4))
    assert completed["status"] == "COMPLETED"
    tasks = call(client, "GET", ACT + "/tasks", 200, commander)["items"]
    old, = [row for row in tasks if row["taskId"] == old_id]
    assert old["status"] == "REASSIGNED" and not old["current"]
    replacement, = [row for row in tasks if row["taskId"] == task_id]
    assert replacement["staffId"] == "demo-w3"
    history = call(client, "GET", ACT + "/history", 200, commander)
    assert {row["taskId"] for row in history["tasks"]} >= {old_id, task_id}
    entries = [row for row in history["entries"] if row["targetId"] == task_id and row["kind"] in
               {"ACCEPTED", "ARRIVED", "EXCEPTION", "COMPLETED"}]
    assert sorted(row["kind"] for row in entries) == ["ACCEPTED", "ARRIVED", "COMPLETED", "EXCEPTION"]
    assert all(row["actorId"] == "demo-w3" and row["createdAt"] for row in entries)


def test_fe1_rule_failure_rejection_and_stale_candidate(field_api):
    client, engine = field_api
    with transaction(engine, True) as tx:
        tx.add(Venue(id="venue-c", name="小礼堂", capacity=820))

    commander = login(client, "commander")
    participant = login(client, "participant")
    event = call(client, "POST", ACT + "/incidents", 201, login(client, "venue-manager"), INCIDENT, REPORT)
    job = start_planning(client, commander, event["incidentId"], 1)
    assert job["status"] == "SUCCEEDED"
    rejected, stale = job["candidateIds"]
    with transaction(engine, True) as tx:
        tx.get(Venue, "venue-c").capacity = 100

    body = {"candidateId": rejected, "expectedPlanVersionId": V1, "decision": "APPROVE"}
    error = call(client, "POST", APPROVALS, 422, commander, body, write_key("COMMANDER", "submitApproval"))
    assert error["code"] == "RULE_VIOLATION"
    problem, = error["details"]["violations"]
    assert problem["ruleId"] == "CAPACITY_TOO_SMALL" and problem["ruleVersionId"] == "rules-v1"
    assert problem["field"] and problem["reason"]
    comment = "场地容量变更，驳回该候选"
    call(client, "POST", APPROVALS, 201, commander, dict(body, decision="REJECT", comment=comment),
         write_key("COMMANDER", "submitApproval", attempt=2))
    history = call(client, "GET", ACT + "/history", 200, commander)
    approval, = history["approvals"]
    assert approval["comment"] == comment and approval["actorId"] == "demo-commander"
    assert not history["tasks"] and not history["publications"] and not history["deliveries"]
    assert published_plan(client, participant)["planVersionId"] == V1
    assert not call(client, "GET", "/me/notifications", 200, participant)["items"]

    fresh = start_planning(client, commander, event["incidentId"], 2)
    approved, = fresh["candidateIds"]
    call(client, "POST", APPROVALS, 201, commander, dict(body, candidateId=approved),
         write_key("COMMANDER", "submitApproval", attempt=3))
    conflict = call(client, "POST", APPROVALS, 409, commander, dict(body, candidateId=stale),
                    write_key("COMMANDER", "submitApproval", attempt=4))
    assert conflict["code"] == "PLAN_VERSION_CONFLICT"
    assert published_plan(client, participant)["version"] == 2
    history = call(client, "GET", ACT + "/history", 200, commander)
    assert len(history["publications"]) == len(history["tasks"]) == 1


@pytest.mark.parametrize("decision", ["DELAY", "CANCEL"])
def test_fe1_no_solution_after_approved_move(field_api, decision):
    client, _ = field_api
    commander = login(client, "commander")
    staff = login(client, "staff")
    participant = login(client, "participant")
    event = call(client, "POST", ACT + "/incidents", 201, login(client, "venue-manager"), INCIDENT, REPORT)
    first = start_planning(client, commander, event["incidentId"], 1)
    candidate, = first["candidateIds"]
    call(client, "POST", APPROVALS, 201, commander,
         {"candidateId": candidate, "expectedPlanVersionId": V1, "decision": "APPROVE"},
         write_key("COMMANDER", "submitApproval"))
    active = published_plan(client, participant)
    assert active["version"] == 2 and active["venue"]["venueId"] == "venue-b"
    before = call(client, "GET", ACT + "/history", 200, commander)
    notifications = call(client, "GET", "/me/notifications", 200, participant)
    task, = call(client, "GET", "/me/tasks", 200, staff)["items"]
    task_id = task["taskId"]
    report = call(client, "POST", f"{ACT}/tasks/{task_id}/feedback", 200, staff,
                  {"status": "EXCEPTION", "expectedVersion": 1, "note": "备用场地入口漏水"},
                  write_key("STAFF", "submitTaskFeedback", task_id))
    job = start_planning(client, commander, report["incidentId"], 2)
    assert job["incidentId"] == report["incidentId"] and job["basePlanVersionId"] == active["planVersionId"]
    assert job["status"] == "NO_FEASIBLE_SOLUTION" and not job["candidateIds"]
    assert {row["venueId"]: row["reason"] for row in job["excludedVenues"]} == {
        "venue-main": "UNAVAILABLE", "venue-a": "OCCUPIED",
    }
    resolution = call(client, "POST", ACT + "/resolutions", 201, commander,
                      {"jobId": job["jobId"], "decision": decision, "comment": "待与场地负责人确认"},
                      write_key("COMMANDER", "recordResolution"))
    after = call(client, "GET", ACT + "/history", 200, commander)
    assert resolution in after["entries"] and resolution["details"]["decision"] == decision
    assert resolution["targetId"] == job["jobId"] and resolution["actorId"] == "demo-commander"
    assert after["publications"] == before["publications"] and after["deliveries"] == before["deliveries"]
    assert [row["taskId"] for row in after["tasks"]] == [task_id]
    assert published_plan(client, participant) == active
    assert call(client, "GET", "/me/notifications", 200, participant) == notifications
