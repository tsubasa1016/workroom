#!/usr/bin/env bash
# Sourced by the official entrypoint during first initialization.
# Prevent PostgreSQL or psql from printing a password-bearing statement on failure.
if ! PGOPTIONS='-c log_min_error_statement=panic' psql -X -v ON_ERROR_STOP=1 \
    --username postgres --dbname postgres >/dev/null 2>&1 <<'SQL'
\getenv app_password PILOT_APP_PASSWORD
\getenv kc_password PILOT_KEYCLOAK_PASSWORD
CREATE ROLE pilot_app LOGIN PASSWORD :'app_password';
CREATE ROLE pilot_keycloak LOGIN PASSWORD :'kc_password';
CREATE DATABASE pilot OWNER postgres;
CREATE DATABASE keycloak OWNER pilot_keycloak;
REVOKE CONNECT ON DATABASE pilot, keycloak, postgres, template1 FROM PUBLIC;
GRANT CONNECT ON DATABASE pilot TO pilot_app;
GRANT CONNECT ON DATABASE keycloak TO pilot_keycloak;
SQL
then
  echo 'Pilot database role initialization failed.' >&2
  exit 1
fi
psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f /pilot-schema.sql
