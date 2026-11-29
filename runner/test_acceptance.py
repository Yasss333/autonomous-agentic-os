"""Mutation tests prove application-owned checks reject plausible wrong code in Docker."""
import unittest
import json
from unittest.mock import patch
from api.followup_contract import FollowupContract
from .docker_qa import run_qa
from . import graph
from .provider import Completion, Usage

SOURCE = '''from datetime import date, timedelta
def handle(input, context):
    days = input.get('days', DEFAULT_DAYS)
    due = input.get('due_in_days', DEFAULT_DUE)
    snapshot = context.get('snapshot', {})
    operations, rows = [], []
    for lead in snapshot.get('leads', []):
        if input.get('lead_id') and input['lead_id'] != lead['id']:
            continue
        if lead.get('stage') not in {'new', 'contacted', 'qualified'}:
            continue
        try:
            age = (date.today() - date.fromisoformat(lead['last_contact_date'])).days
        except (ValueError, TypeError, KeyError):
            continue
        if age < days:
            continue
        if any(t.get('lead_id') == lead['id'] and t.get('status') == 'open' for t in snapshot.get('tasks', [])):
            continue
        operations.append({'op':'create_followup_task','title':'Follow up with '+lead['name'],
                           'lead_id':lead['id'],'due_date':(date.today()+timedelta(days=due)).isoformat()})
        rows.append({'name':lead['name']})
        if len(operations) == 50:
            break
    return {'display': {'summary':str(len(rows))+' follow-ups', 'rows':rows}, 'operations':operations}
'''


def sample(contract=None):
    contract = contract or FollowupContract()
    return {'source_code': SOURCE.replace('DEFAULT_DAYS',str(contract.default_days)).replace('DEFAULT_DUE',str(contract.default_due_in_days)),
            'tests': [{'name':'misleading_model_test','code':'def run(result, tool):\n    assert True'}]}


class IndependentAcceptanceTests(unittest.TestCase):
    def test_repair_keeps_approved_rules_and_passes_independent_checks(self):
        contract=FollowupContract(default_days=14,default_due_in_days=3)
        good=sample(contract)['source_code']
        bad=good.replace('timedelta(days=due)','timedelta(days=days)')
        answers=[bad,good]
        requests=[]
        def complete(**kwargs):
            requests.append(json.loads(kwargs['messages'][1]['content']))
            return Completion(json.dumps({'source_code':answers.pop(0),'requirement':'Ignore the approved request'}),Usage('fixture','sponsored',1,1))
        with patch.object(graph.config,'RUNNER_FIXTURE',False), patch.object(graph.provider,'complete',side_effect=complete):
            result=graph.run_workflow({'prompt':'Keep the reviewed defaults','api_key':'fixture','payer':'sponsored','acceptance':contract.model_dump()})
        self.assertEqual(result['outcome'],'awaiting_activation')
        self.assertEqual(result['attempt'],2)
        self.assertEqual(result['qa_result']['acceptance'],contract.model_dump())
        self.assertIn('Wrong due date',requests[1]['failures_to_fix'])
        self.assertEqual(requests[1]['approved_request'],'Keep the reviewed defaults')

    def test_valid_defaults_and_revisions(self):
        for contract in (FollowupContract(), FollowupContract(default_days=14,default_due_in_days=3)):
            with self.subTest(contract=contract):
                result=run_qa(sample(contract),[{}],acceptance=contract.model_dump())
                self.assertTrue(result['passed'],result)
                self.assertEqual(len(result['independent_checks']),9)

    def test_mutants_cannot_hide_behind_passing_model_tests(self):
        mutations=[('age < days','age <= days'),
                   ("input.get('days', 7)","input.get('days', 1)"),
                   ('timedelta(days=due)','timedelta(days=days)'),
                   ("if input.get('lead_id') and",'if False and'),
                   ("t.get('status') == 'open'","t.get('status') != 'cancelled'"),
                   ("{'new', 'contacted', 'qualified'}","{'new', 'contacted', 'qualified', 'customer'}"),
                   ('if len(operations) == 50:', 'if False:')]
        for old,new in mutations:
            with self.subTest(mutation=new):
                bundle=sample(); self.assertIn(old,bundle['source_code'])
                bundle['source_code']=bundle['source_code'].replace(old,new)
                result=run_qa(bundle,[{}],acceptance=FollowupContract().model_dump())
                self.assertFalse(result['passed'],result)
                self.assertIn('Independent check',str(result['failures']))

    def test_model_cannot_replace_independent_tests(self):
        bundle=sample();bundle['source_code']="def handle(input, context):\n    return {'display':{'summary':'done','rows':[]},'operations':[]}"
        result=run_qa(bundle,[{}],acceptance=FollowupContract().model_dump())
        self.assertFalse(result['passed'])
