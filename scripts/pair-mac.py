"""One-shot MuseKnock BLE transport and Render import. No local credential file."""
import argparse
import getpass
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

REV = "bd3e36081aa1ff5372550ea0bdf223e829e7b730"
FILES = {
    "pair-mac.py": "c819ae87dc418ba4d073d00ea5ca8dfa27b251a58404899c6a5a0124cebe18b4",
    "mgcommands.py": "1a55156b269d3291a242193387d7a1e243fe9b7b9a3dcf28b696190bbc28c9b6",
    "press_pairing.py": "6e20d1310186b6b45cc108dd1c3dcdb4daa05f3c404a4e5908b3e49c1e2d9bcd",
}
API = "https://simple-tg-chat-mcp-n1vh.onrender.com/api/muse/pair"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def use_app_confirmation(data):
    # Keep MuseKnock's encrypted GATT service and matches_bond check. Use the
    # SDK community-device controller, which also handles Wi-Fi discovery.
    changes = {
        # Publish only the SDK setup service. Render implements no device commands.
        "self.commands = GadgetCommands() if direct else None": "self.commands = None",
        "self.publishing = {service.UUID(), self.commands.service.UUID()}": "self.publishing = {service.UUID()}",
        "            manager.addService_(self.commands.service)": "",
        "self.last_notification = packet": """self.last_notification = packet
            if self.outbox.empty():
                emit(progress="notifications_sent")""",
        "self.controller.handle_message(raw)": """self.controller.handle_message(raw)
        if action == "get_device_info":
            emit(progress="identity_packets=" + str(self.outbox.qsize()))""",
        "PressPairingSession if direct else PairingSession": "PairingSession",
        "PressSetupController if direct else MacSetupController": "MacSetupController",
        '{"request_press": self.request_press} if direct else {}': "{}",
        'if self.direct and action not in ("get_device_info", "pairing_client_hello", "pairing_encrypted"):':
            'if self.direct and action not in ("get_device_info", "wifi_scan", "pairing_client_hello", "pairing_encrypted"):',
        "self.central = central": """if self.owner_id is None:
            emit(progress="approval")
            if confirm_phone(self.name).wait() != 0:
                self.stopped = "Mac approval cancelled."
                return
            self.owner_id = peer_id
        self.central = central""",
    }
    source = data.decode()
    for old, new in changes.items():
        if source.count(old) != 1:
            sys.exit("Unexpected MuseKnock adapter version.")
        source = source.replace(old, new)
    return source.encode()


def prepare(folder):
    for name, digest in FILES.items():
        url = f"https://raw.githubusercontent.com/Code-Hex/MuseKnock/{REV}/scripts/{name}"
        with urllib.request.urlopen(url, timeout=30) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            sys.exit("Unexpected MuseKnock source checksum.")
        if name == "pair-mac.py":
            data = use_app_confirmation(data)
            # Use a version with a macOS x86_64 wheel under Rosetta.
            data = data.replace(b"# dependencies = [", b'# dependencies = [\n#   "cryptography==46.0.5",')
        (folder / name).write_bytes(data)
    return folder / "pair-mac.py"


def pair(script, node, sdk, key, replace):
    config = dict(nodeId=node, sdkToken=sdk, direct=True)
    with subprocess.Popen(["uv", "run", "--script", str(script)], text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as radio:
        try:
            radio.stdin.write(json.dumps(config) + "\n")
            radio.stdin.flush()
            saved = False
            for line in radio.stdout:
                event = json.loads(line)
                if "directAdvertising" in event:
                    print("Select", event["directAdvertising"], "in Muse", flush=True)
                if "progress" in event:
                    print(event["progress"], flush=True)
                if event.get("refreshToken"):
                    if saved:
                        sys.exit("Unexpected second credential. Check Render.")
                    upload(node, event["refreshToken"], key, replace)
                    saved = True
                    radio.stdin.write("saved\n")
                    radio.stdin.close()
            code = radio.wait()
            if not saved:
                sys.exit("Pairing incomplete. No import attempted.")
            if code:
                sys.exit("Saved on Render. Check completion on iPhone before retrying.")
        finally:
            if radio.poll() is None:
                radio.terminate()


def upload(node, token, key, replace):
    body = dict(pairing=dict(node_id=node, refresh_token=token), replace=replace)
    request = urllib.request.Request(API, json.dumps(body).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + key})
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=120) as response:
            if response.status != 200:
                sys.exit("Unexpected import status. Check Render before pairing again.")
    except urllib.error.HTTPError as error:
        sys.exit(f"Import HTTP {error.code}. Check Render. No automatic retry.")
    except OSError:
        sys.exit("Import outcome unknown. Check Render before pairing again.")
    print("Render refreshed and saved the Gadget.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--replace", action="store_true", help="Replace an existing pairing")
    args = parser.parse_args()
    if sys.platform != "darwin":
        sys.exit("macOS required")
    with tempfile.TemporaryDirectory() as tmp:
        script = prepare(Path(tmp))
        if sys.stdin.isatty():
            sdk = getpass.getpass("Muse SDK token: ")
            key = getpass.getpass("Render MUSE_SETUP_KEY: ")
        else:
            sdk, key = json.load(sys.stdin)
        if not sdk or len(key) < 32:
            sys.exit("Missing SDK token or invalid setup key.")
        node = "homelink-" + secrets.token_hex(3)
        pair(script, node, sdk, key, args.replace)


if __name__ == "__main__":
    main()
