from backend.planning.contracts import AgentContext, PlanInput, PlanOutput, Proposal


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
