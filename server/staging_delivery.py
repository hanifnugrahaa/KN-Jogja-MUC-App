"""Run one delivery cycle against the local staging database and test inboxes."""
import json
import os
import re
import subprocess
from pathlib import Path

from staging_google import STORE, client, protect


def main():
    config = subprocess.check_output([
        "docker", "exec", "supabase_kong_kn-muc-staging", "cat", "/home/kong/kong.yml"
    ], text=True)
    key = re.search(r"sb_secret_[A-Za-z0-9_-]+", config)
    if not key:
        raise RuntimeError("Local staging service key unavailable")
    credentials = client()
    delivery = {
        "url": "http://localhost:54381",
        "serviceKey": key.group(0),
        "clientId": credentials["client_id"],
        "clientSecret": credentials["client_secret"],
        "refreshToken": protect(STORE.read_text(), True),
        "appUrl": "http://localhost:5184",
        "staging": True,
        "testRecipient": "hanif14ard@gmail.com",
    }
    env = dict(os.environ, KN_STAGING_DELIVERY=json.dumps(delivery))
    subprocess.run([
        "node", "--input-type=module", "-e",
        "import { runManagementDelivery } from './server/management-delivery.ts';"
        "const result = await runManagementDelivery(JSON.parse(process.env.KN_STAGING_DELIVERY));"
        "console.log(JSON.stringify(result));"
    ], cwd=Path(__file__).resolve().parent.parent, env=env, check=True)


if __name__ == "__main__":
    main()
