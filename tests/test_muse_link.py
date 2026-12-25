"""Mock the public SDK API; never connect to a real Muse during CI."""
import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import muse_link

DATA = {"node_id": "gadget-abcdef", "access_token": "fake", "refresh_token": "fake",
        "sdk_token": "fake", "message": "hello", "session_id": "session-1"}
VM = {"vm_id": "vm-one", "vm_auth_token": "fake", "is_default": True}


class FakeLink:
    def __init__(self, **kwargs):
        assert kwargs["device"].commands == {}
        self.send_chat = AsyncMock(return_value={"ok": True, "status": 200})

    async def run(self, stop):
        await stop.wait()
        return muse_link.Outcome.STOPPED

    async def wait_registered(self, **kwargs):
        pass


class MuseLinkTests(unittest.IsolatedAsyncioTestCase):
    async def test_send(self):
        fake = FakeLink(device=Mock(commands={}))
        with patch.object(muse_link, "LinkSession", return_value=fake), patch.object(muse_link.muse_api, "fetch_vms_with_status", return_value=([VM], 200)):
            self.assertEqual(await muse_link.send(DATA), {"status": "sent"})
        fake.send_chat.assert_awaited_once_with("hello", session_id="session-1")

    async def test_401_and_no_lease(self):
        for status, expected in [(401, "auth_rejected"), (200, "retry")]:
            with patch.object(muse_link.muse_api, "fetch_vms_with_status", return_value=([], status)):
                self.assertEqual(await muse_link.send(DATA), {"status": expected})

    async def test_explicit_retry_vs_ambiguous(self):
        for reply, expected in [(429, "retry"), (500, "unknown")]:
            fake = FakeLink(device=Mock(commands={}))
            fake.send_chat.return_value = {"ok": False, "status": reply}
            with patch.object(muse_link, "LinkSession", return_value=fake), patch.object(muse_link.muse_api, "fetch_vms_with_status", return_value=([VM], 200)):
                self.assertEqual(await muse_link.send(DATA), {"status": expected})

    async def test_timeout_is_ambiguous(self):
        fake = FakeLink(device=Mock(commands={}))
        fake.send_chat.side_effect = asyncio.TimeoutError()
        with patch.object(muse_link, "LinkSession", return_value=fake), patch.object(muse_link.muse_api, "fetch_vms_with_status", return_value=([VM], 200)):
            self.assertEqual(await muse_link.send(DATA), {"status": "unknown"})

    def test_refresh(self):
        with patch.object(muse_link.muse_api, "refresh_device_token", return_value=({"access_token":"new-a", "refresh_token":"new-r"}, 200)):
            self.assertEqual(muse_link.refresh(DATA), {"status":"ok", "tokens":{"access_token":"new-a", "refresh_token":"new-r"}})


if __name__ == "__main__":
    unittest.main()
