"""User-reviewed rules for the main demo; never supplied by generated code."""
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

FOLLOWUP_NAME = 'neglected_lead_followup'


class FollowupContract(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    profile: Literal['lead_followup_v1'] = 'lead_followup_v1'
    default_days: int = Field(default=7, ge=1, le=365)
    default_due_in_days: int = Field(default=1, ge=1, le=30)

    def input_schema(self):
        return {'type': 'object', 'additionalProperties': False, 'properties': {
            'days': {'type': 'integer', 'title': 'Days since last contact', 'minimum': 1, 'maximum': 365, 'default': self.default_days},
            'due_in_days': {'type': 'integer', 'title': 'Follow-up due in days', 'minimum': 1, 'maximum': 30, 'default': self.default_due_in_days},
            'lead_id': {'type': 'string', 'title': 'Lead', 'default': ''},
        }}

    def instructions(self):
        return (f'Name: {FOLLOWUP_NAME}. Default days={self.default_days}; default due_in_days={self.default_due_in_days}. '
                'These reviewed acceptance settings override older defaults in the existing source or conversation. '
                'These are TWO DIFFERENT inputs: days is the minimum elapsed days since last_contact_date; '
                'due_in_days is added to date.today() for task due_date. Optional lead_id empty means all. '
                'Only new/contacted/qualified leads are eligible. Include the exact inactivity boundary. '
                'Skip missing/invalid dates and leads with any open task; done/cancelled tasks do not block. '
                'Create exactly one flat create_followup_task operation per eligible lead, title Follow up with NAME. '
                'Return display.summary and display.rows matching the selected leads. Limit to the first 50 eligible leads in snapshot order. '
                'Empty/unknown lead selection must not change any other lead. Never mutate the snapshot. '
                'Exact snapshot schema: context is a dict containing snapshot, with leads and tasks as SEPARATE lists. '
                'Each lead has id, name, stage, last_contact_date. Use lead["id"] and lead["stage"], NOT lead_id or state. '
                'Each task has lead_id and status. Match task.lead_id to lead.id; only status=="open" blocks. '
                'Exact return schema: {"display":{"summary":"Created N follow-ups","rows":[{"name":"Alex"}]},'
                '"operations":[{"op":"create_followup_task","title":"Follow up with Alex",'
                '"lead_id":"the lead id","due_date":"YYYY-MM-DD"}]}. '
                'Always include operations as a LIST, even empty. summary must be a STRING. '
                'Use context.get("snapshot", {}). Get dates using datetime.date.today(). '
                'Independent application-owned tests enforce these rules. Return JSON with source_code only; '
                'do not generate tests or schema. Source must define handle(input, context).')
