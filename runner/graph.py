"""LangGraph workflow: specify -> generate -> QA -> decide, with a capped
repair loop (1 initial generation + at most 2 repairs = 3 attempts).

Attempt and budget counters live in durable run state, not the prompt.
"""

import json
import re
from typing import Any, TypedDict

from langgraph.graph import END, StateGraph

from . import bundle as bundle_check
from . import config, docker_qa, provider
from api.followup_contract import FollowupContract, FOLLOWUP_NAME


class RunState(TypedDict, total=False):
    run_id: str
    prompt: str
    model_id: str | None
    api_key: str
    payer: str
    attempt: int
    provider_requests: int
    tokens_used: int
    requirement: str
    domain: str
    bundle: dict | None
    diagnostics: str
    qa_result: dict | None
    usage: list[dict]
    outcome: str
    error_code: str | None
    retry: bool
    base_bundle: dict | None
    acceptance: dict | None
    last_candidate: dict | None


SYSTEM_PROMPT = """You build small Python tools for a CRM demo.
Reply with ONE JSON object only (no markdown) matching this shape:
{
  "schema_version": 1,
  "name": "snake_case_tool_name",
  "description": "what it does",
  "source_code": "python source defining handle(input, context)",
  "entry_point": "handle",
  "input_schema": {"type": "object"},
  "output_schema": {"type": "object"},
  "ui_spec": {"components": [{"type": "heading", "text": "..."}]},
  "allowed_operations": ["create_followup_task"],
  "tests": [{"name": "...", "code": "def run(result, tool): ..."}]
}
Rules for source_code:
- Define handle(input, context). input is a dict; context has "snapshot"
  with keys leads/companies/tasks (lists of dicts with id,name,...).
- Return {"display": {...}, "operations": [...]}. operations may only use:
  create_followup_task {title, due_date, lead_id?},
  add_activity {lead_id, kind, body},
  update_lead_stage {lead_id, stage}.
- Every operation MUST have a flat 'op' discriminator, for example:
  {"op":"create_followup_task","title":"Follow up with Alex","due_date":"2026-11-21","lead_id":"uuid"}.
  Never nest operation fields under the operation name.
- Task status is exactly open, done, or cancelled. Only status == 'open' is an open task.
- Only stdlib imports. No network, files, or environment access.
- Dates are ISO strings. Do not crash on missing fields.
- Snapshot lead fields: id, name, stage, last_contact_date, value, currency; tasks have id,title,lead_id,status,due_date.
- context is a DICTIONARY. Read context.get('snapshot', {}).get('leads', []) and context.get('snapshot', {}).get('tasks', []). Never use context.snapshot. Exclude customer/lost leads from follow-up actions.
- Before creating tasks, check existing open tasks for that lead to prevent duplicates.
- input_schema must be JSON Schema with properties using string/number/integer/boolean and defaults. Use enum for choices.
- Use an optional lead_id STRING for targeting one lead, not an array input. Empty means all eligible leads.
- Output display must contain a summary string and optionally rows (list of objects). Pure read-only views may return no operations.
- Include at least two meaningful tests defining run(result, tool). Tests must call tool.handle with populated synthetic snapshots and assert requested business behavior, boundaries and duplicates.
- The harness supplies the tool parameter. NEVER import tools, tool, generated_tool, or any application module. Only import stdlib (e.g. from datetime import date, timedelta). Test example: def run(result, tool): followed by result = tool.handle({}, {'snapshot': {'leads': [], 'tasks': []}}) and assertions inside the function.
- Tests must compute relative dates from datetime.date.today(), never hard-code today's date. Pass records inside {'snapshot': {'leads': [...], 'tasks': [...]}}. Every assert must explain the expected and actual value in its message.
- ui_spec.components are heading/text/number/date/select/table/badge; form field keys must match input_schema properties.
- On revisions retain the exact tool name requested so a new version is created.
- Keep source and tests concise. Encode real newlines in JSON strings, not literal backslash-n Python text. Each test calls the real tool.handle; never replace or monkeypatch tool.handle.
"""


def _extract_json(text: str) -> dict | None:
    text = text.strip()
    # Strip markdown fences if the model adds them.
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.MULTILINE).strip()
    try:
        value = json.loads(text)
        return value if isinstance(value, dict) else None
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        try:
            value = json.loads(text[start : end + 1])
            return value if isinstance(value, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def _record_usage(state: RunState, completion) -> None:
    state.setdefault("usage", []).append(
        {
            "model_id": completion.usage.model_id,
            "payer": completion.usage.payer,
            "input_tokens": completion.usage.input_tokens,
            "output_tokens": completion.usage.output_tokens,
            "cost_usd": completion.usage.cost_usd,
            "cost_known": completion.usage.cost_known,
        }
    )
    state["tokens_used"] = state.get("tokens_used", 0) + (
        (completion.usage.input_tokens or 0) + (completion.usage.output_tokens or 0)
    )
    state["provider_requests"] = state.get("provider_requests", 0) + 1


def _budget_left(state: RunState) -> bool:
    return (
        state.get("provider_requests", 0) < config.MAX_PROVIDER_REQUESTS
        and state.get("tokens_used", 0) < config.MAX_RUN_TOKENS
    )


def node_specify(state: RunState) -> RunState:
    # The approved request is authoritative; model output must never rewrite it.
    state['requirement'] = state['prompt']
    state['domain'] = 'crm'
    if state.get('acceptance'):
        state['acceptance'] = FollowupContract.model_validate(state['acceptance']).model_dump()
    return state


def _fixture_bundle() -> dict:
    return {
        "schema_version": 1,
        "name": "stale_lead_followup",
        "description": "TEST FIXTURE: finds leads with no activity for 7+ days and proposes follow-up tasks",
        "entry_point": "handle",
        "source_code": '''
from datetime import date, datetime

def handle(tool_input, context):
    days = int(tool_input.get("days", 7))
    today = date.today()
    leads = (context.get("snapshot") or {}).get("leads", [])
    tasks = (context.get("snapshot") or {}).get("tasks", [])
    existing = {(t.get("lead_id"), t.get("title")) for t in tasks}
    operations = []
    rows = []
    for lead in leads:
        last = lead.get("last_contact_date")
        if not last:
            continue
        try:
            last_d = date.fromisoformat(str(last)[:10])
        except ValueError:
            continue
        if (today - last_d).days >= days:
            title = f"Follow up with {lead.get('name', 'lead')}"
            if (lead.get("id"), title) in existing:
                continue
            operations.append({
                "op": "create_followup_task",
                "op_key": f"followup-{lead.get('id')}",
                "title": title,
                "due_date": today.isoformat(),
                "lead_id": lead.get("id"),
            })
            rows.append({"lead": lead.get("name"), "days_since_contact": (today - last_d).days})
    return {
        "display": {"stale_leads": rows, "tasks_created": len(operations)},
        "operations": operations[:50],
    }
''',
        "input_schema": {"type": "object", "properties": {"days": {"type": "integer"}}},
        "output_schema": {"type": "object"},
        "ui_spec": {"components": [
            {"type": "heading", "text": "Stale leads needing follow-up"},
            {"type": "table", "columns": ["lead", "days_since_contact"]},
        ]},
        "allowed_operations": ["create_followup_task"],
        "tests": [{
            "name": "returns_display_and_operations",
            "code": "def run(result, tool):\n    assert isinstance(result, dict)\n    assert 'display' in result\n",
        }, {
            "name": "empty_snapshot_has_no_changes",
            "code": "def run(result, tool):\n    actual = tool.handle({}, {'snapshot': {'leads': [], 'tasks': []}})\n    assert actual['operations'] == [], 'Empty CRM must not create tasks'\n",
        }],
    }


def node_generate(state: RunState) -> RunState:
    state["attempt"] = state.get("attempt", 0) + 1
    if state["attempt"] > config.MAX_GENERATION_ATTEMPTS:
        state["outcome"] = "failed"
        state["error_code"] = "attempts_exhausted"
        return state
    if not _budget_left(state):
        state["outcome"] = "failed"
        state["error_code"] = "budget_exhausted"
        return state

    if config.RUNNER_FIXTURE:
        state["bundle"] = _fixture_bundle()
        return state

    contract = FollowupContract.model_validate(state['acceptance']) if state.get('acceptance') else None
    system = ("You implement Python CRM tools. Only stdlib; no files, network, environment, dynamic imports or eval. "
              + contract.instructions()) if contract else SYSTEM_PROMPT
    context = {
        'approved_request': state['requirement'],
        'approved_acceptance': state.get('acceptance'),
        'existing_feature': state.get('base_bundle'),
        'previous_candidate': state.get('last_candidate'),
        'failures_to_fix': state.get('diagnostics', ''),
        'repair_instruction': 'Fix only failing behavior in previous_candidate.source_code. Preserve all other working behavior and approved settings.',
    }
    messages = [{'role': 'system', 'content': system}, {'role': 'user', 'content': json.dumps(context)}]
    state['bundle'] = None
    try:
        completion = provider.complete(
            api_key=state["api_key"],
            payer=state["payer"],
            model_id=state.get("model_id"),
            messages=messages,
            max_tokens=config.MAX_OUTPUT_TOKENS,
            prefer_fallback=state['attempt'] > 1 and bool(config.OPENROUTER_API_KEY),
        )
    except provider.ProviderError as exc:
        state['diagnostics'] = f'Provider error: {exc.code}'
        if not exc.retryable:
            state['outcome'] = 'failed'
            state['error_code'] = exc.code
        return state
    _record_usage(state, completion)
    parsed = _extract_json(completion.text)
    if not parsed:
        state["bundle"] = None
        state["diagnostics"] = "model did not return valid JSON"
        return state
    if contract:
        parsed = {
            'schema_version': 1, 'name': FOLLOWUP_NAME,
            'description': 'Follow up with inactive leads', 'entry_point': 'handle',
            'source_code': parsed.get('source_code'), 'input_schema': contract.input_schema(),
            'output_schema': {'type': 'object'},
            'ui_spec': {'components': [{'type': 'heading', 'text': 'Lead follow-up'}]},
            'allowed_operations': ['create_followup_task'], 'tests': [],
        }
    state['bundle'] = parsed
    state['last_candidate'] = parsed
    return state


def node_qa(state: RunState) -> RunState:
    bundle = state.get("bundle")
    if not bundle:
        state["qa_result"] = {"passed": False, "failures": [state.get("diagnostics") or "no bundle to test"]}
        return state
    problems = bundle_check.validate_bundle(bundle, independent_checks=bool(state.get('acceptance')))
    if bundle.get('name') == FOLLOWUP_NAME and not state.get('acceptance'):
        problems.append('The main follow-up demo requires a user-approved acceptance profile')
    if state.get('base_bundle') and bundle.get('name') != state['base_bundle']['name']:
        problems.append('A revision must retain the existing tool name: ' + state['base_bundle']['name'])
    if problems:
        state["qa_result"] = {"passed": False, "failures": problems}
        return state
    probes = bundle.get("qa_inputs") or [
        {},
        {"days": 7},
    ]
    try:
        result = docker_qa.run_qa(bundle, probes, run_id=state.get("run_id"), acceptance=state.get("acceptance"))
    except docker_qa.QAError as exc:
        state["qa_result"] = {"passed": False, "failures": [str(exc)]}
        return state
    state["qa_result"] = result
    return state


def node_decide(state: RunState) -> RunState:
    if state.get("outcome") in {"failed", "needs_key"}:
        state["retry"] = False
        return state
    qa = state.get("qa_result") or {}
    if qa.get("passed"):
        state["outcome"] = "awaiting_activation"
        state["retry"] = False
        return state
    # Repair loop: bounded diagnostics back to generate.
    failures = qa.get("failures") or ["QA failed"]
    state["diagnostics"] = json.dumps(failures)[:4000]
    state["retry"] = (
        state.get("attempt", 0) < config.MAX_GENERATION_ATTEMPTS
        and _budget_left(state)
    )
    if not state["retry"]:
        state["outcome"] = "failed"
        state["error_code"] = "qa_failed"
    return state


def _decide_route(state: RunState) -> str:
    return "generate" if state.get("retry") else END


def build_graph():
    g = StateGraph(RunState)
    g.add_node("specify", node_specify)
    g.add_node("generate", node_generate)
    g.add_node("qa", node_qa)
    g.add_node("decide", node_decide)
    g.add_conditional_edges("specify", lambda s: END if s.get("outcome") else "generate")
    g.add_edge("generate", "qa")
    g.add_edge("qa", "decide")
    g.add_conditional_edges("decide", _decide_route, {"generate": "generate", END: END})
    g.set_entry_point("specify")
    return g.compile()


def run_workflow(initial: RunState, on_progress=None) -> RunState:
    state = dict(initial)
    for update in build_graph().stream(initial, config={"recursion_limit": 20}, stream_mode="updates"):
        for node, values in update.items():
            state.update(values)
            if on_progress:
                if node in {"specify", "generate"}:
                    on_progress("testing" if node == "generate" else "generating", {"attempt": state.get("attempt", 0), "message": "Code generated; checking contract and Docker tests." if node == "generate" else "Request prepared; generating Python."})
                elif node == "qa":
                    qa = state.get("qa_result") or {}
                    on_progress("qa_passed" if qa.get("passed") else "qa_failed", {"attempt": state.get("attempt", 0), "message": "Docker checks passed." if qa.get("passed") else "QA found an issue.", "failures": qa.get("failures", [])[:9], "independent_checks": qa.get("independent_checks", []), "acceptance": qa.get("acceptance")})
                elif node == "decide" and state.get("retry"):
                    on_progress("repairing", {"attempt": state.get("attempt", 0), "message": "Returning QA diagnostics to the generator for repair."})
    return state
