import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("pair_mac", Path(__file__).parents[1] / "scripts/pair-mac.py")
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


class ImportTests(unittest.TestCase):
    @patch.object(helper.urllib.request, "build_opener")
    def test_import(self, build):
        send = build.return_value.open
        send.return_value.__enter__.return_value.status = 200
        helper.upload("homelink-abcdef", "fake-refresh", "fake-key", False)
        request = send.call_args.args[0]
        self.assertEqual(request.full_url, "https://simple-tg-chat-mcp-n1vh.onrender.com/api/muse/pair")
        self.assertEqual(request.get_header("Authorization"), "Bearer fake-key")
        self.assertEqual(json.loads(request.data), {
            "pairing": {"node_id": "homelink-abcdef", "refresh_token": "fake-refresh"},
            "replace": False,
        })
        self.assertIsNone(build.call_args.args[0].redirect_request(None, None, 307, "", {}, ""))

    @patch.object(helper.urllib.request, "build_opener")
    def test_no_replay_or_secret_in_error(self, build):
        send = build.return_value.open
        for code in (401, 409, 422, 502):
            send.reset_mock()
            send.side_effect = HTTPError(helper.API, code, "secret", {}, None)
            with self.assertRaises(SystemExit) as error:
                helper.upload("homelink-abcdef", "secret", "secret", True)
            self.assertNotIn("secret", str(error.exception))
            self.assertTrue(json.loads(send.call_args.args[0].data)["replace"])
            send.assert_called_once()

    @patch.object(helper.subprocess, "Popen")
    @patch.object(helper, "upload")
    def test_ack_only_after_import(self, upload, popen):
        radio = popen.return_value.__enter__.return_value
        radio.wait.return_value = 0
        radio.stdout = ['{"refreshToken":"fake"}']
        actions = []
        radio.stdin.write.side_effect = lambda value: actions.append(value)
        upload.side_effect = lambda *args: actions.append("import")
        helper.pair("radio.py", "homelink-abcdef", "sdk", "key", False)
        self.assertEqual(actions[1:], ["import", "saved\n"])
        upload.assert_called_once_with("homelink-abcdef", "fake", "key", False)
        actions.clear()
        upload.side_effect = SystemExit("import failed")
        with self.assertRaises(SystemExit):
            helper.pair("radio.py", "homelink-abcdef", "sdk", "key", False)
        self.assertNotIn("saved\n", actions)
