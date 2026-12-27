"""Publish only sender availability, without exposing credentials or phone numbers."""
import json
import os
from pathlib import Path
import tempfile
import time
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def available(response, sender):
    if response.get("status") != "OK" or str(response.get("status_code")) != "100":
        raise ValueError("Sender check failed")
    # SMS.ru omits the array on a successful response with no approved names.
    names = response.get("senders", [])
    if not isinstance(names, list) or not all(isinstance(s, str) and s.strip() for s in names):
        raise ValueError("Unexpected sender list")
    return sender in names if sender else bool(names)


def publish(root, ready):
    data = {"smsAvailable": ready, "checkedAt": int(time.time() * 1000)}
    for edition in ("athlete", "coach"):
        destination = root / edition / "phone-methods.json"
        with tempfile.NamedTemporaryFile(mode="w", dir=destination.parent, delete=False) as f:
            json.dump(data, f)
        os.chmod(f.name, 0o644)
        os.replace(f.name, destination)


if __name__ == "__main__":
    body = urllib.parse.urlencode({"api_id": os.environ["SMSRU_API_ID"], "json": 1}).encode()
    client = urllib.request.build_opener(NoRedirect())
    with client.open("https://sms.ru/my/senders", data=body, timeout=8) as response:
        ready = available(json.load(response), os.getenv("SMSRU_SENDER", "").strip())
    publish(Path("/opt/svoy-temp/public/app-updates"), ready)
