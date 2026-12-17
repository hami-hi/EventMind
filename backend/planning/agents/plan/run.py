from backend.planning.contracts import AgentContext, PlanInput, PlanOutput, Proposal


def compare_venues(snapshot, exclusions, ranked):
    """解释编排器保存的筛选结果，不重新选址或生成可批准的候选。"""
    plan = snapshot["plan"]
    excluded = {item["venue_id"]: item["message"] for item in exclusions}
    by_venue = {item["to_venue_id"]: (i, item) for i, item in enumerate(ranked, 1)}
    approved = next((item for item in ranked if item["status"] == "APPROVED"), None)
    options = []
    for venue in snapshot["venues"]:
        key = venue["venue_id"]
        if key == plan["venue_id"]:
            continue
        remaining = venue["capacity"] - plan["expected_attendees"]
        rank, candidate = by_venue.get(key, (None, {}))
        reason = excluded.get(key) or candidate.get("reason", "未生成候选")
        options.append(dict(venue_id=key, name=venue["name"], selected=(candidate == approved if approved else rank == 1),
                            rank=rank, candidate_id=candidate.get("candidate_id"), status=candidate.get("status"),
                            feasible=key not in excluded, spare_capacity=remaining, reason=reason))
    return options


def proposal_for(payload: PlanInput) -> Proposal:
    plan = payload["snapshot"]["plan"]
    return dict(to_venue_id=payload["selected_venue_id"], start_at=plan["start_at"],
                end_at=plan["end_at"])


def run(payload: PlanInput, ctx: AgentContext) -> PlanOutput:
    """选址和时段由规则确定，模型只能解释方案。"""
    proposal = proposal_for(payload)
    names = {v["venue_id"]: v["name"] for v in payload["snapshot"]["venues"]}
    reasons = [f"{names[item['venue_id']]}：{item['message']}" for item in payload["exclusions"]]
    reasons.append(f"建议换至{names[proposal['to_venue_id']]}，容量充足，原时段可用。")
    rationale = "；".join(reasons)[:500]
    model = ctx["model_output"]
    if model and model.get("proposal", proposal) == proposal:
        text = model.get("rationale")
        if isinstance(text, str) and text.strip() and len(text) <= 500:
            rationale = text.strip()
    return dict(proposal=proposal, rationale=rationale, assumptions=["活动时间及预计人数保持不变"])
