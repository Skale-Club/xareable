#!/usr/bin/env bash
# Ephemeral, disconnected network. No production URL, credential, dump or published port.
set -euo pipefail
cd "$(dirname "$0")/.."
db_image=postgres:17-alpine
rest_image=${REHEARSAL_REST_IMAGE:-postgrest/postgrest:v14.5}
node_image=${REHEARSAL_NODE_IMAGE:-node:24-bookworm-slim}
for image in "$db_image" "$rest_image" "$node_image"; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image"
done
id=xar-ci-$(cat /proc/sys/kernel/random/uuid)
docker network create --internal "$id" >/dev/null
cleanup() {
  docker rm -f "$id-rest" "$id-db" >/dev/null 2>&1 || true
  docker network rm "$id" >/dev/null
}
trap cleanup EXIT
secret=$(cat /proc/sys/kernel/random/uuid /proc/sys/kernel/random/uuid | tr -d "\n-")
docker run -d --name "$id-db" --network "$id" --network-alias db -e POSTGRES_DB=xar_fixture \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$db_image" >/dev/null
psql_fixture() { docker exec -i "$id-db" psql -v ON_ERROR_STOP=1 -Xq -U postgres -d xar_fixture; }
for i in {1..60}; do
  docker exec "$id-db" pg_isready -h 127.0.0.1 -U postgres -d xar_fixture >/dev/null && break
  sleep 1
done
psql_fixture < tests/rehearsal-bootstrap.sql
psql_fixture < scripts/dev-db/baseline.sql
for file in supabase/migrations/*.sql; do
  [[ $(basename "$file") > 20261210002000_z ]] || continue
  echo "Applying $(basename "$file")"
  psql_fixture < "$file"
done
psql_fixture < tests/rehearsal-fixtures.sql
psql_fixture < tests/purge-fixtures.sql
psql_fixture < tests/operational-alerts-fixtures.sql
docker run -d --name "$id-rest" --network "$id" --network-alias xareable-postgrest \
  -e PGRST_DB_URI=postgres://postgres@db/xar_fixture -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$secret" "$rest_image" >/dev/null
docker run --rm --network "$id" -v "$PWD:/app:ro" -w /app \
  -e XAREABLE_DATA_JWT_SECRET="$secret" -e DATABASE_URL=postgres://postgres@db/xar_fixture \
  -e XAREABLE_PRIVATE_REST=true -e NODE_ENV=test -e AUTH_PROVIDER=google \
  -e SUPABASE_URL=http://xareable-postgrest:3000 "$node_image" node --import tsx tests/run-fixture.ts
