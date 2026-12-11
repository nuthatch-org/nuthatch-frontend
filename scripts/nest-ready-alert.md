# Public nest readiness alerts

`nest-ready-alert.mjs` reads the public nest IDs and endpoints directly from
`src/data/public-nests.ts`. It makes only unauthenticated `GET /ready` requests; it never makes RPC or
admin calls. `/ready` must return HTTP 200 with a safe-integer `last_block`. An unreachable endpoint,
other status, or malformed response is bad. Address-history nests (`mode: "address_history"`) report `head` instead of
`last_block`; they are bad when they say `stalled` or list anything under `stalled_backfill`. Nests stopped on
purpose are skipped (`EXCLUDED` in the script).

Every completed run ends with one line: time, nests checked, nests with a bad reading, and alerts sent. A 200 response whose `last_block` has not changed for the
configured window is stalled only when `last_block` is behind the `/ready` response's `tip`. An unchanged
`last_block` at the tip is a quiet chain unless the runtime explicitly reports `stalled: true` or
`wedged: true`; those signals still alert after two readings. If `tip` is absent, the checker retains the
previous `last_block`-only behaviour. A frozen upstream RPC that leaves both values equal and unchanged
while the runtime reports no fault remains a blind spot; `/ready` alone cannot distinguish it from a quiet
chain.

The default stall window is 15 minutes (900 seconds). It is always at least three times the
`freshness.poll_interval_secs` reported by that nest. Set `NUTHATCH_STALL_WINDOW_MS` to change the default,
or edit `STALL_OVERRIDES` in the script for a per-nest value. Poll intervals up to five minutes and the
proposed 15-minute mpamm-monad interval therefore get windows of at least 15 and 45 minutes. Two
consecutive bad readings are required. One alert is sent on becoming bad and one on recovery; an unchanged
bad state is quiet.

```sh
# Print transitions without delivering them; state is still recorded.
node scripts/nest-ready-alert.mjs --dry-run

# Normal scheduled operation (the variable's value must stay out of files and logs).
NUTHATCH_ALERT_WEBHOOK=... node scripts/nest-ready-alert.mjs

# Deliver an unconditional message prefixed TEST, then run the normal checks.
NUTHATCH_ALERT_WEBHOOK=... node scripts/nest-ready-alert.mjs --test

npm test
```

Alerts are Discord webhook messages using the username **Nuthatch Alerter**, the convention identified in
the operations brief. State defaults to `.nest-ready-alert-state.json` and the last completed run timestamp
to `.nest-ready-alert-state.json.last-run`; override those with `NUTHATCH_ALERT_STATE_FILE` and
`NUTHATCH_ALERT_LAST_RUN_FILE`. Failed delivery does not mark an alert as notified and is retried on the next
run. Set `NUTHATCH_ALERT_HEARTBEAT_URL` to an external uptime-monitor HTTP(S) URL; it is pinged after each
completed run, even if readiness checks or delivery fail. Configure that monitor to alert when its heartbeat
is late, for example after three missed 15-minute runs. The last-run file also records completion for manual
inspection; neither this script nor an installed timer notices its own host stopping; the heartbeat below does.

Example systemd **user** timer (write these files yourself; the checker installs nothing):

```ini
# ~/.config/systemd/user/nuthatch-nest-alert.service
[Unit]
Description=Check public Nuthatch nest readiness

[Service]
Type=oneshot
WorkingDirectory=/srv/nuthatch-frontend
EnvironmentFile=/srv/nuthatch-frontend/nest-alert.env
ExecStart=/usr/bin/node scripts/nest-ready-alert.mjs
```

```ini
# ~/.config/systemd/user/nuthatch-nest-alert.timer
[Unit]
Description=Check public Nuthatch nest readiness every 15 minutes

[Timer]
OnCalendar=*:0/15
Persistent=true

[Install]
WantedBy=timers.target
```

A user timer only survives logout and reboot with lingering on (`loginctl enable-linger`).

Keep the environment file private and give it `NUTHATCH_ALERT_WEBHOOK` and optionally
`NUTHATCH_ALERT_HEARTBEAT_URL`. Enable with `systemctl --user enable --now nuthatch-nest-alert.timer`.
Alternatively, after securely exporting the environment outside the crontab, use this cron line:

```cron
*/15 * * * * cd /srv/nuthatch-frontend && /usr/bin/node scripts/nest-ready-alert.mjs
```

## Heartbeat: noticing that this host stopped

The alert runs on one machine (Jimmy). After each completed check it records a heartbeat on the Helsinki
server over Tailscale; Helsinki's cron posts to Discord once when the heartbeat is 45 minutes old and once
when it returns. It reuses the webhook file of the older dead-man check (`/etc/nuthatch/deadman_discord_webhook_url`)
and does not touch that check. It does not cover both machines failing together.

| File here | Installed as |
| --- | --- |
| `nest-alert-heartbeat.sh` | Helsinki `/usr/local/bin/nest-alert-heartbeat` (0755) |
| `nest-alert-heartbeat.cron` | Helsinki `/etc/cron.d/nest-alert-heartbeat` (0644) |
| `nest-alert-heartbeat.conf` | Jimmy `~/.config/systemd/user/nuthatch-nest-alert.service.d/heartbeat.conf` |

### Install

1. Jimmy: `ssh-keygen -t ed25519 -N '' -C nest-alert-heartbeat -f ~/.ssh/nest-alert-heartbeat`. The private key never leaves Jimmy.
2. Helsinki: install the script, run `nest-alert-heartbeat record`, then install the cron file.
3. Helsinki: back up `/root/.ssh/authorized_keys`, then append one line, using the new **public** key:
   `restrict,from="100.83.44.63",command="/usr/local/bin/nest-alert-heartbeat record" ssh-ed25519 ... nest-alert-heartbeat`
4. Jimmy: write `100.82.188.91 ` followed by Helsinki's `/etc/ssh/ssh_host_ed25519_key.pub` (read over an already trusted
   connection) to `~/.ssh/nest-alert-heartbeat.known_hosts`.
5. Jimmy: install the drop-in, then `systemctl --user daemon-reload`.

To send messages marked `TEST`, `touch /var/lib/nest-alert-heartbeat/test` on Helsinki, and delete it afterwards.
Delivery and message ids are logged: `journalctl -t nest-alert-heartbeat`.

### Remove

In this order, so that removal does not page:

1. Helsinki: `rm /etc/cron.d/nest-alert-heartbeat`
2. Jimmy: `rm ~/.config/systemd/user/nuthatch-nest-alert.service.d/heartbeat.conf && systemctl --user daemon-reload`
3. Helsinki: `sed -i '/ nest-alert-heartbeat$/d' /root/.ssh/authorized_keys`
4. Helsinki: `rm -r /usr/local/bin/nest-alert-heartbeat /var/lib/nest-alert-heartbeat`
5. Jimmy: `rm ~/.ssh/nest-alert-heartbeat ~/.ssh/nest-alert-heartbeat.pub ~/.ssh/nest-alert-heartbeat.known_hosts`

## Existing monitoring

This checkout documents Prometheus alert rules for self-hosted nests in `docs/operate/metrics` and `/ready`
as the public readiness signal, but contains no public-nest checker. The operations brief identifies a
`nuthatch-hosted` alerter posting as “Nuthatch Alerter” to Discord `#nuthatch-alerts`; that repository and
its actual message/webhook payload were not publicly accessible when this was written.
