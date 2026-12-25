# Rebuilding the server

How to bring the site back on a new VPS from this repository and the off-site backup, when the old server is gone.
Everything the server runs from the repository is listed in `deploy/installed-files`; everything else it needs is a
secret or data, listed under "Before you start". The README sections named here hold the detail and the reasons; this
page is the order. Run every step as root on the new server unless it says otherwise.

What this restores: the app at `thewomenscollective.club` (and its old address `new.thewomenscollective.club`, which sends its pages there), its database and uploads (as of the last nightly
backup, so up to a day is lost), Cal at `cal.thewomenscollective.club` with its database, Eve, the deploy, the nightly
backup, the drift check and the alerts. What it does not: the server's other projects (`/opt/nbwc` is the owner's
stack; only the TWC blocks of its Caddyfile come from here), and anything newer than the last backup.

## Before you start

These live outside the repository. Without each one, the step that needs it can't be done:

| What | Where it goes | Used by |
|---|---|---|
| The age backup key (the copy kept off the server) | `/etc/twc-natasa/backup.key` | decrypting the off-site backup (step 7) |
| The R2 token for `twc-natasa-backups` (or a new one: README "Backup" → Install, step 3) | `/etc/twc-natasa/offsite.env` | fetching the backup (step 7), the nightly backup |
| The app's server env: `APP_URL`, `DATA_DIR`, `BETTER_AUTH_SECRET`, `CF_EMAIL_*`, `EMAIL_FROM`, `HOST`, `PORT`, `NODE_ENV`, `SITE_PIN`, `ADMIN_ALERT_TO`, `ADMIN_EMAILS`, `CAL_*`, `GOOGLE_*`, `BEEHIIV_*`, `EVE_SHARED_SECRET` | `/etc/twc-natasa/app.env` | the app, the alerts |
| Eve's env: `EVE_SHARED_SECRET`, `FIREWORKS_API_KEY` | `/etc/twc-natasa/eve.env` | Eve |
| The outside monitor's heartbeat URLs, if it has them (optional: without the file nothing pings) | `/etc/twc-natasa/heartbeats.env` | the deploy's and the backup's heartbeats (README "Alerts") |
| Cal's secrets | `/opt/cal/.env`, `/opt/cal/.api-key`, `/opt/cal/.owner-login` | Cal |
| Cal's images (`cal-web:<tag>`, `cal-api:<tag>`, the tag being `CAL_IMAGE_TAG`), built by the fork's `twc-vps-images.yml` workflow | loaded into Docker | Cal (step 6) |
| Cloudflare (DNS for `thewomenscollective.club`, R2) and GitHub (this repository) | the owner's accounts | steps 7 and 12 |

`BETTER_AUTH_SECRET` must be the old one: a new one signs everyone out and breaks every emailed link already sent. The
rest can be made again if lost (a new R2 token, a new `EVE_SHARED_SECRET` in both files, Cloudflare's email token),
except the backup key: without it the off-site backup can't be read, and the rebuild starts from an empty database.

Cal's images are the one thing here with no lasting copy (found in the 2026-12-07 rehearsal): the workflow keeps them
as run artifacts for 3 days only, and the nightly backup doesn't hold them. Step 6 says how to get them back.

## 1. The server

Ubuntu 24.04. Then:

```sh
apt-get update && apt-get install -y git sqlite3 curl jq rclone age zstd unzip docker.io docker-compose-v2
```

The owner's `/opt/nbwc` stack (Caddy and the Docker network whose gateway is `172.18.0.1`, the address the app and Cal
listen on) comes back first, from wherever the owner keeps it; it is not in this repository. Until it does, the network
alone is enough for every step up to DNS: `docker network create --subnet 172.18.0.0/16 --gateway 172.18.0.1
nbwc_default` (the stack's own `nbwc_default`, so its compose file takes it over when it comes back).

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
- bun at `/usr/bin/bun`: `bun-linux-x64.zip` from the `bun-v$BUN` release on GitHub, checked against that release's
  `SHASUMS256.txt`, its `bun` copied to `/usr/bin/bun`.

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
chgrp www-data /etc/twc-natasa && chmod 750 /etc/twc-natasa && chmod 700 /opt/cal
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
| `/etc/twc-natasa/heartbeats.env` (shape: `deploy/twc-natasa/heartbeats.env.example`) | `root:root`, 600 |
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
alert and drift scripts, Cal's `/opt/cal/compose.yaml` and the apex's old static coming-soon copy in `/opt/nbwc/site/` (its two pages and what they load; not `robots.txt`, `favicon-32.png` or the old `assets/` folder, which aren't tracked; nothing serves it since the apex move, the app's PIN gate serves the release's copy, but the drift check still names it until its lines are retired). The three
`caddy` lines are site blocks: paste `deploy/caddy/thewomenscollective.club.caddy` (the app),
`deploy/caddy/new.thewomenscollective.club.caddy` (the same block under the old name) and `deploy/caddy/cal.thewomenscollective.club.caddy` into `/opt/nbwc/Caddyfile` in place of any older TWC blocks, then
`caddy validate --config /opt/nbwc/Caddyfile` (in Caddy's container) and reload Caddy (README "Hosting and deploy").

## 6. Cal, empty

Load Cal's images, set their tag as `CAL_IMAGE_TAG` in `/opt/cal/.env`, and start it (README "Cal scheduling"). The
images come from one of four places, the first that works:

1. **The R2 archive**, where the nightly backup keeps the current and the previous tag's (README "Cal's images"):
   `twc-natasa-cal-images --restore` (the newest tag; `--restore <tag>` for another). It downloads the archive to
   `/var/tmp` (its size free there), decrypts it with the backup key from step 4, `docker load`s both images, checks
   each loaded image id against the one recorded with the archive (`ok   cal-web:<tag> sha256:…`) and ends with the tag to set
   as `CAL_IMAGE_TAG`. To list what R2 holds: `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone lsl
   "twcr2:$TWC_OFFSITE_BUCKET/cal-images"'`.
2. **The workflow's artifacts**, when its last run (fork `TeddyJubu/cal-scheduling`, workflow "TWC VPS images", branch
   `deploy/twc-vps`) is less than 3 days old: download `cal-web` and `cal-api` (`gh run download <run> -n cal-web -n cal-api`
   on any machine with GitHub access; it puts each in a folder of its own, `cal-web/` and `cal-api/`), copy
   `cal-web/cal-web.tar.zst` and `cal-api/cal-api.tar.zst` to the server, and there
   `zstd -dc cal-web.tar.zst | docker load` and the same for `cal-api`. The tag is the run's commit.
3. **The old server, while it still answers**, server to server (17 GB; never through a laptop). On the new server make a
   key used only for this (`ssh-keygen -t ed25519 -N '' -f /root/cal-copy`); on the old server keep a copy of
   `/root/.ssh/authorized_keys`, then add the key on a line of its own (`printf '\n%s\n' …`: the file may not end in a newline) as `from="<new server's address>",restrict,command="nice -n19 ionice -c3 docker save cal-web:<tag> cal-api:<tag> | zstd -T1 -3" <key>`.
   Then on the new server, detached so a dropped session doesn't stop it:
   `setsid nohup sh -c 'ssh -i /root/cal-copy root@<old server> | zstd -d | docker load > /root/cal-copy.log 2>&1' &`
   (about 12 minutes; the old server's load rises from the disk reads, its pages stay fast). Afterwards put the copy of
   `authorized_keys` back on the old server and delete `/root/cal-copy*`.
4. **Build them again**: a push to the fork's `deploy/twc-vps` branch runs the workflow (about 13 minutes, when the fork's
   Actions run; a re-run of an old run can sit queued), then as in 2.

Without the images the site, the restore and Eve still come back; Cal's web and API (RSVPs, the event pages' Cal data)
wait for them, and step 7's block stops at its `docker compose -p cal start web api` line with `$s` kept, so run that
line and the `rm` after them once they're loaded.

The restore drill in step 7 lists Cal's dump inside `cal-postgres`, so Cal runs first (only `postgres` and `redis` without
the images: `docker compose -p cal up -d postgres redis`):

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

The data folder then holds `twc.db`, `uploads/` and `roster/`. Not in the backup, by design: `uploads/covers/` (the app
downloads event covers again) and `demo-cache/` (README "Demo data": refill it with the seed script if the preview needs it).

## 8. The app

```sh
systemctl enable twc-natasa.service
systemctl start twc-natasa-deploy.service; journalctl -u twc-natasa-deploy -n 60
```

The first deploy builds the newest `main` as a release (the gate as `twc-build`, the migrations rehearsed on a copy of
the restored database), links it as `/opt/twc-natasa-releases/current`, starts the app and smokes it; the journal ends
with `deployed <sha>`. Then `systemctl enable --now twc-natasa-deploy.timer`.

The gate runs the whole test suite: about 15 of the deploy's 25 minutes on a 2 vCPU server. A failed gate records the
commit in `/var/lib/twc-natasa-deploy/failed-sha` and every later run skips it ("skipping failed <sha>"): after fixing the
cause (or for a test that failed only on this server's speed, after its fix is on `main`), `rm` that file and start the
deploy again.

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

On a rehearsal ("Rehearsing on a scratch server" below) enable only `twc-natasa-drift.timer` (the backup timer
writes into the real bucket) and skip the test alert (its email keys are blank, so it fails).

## 11. Before the traffic

On the server: `curl -s -o /dev/null -w '%{http_code}\n' http://172.18.0.1:8788/healthz` prints 200, `systemctl is-active
twc-natasa twc-eve` prints `active` twice, and `docker compose -p cal ps` shows Cal's four containers up.

## 12. DNS

In Cloudflare, point the `thewomenscollective.club` records that named the old server's address (the apex, `new`,
`cal` and the rest of the owner's) at the new one, proxied as before. Then from anywhere:
`https://thewomenscollective.club/healthz` answers 200, `/join` shows the form, a known admin signs in,
`https://new.thewomenscollective.club/about` answers a 301 to the same path on the apex, and
`https://cal.thewomenscollective.club/events` answers 404 (README "Cal scheduling"). The uptime monitor (README
"Alerts") shows Up again.

## Rehearsing on a scratch server

The rehearsal (audit P-11) runs these steps on a throwaway server with the live secrets, so before step 8 it must not be
able to reach anyone: in `app.env` blank `CF_EMAIL_ACCOUNT_ID`, `CF_EMAIL_API_TOKEN`, `BEEHIIV_API_KEY`,
`BEEHIIV_PUBLICATION_ID`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; in `eve.env` blank `FIREWORKS_API_KEY`; in
`/opt/cal/.env` point `EMAIL_SERVER_HOST` at `127.0.0.1` and blank `EMAIL_SERVER_USER`, `EMAIL_SERVER_PASSWORD` and the
Stripe keys. Then drop what leaves the box: `iptables` and `ip6tables` `OUTPUT` rules that let `www-data` and `twc-eve`
reach only loopback and private addresses (`-m owner --uid-owner`), and a `DOCKER-USER` rule dropping containers' traffic
to anything outside `172.16.0.0/12`. Leave `twc-build` out of them (the gate installs packages). Once the restore has read the backup, delete
`offsite.env` (its R2 token can write into the real bucket). Skip step 12, never
enable `twc-natasa-backup.timer` or the deploy timer, open no port to the world, and
delete the server when done.

## Afterwards

- Write the time each step took in the rehearsal log (audit P-11), and what was missing or wrong here, in a pull request.
- Make a new copy of anything in "Before you start" that was made again, and keep it where the old one was.
- The next nightly backup (04:15 UTC) and drift check (05:15 UTC) should run without an email.

## Rehearsal log

**2026-12-07** (audit P-11). Empty Ubuntu 24.04 server, 2 vCPU (Xeon 8259CL), 7.6 GiB; newest backup 20261207; app
`12aa712`. From empty to `/healthz` 200: 2 h 52 min, almost all of it the defects below. The steps themselves took
about 33 minutes, with the Cal image copy running beside the deploy.

| Step | Took | As written? |
|---|---|---|
| 1 | 41 s (+ the network, 7 s) | the network wasn't here: now in step 1 |
| 2 | 15 s | bun wasn't checked: now it is |
| 3 | 3 s | `/etc/twc-natasa` and `/opt/cal` were left world-readable: now set |
| 4 | about 1.5 min with its checks | yes |
| 5 | 4 s | yes (the Caddy blocks validated, not served) |
| 6 | 13 s for Postgres and Redis; images 11 min 49 s | the artifacts had expired and a re-run stayed queued: copied from the old server, now in step 6 |
| 7 | drill 10 s, data 5 s | yes |
| 8 | 11 min | three gates failed first (16–24 min each) on tests too slow for this CPU, fixed in #146 and #147; the retry needs `failed-sha` removed: now in step 8 |
| 9 | 41 s | yes |
| 10 | 4 s | yes (the backup timer left off: a rehearsal) |
| 11 | checked | yes |
| 12 | skipped | a rehearsal |
