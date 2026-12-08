#!/usr/bin/env bash
# Checks a running Specula image from the outside: first-run setup with the code from the log,
# sign-in, reading and saving the dashboard, and that a wrong password and a foreign origin are
# turned away.   bash tests/image-smoke.sh http://127.0.0.1:3000 <setup code>
set -euo pipefail
base=$1
code=$2
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT
pw="smoke-$(openssl rand -hex 12)"
post() { curl -m 30 -sS -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -H "origin: $base" "$@"; }
expect() { [ "$2" = "$3" ] || { echo "FAIL $1: got $2, want $3" >&2; exit 1; }; echo "ok   $1"; }

config=$(curl -m 30 -fsS "$base/api/config") # readable signed out unless "sign in to view" is on
body=$(node -e 'const c = JSON.parse(process.argv[1]).config; c.settings.title = "Smoke"; process.stdout.write(JSON.stringify({ config: c }))' "$config")
expect "signed out: saving is closed" "$(post -X PUT "$base/api/config" -d "$body")" 401
expect "setup with a wrong code" "$(post -X POST "$base/api/auth" -d "{\"action\":\"setup\",\"code\":\"AAAA-BBBB\",\"password\":\"$pw\"}")" 401
expect "setup with the code from the log" "$(post -c "$jar" -X POST "$base/api/auth" -d "{\"action\":\"setup\",\"code\":\"$code\",\"password\":\"$pw\"}")" 200
expect "wrong password" "$(post -X POST "$base/api/auth" -H 'cf-connecting-ip: 10.9.9.9' -d '{"action":"login","password":"not-the-password"}')" 401
expect "sign-in" "$(post -c "$jar" -X POST "$base/api/auth" -H 'cf-connecting-ip: 10.9.9.8' -d "{\"action\":\"login\",\"password\":\"$pw\"}")" 200
# (read first, then match: with pipefail, `curl | grep -q` fails when grep stops reading early)
saved=$(curl -m 30 -fsS -b "$jar" "$base/api/config")
grep -q '"version":1' <<<"$saved" || { echo "FAIL config isn't version 1" >&2; exit 1; }
echo "ok   config readable"
expect "save from another origin" "$(curl -m 30 -sS -o /dev/null -w '%{http_code}' -b "$jar" -X PUT -H 'content-type: application/json' -H 'origin: https://evil.example' "$base/api/config" -d "$body")" 403
expect "save" "$(post -b "$jar" -X PUT "$base/api/config" -d "$body")" 200
saved=$(curl -m 30 -fsS -b "$jar" "$base/api/config")
grep -q '"title":"Smoke"' <<<"$saved" || { echo "FAIL saved title not read back" >&2; exit 1; }
echo "ok   saved and read back"
page=$(curl -m 30 -fsS -b "$jar" "$base/")
grep -q "<title>Smoke</title>" <<<"$page" || { echo "FAIL page doesn't show the saved title" >&2; exit 1; }
echo "ok   page renders"
