"""Local KN staging OAuth. No tokens are stored in the project or browser."""
import base64
import hashlib
import json
import os
import secrets
import subprocess
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import requests

OFFICE = "hanif.ardiyanta@kodingnext.com"
REDIRECT = "http://localhost:54387/callback"
SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events.owned",
          "https://www.googleapis.com/auth/gmail.send"]
STORE = Path(os.environ["LOCALAPPDATA"]) / "KN-MUC-Staging" / "calendar.dpapi"


def client():
    path = next((Path.home() / "Downloads").glob("client_secret_381657566484-6sq7*.json"))
    config = json.loads(path.read_text())["web"]
    if config["project_id"] != "muc-app-kn-jogja" or 'http://localhost:54381/auth/v1/callback' not in config['redirect_uris']:
        raise ValueError("Expected staging OAuth client")
    return {k: config[k] for k in ("client_id", "client_secret")}


def protect(value, decrypt=False):
    cmd = "$s=[Console]::ReadLine(); "
    cmd += ("[Net.NetworkCredential]::new('',(ConvertTo-SecureString $s)).Password"
            if decrypt else "ConvertFrom-SecureString (ConvertTo-SecureString $s -AsPlainText -Force)")
    return subprocess.check_output(["pwsh.exe", "-NoProfile", "-NonInteractive", "-Command", cmd],
                                   input=value+"\n", text=True, stderr=subprocess.DEVNULL).strip()


def token(client_config=None, **params):
    result = requests.post("https://oauth2.googleapis.com/token", data={**(client_config or client()), **params}, timeout=30)
    result.raise_for_status()
    return result.json()


def refresh():
    return token(grant_type="refresh_token", refresh_token=protect(STORE.read_text(), True))["access_token"]


def connect(client_config=None, redirect=REDIRECT, store=STORE, environment="staging"):
    client_config = client_config or client()
    callback = urlsplit(redirect)
    if callback.hostname != "localhost" or callback.path != "/callback" or not callback.port:
        raise ValueError("Expected a localhost OAuth callback")
    store.parent.mkdir(parents=True, exist_ok=True)
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    target = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(dict(
        client_id=client_config["client_id"], redirect_uri=redirect, response_type="code", state=state,
        scope=" ".join(SCOPES), login_hint=OFFICE, prompt="consent", access_type="offline",
        code_challenge=challenge, code_challenge_method="S256"))

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.headers.get("Host") != callback.netloc:
                return self.send_error(403)
            uri = urlsplit(self.path)
            if uri.path == "/connect":
                self.send_response(302)
                self.send_header("Location", target)
                self.end_headers()
                return
            args = parse_qs(uri.query)
            if uri.path != "/callback" or args.get("state") != [state] or "code" not in args:
                return self.send_error(400)
            try:
                auth = token(client_config, grant_type="authorization_code", redirect_uri=redirect,
                             code=args["code"][0], code_verifier=verifier)
                info = requests.get("https://openidconnect.googleapis.com/v1/userinfo",
                    headers={"Authorization": "Bearer "+auth["access_token"]}, timeout=30).json()
                if not info.get("email_verified") or info.get("email") != OFFICE or not set(SCOPES[2:]) <= set(auth["scope"].split()):
                    return self.send_error(403, "Use the coordinator account and allow both permissions")
                store.write_text(protect(auth["refresh_token"]))
            except Exception as exc:
                print(type(exc).__name__, flush=True)
                return self.send_error(502, "Reconnect Google")
            self.send_response(200)
            self.send_header("Content-Type","text/plain")
            self.end_headers()
            self.wfile.write(f"Google connected to Teach Lab {environment}. You can close this tab.".encode())
            self.server.done = True

    with HTTPServer(("127.0.0.1",callback.port), Handler) as server:
        server.timeout = 5
        deadline = time.monotonic() + 1200
        while not getattr(server, "done", False) and time.monotonic() < deadline:
            server.handle_request()


if __name__ == "__main__":
    connect()
