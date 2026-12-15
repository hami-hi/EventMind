"""Project reported venue outages into evidence for the console."""

from backend.planning.contracts import AgentContext, EventInput, EventOutput


def run(payload: EventInput, _ctx: AgentContext) -> EventOutput:
    incident, plan = payload["incident"], payload["plan"]
    current_venue_affected = incident["venue_id"] == plan["venue_id"]
    return {
        "severity": "HIGH" if current_venue_affected else "UNKNOWN",
        "risk_tags": ["场地停用", "当前会场受影响"] if current_venue_affected else [],
        "facts": {
            # The shared input carries a venue ID and activity headcount, but no display name or sessions.
            "venue_name": incident["venue_id"],
            "affected_sessions": [],
            "crowd_estimate": plan["expected_attendees"] if current_venue_affected else 0,
        },
        "confidence": 1.0 if current_venue_affected else 0.0,
    }
