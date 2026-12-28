#!/bin/sh
# Тести на тимчасовому Postgres у Docker. Запуск: npm test
set -e
C=capygov-test-db-$$
docker run -d --rm --name $C -e POSTGRES_PASSWORD=t -p 127.0.0.1::5432 postgres:17-alpine >/dev/null
trap 'docker stop $C >/dev/null' EXIT
until docker exec -e PGPASSWORD=t $C psql -h 127.0.0.1 -U postgres -qc 'select 1' >/dev/null 2>&1; do sleep 0.5; done
docker exec $C psql -q -U postgres \
	-c "create role capygov_owner login superuser password 't'" -c "create role capygov_app login password 't'" \
	-c "create database capy_gov owner capygov_owner"
PORT=$(docker port $C 5432 | sed 's/.*://')
export DATABASE_URL=postgres://capygov_app:t@127.0.0.1:$PORT/capy_gov
export MIGRATE_DATABASE_URL=postgres://capygov_owner:t@127.0.0.1:$PORT/capy_gov
npx vitest run "$@"
