import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

import alerts

NOW = 1_800_000_000
EVENT = {"key": "blocked", "count": 10, "minute": NOW // 60}


class AlertsTest(unittest.TestCase):
    def setUp(self):
        output = patch("builtins.print")
        output.start()
        self.addCleanup(output.stop)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "alerts.sqlite"
        self.deliver = Mock(return_value=(True, 0))

    def run_tick(self, events, offset=0, test=False):
        with closing(sqlite3.connect(self.path)) as db:
            alerts.tick(db, events, NOW + offset, self.deliver, test)

    def test_duplicates_and_restart(self):
        self.run_tick([EVENT, EVENT])
        self.run_tick([EVENT], 30)
        self.deliver.assert_called_once()
        self.assertNotIn("Тест", self.deliver.call_args.args[0])
        self.run_tick([dict(EVENT, minute=NOW // 60 + 30)], 1800)
        self.assertEqual(self.deliver.call_count, 2)

    def test_no_client_content_or_stale_events(self):
        self.run_tick([None, {}, dict(EVENT, key="invalid"), dict(EVENT, count=True),
                       dict(EVENT, minute=NOW // 60 - 1440), dict(EVENT, minute=NOW // 60 + 1)])
        self.deliver.assert_not_called()
        self.run_tick([dict(EVENT, key=key, private="sensitive") for key in alerts.LABELS], test=True)
        text = self.deliver.call_args.args[0]
        self.assertIn("Тест", text)
        self.assertNotIn("sensitive", text)
        for label in alerts.LABELS.values():
            self.assertIn(label, text)

    def test_retry_after_is_global_and_survives_metrics_rotation(self):
        self.deliver.side_effect = [(False, 180), (False, 0), (True, 0)]
        self.run_tick([EVENT])
        self.run_tick([dict(EVENT, key="failed")], 179)
        self.deliver.assert_called_once()
        self.run_tick([], 180)
        self.run_tick([], 239)
        self.assertEqual(self.deliver.call_count, 2)
        self.run_tick([], 240)
        self.run_tick([EVENT], 300)
        self.assertEqual(self.deliver.call_count, 3)
        text = self.deliver.call_args.args[0]
        for kind in ("blocked", "failed"):
            self.assertIn(alerts.LABELS[kind], text)

    def test_backlog_is_batched_and_expires(self):
        events = [dict(EVENT, minute=NOW // 60 - 30 * i) for i in range(13)]
        for offset in (0, 15, 30):
            self.run_tick(events, offset)
        self.assertEqual(self.deliver.call_count, 2)
        self.run_tick([], 7 * 86400)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM events").fetchone()[0], 0)

    @patch("alerts.HTTPSConnection")
    def test_private_ack_required_and_no_redirects(self, connect):
        config = {"chat_id": 123, "token": "1:fixture"}
        conn = connect.return_value
        response = conn.getresponse.return_value
        receipt = {"message_id": 7, "chat": {"type": "private", "id": 123}}
        for status, body, expected in (
                (200, {"ok": True, "result": receipt}, (True, 0)),
                (302, {"ok": True, "result": receipt}, (False, 0)),
                (200, {"ok": False}, (False, 0)),
                (200, {"ok": True, "result": dict(receipt, chat={"id": 456, "type": "private"})}, (False, 0)),
                (429, {"parameters": {"retry_after": 87}}, (False, 87)),
                (503, {}, (False, 0))):
            response.status = status
            response.read.return_value = json.dumps(body).encode()
            self.assertEqual(alerts.send(config, "test"), expected)
        self.assertEqual(conn.request.call_count, 6)
        self.assertEqual(conn.request.call_args.args[:2], ("POST", "/bot1:fixture/sendMessage"))
        self.assertEqual(connect.call_args.args, ("api.telegram.org",))
        conn.request.side_effect = TimeoutError()
        self.assertEqual(alerts.send(config, "test"), (False, 0))
        with self.assertRaises(ValueError):
            alerts.send(dict(config, chat_id=-1), "test")
