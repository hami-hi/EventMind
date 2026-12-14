import json
from pathlib import Path

import pytest

from backend.planning.agents.plan.run import run
from backend.planning.model.runner import invoke


@pytest.fixture
def payload():
    return json.loads(Path(__file__).with_name("fixture.json").read_text(encoding="utf8"))


def test_default_and_model(payload):
    expected = run(payload, {"job_id": "j", "model_output": None})
    assert expected["proposal"]["to_venue_id"] == "venue-b"
    assert "占用" in expected["rationale"]
    result, record = invoke("DYNAMIC_PLANNING", payload, "j", "r")
    assert record["status"] == "OK" and record["run_id"] == "r"
    assert run(payload, {"job_id": "j", "model_output": result})["proposal"] == expected["proposal"]


@pytest.mark.parametrize("failure,status", [
    (TimeoutError(), "TIMEOUT"), (RuntimeError(), "PROVIDER_ERROR"),
    ({"rationale": 123}, "INVALID_OUTPUT"),
    ({"proposal": {"to_venue_id": "venue-a"}, "rationale": "错误地点"}, "RULES_MISMATCH"),
])
def test_fallback(payload, failure, status):
    def provider(stage, data):
        if isinstance(failure, Exception):
            raise failure
        return failure

    output, record = invoke("DYNAMIC_PLANNING", payload, "j", "r", provider)
    assert record["status"] == status and output is None
    value = run(payload, {"job_id": "j", "model_output": output})
    assert value["proposal"]["to_venue_id"] == "venue-b"
    assert value["proposal"]["start_at"] == payload["snapshot"]["plan"]["start_at"]
