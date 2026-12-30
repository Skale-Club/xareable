"""Pin the immutable image, request exactly one Coolify deployment and verify public handoff."""
import json
import os
import re
import subprocess
import time
import urllib.request


def request_deployment(app):
    # The repository credential needs only the deploy permission. Pass it over stdin.
    token = os.environ["COOLIFY_TOKEN"]
    if any(c in token for c in ("\r","\n")):
        raise RuntimeError("Invalid token")
    subprocess.run(["curl", "--silent", "--show-error", "--fail", "--max-time", "45",
                    "-X", "POST", "--header", "@-", "--output", "/dev/null",
                    os.environ["COOLIFY_BASE"]+"/api/v1/deploy?uuid="+app],
                   input=("Authorization: Bearer "+token+"\n").encode(), check=True)


def web_ready(revision):
    url = "https://xareable.com"
    with urllib.request.urlopen(urllib.request.Request(url + "/api/health/ready?release=" + revision, headers={"User-Agent":"Xareable-Release/1.0"}), timeout=12) as response:
        status = json.load(response)
    if status.get("status") != "ready" or status.get("revision") != revision or status.get("serving") != "web":
        return False
    with urllib.request.urlopen(urllib.request.Request(url + "/__/auth/handler", headers={"User-Agent":"Xareable-Release/1.0"}), timeout=12) as response:
        return response.status == 200 and b"handler.js" in response.read(65536)


def release():
    revision = os.environ["GITHUB_SHA"]
    app = os.environ["APP_UUID"]
    if not os.environ.get("COOLIFY_TOKEN") or not re.fullmatch("[a-f0-9]{40}",revision):
        raise RuntimeError("Missing release credentials or revision")
    print("Requesting deployment of commit tag",revision,flush=True)
    request_deployment(app)
    successes=0
    for _ in range(60):
        time.sleep(8)
        try:
            successes = successes+1 if web_ready(revision) else 0
        except (OSError,ValueError):
            successes=0
        if successes>=2:
            print("Release verified through public readiness and Google handler",revision)
            return
    raise RuntimeError("Deployment was not verified. Inspect the controller and last healthy web revision.")


if __name__ == "__main__":
    release()
