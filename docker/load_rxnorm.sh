#!/bin/sh
# One-shot loader for the Docker bundle: fills the rxnorm schema from NLM's release zip.
#
# Run by the "loader" service in docker-compose.yml. It:
#   1. waits for Postgres;
#   2. picks a zip: the newest RxNorm_full_*.zip in $RXNORM_DIR (default /rxnorm) if there
#      is one, else the public-domain prescribable subset bundled in $RXNORM_BUNDLED_DIR
#      (default /opt/rxnorm);
#   3. skips the load if that release is already loaded (set RXNORM_RELOAD=1 to force);
#   4. streams rrf/RXNCONSO.RRF and rrf/RXNREL.RRF out of the zip, keeping RxNorm's own
#      rows only (sab = 'RXNORM'), in one transaction: a failed load leaves the old one;
#   5. indexes the tables for the app's queries and grants read access to rxnorm_reader.
#
# Connection settings come from the standard libpq variables: PGHOST, PGUSER, PGPASSWORD,
# PGDATABASE. RXNORM_READER_PASSWORD sets the password of the app's read-only role.

set -eu

DIR="${RXNORM_DIR:-/rxnorm}"
BUNDLED="${RXNORM_BUNDLED_DIR:-/opt/rxnorm}"
RELOAD="${RXNORM_RELOAD:-0}"

echo "loader: waiting for Postgres at ${PGHOST:-localhost}"
until pg_isready -q; do sleep 1; done

loaded="$(psql -XAt -c 'SELECT release_file FROM rxnorm.load_info' 2>/dev/null || true)"
own_zip="$(ls -1t "$DIR"/RxNorm_full_*.zip 2>/dev/null | head -n 1 || true)"
bundled_zip="$(ls -1 "$BUNDLED"/RxNorm_full_prescribe_*.zip 2>/dev/null | head -n 1 || true)"
bundled_name="$(basename "${bundled_zip:-none}")"

# Which zip to load:
#   * a zip of your own in ./rxnorm always wins (for example the licensed full release);
#   * otherwise the prescribable subset bundled in the image, when nothing is loaded yet,
#     when an older bundled subset is loaded (the image was updated), or on RXNORM_RELOAD=1;
#   * a full release you loaded earlier is never replaced by the bundled subset.
if [ -n "$own_zip" ]; then
  zip="$own_zip"
elif [ -z "$bundled_zip" ]; then
  if [ -n "$loaded" ]; then
    echo "loader: no zip in $DIR; keeping the loaded release $loaded"
    exit 0
  fi
  echo "loader: no RxNorm_full_*.zip in $DIR, none bundled in the image, and nothing loaded yet." >&2
  echo "loader: download a release from https://www.nlm.nih.gov/research/umls/rxnorm/docs/rxnormfiles.html" >&2
  echo "loader: put the zip in the ./rxnorm folder next to docker-compose.yml, then run: docker compose up loader" >&2
  exit 1
else
  case "$loaded" in
    "") zip="$bundled_zip" ;;
    RxNorm_full_prescribe_*)
      if [ "$loaded" != "$bundled_name" ] || [ "$RELOAD" = "1" ]; then zip="$bundled_zip"; else zip=""; fi ;;
    *)
      if [ "$RELOAD" = "1" ]; then zip="$bundled_zip"; else zip=""; fi ;;
  esac
  if [ -z "$zip" ]; then
    echo "loader: $loaded is loaded and no newer zip is in $DIR; nothing to do"
    exit 0
  fi
  echo "loader: using the bundled public-domain prescribable subset, $bundled_name"
fi

name="$(basename "$zip")"
# The name goes into a psql command line below, so accept NLM's naming patterns only.
case "$name" in
  RxNorm_full_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].zip) ;;
  RxNorm_full_prescribe_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].zip) ;;
  *) echo "loader: unexpected file name: $name" >&2; exit 1 ;;
esac

if [ "$loaded" = "$name" ] && [ "$RELOAD" != "1" ]; then
  echo "loader: $name is already loaded; nothing to do (RXNORM_RELOAD=1 forces a reload)"
  exit 0
fi

for member in rrf/RXNCONSO.RRF rrf/RXNREL.RRF; do
  if ! unzip -l "$zip" "$member" >/dev/null 2>&1; then
    echo "loader: $name has no $member; is it the full RxNorm release?" >&2
    exit 1
  fi
done

echo "loader: loading $name (a few minutes)"
# Pipe (|) delimited, no quoting: QUOTE is backspace, a character the files never contain,
# so double quotes inside drug names are ordinary text. rrf_eol absorbs the trailing pipe.
copy_options="WITH (FORMAT csv, DELIMITER '|', QUOTE E'\\b', NULL '', ENCODING 'UTF8') WHERE sab = 'RXNORM'"

{
  cat <<'SQL'
SET maintenance_work_mem = '512MB';
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DROP SCHEMA IF EXISTS rxnorm CASCADE;
CREATE SCHEMA rxnorm;

-- Column names and order follow NLM's RRF layout (the same as sql/01_create_rxnorm_tables.sql).
CREATE TABLE rxnorm.rxnconso (
    rxcui integer NOT NULL, lat text, ts text, lui text, stt text, sui text, ispref text,
    rxaui text, saui text, scui text, sdui text, sab text, tty text, code text, str text,
    srl text, suppress text, cvf text, rrf_eol text
);
CREATE TABLE rxnorm.rxnrel (
    rxcui1 integer, rxaui1 text, stype1 text, rel text, rxcui2 integer, rxaui2 text,
    stype2 text, rela text, rui text, srui text, sab text, sl text, dir text, rg text,
    suppress text, cvf text, rrf_eol text
);
SQL
  # psql does not substitute variables inside \copy, so these two lines are written out.
  printf "\\\\copy rxnorm.rxnconso FROM PROGRAM 'unzip -p %s rrf/RXNCONSO.RRF' %s\n" "$zip" "$copy_options"
  printf "\\\\copy rxnorm.rxnrel FROM PROGRAM 'unzip -p %s rrf/RXNREL.RRF' %s\n" "$zip" "$copy_options"
  cat <<'SQL'

-- Indexes for the app's queries: lookups by RXCUI, joins along rxnrel, exact names
-- (lower(str) = lower(...)) and "name contains" searches (ILIKE, served by trigrams).
CREATE INDEX rxnconso_rxcui_idx     ON rxnorm.rxnconso (rxcui);
CREATE INDEX rxnconso_sab_tty_idx   ON rxnorm.rxnconso (sab, tty);
CREATE INDEX rxnconso_lower_str_idx ON rxnorm.rxnconso (lower(str));
CREATE INDEX rxnconso_str_trgm_idx  ON rxnorm.rxnconso USING gin (str gin_trgm_ops);
CREATE INDEX rxnrel_rxcui1_idx      ON rxnorm.rxnrel (rxcui1);
CREATE INDEX rxnrel_rxcui2_rela_idx ON rxnorm.rxnrel (rxcui2, rela);

CREATE TABLE rxnorm.load_info (
    release_file  text        NOT NULL,
    loaded_at     timestamptz NOT NULL DEFAULT now(),
    rxnconso_rows bigint      NOT NULL,
    rxnrel_rows   bigint      NOT NULL
);
INSERT INTO rxnorm.load_info (release_file, rxnconso_rows, rxnrel_rows)
SELECT :'release_file', (SELECT count(*) FROM rxnorm.rxnconso), (SELECT count(*) FROM rxnorm.rxnrel);

-- The app's role: may log in and read the rxnorm schema, nothing else.
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rxnorm_reader') AS need_role \gset
\if :need_role
CREATE ROLE rxnorm_reader LOGIN;
\endif
ALTER ROLE rxnorm_reader PASSWORD :'reader_password';
ALTER ROLE rxnorm_reader SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA rxnorm TO rxnorm_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA rxnorm TO rxnorm_reader;
SQL
} | psql -X -q -v ON_ERROR_STOP=1 --single-transaction \
      -v release_file="$name" \
      -v reader_password="${RXNORM_READER_PASSWORD:?set RXNORM_READER_PASSWORD}" \
      -f -

psql -X -c 'ANALYZE rxnorm.rxnconso' -c 'ANALYZE rxnorm.rxnrel' >/dev/null
psql -X -c 'SELECT release_file, loaded_at, rxnconso_rows, rxnrel_rows FROM rxnorm.load_info'
echo "loader: done"
