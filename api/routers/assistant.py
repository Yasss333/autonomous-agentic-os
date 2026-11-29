"""Clarify a bounded CRM feature before requesting code generation."""
import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from .. import deps
from ..llm import complete_json
from ..followup_contract import FollowupContract, FOLLOWUP_NAME

router = APIRouter(prefix='/assistant', tags=['assistant'], dependencies=[Depends(deps.check_origin)])


class Message(BaseModel):
    role: Literal['user', 'assistant']
    content: str = Field(min_length=1, max_length=4000)


class Conversation(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=12)


class Plan(BaseModel):
    acceptance: FollowupContract | None = None
    ready: bool
    reply: str = Field(min_length=1, max_length=2000)
    questions: list[str] = Field(default_factory=list, max_length=3)
    requirement: str = Field(default='', max_length=3200)
    checks: list[str] = Field(default_factory=list, max_length=10)


class FollowupSettings(BaseModel):
    default_days: int | None = Field(default=None, ge=1, le=365)
    default_due_in_days: int | None = Field(default=None, ge=1, le=30)
    unsupported: str | None = None


def followup_plan(payload):
    instructions = '''Extract settings for the main CRM follow-up demo from this conversation.
Return ONLY JSON {"default_days":integer or null,"default_due_in_days":integer or null,"unsupported":string or null}.
days means inactivity since last_contact_date; due_in_days means days from today until the task is due.
Tomorrow means due_in_days=1; two weeks means 14 days. Preserve earlier supplied settings unless changed.
If no value was supplied for a setting, use null and the app will ask. Do not invent missing values.
The fixed supported behavior: new/contacted/qualified leads only, skip missing/invalid dates and any open task,
done/cancelled tasks do not block, title Follow up with NAME, one lead or all, at most 50 changes.
Duplicate means an existing open task for the same lead ID, NOT duplicate names/emails; never ask about merging.
unsupported is null for normal follow-up requests or changes to either default.
Set unsupported to a short explanation only for explicitly requested conflicting behavior (email delivery,
different eligibility stages, changing task title, scheduling, deleting or merging leads).'''
    raw, _, _ = complete_json([{'role':'system','content':instructions}]+[m.model_dump() for m in payload.messages], max_tokens=500, timeout=30)
    settings = FollowupSettings.model_validate_json(raw)
    if settings.unsupported:
        return Plan(ready=False,reply=settings.unsupported,questions=['Would you like the supported follow-up workflow, or a separate general feature?'])
    questions=[]
    if settings.default_days is None:
        questions.append('After how many days without contact should a lead need follow-up?')
    if settings.default_due_in_days is None:
        questions.append('How many days from today should the follow-up task be due?')
    if questions:
        return Plan(ready=False,reply='I can build that follow-up workflow. I need these settings first.',questions=questions)
    contract=FollowupContract(default_days=settings.default_days,default_due_in_days=settings.default_due_in_days)
    return Plan(ready=True,acceptance=contract,reply='Review these settings, then approve the build.',
                requirement=f'Build {FOLLOWUP_NAME}: follow up with new, contacted or qualified leads inactive for at least {contract.default_days} days; tasks due in {contract.default_due_in_days} days. Allow one lead or all. Skip missing or invalid dates and leads with open tasks. Limit each run to 50 tasks.',
                checks=['Exact inactivity boundary and eligible stages','Missing, invalid and future contact dates are skipped',
                        'Selected leads only; unknown selection does nothing','Open tasks prevent duplicates; completed tasks do not',
                        'Inactivity and due-date inputs work independently','Empty workspace is safe; bulk actions stop at 50'])


@router.post('/plan', response_model=Plan)
def plan(payload: Conversation, user=Depends(deps.current_user)):
    deps.require_password_changed(user)
    user_text = ' '.join(m.content.lower() for m in payload.messages if m.role == 'user')
    if FOLLOWUP_NAME in user_text or ('follow' in user_text and 'lead' in user_text):
        try:
            return followup_plan(payload)
        except (RuntimeError, ValueError):
            raise HTTPException(503, 'Zeta could not read the follow-up settings. Your request is preserved; please retry.') from None
    system = '''You are Zeta, helping a nontechnical person build a feature in a real CRM demo.
Supported: read/filter/score existing leads, companies and tasks; create follow-up tasks,
add activity notes, update lead stages (new/contacted/qualified/customer/lost).
Generated features have a form and a result view; Python runs only in Docker. No email delivery,
external integrations, scheduled jobs, new database fields, or arbitrary new domains in this CRM.
Ask at most 3 short, specific questions if the requested behavior is ambiguous: who is eligible,
what changes, threshold and duplicate behavior. Do not ask again for information already supplied.
If detailed enough, summarize the exact behavior and propose concrete acceptance checks.
Do not claim to have built anything. Unsupported requests must be explained, ready=false.
Return JSON {ready:boolean,reply:string,questions:[string],requirement:string,checks:[string]}.
Requirement must include agreed rules, input defaults and safety/duplicate behavior. It is used by a code generator.
When revising a named tool, require retaining its snake_case name for version history.
For the main neglected_lead_followup feature, include acceptance={profile:"lead_followup_v1",default_days:7,default_due_in_days:1},
using the user's agreed defaults, including for revisions. days is inactivity; due_in_days is time from today until due.
This independently tested profile supports new/contacted/qualified stages, skips missing/invalid dates and open tasks,
allows selection of one lead or all, creates Follow up with NAME tasks, and caps each execution at 50.
Explain these fixed rules in the requirement and ask clarification if a user wants conflicting behavior.
For other features acceptance=null; never claim independent business tests for those.
Put questions only in questions, not repeated inside reply.'''
    try:
        system += '\nUse this exact JSON schema: ' + json.dumps(Plan.model_json_schema())
        system += '\nNever contradict user rules. Questions imply ready=false. If details are supplied, questions=[] and ready=true. Do not invent new required inputs.'
        messages = [{'role': 'system', 'content': system}] + [m.model_dump() for m in payload.messages]
        for attempt in range(2):
            raw, _, _ = complete_json(messages, max_tokens=2400, timeout=30)
            try:
                result = Plan.model_validate_json(raw)
                if result.questions:
                    result.ready = False
                if result.ready and (not result.requirement.strip() or not result.checks):
                    raise ValueError('Incomplete plan')
                if result.ready and (FOLLOWUP_NAME in result.requirement or 'lead_followup_v1' in result.requirement) and result.acceptance is None:
                    raise ValueError('Main follow-up plan must include a top-level acceptance object with profile, default_days and default_due_in_days; prose is not enough')
                return result
            except ValueError as exc:
                if attempt:
                    raise
                messages += [{'role':'assistant','content':raw}, {'role':'user','content':f'Correct the JSON plan without changing the agreed request. Validation error: {str(exc)[:500]}'}]

    except (RuntimeError, ValueError):
        raise HTTPException(503, 'Zeta could not prepare a valid plan. Your request is preserved; please retry.') from None
