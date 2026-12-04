"""Client for the Drivewood account server (server/ in the repo), standard library only."""
import http.client
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import config

SESSION = "account.json"


class ApiError(Exception):
    status = 0  # HTTP status, 0 when the server could not be reached


def _request(method, path, body=None, token=None, timeout=15):
    if not config.API_URL:
        raise ApiError("This version of DriveWood Link has no account server set")
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(config.API_URL + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read())["message"]
        except (ValueError, KeyError, TypeError, OSError):
            msg = f"The account server answered with an error ({e.code})"
        err = ApiError(msg)
        err.status = e.code
        raise err from None
    except (OSError, http.client.HTTPException) as e:  # URLError and timeouts are OSErrors
        raise ApiError(f"No connection to the account server ({getattr(e, 'reason', e)})") from None
    except ValueError:
        raise ApiError("The account server sent an answer that could not be read") from None


def _id(device_id):
    return urllib.parse.quote(str(device_id), safe="")


class Api:
    """Holds the signed-in session and refreshes it when needed."""

    def __init__(self):
        config.forget("session.json")  # sign-in from versions that used Supabase
        self.session = config.load(SESSION)
        self.lock = threading.Lock()

    # --- account -------------------------------------------------------
    @property
    def user_id(self):
        return (self.session or {}).get("user", {}).get("id")

    @property
    def signed_in(self):
        return bool(self.session and self.session.get("refresh_token"))

    def _store(self, s):
        s["expires_at"] = int(time.time()) + int(s.get("expires_in", 3600)) - 60
        self.session = s
        config.save(SESSION, s)

    def _clear(self):
        self.session = None
        config.forget(SESSION)

    def sign_up(self, email, password, username, age_confirmed, accepted_legal):
        """Creates the account. Returns False: the email must be confirmed before signing in."""
        _request("POST", "/v1/signup", {
            "email": email, "password": password, "username": username.lower(),
            "age_confirmed": bool(age_confirmed), "accepted_legal": bool(accepted_legal),
            "terms_version": config.TERMS_VERSION, "privacy_version": config.PRIVACY_VERSION})
        return False

    def sign_in(self, email, password):
        self._store(_request("POST", "/v1/login", {"email": email, "password": password}))

    def sign_out(self):
        if self.session:
            try:
                self._call("POST", "/v1/logout")
            except ApiError:
                pass
        self._clear()

    def token(self, rejected=None):
        """A valid access token. `rejected` is one the server just refused, so it is replaced."""
        with self.lock:
            if not self.session:
                raise ApiError("Not signed in")
            if time.time() >= self.session.get("expires_at", 0) or self.session["access_token"] == rejected:
                try:
                    self._store(_request("POST", "/v1/refresh", {"refresh_token": self.session["refresh_token"]}))
                except ApiError as e:
                    if e.status == 401:  # signed out on the server: ask to sign in again
                        self._clear()
                    raise
            return self.session["access_token"]

    def _call(self, method, path, body=None):
        t = self.token()
        try:
            return _request(method, path, body, t)
        except ApiError as e:
            if e.status != 401:
                raise
        return _request(method, path, body, self.token(rejected=t))

    # --- data ------------------------------------------------------------
    def profile(self):
        """The profile, or None when the account has none."""
        try:
            return self._call("GET", "/v1/profile")
        except ApiError as e:
            if e.status == 404:
                return None
            raise

    def accept_legal(self):
        self._call("POST", "/v1/accept-legal", {"terms": config.TERMS_VERSION, "privacy": config.PRIVACY_VERSION})

    def devices(self):
        return self._call("GET", "/v1/devices") or []

    def add_device(self, row):
        return self._call("POST", "/v1/devices", row)

    def update_device(self, device_id, row):
        """The changed device, or None when it is no longer in the account."""
        try:
            return self._call("PATCH", f"/v1/devices/{_id(device_id)}", row)
        except ApiError as e:
            if e.status == 404:
                return None
            raise

    def remove_device(self, device_id):
        try:
            self._call("DELETE", f"/v1/devices/{_id(device_id)}")
        except ApiError as e:
            if e.status != 404:  # already removed is fine
                raise

    def transfers(self):
        return self._call("GET", "/v1/transfers?limit=200") or []

    def add_transfer(self, row):
        self._call("POST", "/v1/transfers", row)

    def clear_transfers(self):
        self._call("DELETE", "/v1/transfers")

    def export(self):
        return self._call("GET", "/v1/export")

    def delete_account(self):
        self._call("DELETE", "/v1/account")
        self._clear()

    @staticmethod
    def verify_token(token):
        """Ask the account server who owns an access token (used to check devices that connect to us)."""
        return _request("GET", "/v1/me", token=token)["id"]
