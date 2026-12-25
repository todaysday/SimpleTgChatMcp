#!/usr/bin/env python3
"""One-shot official Muse Gadget SDK adapter. No shell or file commands advertised."""
import asyncio
import json
import logging
import sys

from musegadget import muse_api, server_hosts
from musegadget.link_client import DeviceDescription, LinkSession, Outcome

logging.disable(logging.CRITICAL)


def refresh(data):
    tokens, status = muse_api.refresh_device_token(
        data["refresh_token"], data["node_id"], sdk_token=data["sdk_token"]
    )
    if tokens and tokens.get("refresh_token") and tokens.get("access_token"):
        return {"status": "ok", "tokens": {
            "refresh_token": tokens["refresh_token"], "access_token": tokens["access_token"]
        }}
    return {"status": "rejected" if status in (401, 403) else "retry"}


async def send(data):
    access = data["access_token"]
    vms, status = await asyncio.to_thread(muse_api.fetch_vms_with_status, access)
    if status == 401:
        return {"status": "auth_rejected"}
    vms = [vm for vm in vms if muse_api.vm_session_id(vm)]
    preferred = data.get("vm_id")
    if preferred:
        vm = next((v for v in vms if muse_api.vm_session_id(v) == preferred), None)
    else:
        vm = next((v for v in vms if v.get("is_default")), vms[0] if vms else None)
    if not vm:
        return {"status": "retry"}

    vm_id = muse_api.vm_session_id(vm)
    device = DeviceDescription(
        node_id=data["node_id"], display_name="Telegram bridge", version="1.1.0",
        model_id="telegram-bridge", model_name="Telegram bridge", commands={}
    )
    # Even if Muse requests an unadvertised command, do not execute it.
    session = LinkSession(
        noise_host=server_hosts.NOISE_HOST, vm_id=vm_id,
        vm_auth_token=vm["vm_auth_token"], device=device,
        run_command=lambda *_: {"error": "No device commands enabled"},
    )
    stop = asyncio.Event()
    task = asyncio.create_task(session.run(stop))
    attempted = False
    try:
        await session.wait_registered(timeout=30)
        attempted = True
        result = await session.send_chat(data["message"], session_id=data["session_id"])
        if result["ok"]:
            return {"status": "sent"}
        return {"status": "retry" if result["status"] == 429 else "unknown"}
    except Exception:
        if attempted:
            return {"status": "unknown"}
        if task.done() and not task.cancelled():
            try:
                outcome = task.result()
                if outcome == Outcome.UNREACHABLE:
                    await asyncio.to_thread(muse_api.wake_vm, access, vm_id)
                if outcome == Outcome.UNPAIRED:
                    return {"status": "rejected"}
            except Exception:
                pass
        return {"status": "retry"}
    finally:
        stop.set()
        try:
            await asyncio.wait_for(task, timeout=5)
        except (Exception, asyncio.CancelledError):
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def main():
    data = json.load(sys.stdin)
    action = data.get("action")
    if action == "refresh":
        result = refresh(data)
    elif action == "send":
        result = asyncio.run(send(data))
    else:
        raise ValueError("Unsupported action")
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Never print credential-bearing exception messages or payloads.
        print(json.dumps({"status": "unknown"}))
