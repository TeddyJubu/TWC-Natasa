#!/usr/bin/env bash
# Puts the Beehiiv API key on the VPS: asks for it (hidden, never in shell history or a command line), checks it with
# Beehiiv first, then writes BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID into /etc/twc-natasa/app.env (backed up),
# restarts twc-natasa and checks /healthz. A refused key changes nothing; a failed restart puts the old file back.
#   bash scripts/set-beehiiv-key.sh            # ssh host "natasa"; pass another as the first argument
set -euo pipefail
HOST="${1:-natasa}"

read -rsp "Paste the Beehiiv API key (it stays hidden), then press Enter: " KEY; echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
[[ ${#KEY} -ge 8 ]] || { echo "That doesn't look like a key. Nothing changed."; exit 1; }

REMOTE=$(cat <<'EOF'
set -euo pipefail
IFS= read -r key
pub=pub_7b450d80-14f7-4a29-a8ca-1c5578196f0d   # The Women's Collective
f=/etc/twc-natasa/app.env

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H "Authorization: Bearer $key" "https://api.beehiiv.com/v2/publications/$pub")
[[ $code == 200 ]] || { echo "Beehiiv refused the key (HTTP $code). Nothing changed."; exit 1; }
echo "Beehiiv accepted the key."

backup="$f.before-beehiiv-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p "$f" "$backup"
umask 077
tmp=$(mktemp /etc/twc-natasa/.app.env.XXXXXX)
grep -vE '^BEEHIIV_(API_KEY|PUBLICATION_ID)=' "$f" > "$tmp" || true
printf 'BEEHIIV_API_KEY=%s\nBEEHIIV_PUBLICATION_ID=%s\n' "$key" "$pub" >> "$tmp"
install -m 640 -o root -g www-data "$tmp" "$f"
rm -f "$tmp"
systemctl restart twc-natasa

for _ in $(seq 1 20); do
  sleep 1
  if [[ $(curl -s -o /dev/null -w '%{http_code}' http://172.18.0.1:8788/healthz) == 200 ]]; then
    pid=$(systemctl show -p MainPID --value twc-natasa)
    n=$(tr '\0' '\n' < "/proc/$pid/environ" | grep -cE '^BEEHIIV_(API_KEY|PUBLICATION_ID)=')
    echo "Saved and restarted: the site is up and has $n of 2 Beehiiv settings. Backup: $backup"
    exit 0
  fi
done
echo "The site didn't come back; restoring the old app.env." >&2
cp -p "$backup" "$f"
systemctl restart twc-natasa
exit 1
EOF
)

printf '%s\n' "$KEY" | ssh "$HOST" "bash -c $(printf '%q' "$REMOTE")"
