"""Pin the immutable image, request exactly one Coolify deployment and verify public handoff."""
import json
import os
import re
import time
import urllib.error
import urllib.request


def api(path, method, payload=None):
    req = urllib.request.Request(os.environ["COOLIFY_BASE"] + "/api/v1/" + path, method=method,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Authorization": "Bearer " + os.environ["COOLIFY_TOKEN"], "Content-Type": "application/json",
                 "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=45) as reply:
        return json.load(reply)


def web_ready(revision):
    url = "https://xareable.com"
    with urllib.request.urlopen(url + "/api/health/ready?release=" + revision, timeout=12) as response:
        status = json.load(response)
    if status.get("status") != "ready" or status.get("revision") != revision or status.get("serving") != "web":
        return False
    with urllib.request.urlopen(url + "/__/auth/handler", timeout=12) as response:
        return response.status == 200 and b"handler.js" in response.read(65536)


def release():
    revision = os.environ["GITHUB_SHA"]
    app = os.environ["APP_UUID"]
    if not os.environ.get("COOLIFY_TOKEN") or not re.fullmatch("[a-f0-9]{40}",revision):
        raise RuntimeError("Missing release credentials or revision")
    api("applications/" + app + "/envs", "PATCH", {"key":"XAREABLE_IMAGE_TAG","value":revision,
        "is_preview":False,"is_runtime":True,"is_buildtime":True})
    print("Image pinned, requesting deployment", revision, flush=True)
    api("deploy?uuid=" + app,"POST")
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
