from copy import deepcopy
from typing import get_args, get_type_hints

import pytest

from backend.planning.agents.impact.fixtures import DEGRADED, MODEL, NORMAL, PAYLOAD
from backend.planning.agents.impact.run import run
from backend.planning.contracts import AffectedActivity, ImpactOutput, NotificationTarget


def test_model_cross_activity_and_no_aliasing():
    payload, ctx = deepcopy(PAYLOAD), deepcopy(NORMAL)
    result = run(payload, ctx)
    assert result == MODEL
    result["affected_activities"][0]["reason"] = "修改副本"
    result["notification_targets"][0]["count"] = 99
    assert ctx == NORMAL and payload == PAYLOAD


@pytest.mark.parametrize("ctx", [NORMAL, DEGRADED])
def test_output_contract(ctx):
    result = run(PAYLOAD, ctx)
    assert isinstance(result, dict) and result.keys() == ImpactOutput.__required_keys__
    assert isinstance(result["affected_activities"], list)
    assert isinstance(result["notification_targets"], list)
    for item in result["affected_activities"]:
        assert item.keys() == AffectedActivity.__required_keys__
        assert all(isinstance(value, str) and value.strip() for value in item.values())
    for item in result["notification_targets"]:
        assert item.keys() == NotificationTarget.__required_keys__
        assert item["role"] in get_args(get_type_hints(NotificationTarget)["role"])
        assert type(item["count"]) is int and item["count"] >= 0


def test_fallback_deduplicates_and_excludes_other_venues():
    payload = deepcopy(PAYLOAD)
    rows = payload["snapshot"]["reservations"]
    rows.append(rows[0].copy())
    result = run(payload, DEGRADED)
    assert [a["activity_id"] for a in result["affected_activities"]] == [
        "act-demo-01", "act-demo-02"]
    assert all(a["relation"] == "DIRECT" and "venue-main" in a["reason"]
               for a in result["affected_activities"])
    assert result["notification_targets"] == [
        dict(role="VENUE_MANAGER", count=1), dict(role="COMMANDER", count=1),
        dict(role="PARTICIPANT", count=800),
    ]


@pytest.mark.parametrize("value", [
    None, {}, "invalid", [], {"affected_activities": []},
    dict(MODEL, affected_activities=[None]), dict(MODEL, notification_targets={}),
    dict(MODEL, affected_activities=[dict(activity_id="act-demo-01")]),
    dict(MODEL, affected_activities=[dict(activity_id="unknown", relation="X", reason="Y")]),
    dict(MODEL, notification_targets=[dict(role="ADMIN", count=1)]),
    *[dict(MODEL, notification_targets=[dict(role="STAFF", count=n)])
      for n in [True, -1, 1.5, "2", None]],
])
def test_invalid_model_falls_back_as_a_whole(value):
    assert run(PAYLOAD, dict(NORMAL, model_output=value)) == run(PAYLOAD, DEGRADED)


def test_reservation_only_does_not_borrow_plan_attendance():
    payload = deepcopy(PAYLOAD)
    payload["incident"]["venue_id"] = "venue-b"
    result = run(payload, DEGRADED)
    assert [a["activity_id"] for a in result["affected_activities"]] == ["act-demo-03"]
    assert all(t["role"] != "PARTICIPANT" for t in result["notification_targets"])


def test_unrelated_or_incomplete_input():
    payload = deepcopy(PAYLOAD)
    payload["incident"]["venue_id"] = "unknown"
    empty = dict(affected_activities=[], notification_targets=[])
    assert run(payload, DEGRADED) == empty
    assert run({}, {}) == empty
    payload["snapshot"].update(plan=None, reservations=[None, {"activity_id": []}])
    assert run(payload, {}) == empty
