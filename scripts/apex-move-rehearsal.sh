#!/usr/bin/env bash
# The apex move's rehearsal and checks (docs/APEX-MOVE.md). Read-only for the live site: it never changes app.env,
# Caddy or the database, and posts nothing to the live app.
#
#   scratch  Starts this checkout's build (node server.mjs over dist/) on 127.0.0.1:${REHEARSAL_PORT:-8799} with a scratch
#            DATA_DIR, a random secret and PIN, and the move's settings (APP_URL the apex, APP_OLD_URLS new.*,
#            PIN_COMING_SOON=on), then asks it what each host answers, with the Host header Caddy passes on. No mail, Cal,
#            Stripe or Gmail settings reach it, so its jobs send nothing. Run it on the server from the release:
#              cd /opt/twc-natasa-releases/current && bash scripts/apex-move-rehearsal.sh scratch
#   live     After the cutover: asks the public hosts, through Cloudflare, what a visitor gets (GETs, and one
#            one-click unsubscribe POST with no token, which changes nothing).
#              bash scripts/apex-move-rehearsal.sh live
#
# FRONT=home (either mode) checks the open home instead of the coming-soon front: PIN_COMING_SOON=home, where a visitor
# without the PIN gets the app's own / and /constellations, marked pinless, with no member on them.
#
# Every line prints ok or FAIL; the exit status is the number of failures (0 when all pass).
set -uo pipefail

APEX=thewomenscollective.club
OLD=new.thewomenscollective.club
fails=0
FRONT=${FRONT:-soon}
[[ $FRONT == home || $FRONT == soon ]] || { echo "FRONT is home or soon" >&2; exit 2; }
dir=""
pid=""

check() { # check <what> <got> <want-regex>
  if [[ $2 =~ $3 ]]; then printf 'ok    %s\n' "$1"; else printf 'FAIL  %s: got %q, want /%s/\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}
# status|body|header <base> <host> <path> … : one request with the Host header Caddy passes on.
status() { local base=$1 host=$2 path=$3; shift 3; curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: $host" -H 'X-Forwarded-Proto: https' -H 'CF-Connecting-IP: 198.51.100.7' "$@" "$base$path"; }
body() { local base=$1 host=$2 path=$3; shift 3; curl -s -H "Host: $host" -H 'X-Forwarded-Proto: https' -H 'CF-Connecting-IP: 198.51.100.7' "$@" "$base$path"; }
header() { local base=$1 host=$2 path=$3 name=$4; shift 4; curl -s -o /dev/null -D - -H "Host: $host" -H 'X-Forwarded-Proto: https' "$@" "$base$path" | tr -d '\r' | grep -i "^$name:" | head -1 | cut -d' ' -f2-; }

scratch() {
  [[ -f dist/server/server.js && -f server.mjs ]] || { echo "Run this from a built checkout (the release): no dist/ here." >&2; exit 2; }
  local port=${REHEARSAL_PORT:-8799} pin secret
  if curl -s -o /dev/null "http://127.0.0.1:$port/"; then echo "Something already answers on 127.0.0.1:$port: set REHEARSAL_PORT to a free port." >&2; exit 2; fi
  dir=$(mktemp -d /tmp/twc-apex-rehearsal.XXXXXX)
  pin=$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')
  secret=$(head -c 32 /dev/urandom | base64)
  env -i PATH="$PATH" HOME="$dir" NODE_ENV=production HOST=127.0.0.1 PORT="$port" DATA_DIR="$dir" BETTER_AUTH_SECRET="$secret" \
    APP_URL="https://$APEX" APP_OLD_URLS="https://$OLD" PIN_COMING_SOON="$([[ $FRONT == home ]] && echo home || echo on)" SITE_PIN="$pin" SERVER_SHUTDOWN_TIMEOUT=1 \
    node server.mjs >"$dir/server.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; rm -rf "$dir"' EXIT
  local B="http://127.0.0.1:$port" up=""
  for _ in $(seq 1 60); do
    if [[ $(curl -s -o /dev/null -w '%{http_code}' "$B/healthz") == 200 ]]; then up=1; break; fi
    sleep 0.5
  done
  [[ -n $up ]] || { echo "The scratch server didn't answer /healthz:" >&2; cat "$dir/server.log" >&2; exit 2; }
  echo "scratch server on $B (pid $pid, DATA_DIR $dir)"

  echo "-- the apex, without the PIN"
  if [[ $FRONT == home ]]; then
  check "apex / is the app's own home page" "$(status "$B" "$APEX" /)" '^200 $'
  check "apex / is marked pinless" "$(body "$B" "$APEX" / | grep -c 'pinless:!0')" '^[1-9]'
  check "apex / has no coming-soon file" "$(body "$B" "$APEX" / | grep -c '/__soon/')" '^0$'
  check "apex / has no roster portrait" "$(body "$B" "$APEX" / | grep -c '/media/roster/')" '^0$'
  check "apex / is never stored" "$(header "$B" "$APEX" / cache-control)" 'no-store'
  check "apex / is noindex" "$(header "$B" "$APEX" / x-robots-tag)" 'noindex'
  check "apex / has HSTS" "$(header "$B" "$APEX" / strict-transport-security)" '^max-age=31536000$'
  check "apex / has a nonce CSP" "$(header "$B" "$APEX" / content-security-policy)" "script-src 'self' 'nonce-"
  check "apex /constellations is the app's page" "$(status "$B" "$APEX" /constellations)" '^200 $'
  check "apex /__soon/site.css is behind the PIN" "$(status "$B" "$APEX" '/__soon/site.css?v=1')" '^401 $'
  check "apex /events is the PIN page" "$(body "$B" "$APEX" /events | grep -c 'action="/__pin"')" '^[1-9]'
  else
  check "apex / is the coming-soon page" "$(status "$B" "$APEX" /)" '^200 $'
  check "apex / loads its files from /__soon/" "$(body "$B" "$APEX" / | grep -c '/__soon/site.css')" '^[1-9]'
  check "apex / logs in at /admin" "$(body "$B" "$APEX" / | grep -c 'href="/admin"')" '^[1-9]'
  check "apex / is never stored" "$(header "$B" "$APEX" / cache-control)" '^no-store$'
  check "apex / is noindex" "$(header "$B" "$APEX" / x-robots-tag)" 'noindex'
  check "apex / has HSTS" "$(header "$B" "$APEX" / strict-transport-security)" '^max-age=31536000$'
  check "apex / has a nonce CSP" "$(header "$B" "$APEX" / content-security-policy)" "script-src 'self' 'nonce-"
  check "apex /constellations is the constellations page" "$(status "$B" "$APEX" /constellations)" '^200 $'
  check "apex /constellations applies at /join" "$(body "$B" "$APEX" /constellations | grep -c 'href="/join?area=')" '^[1-9]'
  check "apex /__soon/site.css" "$(status "$B" "$APEX" '/__soon/site.css?v=1')" '^200 $'
  check "apex /__soon/the-womens-collective-club-lockup-ink.webp" "$(status "$B" "$APEX" /__soon/the-womens-collective-club-lockup-ink.webp)" '^200 $'
  fi
  check "apex /admin is the PIN page (Log in)" "$(body "$B" "$APEX" /admin | grep -c 'action="/__pin"')" '^[1-9]'
  check "apex /join is open" "$(status "$B" "$APEX" /join)" '^200 $'
  check "apex /apply goes to /join" "$(status "$B" "$APEX" /apply)" '^301 '
  check "apex /index.html goes to /" "$(status "$B" "$APEX" /index.html)" '^301 '
  check "apex /healthz" "$(status "$B" "$APEX" /healthz)" '^200 $'

  echo "-- the apex, with the PIN"
  local cookie
  cookie=$(curl -s -o /dev/null -D - -H "Host: $APEX" -H 'X-Forwarded-Proto: https' -H 'CF-Connecting-IP: 198.51.100.8' -H 'Sec-Fetch-Site: same-origin' \
    --data-urlencode "pin=$pin" --data-urlencode 'next=/' "$B/__pin" | tr -d '\r' | grep -i '^set-cookie:' | cut -d' ' -f2 | cut -d';' -f1)
  check "the PIN sets its cookie" "$cookie" '^twc_pin='
  check "apex / with the PIN is the app" "$(body "$B" "$APEX" / -H "Cookie: $cookie" | grep -c '/__soon/')" '^0$'
  check "apex /about with the PIN" "$(status "$B" "$APEX" /about -H "Cookie: $cookie")" '^200 $'

  echo "-- the old host"
  check "new.* /events?x=1 goes to the apex, path and query kept" "$(status "$B" "$OLD" '/events?x=1')" "^301 https://$APEX/events\\?x=1$"
  check "new.* / goes to the apex" "$(status "$B" "$OLD" /)" "^301 https://$APEX/$"
  check "new.* redirect is never stored" "$(header "$B" "$OLD" /about cache-control)" '^no-store$'
  check "new.* /healthz in place" "$(status "$B" "$OLD" /healthz)" '^200 $'
  local asset
  asset=$(ls dist/client/assets | grep -m1 '\.js$')
  check "new.* /assets/$asset in place" "$(status "$B" "$OLD" "/assets/$asset")" '^200 $'
  check "new.* /sw.js in place" "$(status "$B" "$OLD" /sw.js)" '^200 $'
  check "new.* /api/calendar/<token>.ics in place" "$(status "$B" "$OLD" /api/calendar/rehearsal.ics)" '^4[0-9][0-9] $'
  check "new.* one-click unsubscribe POST in place" "$(status "$B" "$OLD" /api/unsubscribe -X POST -d 'List-Unsubscribe=One-Click')" '^[24][0-9][0-9] $'
  check "new.* a form post in place, its origin trusted" "$(status "$B" "$OLD" /api/contact -X POST -H "Origin: https://$OLD" -H 'Content-Type: application/json' -d '{}')" '^4(00|22) $'
  check "a post from another origin is still refused" "$(status "$B" "$OLD" /api/contact -X POST -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{}')" '^403 $'
  check "new.* Google's callback in place (Better Auth's own answer, not a move)" "$(status "$B" "$OLD" '/api/auth/callback/google?code=x&state=y')" "^([^3]|302 https://$APEX/api/auth/error)"

  echo "-- the bridge address (the deploy's health check, Eve)"
  check "a bridge-style host is never redirected" "$(status "$B" "127.0.0.1:$port" /healthz)" '^200 $'
}

live() {
  echo "-- the apex, through Cloudflare"
  local A="https://$APEX"
  check "apex / answers 200" "$(curl -s -o /dev/null -w '%{http_code}' "$A/")" '^200$'
  if [[ $FRONT == home ]]; then
    check "apex / is the open home, marked pinless" "$(curl -s "$A/" | grep -c 'pinless:!0')" '^[1-9]'
    check "apex / has no roster portrait" "$(curl -s "$A/" | grep -c '/media/roster/')" '^0$'
    check "apex / is never stored" "$(curl -sI "$A/" | tr -d '\r' | grep -i '^cache-control:' | cut -d' ' -f2-)" 'no-store'
    check "apex /events is the PIN page" "$(curl -s "$A/events" | grep -c 'action="/__pin"')" '^[1-9]'
  else
    check "apex / is the app's coming-soon front" "$(curl -s "$A/" | grep -c '/__soon/')" '^[1-9]'
  fi
  check "apex / is noindex" "$(curl -sI "$A/" | tr -d '\r' | grep -ci '^x-robots-tag: noindex')" '^[1-9]'
  check "apex / has HSTS" "$(curl -sI "$A/" | tr -d '\r' | grep -i '^strict-transport-security:' | cut -d' ' -f2-)" '^max-age=31536000$'
  check "apex / comes through Caddy to the app" "$(curl -sI "$A/" | tr -d '\r' | grep -ci '^via: .*caddy')" '^[1-9]'
  check "apex /admin is the PIN page" "$(curl -s "$A/admin" | grep -c 'action="/__pin"')" '^[1-9]'
  check "apex /join is open" "$(curl -s -o /dev/null -w '%{http_code}' "$A/join")" '^200$'
  check "apex /healthz" "$(curl -s -o /dev/null -w '%{http_code}' "$A/healthz")" '^200$'
  local origin
  origin=$(dig +short "www.$APEX" A | grep -E '^[0-9.]+$' | head -1)
  if [[ -n $origin ]]; then
    check "the apex refuses a direct request that skips Cloudflare" "$(curl -s -o /dev/null -w '%{http_code}' --resolve "$APEX:443:$origin" "$A/healthz")" '^403$'
  fi
  echo "-- the old host"
  local O="https://$OLD"
  check "new.* /about?x=1 goes to the apex" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$O/about?x=1")" "^301 https://$APEX/about\\?x=1$"
  check "new.* /healthz in place" "$(curl -s -o /dev/null -w '%{http_code}' "$O/healthz")" '^200$'
  check "new.* calendar feed in place" "$(curl -s -o /dev/null -w '%{http_code}' "$O/api/calendar/rehearsal.ics")" '^4[0-9][0-9]$'
  check "new.* one-click unsubscribe in place" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -d 'List-Unsubscribe=One-Click' "$O/api/unsubscribe")" '^[24][0-9][0-9]$'
  echo "-- www"
  check "www goes to the apex" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "https://www.$APEX/about")" "^30[18] https://$APEX/about$"
}

case "${1:-}" in
  scratch) scratch ;;
  live) live ;;
  *) echo "usage: $0 scratch|live" >&2; exit 2 ;;
esac
echo "$fails failed"
exit "$fails"
