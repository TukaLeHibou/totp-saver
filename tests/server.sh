#!/usr/bin/env bash
# Server integration tests, on Debian: bash tests/server.sh [path/to/totp-saver]
# Needs curl, sqlite3 and strace. Runs the binary on 127.0.0.1:18080 with a temporary database,
# under strace, and checks at the end that it never opened an outbound connection.
set -euo pipefail

BIN=${1:-target/release/totp-saver}
DIR=$(mktemp -d)
PORT=18080
URL=http://127.0.0.1:$PORT
PASS=0
SERVER=

cleanup() { [ -n "$SERVER" ] && stop; rm -rf "$DIR"; }
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); echo "ok   $1"; }
die() { echo "FAIL $1" >&2; [ -f "$DIR/trace" ] && tail -5 "$DIR/server.log" >&2; exit 1; }
expect() { [ "$2" = "$3" ] && ok "$1" || die "$1: expected [$3], got [$2]"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

start() {
  TOTP_SAVER_BIND=127.0.0.1:$PORT TOTP_SAVER_DB=$DIR/vault.db strace -f -qq -e trace=socket,connect,bind,listen \
    -o "$DIR/trace.$1" "$BIN" >"$DIR/server.log" 2>&1 &
  SERVER=$!
  for _ in $(seq 50); do curl -s -o /dev/null "$URL/" && return; sleep 0.1; done
  die "server did not start"
}
# Stops the binary itself (child of strace); strace then writes its trace and exits.
stop() { pkill -TERM -P "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; SERVER=; }

b64() { head -c "$1" /dev/urandom | base64 -w0; }
vault() { echo "v1.600000.$SALT.$(b64 12).$(b64 48)"; }
SALT=$(b64 16)
TOKEN=$(b64 32)
TOKEN2=$(b64 32)

start 1

# Static files and security headers
expect "GET / answers" "$(code $URL/)" 200
curl -s -D - -o /dev/null $URL/ | grep -q "^Content-Security-Policy: default-src 'none'.*connect-src 'self'" && ok "CSP header" || die "CSP header"
expect "GET /app.js" "$(code $URL/app.js)" 200
expect "GET /i18n.js" "$(code $URL/i18n.js)" 200
expect "GET /icon.svg" "$(code $URL/icon.svg)" 200
expect "GET /qr.js" "$(code $URL/qr.js)" 200
expect "unknown path" "$(code $URL/etc/passwd)" 404
expect "path traversal" "$(code --path-as-is $URL/../../etc/passwd)" 404
expect "POST / refused" "$(code -X POST $URL/)" 405

# Setup: one-time code required to create the vault
expect "status before setup" "$(curl -s $URL/api/status)" setup
[ -f "$DIR/setup-code" ] && ok "setup code file written" || die "setup code file"
SETUP=$(cat "$DIR/setup-code")
grep -q "$SETUP" "$DIR/server.log" && ok "setup code in the log" || die "setup code in the log"
V1=$(vault)
expect "create without setup code" "$(code -X PUT -H "X-Token: $TOKEN" --data-binary "$V1" $URL/api/vault)" 403   # failure 1
expect "create with setup code" "$(code -X PUT -H "X-Token: $TOKEN" -H "X-Setup-Code: ${SETUP,,}" --data-binary "$V1" $URL/api/vault)" 204
[ ! -f "$DIR/setup-code" ] && ok "setup code file removed" || die "setup code file removed"
expect "setup code no longer accepted" "$(code -X PUT -H "X-Token: $TOKEN2" -H "X-Setup-Code: $SETUP" --data-binary "$V1" $URL/api/vault)" 403   # failure 2

# Public parameters only, vault only with the token
expect "status gives the parameters" "$(curl -s $URL/api/status)" "v1.600000.$SALT"
expect "vault without token" "$(code $URL/api/vault)" 400
expect "vault with wrong token" "$(code -H "X-Token: $TOKEN2" $URL/api/vault)" 403   # failure 3
expect "vault with token" "$(curl -s -H "X-Token: $TOKEN" $URL/api/vault)" "$V1"

# Updates, history, passphrase change
V2=$(vault)
expect "update" "$(code -X PUT -H "X-Token: $TOKEN" --data-binary "$V2" $URL/api/vault)" 204
expect "history keeps the old version" "$(sqlite3 "$DIR/vault.db" 'SELECT count(*) FROM history')" 1
expect "invalid vault refused" "$(code -X PUT -H "X-Token: $TOKEN" --data-binary 'hello' $URL/api/vault)" 400
V3=$(vault)
expect "passphrase change" "$(code -X PUT -H "X-Token: $TOKEN" -H "X-New-Token: $TOKEN2" --data-binary "$V3" $URL/api/vault)" 204
expect "history purged on passphrase change" "$(sqlite3 "$DIR/vault.db" 'SELECT count(*) FROM history')" 0
expect "old token refused" "$(code -H "X-Token: $TOKEN" $URL/api/vault)" 403   # failure 4
expect "new token accepted" "$(curl -s -H "X-Token: $TOKEN2" $URL/api/vault)" "$V3"
if strings "$DIR/vault.db" | grep -q "$V1"; then die "old vault still readable in the database file"; else ok "old versions wiped from the file (secure_delete)"; fi

# Request limits
expect "body too large" "$(head -c 1000001 /dev/zero | code -X PUT -H "X-Token: $TOKEN2" --data-binary @- $URL/api/vault)" 413
expect "chunked refused" "$(code -X PUT -H "X-Token: $TOKEN2" -H 'Transfer-Encoding: chunked' --data-binary "$V3" $URL/api/vault)" 501

# Connection limit: 32 idle connections, the next one is refused
FDS=()
for _ in $(seq 32); do exec {fd}<>/dev/tcp/127.0.0.1/$PORT; FDS+=("$fd"); done
sleep 0.3
expect "connection limit" "$(code $URL/)" 503
for fd in "${FDS[@]}"; do exec {fd}>&-; done
sleep 0.5
expect "back after the limit" "$(code $URL/)" 200

# Rate limit: 5 failures in 5 minutes block everyone, even with the right token
expect "failure 5" "$(code -H "X-Token: $TOKEN" $URL/api/vault)" 403
expect "rate limited" "$(code -H "X-Token: $TOKEN2" $URL/api/vault)" 429

# Restart: no new setup code once the vault exists
stop
start 2
[ ! -f "$DIR/setup-code" ] && ok "no setup code after restart" || die "setup code after restart"
expect "vault kept after restart" "$(curl -s -H "X-Token: $TOKEN2" $URL/api/vault)" "$V3"
stop

# No outbound connection, ever
cat "$DIR"/trace.* > "$DIR/trace"
if grep -q 'connect(' "$DIR/trace"; then grep 'connect(' "$DIR/trace" >&2; die "outbound connect() found"; fi
ok "strace: $(grep -c 'socket(' "$DIR/trace") socket, $(grep -c 'listen(' "$DIR/trace") listen, 0 connect"

echo "$PASS tests passed"
