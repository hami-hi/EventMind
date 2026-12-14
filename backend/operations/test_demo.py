"""课堂验收：python -m pytest backend/operations/test_demo.py -q -s"""
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.core.api import create_app
from backend.core.db import transaction
from backend.core.test_platform import ACT, call, login
from backend.operations.demo import event_time
from backend.operations.models import CheckIn
from backend.operations.test_flow import APPROVE, PATH, proposal, published


def test_demo_swagger():
    from backend.operations.demo import create_demo

    schema = create_demo(None).openapi()
    assert schema["components"]["securitySchemes"]["bearerAuth"]["scheme"] == "bearer"
    assert schema["security"] == [{"bearerAuth": []}]
    assert schema["paths"]["/auth/login"]["post"]["security"] == []
    for name in ("incidents", "planning-jobs", "approvals"):
        route = schema["paths"]["/activities/{activityId}/" + name]["post"]
        assert any(p["name"] == "Idempotency-Key" and p["in"] == "header"
                   and p["required"] and p["example"] for p in route["parameters"])


def test_try_plan(tmp_path, capsys):
    import sqlite3
    from contextlib import closing
    from backend.operations.try_plan import try_plan

    path = tmp_path / "try-plan.db"
    app = create_app(path, clock=event_time, demo_password="course-demo")
    with TestClient(app) as client, closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        try_plan(client, db)
        assert "stub stub OK" in capsys.readouterr().out
        assert db.execute("SELECT COUNT(*) FROM approvals").fetchone()[0] == 0


def test_course_demo(tmp_path):
    app = create_app(tmp_path / "demo.db", clock=event_time, demo_password="test-only")
    with TestClient(app) as client:
        commander, body = proposal(client)
        guest = login(client, "participant")
        staff = login(client, "staff")
        candidate = call(client, "GET", ACT + "/candidates/" + body["candidateId"], 200, commander)
        assert candidate["toVenueId"] == "venue-b" and candidate["reason"]
        assert published(client, guest)["version"] == 1
        print("1. 生成候选，审批前仍为 V1。", candidate["reason"])

        approval = call(client, "POST", PATH, 201, commander, body, APPROVE)
        plan = published(client, guest)
        assert plan["version"] == 2 and plan["venue"]["venueId"] == "venue-b"
        assert plan["planVersionId"] == approval["publishedPlanVersionId"]
        notice, = call(client, "GET", "/me/notifications", 200, guest)["items"]
        assert notice["publicationId"] == approval["publicationId"]
        print("2. 批准并发布 V2，参与者收到通知。", notice["message"])

        task, = call(client, "GET", "/me/tasks", 200, staff)["items"]
        assert task["planVersionId"] == plan["planVersionId"] and task["status"] == "ASSIGNED"
        key = f"STAFF:submitTaskFeedback:{task['taskId']}:01ARZ3NDEKTSV4RRFFQ69G5FAV"
        done = call(client, "POST", ACT + "/tasks/" + task["taskId"] + "/feedback", 200,
                    staff, dict(status="ARRIVED", expectedVersion=task["version"]), key)
        assert done["status"] == "ARRIVED" and done["version"] == 2
        print("3. 工作人员反馈到岗。ASSIGNED -> ARRIVED")

        qr = dict(qrToken="demo-qr-act-demo-01")
        first = call(client, "POST", ACT + "/check-ins", 201, guest, qr)
        second = call(client, "POST", ACT + "/check-ins", 200, guest, qr)
        assert not first["alreadyCheckedIn"] and second == dict(first, alreadyCheckedIn=True)
        print("4. 首签 201，重扫 200，回执一致。", first["checkInId"])

    with TestClient(app) as client:
        assert published(client, guest) == plan
        assert call(client, "GET", "/me/tasks", 200, staff)["items"] == [done]
        with transaction(app.state.engine) as tx:
            assert tx.scalars(select(CheckIn.id)).all() == [first["checkInId"]]
        print("5. 重启后仍为 V2，任务已到岗，签到记录只有 1 条。")
