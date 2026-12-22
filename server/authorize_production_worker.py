"""One-time local authorization for the coordinator's production delivery worker."""
import json
import os
import sys
from pathlib import Path

from staging_google import connect, protect

REDIRECT = "http://localhost:54388/callback"
STORE = Path(os.environ["LOCALAPPDATA"]) / "KN-MUC-Production"

if __name__ == "__main__":
    credentials = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))["web"]
    if credentials["project_id"] != "muc-app-kn-jogja" or credentials.get("redirect_uris") != [REDIRECT]:
        raise ValueError("Expected the dedicated production delivery client")
    client = {key: credentials[key] for key in ("client_id", "client_secret")}
    STORE.mkdir(parents=True, exist_ok=True)
    (STORE / "client.dpapi").write_text(protect(json.dumps(client)))
    connect(client, REDIRECT, STORE / "calendar.dpapi", "production delivery")
