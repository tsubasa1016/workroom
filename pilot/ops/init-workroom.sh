#!/usr/bin/env bash
# The PostgreSQL entrypoint runs this after 10-pilot.sh creates the pilot schema.
psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f /pilot-workroom-upgrade.sql
