"""Restore an encrypted R2 backup in RAM on the production host, with no network or app worker."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import time
import uuid

import boto3
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path("/root/xareable-move")
DATABASE = "pcl4cgnwvdljs4xc9zn7vb6l"


def run(*args, data=None):
    return subprocess.run(args, input=data, check=True, capture_output=True, timeout=300).stdout


def query(container, database, sql):
    return run("docker", "exec", "-i", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
               "-U", "postgres", "-d", database, data=sql.encode()).decode().strip()


def record(kind, start):
    duration = int(time.monotonic() - start)
    if query(DATABASE, "xar_live", "select to_regclass('public.recovery_checks') is not null") == "t":
        query(DATABASE, "xar_live", f"""
          insert into public.recovery_checks(kind,succeeded_at,duration_seconds) values ('{kind}',now(),{duration})
          on conflict(kind) do update set succeeded_at=excluded.succeeded_at,duration_seconds=excluded.duration_seconds""")
    print(f"Verified {kind} in {duration}s", flush=True)


def retrieve(day):
    env = json.loads((ROOT / "old.json").read_bytes())
    key = (ROOT / "backup.key").read_bytes()
    if len(key) != 64:
        raise RuntimeError("Backup key unavailable")
    client = boto3.client("s3", region_name="auto",
        endpoint_url="https://" + env["R2_ACCOUNT_ID"] + ".r2.cloudflarestorage.com",
        aws_access_key_id=env["R2_ACCESS_KEY_ID"], aws_secret_access_key=env["R2_SECRET_ACCESS_KEY"])
    encrypted = client.get_object(Bucket=env["R2_BUCKET"], Key=f"_backups/xareable/{day}.enc",
        SSECustomerAlgorithm="AES256", SSECustomerKey=key[:32])["Body"].read()
    return AESGCM(key[32:]).decrypt(encrypted[:12], encrypted[12:], None)


def restore(dump):
    name = "xar-restore-" + uuid.uuid4().hex
    image = run("docker","inspect","--format","{{.Image}}",DATABASE).decode().strip()
    run("docker","run","--name",name,"-d","--network","none","--memory=768m","--tmpfs",
        "/var/lib/postgresql/data:rw,size=512m","-e","POSTGRES_HOST_AUTH_METHOD=trust",image)
    try:
        for _ in range(60):
            try:
                run("docker","exec",name,"pg_isready","-h","127.0.0.1","-U","postgres")
                break
            except subprocess.CalledProcessError:
                time.sleep(1)
        query(name, "postgres", """create role anon; create role authenticated; create role service_role bypassrls;
          create role authenticator; create role xar_accounts; create database rehearsal;""")
        run("docker","exec","-i",name,"pg_restore","-U","postgres","--exit-on-error","-d","rehearsal",data=dump)
        result = query(name, "rehearsal", """select count(*)>0 from auth.users;
          select count(*)>0 from public.profiles;
          select count(*)>0 from public.workspace_posts;
          select count(*)>0 from supabase_migrations.schema_migrations;
          select not exists (select 1 from pg_index where not indisvalid);""")
        if result.splitlines() != ["t"]*5:
            raise RuntimeError("Restore invariants failed")
    finally:
        run("docker","rm","-fv",name)


if __name__ == "__main__":
    os.umask(0o077)
    args = argparse.ArgumentParser()
    args.add_argument("--before-release",action="store_true")
    args.add_argument("--verify-restore",action="store_true")
    args.add_argument("--restore-only",action="store_true")
    options = args.parse_args()
    start = time.monotonic()
    day = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    if options.before_release:
        # Reuse the existing uploader without overwriting the scheduled backup for this date.
        import sys
        # Use the normal daily path only if that backup has not been taken yet.
        from botocore.exceptions import ClientError
        try:
            payload = retrieve(day)
        except ClientError as err:
            if err.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
            run("/usr/bin/python3",str(ROOT / "backup.py"),"daily")
            payload = retrieve(day)
        restore(payload)
        print("Pre-release recovery verified")
        sys.exit(0)
    if not options.restore_only:
        run("/usr/bin/python3",str(ROOT / "backup.py"),"daily")
        record("backup",start)
    if options.restore_only or options.verify_restore or datetime.date.fromisoformat(day).weekday() == 6:
        start = time.monotonic()
        restore(retrieve(day))
        record("restore",start)
