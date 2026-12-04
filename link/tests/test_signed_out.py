"""A computer that is signed out must refuse every connection.
   python link/tests/test_signed_out.py [folder that holds drivewood_link]      (needs openssl)
Talks to the real TLS server code on this machine; the account server is replaced by a stand-in."""
import os
import pathlib
import socket
import sys
import tempfile
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "link" / "desktop"))
os.environ["DWLINK_HOME"] = tempfile.mkdtemp(prefix="dwlink-")
with socket.socket() as probe:
    probe.bind(("127.0.0.1", 0))
    os.environ["DWLINK_PORT"] = str(probe.getsockname()[1])

from drivewood_link import config, core as core_mod  # noqa: E402
from drivewood_link.net import client_connect, recv_header, send_msg  # noqa: E402

got = []


class UI(core_mod.ConsoleUI):
    def received_text(self, device_name, text):
        got.append(text)


def verify(token):
    """Stand-in for the account server: one valid token, everything else is refused."""
    if token == "good":
        return "me"
    raise core_mod.SupaError("invalid token")


core_mod.Supa.verify_token = staticmethod(verify)
pc = core_mod.LinkCore(UI())
pc.device = {"id": "pc", "name": "PC"}
pc.devices = [{"id": "phone", "name": "Phone", "kind": "phone"}]
pc.log = lambda *a, **k: None
threading.Thread(target=pc._serve, daemon=True).start()
while not pc.server:
    time.sleep(0.05)


def accepted(token):
    """Says hello the way another device does. True when this computer lets it in."""
    s = client_connect("127.0.0.1", config.TCP_PORT, pc.identity.fingerprint)
    try:
        send_msg(s, {"t": "hello", "device": "phone", "token": token, "v": config.PROTOCOL})
        return recv_header(s).get("t") == "ok"
    finally:
        s.close()


SIGNED_IN = {"refresh_token": "r", "access_token": "a", "expires_at": time.time() + 999, "user": {"id": "me"}}
bad = 0
for what, session, token, want in [
    ("signed in,  own device     ", SIGNED_IN, "good", True),
    ("signed in,  made-up sign-in", SIGNED_IN, "made-up", False),
    ("signed out, own device     ", None, "good", False),
    ("signed out, made-up sign-in", None, "made-up", False),
]:
    pc.supa.session = session
    pc.token_cache.clear()
    r = accepted(token)
    bad += r != want
    print("ok  " if r == want else "FAIL", what, "-> let in" if r else "-> refused")
sys.stdout.flush()
os._exit(1 if bad else 0)  # the engine threads never end
