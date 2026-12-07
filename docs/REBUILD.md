# Rebuilding the server

How to bring the site back on a new VPS from this repository and the off-site backup, when the old server is gone.
Everything the server runs from the repository is listed in `deploy/installed-files`; everything else it needs is a
secret or data, listed under "Before you start". The README sections named here hold the detail and the reasons; this
page is the order. Run every step as root on the new server unless it says otherwise.

What this restores: the app at `new.thewomenscollective.club`, its database and uploads (as of the last nightly
backup, so up to a day is lost), Cal at `cal.thewomenscollective.club` with its database, Eve, the deploy, the nightly
backup, the drift check and the alerts. What it does not: the server's other projects (`/opt/nbwc` is the owner's
stack; only the TWC blocks of its Caddyfile come from here), and anything newer than the last backup.

## Before you start

These live outside the repository. Without each one, the step that needs it can't be done:

| What | Where it goes | Used by |
|---|---|---|
| The age backup key (the copy kept off the server) | `/etc/twc-natasa/backup.key` | decrypting the off-site backup (step 7) |
| The R2 token for `twc-natasa-backups` (or a new one: README "Backup" → Install, step 3) | `/etc/twc-natasa/offsite.env` | fetching the backup (step 7), the nightly backup |
| The app's server env: `APP_URL`, `DATA_DIR`, `BETTER_AUTH_SECRET`, `CF_EMAIL_*`, `EMAIL_FROM`, `HOST`, `PORT`, `NODE_ENV`, `SITE_PIN`, `ADMIN_ALERT_TO`, `CAL_*`, `GOOGLE_*`, `BEEHIIV_*`, `EVE_SHARED_SECRET` | `/etc/twc-natasa/app.env` | the app, the alerts |
| Eve's env: `EVE_SHARED_SECRET`, `ANTHROPIC_API_KEY` | `/etc/twc-natasa/eve.env` | Eve |
| Cal's secrets | `/opt/cal/.env`, `/opt/cal/.api-key`, `/opt/cal/.owner-login` | Cal |
| Cal's images, built by the fork's `twc-vps-images.yml` workflow | loaded into Docker | Cal (step 6) |
| Cloudflare (DNS for `thewomenscollective.club`, R2) and GitHub (this repository) | the owner's accounts | steps 7 and 12 |

`BETTER_AUTH_SECRET` must be the old one: a new one signs everyone out and breaks every emailed link already sent. The
rest can be made again if lost (a new R2 token, a new `EVE_SHARED_SECRET` in both files, Cloudflare's email token),
except the backup key: without it the off-site backup can't be read, and the rebuild starts from an empty database.

## 1. The server

Ubuntu 24.04. Then:

```sh
apt-get update && apt-get install -y git sqlite3 curl jq rclone age unzip docker.io docker-compose-v2
```

The owner's `/opt/nbwc` stack (Caddy and the Docker network whose gateway is `172.18.0.1`, the address the app and Cal
listen on) comes back first, from wherever the owner keeps it; it is not in this repository.

## 2. The toolchain, at the repository's pins

The versions are the ones the repository pins (README "Toolchain"); the deploy refuses any other. Read them from a
clone, then install each where the units expect it:

```sh
git clone https://github.com/TeddyJubu/TWC-Natasa.git /opt/twc-natasa
NODE=$(cat /opt/twc-natasa/.node-version); EVE_NODE=$(cat /opt/twc-natasa/eve/.node-version)
BUN=$(sed -n 's/.*"packageManager": *"bun@\([^"]*\)".*/\1/p' /opt/twc-natasa/package.json)
```

- The app's Node at `/usr/local/bin/node`: `node-v$NODE-linux-x64.tar.xz` from nodejs.org, checked against its
  `SHASUMS256.txt`, unpacked into `/usr/local` (`tar -C /usr/local --strip-components=1 -xJf …`).
- Eve's Node at `/opt/node-24/bin/node`: `node-v$EVE_NODE-linux-x64.tar.xz` the same way, unpacked into `/opt/node-24`
  (`mkdir -p /opt/node-24` first).
- bun at `/usr/bin/bun`: `bun-linux-x64.zip` from the `bun-v$BUN` release on GitHub, its `bun` copied to `/usr/bin/bun`.

Check: `/usr/local/bin/node --version` prints `v$NODE`, `bun --version` prints `$BUN`, and
`/opt/node-24/bin/node --version` prints `v$EVE_NODE`.

## 3. Users and folders

```sh
useradd --system --user-group --create-home --home-dir /var/lib/twc-natasa-build --shell /usr/sbin/nologin twc-build
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin twc-eve
mkdir -p /etc/twc-natasa /var/lib/twc-natasa/data /var/backups/twc-natasa /opt/twc-natasa-releases /opt/cal
chgrp www-data /opt/twc-natasa /opt/twc-natasa-releases && chmod 751 /opt/twc-natasa /opt/twc-natasa-releases
chown -R www-data:www-data /var/lib/twc-natasa && chmod 750 /var/lib/twc-natasa /var/lib/twc-natasa/data
chmod 700 /var/backups/twc-natasa
```

`www-data` comes with Ubuntu. Check, as README "The build user" step 3 does: `id twc-build` lists only its own group,
`sudo -u twc-build ls /var/lib/twc-natasa/data` fails with "Permission denied" (the uploads are member data), and
`sysctl fs.protected_hardlinks` prints `= 1`.

## 4. The secrets

Write each file from "Before you start" with an editor (never `echo`, which keeps it in the shell history). Make each
one empty with its owner and mode first, so it is never readable by anyone else, whatever the editor's umask: for example
`install -m 640 -o root -g www-data /dev/null /etc/twc-natasa/app.env`, then edit it.

| File | Owner and mode |
|---|---|
| `/etc/twc-natasa/app.env` | `root:www-data`, 640 |
| `/etc/twc-natasa/eve.env` | `root:twc-eve`, 640 |
| `/etc/twc-natasa/offsite.env` (shape: `deploy/twc-natasa/offsite.env.example`) | `root:root`, 600 |
| `/etc/twc-natasa/backup.key` | `root:root`, 600 |
| `/opt/cal/.env` | `root:root`, 600 |
| `/opt/cal/.api-key` | `root:root`, 600 |
| `/opt/cal/.owner-login` | `root:root`, 600 |

Check: `bash -c 'set -a -o pipefail; . /etc/twc-natasa/offsite.env; rclone lsf "twcr2:$TWC_OFFSITE_BUCKET/nightly" --s3-no-check-bucket | tail -3'`
lists the newest `.age` files, and `age-keygen -y /etc/twc-natasa/backup.key` prints the public key the backup was
encrypted to (the old server's `twc-natasa-backup --key` printed the same).

## 5. Every tracked file in its place

From the checkout, install each `file` line of `deploy/installed-files` (scripts 755, everything else 644):

```sh
cd /opt/twc-natasa
grep -v '^#' deploy/installed-files | while read -r kind src dst; do
  [ "$kind" = file ] || continue
  case $dst in /usr/local/sbin/*) mode=755 ;; *) mode=644 ;; esac
  install -D -m "$mode" "$src" "$dst"
done
systemctl daemon-reload
```

That puts back the units with their drop-ins (the alert and the memory budgets), the deploy, backup, restore drill,
alert and drift scripts, Cal's `/opt/cal/compose.yaml` and the apex coming-soon site in `/opt/nbwc/site/` (its two pages and what they load; not `robots.txt`, `favicon-32.png` or the old `assets/` folder, which aren't tracked). The two
`caddy` lines are site blocks: paste `deploy/caddy/new.thewomenscollective.club.caddy` and
`deploy/caddy/cal.thewomenscollective.club.caddy` into `/opt/nbwc/Caddyfile` in place of any older TWC blocks, then
`caddy validate --config /opt/nbwc/Caddyfile` (in Caddy's container) and reload Caddy (README "Hosting and deploy").

## 6. Cal, empty

Load Cal's images, set their tag as `CAL_IMAGE_TAG` in `/opt/cal/.env`, and start it (README "Cal scheduling").

The images come from R2, where the nightly backup keeps the current and the previous tag's (README "Cal's images"):

```sh
twc-natasa-cal-images --restore          # the newest tag; --restore <tag> for another
```

It downloads the archive to `/var/tmp` (its size free there), decrypts it with the backup key from step 4, `docker
load`s both images, checks each image id against the one recorded with the archive (`ok   cal-web:<tag> sha256:…`)
and ends with the tag to set as `CAL_IMAGE_TAG`. To list what R2 holds: `bash -c 'set -a; . /etc/twc-natasa/offsite.env;
rclone lsl "twcr2:$TWC_OFFSITE_BUCKET/cal-images"'`. The
restore drill in step 7 lists Cal's dump inside `cal-postgres`, so Cal runs first:

```sh
cd /opt/cal && flock /run/lock/vps-heavy.lock docker compose -p cal up -d
```

## 7. The data, from the off-site backup

The newest night, fetched, decrypted and checked by the restore drill (README "Backup" → Restore drill). When the old
server stopped more than two days ago, give the drill `--max-age-days` with the days since:

```sh
s=$(mktemp -d /var/tmp/twc-rebuild.XXXXXX)
twc-natasa-restore-drill "$s"
```

It ends with `PASS restore drill`; its scratch folder is `$s` (new, empty and root's own, made for this rebuild), and its
`download/` holds the night decrypted. Put the app's data in place, and Cal's into its stopped web and API (an older night: README "Backup"
→ "Restore" says how to fetch and decrypt it):

```sh
d=$s/download
cp "$d"/nightly-*.db /var/lib/twc-natasa/data/twc.db &&
tar -C /var/lib/twc-natasa/data -xzf "$d"/uploads-*.tgz &&
chown -R www-data:www-data /var/lib/twc-natasa &&
cd /opt/cal && docker compose -p cal stop web api &&
docker exec -i cal-postgres pg_restore -U cal -d cal --clean --if-exists --single-transaction --exit-on-error < "$d"/cal-*.dump &&
docker compose -p cal start web api &&
rm -rf -- "$s"
```

Each line runs only if the one before it worked, and Cal's restore is one transaction: if it fails, Cal's database is
as it was, Cal's web and API stay stopped and `$s` is kept, so fix the cause and run the block again. The scratch folder
is member data, hence the last line.

## 8. The app

```sh
systemctl enable twc-natasa.service
systemctl start twc-natasa-deploy.service; journalctl -u twc-natasa-deploy -n 60
```

The first deploy builds the newest `main` as a release (the gate as `twc-build`, the migrations rehearsed on a copy of
the restored database), links it as `/opt/twc-natasa-releases/current`, starts the app and smokes it; the journal ends
with `deployed <sha>`. Then `systemctl enable --now twc-natasa-deploy.timer`.

## 9. Eve

README "Eve" → "To turn it on", steps 2 and 5 (the build in `/opt/twc-natasa/eve`, its files' owners and
`systemctl enable --now twc-eve.service`): the user, the secret and the unit are in place from steps 3 to 5. After
that, each deploy that changes `eve/` rebuilds it.

## 10. Backups, drift check and alerts on

```sh
systemctl enable --now twc-natasa-backup.timer twc-natasa-drift.timer
systemctl start twc-natasa-drift.service; journalctl -u twc-natasa-drift -n 20
twc-natasa-alert "Test alert" "Testing the TWC alert email from the rebuilt server."
```

The drift check prints that every installed file matches the repository (a line it prints instead says what to put
right: README "Drift check"); the test alert reaches the admins.

## 11. Before the traffic

On the server: `curl -s -o /dev/null -w '%{http_code}\n' http://172.18.0.1:8788/healthz` prints 200, `systemctl is-active
twc-natasa twc-eve` prints `active` twice, and `docker compose -p cal ps` shows Cal's four containers up.

## 12. DNS

In Cloudflare, point the `thewomenscollective.club` records that named the old server's address (the apex, `new`,
`cal` and the rest of the owner's) at the new one, proxied as before. Then from anywhere:
`https://new.thewomenscollective.club/healthz` answers 200, `/join` shows the form, a known admin signs in, and
`https://cal.thewomenscollective.club/events` answers 404 (README "Cal scheduling"). The uptime monitor (README
"Alerts") shows Up again.

## Afterwards

- Write the time each step took in the rehearsal log (audit P-11), and what was missing or wrong here, in a pull request.
- Make a new copy of anything in "Before you start" that was made again, and keep it where the old one was.
- The next nightly backup (04:15 UTC) and drift check (05:15 UTC) should run without an email.
