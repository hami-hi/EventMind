"""同一场地有两项活动，另有一项在备用场地。"""
from backend.planning.contracts import AgentContext, ImpactInput, ImpactOutput

TIME = dict(start_at="2026-01-10T11:00:00Z", end_at="2026-01-10T13:00:00Z")
PAYLOAD: ImpactInput = {
    "incident": dict(incident_id="inc-demo-01", venue_id="venue-main",
                     description="主会场停用", occurred_at="2026-01-10T10:30:00Z"),
    "snapshot": {
        "plan": dict(activity_id="act-demo-01", plan_version_id="plan-v1",
                     venue_id="venue-main", expected_attendees=800, **TIME),
        "resource_snapshot_id": "snapshot-demo-01",
        "rule_version_id": "rule-v1",
        "venues": [
            dict(venue_id="venue-main", name="主会场", capacity=900, available=False),
            dict(venue_id="venue-b", name="备用 B", capacity=1000, available=True),
        ],
        "reservations": [
            dict(activity_id="act-demo-02", venue_id="venue-main",
                 start_at=TIME["end_at"], end_at="2026-01-10T14:00:00Z"),
            dict(activity_id="act-demo-03", venue_id="venue-b", **TIME),
        ],
    },
}
MODEL: ImpactOutput = {
    "affected_activities": [
        dict(activity_id="act-demo-01", relation="DIRECT", reason="演出使用停用主会场"),
        dict(activity_id="act-demo-02", relation="FOLLOW_UP", reason="后续彩排需确认场地恢复"),
    ],
    "notification_targets": [
        dict(role="VENUE_MANAGER", count=1), dict(role="COMMANDER", count=1),
        dict(role="STAFF", count=4), dict(role="PARTICIPANT", count=800),
    ],
}
NORMAL: AgentContext = dict(job_id="job-demo-01", model_output=MODEL)
DEGRADED: AgentContext = dict(job_id="job-demo-01", model_output=None)
