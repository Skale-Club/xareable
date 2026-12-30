"""Keep the last verified web revision serving while Coolify replaces its scheduler container."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request

PROJECT = "emitz765i1dvk4a89ofshjhz"
IMAGE = "ghcr.io/skale-club/xareable"
ROUTE = Path("/data/coolify/proxy/dynamic/xareable-web.yaml")
ROOT = Path("/root/xareable-move")
MARK = "io.skale.xareable.shadow"
BASELINE = "648d3cb7ebd43e7b70f266b4a1ac54198456e737"


def docker(*args, env=None):
    return subprocess.run(["docker", *args], check=True, capture_output=True, timeout=90, env=env).stdout.decode().strip()


def inspect(name):
    return json.loads(docker("inspect", name))[0]


def probe(base, revision, via_proxy=False):
    for endpoint in ["/api/health/ready", "/__/auth/handler"]:
        if via_proxy:
            response = subprocess.run(["curl", "-fsS", "--max-time", "10", "--resolve", "xareable.com:443:127.0.0.1",
                "https://xareable.com" + endpoint], capture_output=True, check=True).stdout
        else:
            request = urllib.request.Request(base + endpoint, headers={"Host": "xareable.com"})
            with urllib.request.urlopen(request, timeout=10) as r:
                response = r.read(65536)
        if endpoint.endswith("ready"):
            data = json.loads(response)
            if via_proxy and revision != BASELINE and data.get("serving") != "web":
                raise RuntimeError("Public route is not on the web replica")
            if data.get("status") != "ready" or data.get("revision", BASELINE) != revision:
                raise RuntimeError("Web revision is not ready")
        elif b"handler.js" not in response:
            raise RuntimeError("Google handler missing")


def config(name):
    if not re.fullmatch(r"xareable-web-[0-9a-f]{12}",name):
        raise ValueError("Invalid web name")
    hosts = ["xareable.com", "www.xareable.com", "xareable-stage.skale.club"]
    return {"http": {
        "routers": {"xareable-web": {"entryPoints": ["https"], "tls": {"certResolver": "letsencrypt"},
            "rule": " || ".join(f"Host(`{host}`)" for host in hosts), "priority": 150,
            "service": "xareable-web", "middlewares": ["xareable-compress"]}},
        "middlewares": {"xareable-compress": {"compress": {"excludedContentTypes": [
            "text/event-stream","image/jpeg","image/webp","image/png","video/mp4","application/zip"]}}},
        "services": {"xareable-web": {"loadBalancer": {"servers": [{"url": f"http://{name}:8888"}]}}}
    }}


def switch(data):
    pending = ROUTE.with_suffix(".tmp")
    pending.write_bytes(data)
    pending.chmod(0o644)
    pending.replace(ROUTE)


def web_copy(source, revision):
    name = "xareable-web-" + source["Id"][:12]
    try:
        clone = inspect(name)
    except subprocess.CalledProcessError:
        settings = dict(value.split("=",1) for value in source["Config"]["Env"])
        # Never put credentials on the command line. Do not inherit Docker's container-specific values.
        settings = {k:v for k,v in settings.items() if re.fullmatch("[A-Z][A-Z0-9_]*",k)
                    and k not in ("HOSTNAME","PATH","HOME","USER","SHELL","DOCKER_HOST","DOCKER_CONFIG")
                    and not k.startswith(("DOCKER_", "LD_", "PYTHON"))}
        settings["XAREABLE_DISABLE_JOBS"] = "true"
        if revision == BASELINE:
            settings.pop("STRIPE_SECRET_KEY", None)
            settings.pop("STRIPE_WEBHOOK_SECRET", None)
        args = [arg for key in settings for arg in ("--env", key)]
        docker("run","-d","--network","coolify","--restart","unless-stopped",
               "--name",name,"--label",MARK+"=true","--label","traefik.enable=false",
               *args,source["Image"],env={**os.environ,**settings})
        clone = inspect(name)
    if clone["Image"] != source["Image"] or clone["Config"]["Labels"].get(MARK) != "true":
        raise RuntimeError("Unexpected web container")
    if not clone["State"]["Running"]:
        docker("start",name)
    for attempt in range(12):
        try:
            addr = inspect(name)["NetworkSettings"]["Networks"]["coolify"]["IPAddress"]
            probe(f"http://{addr}:8888",revision)
            return name
        except Exception:
            if attempt == 11:
                raise
            time.sleep(2)


def promote():
    ids = docker("ps","-q","--filter","label=com.docker.compose.project="+PROJECT,
                 "--filter","label=com.docker.compose.service=app").splitlines()
    if len(ids) != 1:
        return
    source = inspect(ids[0])
    if not source["Name"].startswith("/app-"+PROJECT+"-"):
        raise RuntimeError("Unexpected service name")
    revision = dict(s.split("=",1) for s in source["Config"]["Env"]).get("SOURCE_COMMIT","")
    if not re.fullmatch("[a-f0-9]{40}",revision):
        raise RuntimeError("Missing source commit")
    if source["Config"]["Image"] != IMAGE+":"+revision and not (
        revision == BASELINE and source["Config"]["Image"] == IMAGE+":latest"):
        raise RuntimeError("Deploy must use the matching commit tag")
    expected = "xareable-web-" + source["Id"][:12]
    desired = json.dumps(config(expected),indent=2).encode()
    previous = ROUTE.read_bytes() if ROUTE.exists() else None
    if previous == desired and "--stage" not in sys.argv:
        try:
            clone = inspect(expected)
            if clone["State"].get("Health",{}).get("Status") == "healthy":
                return
        except subprocess.CalledProcessError:
            pass
    addr = source["NetworkSettings"]["Networks"]["coolify"]["IPAddress"]
    probe(f"http://{addr}:8888",revision)
    name = web_copy(source,revision)
    if "--stage" in sys.argv:
        print("Candidate verified", name)
        return
    if not inspect(source["Id"])["State"]["Running"]:
        return
    if previous and previous != desired:
        (ROOT / "xareable-previous.yaml").write_bytes(previous)
    switch(desired)
    try:
        for attempt in range(8):
            time.sleep(3)
            try:
                probe("",revision,True)
                break
            except Exception:
                if attempt == 7:
                    raise
    except Exception:
        if previous:
            switch(previous)
        else:
            ROUTE.unlink(missing_ok=True)
        raise
    print("Live web revision",revision,flush=True)
    # Keep one known-good predecessor. Allow long image streams to finish before retiring older replicas.
    old = set()
    if previous:
        old = set(re.findall(r"xareable-web-[a-f0-9]{12}",previous.decode()))
    for candidate in docker("ps","-a","--filter","label="+MARK+"=true","--format","{{.Names}}").splitlines():
        if candidate != name and candidate not in old and re.fullmatch("xareable-web-[0-9a-f]{12}",candidate):
            docker("stop","-t","45",candidate)
            docker("rm",candidate)


if __name__ == "__main__":
    os.umask(0o077)
    promote()
