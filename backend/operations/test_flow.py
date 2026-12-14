"""BE-2 接口回归，沿用 BE-1 的 OpenAPI 响应校验。"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.core.db import Candidate, Reservation, StageRun, User, Venue, transaction
from backend.operations.models import Approval, CheckIn, Publication, Task
from backend.core.test_platform import ACT, INCIDENT, REPORT, call, login, plan
from backend.core.api import create_app

APPROVE = "COMMANDER:submitApproval:act-demo-01:01ARZ3NDEKTSV4RRFFQ69G5FAV"
PATH = ACT + "/approvals"


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("EVENTMIND_DEMO_PASSWORD", "test-only")
    return create_app(tmp_path / "flow.db", clock=lambda: "2026-01-10T11:30:00Z")


def proposal(client):
    commander = login(client, "commander")
    incident = call(client, "POST", ACT + "/incidents", 201, login(client, "venue-manager"),
                    INCIDENT, REPORT)
    job = plan(client, commander, incident["incidentId"])
    return commander, dict(candidateId=job["candidateIds"][0],
                           expectedPlanVersionId="plan-v1", decision="APPROVE")


def published(client, token):
    return call(client, "GET", "/activities", 200, token)["items"][0]["publishedPlan"]


def test_publish_feedback_and_restart(app):
    with TestClient(app) as client:
        user, body = proposal(client)
        guest, staff = login(client, "participant"), login(client, "staff")
        assert published(client, guest)["version"] == 1
        call(client, "POST", PATH, 403, guest, body, APPROVE)
        approved = call(client, "POST", PATH, 201, user, body, APPROVE)
        assert approved == call(client, "POST", PATH, 201, user, body, APPROVE)
        repeat = call(client, "POST", PATH, 409, user, body, APPROVE[:-1] + "W")
        assert repeat["code"] == "CANDIDATE_ALREADY_DECIDED"
        current = published(client, guest)
        assert current["version"] == 2 and current["venue"]["venueId"] == "venue-b"
        assert approved["publishedPlanVersionId"] == current["planVersionId"]
        notice, = call(client, "GET", "/me/notifications", 200, guest)["items"]
        assert notice["publicationId"] == approved["publicationId"]
        assert not call(client, "GET", "/me/notifications", 200, login(client, "outsider"))["items"]
        task, = call(client, "GET", "/me/tasks", 200, staff)["items"]
        assert task["status"] == "ASSIGNED" and task["version"] == 1
        path = ACT + "/tasks/" + task["taskId"] + "/feedback"
        key = "STAFF:submitTaskFeedback:" + task["taskId"] + ":" + APPROVE.split(":")[-1]
        data = dict(status="ARRIVED", expectedVersion=1)
        done = call(client, "POST", path, 200, staff, data, key)
        assert done["version"] == 2 and done["status"] == "ARRIVED"
        assert done == call(client, "POST", path, 200, staff, data, key)
        conflict = call(client, "POST", path, 409, staff, data, key[:-1] + "W")
        assert conflict["code"] == "TASK_VERSION_CONFLICT"
        invalid = call(client, "POST", path, 409, staff, dict(data, expectedVersion=2), key[:-1] + "X")
        assert invalid["code"] == "INVALID_TASK_TRANSITION"
        with transaction(app.state.engine) as tx:
            stage = tx.scalar(select(StageRun).where(StageRun.stage == "DYNAMIC_PLANNING"))
            assert stage.status == "OK"
    with TestClient(app) as client:
        assert published(client, guest) == current
        assert call(client, "GET", "/me/tasks", 200, staff)["items"] == [done]
        assert call(client, "GET", "/me/notifications", 200, guest)["items"] == [notice]


def test_recheck_and_reject(app):
    with TestClient(app) as client:
        user, body = proposal(client)
        with transaction(app.state.engine, True) as tx:
            tx.get(Venue, "venue-b").available = False
        error = call(client, "POST", PATH, 422, user, body, APPROVE)
        assert error["details"]["violations"][0]["ruleId"] == "UNAVAILABLE"
        body["decision"] = "REJECT"
        call(client, "POST", PATH, 400, user, body, APPROVE)
        body["comment"] = "场地不可用"
        assert "publicationId" not in call(client, "POST", PATH, 201, user, body, APPROVE)
        assert published(client, user)["version"] == 1
        assert not call(client, "GET", "/me/tasks", 200, login(client, "staff"))["items"]


def test_checkin(app):
    with TestClient(app) as client:
        guest = login(client, "participant")
        path = ACT + "/check-ins"
        data = {"qrToken": "demo-qr-act-demo-01"}
        call(client, "POST", path, 403, login(client, "staff"), data)
        first = call(client, "POST", path, 201, guest, data)
        assert not first["alreadyCheckedIn"]
        assert call(client, "POST", path, 422, guest, {"qrToken": "wrong"})["code"] == "INVALID_QR"
    with TestClient(app) as client:
        assert call(client, "POST", path, 200, guest, data) == dict(first, alreadyCheckedIn=True)
        app.state.clock = lambda: "2026-01-10T13:00:00Z"
        assert call(client, "POST", path, 422, guest, data)["code"] == "CHECK_IN_CLOSED"


def test_failed_assignment_rolls_back_and_allows_retry(app):
    with TestClient(app) as client:
        user, body = proposal(client)
        with transaction(app.state.engine, True) as tx:
            tx.get(User, "demo-staff").activities = []
        call(client, "POST", PATH, 503, user, body, APPROVE)
        assert published(client, user)["version"] == 1
        with transaction(app.state.engine, True) as tx:
            assert tx.get(Candidate, body["candidateId"]).status == "PENDING_REVIEW"
            assert tx.scalar(select(Reservation.venue_id).where(
                Reservation.activity_id == "act-demo-01")) == "venue-main"
            for table in (Task, Approval, Publication):
                assert tx.scalar(select(table)) is None
            tx.get(User, "demo-staff").activities = ["act-demo-01"]
        call(client, "POST", PATH, 201, user, body, APPROVE)


def test_model_failure_and_rescan_after_move(app):
    def offline(stage, data):
        raise TimeoutError()

    with TestClient(app) as client:
        app.state.worker.provider = offline
        guest = login(client, "participant")
        data = {"qrToken": "demo-qr-act-demo-01"}
        first = call(client, "POST", ACT + "/check-ins", 201, guest, data)
        user, body = proposal(client)
        stale = dict(body, expectedPlanVersionId="outdated")
        assert call(client, "POST", PATH, 409, user, stale, APPROVE)["code"] == "PLAN_VERSION_CONFLICT"
        call(client, "POST", PATH, 201, user, body, APPROVE)
        second = call(client, "POST", ACT + "/check-ins", 200, guest, data)
        assert second == dict(first, alreadyCheckedIn=True)
        with transaction(app.state.engine) as tx:
            assert len(tx.scalars(select(CheckIn)).all()) == 1
            stage = tx.scalar(select(StageRun).where(StageRun.stage == "DYNAMIC_PLANNING"))
            assert stage.status == "DEGRADED"
            assert stage.data["model_run"]["status"] == "TIMEOUT"
            assert stage.data["model_run"]["run_id"] == stage.id
