"""完整清单的现场业务验收，响应复用团队 OpenAPI 校验器。"""
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from backend.core.db import Activity, User, transaction
from backend.core.test_platform import ACT, call, login, plan
from backend.operations.test_flow import APPROVE, PATH, app, proposal

SETUP = dict(opensAt="2026-01-10T11:00:00Z", closesAt="2026-01-10T12:00:00Z")
TASK = dict(staffId="demo-staff", title="入口引导", expectedPlanVersionId="plan-v1")


def post(c, token, path, operation, body, status=201, suffix="V", aid=ACT):
    key = f"COMMANDER:{operation}:{aid.split('/')[-1]}:{APPROVE.split(':')[-1][:-1]}{suffix}"
    return call(c, "POST", aid + path, status, token, body, key)


def test_window_isolation_rotation_and_count(app):
    with TestClient(app) as c:
        other = "/activities/act-lecture"
        with transaction(app.state.engine, True) as tx:
            for name in ("demo-commander", "demo-participant"):
                tx.get(User, name).activities = ["act-demo-01", "act-lecture"]
        boss, guest = login(c, "commander"), login(c, "participant")
        post(c, boss, "/operations", "configureOperations", dict(SETUP, closesAt=SETUP["opensAt"]), 400)
        cfg = post(c, boss, "/operations", "configureOperations", SETUP, 200, aid=other)
        assert cfg == call(c, "GET", other + "/operations", 200, boss)
        assert cfg["qrToken"] in cfg["checkInPath"]
        call(c, "GET", other + "/operations", 403, guest)
        call(c, "GET", other + "/check-ins", 403, guest)
        assert not call(c, "GET", other + "/check-ins/me", 200, guest)["receipt"]
        data = dict(qrToken=cfg["qrToken"])
        call(c, "POST", ACT + "/check-ins", 422, guest, data)
        first = call(c, "POST", other + "/check-ins", 201, guest, data)
        new = post(c, boss, "/operations", "configureOperations", dict(SETUP, rotate=True), 200, "W", other)
        call(c, "POST", other + "/check-ins", 422, guest, data)
        again = call(c, "POST", other + "/check-ins", 200, guest, dict(qrToken=new["qrToken"]))
        assert first["checkInId"] == again["checkInId"]
        assert call(c, "GET", other + "/check-ins/me", 200, guest)["receipt"] == again
        assert call(c, "GET", other + "/check-ins", 200, boss)["count"] == 1
        assert call(c, "GET", ACT + "/check-ins", 200, boss)["count"] == 0
        app.state.clock = lambda: SETUP["closesAt"]
        call(c, "POST", other + "/check-ins", 422, guest, dict(qrToken=new["qrToken"]))


def test_dispatch_feedback_and_trace(app):
    with TestClient(app) as c:
        boss, staff = login(c, "commander"), login(c, "staff")
        post(c, boss, "/tasks", "dispatchTask", dict(TASK, staffId="demo-outsider"), 400)
        task = post(c, boss, "/tasks", "dispatchTask", TASK)
        assert task == post(c, boss, "/tasks", "dispatchTask", TASK)
        post(c, boss, "/tasks", "dispatchTask", dict(TASK, title="另一任务"), 409)
        assert len(call(c, "GET", "/me/notifications", 200, staff)["items"]) == 1
        key = task["taskId"]

        def feedback(status, version, note=None):
            body = dict(status=status, expectedVersion=version, note=note)
            return call(c, "POST", ACT + "/tasks/" + key + "/feedback", 200, staff, body,
                        f"STAFF:submitTaskFeedback:{key}:" + APPROVE.split(":")[-1][:-1] + str(version))

        feedback("ACCEPTED", 1)
        feedback("ARRIVED", 2)
        incident = feedback("EXCEPTION", 3, "入口积水")
        assert incident == feedback("EXCEPTION", 3, "入口积水")
        assert incident["status"] == "ARRIVED"
        row, = call(c, "GET", ACT + "/incidents", 200, boss)["items"]
        assert row["taskId"] == key and row["incidentId"] == incident["incidentId"]
        job = plan(c, boss, row["incidentId"])
        assert job["status"] == "SUCCEEDED"
        feedback("COMPLETED", 4, "完成引导")
        current, = call(c, "GET", ACT + "/tasks", 200, boss)["items"]
        assert current["status"] == "COMPLETED" and current["note"] == "完成引导"
        history = call(c, "GET", ACT + "/history", 200, boss)
        assert len(history["stages"]) == 4 and len(history["entries"]) == 5
        call(c, "GET", ACT + "/history", 403, staff)


def test_delivery_failure_retry_and_announcement(app):
    def offline(*args):
        raise TimeoutError

    with TestClient(app) as c:
        boss, body = proposal(c)
        guest = login(c, "participant")
        app.state.delivery_hook = offline
        call(c, "POST", PATH, 201, boss, body, APPROVE)
        assert not call(c, "GET", "/me/notifications", 200, guest)["items"]
        failed = c.get("/api/v1" + ACT + "/deliveries?status=FAILED",
                       headers={"Authorization": "Bearer " + boss}).json()["items"]
        assert len(failed) == 2
        app.state.delivery_hook = None
        key = next(r["notificationId"] for r in failed if r["recipientId"] == "demo-participant")
        for suffix in ("V", "V", "W"):
            sent = post(c, boss, "/deliveries/retry", "retryDelivery", dict(notificationId=key), 200, suffix)
            assert sent["status"] == "DELIVERED" and sent["attempts"] == 2
        assert len(call(c, "GET", "/me/notifications", 200, guest)["items"]) == 1
        draft = dict(message="请有序离场", publish=False)
        post(c, boss, "/announcements", "postAnnouncement", draft)
        assert not call(c, "GET", ACT + "/announcements", 200, guest)["items"]
        notice = post(c, boss, "/announcements", "postAnnouncement", dict(draft, publish=True), 201, "W")
        assert call(c, "GET", ACT + "/announcements", 200, guest)["items"] == [notice]
        call(c, "POST", ACT + "/announcements", 403, guest, draft)


def test_reassignment_concurrent_approval_and_old_task(app):
    with TestClient(app) as c:
        boss, body = proposal(c)
        old = post(c, boss, "/tasks", "dispatchTask", TASK)
        staff = login(c, "staff")
        with transaction(app.state.engine, True) as tx:
            tx.add(User(id="demo-other", role="STAFF", activities=["act-demo-01"], venues=[],
                        password_hash=tx.get(User, "demo-staff").password_hash))
        post(c, boss, "/operations", "configureOperations", dict(SETUP, staffId="demo-other"), 200)
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: call(c, "POST", PATH, 201, boss, body, APPROVE), range(2)))
        assert results[0] == results[1]
        other = login(c, "other")
        assert not call(c, "GET", "/me/tasks", 200, staff)["items"]
        task, = call(c, "GET", "/me/tasks", 200, other)["items"]
        assert task["planVersionId"] == results[0]["publishedPlanVersionId"]
        for user, status in [(staff, 409), (other, 404)]:
            key = "STAFF:submitTaskFeedback:" + old["taskId"] + ":" + APPROVE.split(":")[-1]
            call(c, "POST", ACT + "/tasks/" + old["taskId"] + "/feedback", status, user,
                 dict(status="ARRIVED", expectedVersion=1), key)
        history = call(c, "GET", ACT + "/history", 200, boss)
        assert len(history["publications"]) == len(history["approvals"]) == 1
        a, b = history["jobs"][0]["comparison"]
        assert not a["feasible"] and b["selected"] and b["spareCapacity"] == 200


def test_after_move_exception_no_solution_and_manual_review(app):
    from time import sleep

    with TestClient(app) as c:
        boss, body = proposal(c)
        approved = call(c, "POST", PATH, 201, boss, body, APPROVE)
        staff = login(c, "staff")
        task, = call(c, "GET", "/me/tasks", 200, staff)["items"]
        key = task["taskId"]
        reported = call(c, "POST", ACT + "/tasks/" + key + "/feedback", 200, staff,
                        dict(status="EXCEPTION", expectedVersion=1, note="备用场地漏水"),
                        "STAFF:submitTaskFeedback:" + key + ":" + APPROVE.split(":")[-1])
        job = post(c, boss, "/planning-jobs", "createPlanningJob",
                   dict(incidentId=reported["incidentId"]), 202, "X")
        assert job["basePlanVersionId"] == approved["publishedPlanVersionId"]
        for _ in range(150):
            result = call(c, "GET", ACT + "/planning-jobs/" + job["jobId"], 200, boss)
            if result["status"] not in ("QUEUED", "RUNNING"):
                break
            sleep(.02)
        assert result["status"] == "NO_FEASIBLE_SOLUTION"
        choice = dict(jobId=job["jobId"], decision="DELAY", comment="等待场地恢复")
        post(c, boss, "/resolutions", "recordResolution", choice)
        history = call(c, "GET", ACT + "/history", 200, boss)
        assert history["entries"][-1]["kind"] == "RESOLUTION"
        assert len(history["tasks"]) == len(history["publications"]) == 1


def test_rule_change_blocks_approval_and_keeps_rejection_reason(app):
    with TestClient(app) as c:
        boss, body = proposal(c)
        with transaction(app.state.engine, True) as tx:
            tx.get(Activity, "act-demo-01").rules = "rules-v2"
        call(c, "POST", PATH, 409, boss, body, APPROVE)
        call(c, "POST", PATH, 201, boss, dict(body, decision="REJECT", comment="规则更新"), APPROVE)
        history = call(c, "GET", ACT + "/history", 200, boss)
        assert history["approvals"][0]["comment"] == "规则更新"
        assert not history["publications"] and not history["deliveries"]
