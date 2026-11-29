import unittest
from unittest.mock import patch, MagicMock
from pydantic import ValidationError
from .routers.zeta import SavedProject
from .routers.assistant import Conversation, plan


class DemoContracts(unittest.TestCase):
    def test_followup_planner_only_asks_for_missing_settings(self):
        with patch('api.routers.assistant.deps.require_password_changed'), patch('api.routers.assistant.complete_json',return_value=('{"default_days":7,"default_due_in_days":null,"unsupported":null}',{},'test')):
            result=plan(Conversation(messages=[{'role':'user','content':'Follow up with leads after 7 days'}]),user=object())
        self.assertFalse(result.ready)
        self.assertEqual(len(result.questions),1)
        self.assertIn('due',result.questions[0])

    def test_followup_plan_uses_application_owned_checks(self):
        with patch('api.routers.assistant.deps.require_password_changed'), patch('api.routers.assistant.complete_json',return_value=('{"default_days":14,"default_due_in_days":3,"unsupported":null}',{},'test')):
            result=plan(Conversation(messages=[{'role':'user','content':'Revise neglected_lead_followup'}]),user=object())
        self.assertTrue(result.ready)
        self.assertEqual(result.acceptance.default_days,14)
        self.assertEqual(result.acceptance.default_due_in_days,3)
        self.assertIn('Inactivity and due-date inputs work independently',result.checks)

    def test_main_plan_repairs_missing_acceptance_settings(self):
        import json
        bad={'ready':True,'reply':'Ready','questions':[],'requirement':'Build neglected_lead_followup','checks':['Check due date']}
        good={**bad,'acceptance':{'profile':'lead_followup_v1','default_days':14,'default_due_in_days':3}}
        with patch('api.routers.assistant.deps.require_password_changed'), patch('api.routers.assistant.complete_json',side_effect=[(json.dumps(bad),{},'test'),(json.dumps(good),{},'test')]) as call:
            result=plan(Conversation(messages=[{'role':'user','content':'Follow up after 14 days, due in 3 days'}]),user=object())
        self.assertEqual(call.call_count,2)
        self.assertEqual(result.acceptance.default_days,14)

    def test_acceptance_settings_are_bounded_and_strict(self):
        from .followup_contract import FollowupContract
        for data in ({'default_days':0},{'default_due_in_days':31},{'default_days':'7'},{'skip_tests':True}):
            with self.subTest(data=data), self.assertRaises(ValidationError):
                FollowupContract.model_validate(data)

    def test_main_revision_requires_approved_settings(self):
        from .routers.runs import CreateRunRequest, create_run
        from fastapi import HTTPException
        payload=CreateRunRequest(prompt='Change defaults',base_tool='neglected_lead_followup',idempotency_key='unit-test-key')
        with patch('api.routers.runs.require_password_changed'), self.assertRaises(HTTPException) as error:
            create_run(payload,user=object(),conn=MagicMock())
        self.assertEqual(error.exception.status_code,422)

    def test_main_build_reuses_active_source_without_explicit_revision(self):
        from .routers.runs import CreateRunRequest, create_run
        from uuid import uuid4
        payload=CreateRunRequest(prompt='Build follow-up',acceptance={},idempotency_key='unit-test-key')
        conn=MagicMock(); user=MagicMock()
        source={'name':'neglected_lead_followup','source_code':'working source'}
        cur=conn.cursor.return_value.__enter__.return_value
        cur.fetchone.return_value=source
        with patch('api.routers.runs.require_password_changed'), patch('api.routers.runs.run_store.create_run',return_value=(uuid4(),True)) as create:
            create_run(payload,user=user,conn=conn)
        self.assertEqual(cur.execute.call_args.args[1],(user.workspace_id,'neglected_lead_followup'))
        self.assertEqual(create.call_args.kwargs['input_data']['base_bundle'],source)

    def test_failed_or_mismatched_qa_cannot_create_passing_version(self):
        from . import run_store
        from .followup_contract import FollowupContract
        from fastapi import HTTPException
        expected=FollowupContract().model_dump()
        lease={'run_id':'test','kind':'generate','input':{'acceptance':expected}}
        for qa in ({'passed':False}, {'passed':True,'acceptance':{**expected,'default_days':14},'independent_checks':['check']*9}):
            conn=MagicMock()
            with self.subTest(qa=qa), patch.object(run_store,'_lease_run',return_value=lease), self.assertRaises(HTTPException):
                run_store.submit_result(conn,'lease','worker',{'outcome':'awaiting_activation','qa':qa})
            conn.cursor.return_value.__enter__.return_value.execute.assert_not_called()

    def test_task_filter_parameters_follow_join_then_where(self):
        from .crm_store import list_tasks
        for status in (None, 'open'):
            conn=MagicMock();cur=conn.cursor.return_value.__enter__.return_value
            cur.fetchall.return_value=[];cur.fetchone.return_value={'total':0}
            list_tasks(conn,'workspace',25,0,status,'lead')
            expected=['lead','workspace']+([status] if status else [])
            self.assertEqual(cur.execute.call_args_list[0].args[1],(*expected,25,0))
            self.assertEqual(cur.execute.call_args_list[1].args[1],expected)

    def test_record_unknown_field_rejected(self):
        with self.assertRaises(ValidationError):
            SavedProject.model_validate({'app':None,'rows':[{'id':'x','values':{'unknown':'test'}}]})

    def test_duplicate_record_ids_rejected(self):
        with self.assertRaises(ValidationError):
            SavedProject.model_validate({'app':None,'rows':[{'id':'x','values':{}},{'id':'x','values':{}}]})

    def test_plan_requires_checks_before_build(self):
        from fastapi import HTTPException
        with patch('api.routers.assistant.deps.require_password_changed'), patch('api.routers.assistant.complete_json',return_value=('{"ready":true,"reply":"OK","requirement":"create tasks","checks":[]}',{},'test')):
            with self.assertRaises(HTTPException):
                plan(Conversation(messages=[{'role':'user','content':'Create tasks'}]),user=object())
