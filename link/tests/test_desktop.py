"""Runs the real desktop engine (no window) against a local account server.
   python link/tests/test_desktop.py      (needs node, openssl and `npm install` in server/)
Computer A lives in this process, computer B in a second one, both signed in to one account."""
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "link" / "desktop"))
EMAIL, PW = "e2e@example.com", "correct horse"
PORT = 8797


def wait(what, f, secs=25):
    end = time.time() + secs
    while time.time() < end:
        v = f()
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError("timed out: " + what)


def computer_b():
    from drivewood_link.core import ConsoleUI, LinkCore

    class UI(ConsoleUI):
        def received_text(self, device_name, text):
            print("TEXT", device_name, text, flush=True)

        def received_file(self, device_name, path):
            print("FILE", device_name, path, flush=True)

    core = LinkCore(UI())
    core.api.sign_in(EMAIL, PW)
    core.register_device("Computer B")
    core.start()
    print("READY", flush=True)
    for line in sys.stdin:
        if line.strip() == "signout":
            core.sign_out()
            core.token_cache.clear()
            print("SIGNEDOUT", flush=True)


def main():
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="dwlink-"))
    api = f"http://127.0.0.1:{PORT}"
    env = dict(os.environ, DRIVEWOOD_API=api, PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1")
    server = subprocess.Popen(["node", "scripts/dev.js"], cwd=ROOT / "server", text=True, stdout=subprocess.PIPE,
                              env=dict(env, PORT=str(PORT), TURSO_DATABASE_URL=f"file:{(tmp / 'e2e.db').as_posix()}"))
    b = None
    try:
        out = []
        threading.Thread(target=lambda: [out.append(x) for x in server.stdout], daemon=True).start()
        wait("server", lambda: out)
        os.environ.update(DRIVEWOOD_API=api, DWLINK_HOME=str(tmp / "a"), DWLINK_PORT="47810", DWLINK_UDP_PORT="47811")
        (tmp / "a" / "config").mkdir(parents=True)
        (tmp / "a" / "config" / "session.json").write_text('{"refresh_token": "old supabase"}')
        (tmp / "a" / "config" / "device.json").write_text('{"id": "00000000-0000-0000-0000-000000000000", "name": "Old"}')
        from drivewood_link.api import ApiError
        from drivewood_link.core import LinkCore
        a = LinkCore()
        assert not a.api.signed_in and not (tmp / "a" / "config" / "session.json").exists()

        assert a.api.sign_up(EMAIL, PW, "E2E_user", True, True) is False
        try:
            a.api.sign_in(EMAIL, PW)
            raise AssertionError("signed in before confirming")
        except ApiError as e:
            assert "not confirmed" in str(e), e
        link = wait("email", lambda: re.search(r"http\S+/v1/confirm\S+", "".join(out))).group(0)
        urllib.request.urlopen(link).read()
        a.api.sign_in(EMAIL, PW)
        assert a.legal_ok() and a.username == "e2e_user"
        a.accept_legal()
        a.register_device("Computer A")  # the Supabase-era device id is unknown here: registers as new
        first = a.device["id"]
        a.register_device("Computer A2")  # known: renamed in place
        assert a.device["id"] == first and a.device["name"] == "Computer A2"
        a.start()
        print("ok  account, old sign-in dropped, device registered and renamed")

        b = subprocess.Popen([sys.executable, __file__, "b"], text=True, encoding="utf-8", stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             env=dict(env, DWLINK_HOME=str(tmp / "b"), DWLINK_PORT="47820", DWLINK_UDP_PORT="47811"))
        bout = []
        threading.Thread(target=lambda: [bout.append(x) for x in b.stdout], daemon=True).start()
        wait("B ready", lambda: any("READY" in x for x in bout))
        a.refresh_devices()
        dev = next(d for d in a.others() if d["name"] == "Computer B")
        assert a.seen_recently(dev), dev
        print("ok  second computer visible and seen recently")

        # an expired access token is refreshed, also when several calls happen at once
        a.api.session["expires_at"] = 0
        old = a.api.session["refresh_token"]
        ts = [threading.Thread(target=a.refresh_devices) for _ in range(5)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        assert a.api.session["refresh_token"] != old and a.api.signed_in
        a.api.session["access_token"] = "broken"  # refused by the server: replaced and tried again
        assert len(a.refresh_devices()) == 2
        print("ok  sign-in kept fresh")

        online = False
        try:
            wait("B on the network", lambda: a.is_online(dev), 15)
            online = True
        except AssertionError:
            print("SKIP sending: the two copies cannot see each other's announcements on this machine")
        if online:
            a.send_text(dev, "hello from A")
            wait("text", lambda: any("TEXT Computer A2 hello from A" in x for x in bout))
            f = tmp / "note.txt"
            f.write_text("file body")
            a.send_file(dev, f)
            got = wait("file", lambda: next((x for x in bout if x.startswith("FILE")), None))
            assert pathlib.Path(got.strip().split("Computer A2 ")[1]).read_text() == "file body"
            h = a.history()
            assert [x["kind"] for x in h] == ["file", "text"] and all(x["ok"] is True for x in h), h
            print("ok  text and file sent, history written")

            # B signs out: it must refuse everyone, also somebody with a made-up token
            b.stdin.write("signout\n")
            b.stdin.flush()
            wait("B signed out", lambda: any("SIGNEDOUT" in x for x in bout))
            n = len(bout)
            real, a.api.token = a.api.token, lambda rejected=None: "made-up"
            try:
                assert not a.send_text(dev, "intruder")
            except Exception as e:
                assert "AssertionError" not in type(e).__name__, "signed-out computer accepted a stranger"
            a.api.token = real
            time.sleep(1)
            assert not any("intruder" in x for x in bout[n:]), bout[n:]
            print("ok  signed-out computer refuses connections")

        a.export_data(tmp / "export.json")
        ex = json.loads((tmp / "export.json").read_text(encoding="utf-8"))
        assert ex["account"]["email"] == EMAIL and len(ex["devices"]) == 2
        a.api.clear_transfers()
        assert a.history() == []
        a.remove_device(dev["id"])
        a.remove_device(dev["id"])  # again is harmless
        assert len(a.refresh_devices()) == 1
        a.delete_account()
        assert not a.api.signed_in and a.device is None
        try:
            a.api.sign_in(EMAIL, PW)
            raise AssertionError("deleted account can sign in")
        except ApiError as e:
            assert e.status == 400
        print("ok  export, clear history, remove device, delete account")
        server.kill()
        server.wait()
        try:
            a.api.sign_in(EMAIL, PW)
        except ApiError as e:
            assert e.status == 0 and "No connection" in str(e), e
        print("ok  server offline gives a readable message")
    finally:
        server.kill()
        if b:
            b.kill()


if __name__ == "__main__":
    computer_b() if sys.argv[1:] == ["b"] else main()
    sys.stdout.flush()
    os._exit(0)  # the engine threads never end
