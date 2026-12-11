#!/usr/bin/env bash
# Dead-man check for the host that runs nest-ready-alert.mjs. Installed on the second server:
# `record` is the forced command of that host's SSH key, `check` runs from cron every minute.
# `record` must never read SSH_ORIGINAL_COMMAND: the key may do this and nothing else.
set -uo pipefail
umask 077

DIR=${NEST_HEARTBEAT_DIR:-/var/lib/nest-alert-heartbeat}
HOOK_FILE=${NEST_HEARTBEAT_WEBHOOK_FILE:-/etc/nuthatch/deadman_discord_webhook_url}
MAX_AGE=${NEST_HEARTBEAT_MAX_AGE:-2700} # three missed 15-minute runs

page() {
  local hook reply id prefix=
  hook=$(cat "$HOOK_FILE") || return 1
  [ -e "$DIR/test" ] && prefix='TEST '
  # The URL goes in on stdin so it never shows in the process list.
  reply=$(printf 'url = "%s?wait=true"\n' "$hook" | curl -fsS -m 10 -K - -H 'Content-Type: application/json' \
    -d "{\"username\":\"Nuthatch Alerter\",\"content\":\"$prefix$1\"}") || return 1
  id=$(printf '%s' "$reply" | grep -oE '"id": *"[0-9]+"' | head -1 | grep -oE '[0-9]+')
  echo "sent message ${id:-unknown}: $prefix$1"
}

check() {
  local last age was now
  # A missing heartbeat counts as lost, never as healthy.
  last=$(date -r "$DIR/last" +%s 2>/dev/null) || last=0
  age=$(($(date +%s) - last))
  was=$(cat "$DIR/state" 2>/dev/null || echo up)
  if [ "$age" -lt "$MAX_AGE" ]; then now=up; else now=down; fi
  [ "$now" = "$was" ] && return 0
  if [ "$now" = up ]; then
    page "🟢 nest alert host: heartbeat is back; public-nest readiness checks are completing" || return 1
  elif [ "$last" = 0 ]; then
    page "🔴 nest alert host: no heartbeat recorded; public-nest readiness is not being watched" || return 1
  else
    page "🔴 nest alert host: no completed check for $((age / 60)) minutes; public-nest readiness is not being watched" || return 1
  fi
  echo "$now" >"$DIR/state"
}

mkdir -p "$DIR" || exit 1
case "${1:-}" in
  record) touch "$DIR/last" ;;
  check) check ;;
  *) echo "usage: $0 record|check" >&2; exit 2 ;;
esac
