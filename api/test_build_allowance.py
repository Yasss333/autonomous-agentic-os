import unittest
from unittest.mock import MagicMock, patch
from uuid import uuid4
from fastapi import HTTPException
from api import config, run_store

class BuildAllowanceTests(unittest.TestCase):
    def setUp(self):
        self.conn=MagicMock()
        self.cur=self.conn.cursor.return_value.__enter__.return_value
        self.args=dict(workspace_id=uuid4(),user_id=uuid4(),kind='generate',credential_mode='sponsored',prompt='Build demo')

    def test_repeated_builds_bypass_used_allowance(self):
        self.cur.fetchone.side_effect=[{'id':uuid4()},{'seq':1},{'id':uuid4()},{'seq':1}]
        with patch.object(config,'UNLIMITED_DEMO_BUILDS',True), patch.object(run_store,'runner_online',return_value=True):
            first=run_store.create_run(self.conn,**self.args)
            second=run_store.create_run(self.conn,**self.args)
        self.assertNotEqual(first[0],second[0])
        self.assertTrue(first[1] and second[1])
        self.assertFalse(any('demo_allowances' in call.args[0] for call in self.cur.execute.call_args_list))

    def test_limited_mode_still_rejects_used_allowance(self):
        self.cur.fetchone.return_value={'sponsored_used_at':'used'}
        with patch.multiple(config,UNLIMITED_DEMO_BUILDS=False,LOCAL_DEMO=False), patch.object(run_store,'runner_online',return_value=True):
            with self.assertRaises(HTTPException) as caught: run_store.create_run(self.conn,**self.args)
        self.assertEqual(caught.exception.status_code,402)

    def test_unlimited_mode_still_requires_worker(self):
        with patch.object(config,'UNLIMITED_DEMO_BUILDS',True), patch.object(run_store,'runner_online',return_value=False):
            with self.assertRaises(HTTPException) as caught: run_store.create_run(self.conn,**self.args)
        self.assertEqual(caught.exception.status_code,503)
