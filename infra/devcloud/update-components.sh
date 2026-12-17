#!/usr/bin/env bash
# devcloud workspace component updater (owner ask 2026-12-17: cloud images never updated).
#
# WHY: a Linux workspace VM boots the stock ubuntu-2404-lts-amd64 image and then installs its
# toolchain PER BOOT (see agentq cloud/workspace-startup.sh). Nothing ever upgrades that toolchain
# afterwards: apt packages, docker (on CI-image-derived workspaces), pulled images and the odd
# curl-installed binary keep the version they got at first boot. Chrome / docker-ce / gh / tailscale
# come from third-party apt repos that unattended-upgrades does NOT cover (security pocket only),
# so they can sit at a pre-CVE version for the whole life of a workspace.
#
# WHAT: idempotent daily updater. Refreshes ONLY what this workspace actually has:
#   - apt: apt-get update + noninteractive dist-upgrade (force-confold), bounded
#   - gcloud: `gcloud components update --quiet` only when a gcloud SDK exists (it does not on
#     today's images - jobs read secrets over the metadata token/REST - so this is a guarded no-op)
#   - docker: re-pull every image already present (moving tags like pgvector:pg17 refresh, pinned
#     digests are no-ops, locally built images are kept) + prune dangling layers; skipped entirely
#     when there is no docker binary or no running daemon
# Deliberately NOT touched (would change the environment under a job or a repo pin): node/pnpm
# (metadata-pinned, repos use packageManager), rustup toolchains (repos pin rust-toolchain.toml),
# Flutter/Android SDK (installed at a pinned version on purpose), the runner-agent (metadata-driven).
# No reboot: kernel/libc upgrades take effect on the next GCP stop/start.
#
# JOB SAFETY: everything that can restart a service (dist-upgrade, gcloud, docker pull) is gated on
# a busy check - the SAME signal the runner-agent publishes: the GCS marker ws/<ws>/busy (TTL <= 300 s,
# refreshed while a job runs), plus two local fallbacks (running docker containers; 1-min load above
# nproc/4). Busy => that step is skipped and named in the SUMMARY; the timer reruns the next day.
# `--force` bypasses the gate for a manual maintenance window.
#
# ROOT: apt/systemd need root. The script re-execs itself through `sudo -n` when available; run it
# directly as root (the systemd service does). `--dry-run` works unprivileged.
#
# USAGE (on a workspace VM):
#   sudo /opt/devcloud/update-components.sh --run          # update now (what the timer runs)
#   sudo /opt/devcloud/update-components.sh --run --force  # update even while a job runs
#        /opt/devcloud/update-components.sh --dry-run      # print what would change, change nothing
#   sudo /opt/devcloud/update-components.sh --install      # (re)write units + enable the daily timer
#
# Log: /var/log/devcloud-update.log (also stderr/stdout). Exactly ONE line starts with `SUMMARY `:
#   SUMMARY ts=<iso> mode=<run|dry-run|install> lock=<free|busy> busy=<none|why> apt=<...>
#           gcloud=<...> docker=<...> prune=<...>
# Every step is bounded with `timeout`; a failing step is reported, never aborts the rest.
set -uo pipefail

SELF="$(readlink -f "$0" 2>/dev/null || echo "$0")"
LOG="/var/log/devcloud-update.log"
INSTALL_PATH="/opt/devcloud/update-components.sh"
UNIT_SVC="/etc/systemd/system/devcloud-update.service"
UNIT_TIMER="/etc/systemd/system/devcloud-update.timer"
LOCK="/run/devcloud-update.lock"
LOAD_FRACTION=4   # busy when 1-min load > nproc / LOAD_FRACTION

ORIG_ARGS=("$@")   # kept for the sudo re-exec below (the parse loop consumes "$@")
MODE="run"; FORCE=0; DRY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --run) MODE="run" ;;
    --install) MODE="install" ;;
    --dry-run) DRY="1" ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,40p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

# --- root re-exec (mutating modes only; --dry-run may run unprivileged). BEFORE the log
# redirect: the re-exec'd copy sets up its own tee, and inheriting this one would double
# every line in the log.
if [ "$(id -u)" -ne 0 ] && [ -z "$DRY" ]; then
  if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    exec sudo -n "$SELF" "${ORIG_ARGS[@]}"
  fi
  echo "SUMMARY ts=$(date -Is) mode=$MODE skipped:needs-root (no passwordless sudo; run as root)"
  echo "needs root: run \`sudo $SELF ${ORIG_ARGS[*]}\` or as root" >&2
  exit 3
fi

# --- logging: append, capped, so a daily timer cannot fill the 300 GB disk. A non-root
# --dry-run may not be able to write /var/log; fall back to a temp file rather than lose
# the SUMMARY. Everything on stdout lands in the log through the tee below.
if ! ( : >>"$LOG" ) 2>/dev/null; then LOG="${TMPDIR:-/tmp}/devcloud-update.log"; fi
if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG" 2>/dev/null || echo 0)" -gt 5242880 ]; then
  tail -c 1048576 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG" || true
fi
exec > >(tee -a "$LOG") 2>&1
RUN_MODE="$MODE"; [ -n "$DRY" ] && RUN_MODE="$MODE-dry"
echo "=== devcloud-update $(date -Is) mode=$RUN_MODE force=$FORCE self=$SELF"

md() { curl -fsS -m 5 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" 2>/dev/null || true; }
step() { echo "--- step: $*"; }

# --- single-instance lock (timer + a manual run must not overlap). /run is root-writable only;
# a non-root --dry-run uses TMPDIR. flock exit 1 means "held" -> another run is live.
if [ "$(id -u)" -ne 0 ] && [ ! -w "$(dirname "$LOCK")" ]; then LOCK="${TMPDIR:-/tmp}/devcloud-update.lock"; fi
if ( : >"$LOCK" ) 2>/dev/null; then
  exec 9>"$LOCK"
  if command -v flock >/dev/null 2>&1 && ! flock -n 9; then
    echo "SUMMARY ts=$(date -Is) mode=$RUN_MODE lock=busy skipped:another-run"
    exit 0
  fi
fi

# ---------------------------------------------------------------- busy check
# Authoritative: the runner-agent's own ws/<ws>/busy marker (see runner-agent.mjs markBusy: it is
# refreshed while a job runs and carries an `until` timestamp; TTL <= 300 s so a wedged marker
# self-expires). Fallbacks: running job containers, then 1-min load.
busy_reason() {
  local bucket ws token raw until_e now_e
  bucket="$(md devcloud-bucket)"; ws="$(md devcloud-ws)"
  if [ -n "$bucket" ] && [ -n "$ws" ]; then
    token="$(curl -fsS -m 5 -H 'Metadata-Flavor: Google' \
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' 2>/dev/null \
      | sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
    if [ -n "$token" ]; then
      raw="$(curl -fsS -m 5 -H "Authorization: Bearer $token" \
        "https://storage.googleapis.com/storage/v1/b/$bucket/o/ws%2F$ws%2Fbusy?alt=media" 2>/dev/null || true)"
      until_e="$(printf '%s' "$raw" | sed -n 's/.*"until"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
      now_e="$(date +%s)"
      if [ -n "$until_e" ] && [ "$(date -d "$until_e" +%s 2>/dev/null || echo 0)" -gt "$now_e" ]; then
        echo "job:$(printf '%s' "$raw" | sed -n 's/.*"job"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
        return 0
      fi
    fi
  fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    local n; n="$(docker ps -q 2>/dev/null | wc -l)"
    if [ "$n" -gt 0 ]; then echo "containers:$n"; return 0; fi
  fi
  local load nproc
  load="$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)"
  nproc="$(nproc 2>/dev/null || echo 1)"
  if awk -v l="$load" -v n="$nproc" -v f="$LOAD_FRACTION" 'BEGIN { exit !(l > (n / f)) }'; then
    echo "load:$load/$nproc"; return 0
  fi
  return 1
}

BUSY_WHY="$(busy_reason)"
if [ -n "$BUSY_WHY" ]; then
  echo "busy check: $BUSY_WHY (steps that can restart a service will be skipped$([ "$FORCE" = 1 ] && echo ' UNLESS --force'))"
else
  echo "busy check: idle"
fi
gated() { [ "$FORCE" = 1 ] && return 0; [ -z "$BUSY_WHY" ]; }
gate_label() { [ "$FORCE" = 1 ] && echo "forced" || echo "skipped:busy(${BUSY_WHY})"; }

SUMMARY="SUMMARY ts=$(date -Is) mode=$RUN_MODE busy=${BUSY_WHY:-none}"

# ---------------------------------------------------------------- --install
write_units() {  # the single source of the units: --install drops exactly this
  cat <<'EOF'
[Unit]
Description=devcloud daily component update (apt/gcloud/docker)
Documentation=file:///opt/devcloud/update-components.sh
After=network-online.target
Wants=network-online.target
ConditionPathExists=/opt/devcloud/update-components.sh

[Service]
Type=oneshot
ExecStart=/opt/devcloud/update-components.sh --run
Nice=10
IOSchedulingClass=idle
TimeoutStartSec=3600
EOF
}

write_timer() {
  cat <<'EOF'
# generated by update-components.sh --install; do not edit on the VM
[Unit]
Description=daily devcloud component update
[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=true
[Install]
WantedBy=timers.target
EOF
}

if [ "$MODE" = "install" ]; then
  step "install (script -> $INSTALL_PATH, units -> /etc/systemd/system, enable timer)"
  if [ -n "$DRY" ]; then
    echo "dry-run: would install $SELF -> $INSTALL_PATH (755)"
    echo "dry-run: would write $UNIT_SVC:"
    write_units | sed 's/^/    /'
    echo "dry-run: would write $UNIT_TIMER:"
    write_timer | sed 's/^/    /'
    echo "dry-run: would run: systemctl daemon-reload; systemctl enable --now devcloud-update.timer"
    echo "SUMMARY ts=$(date -Is) mode=$RUN_MODE lock=free apt=install-only gcloud=install-only docker=install-only prune=install-only"
    exit 0
  fi
  if [ -f "$SELF" ] && ! cmp -s "$SELF" "$INSTALL_PATH" 2>/dev/null; then
    install -d -m 0755 /opt/devcloud
    install -m 0755 "$SELF" "$INSTALL_PATH"
    echo "installed script: $INSTALL_PATH"
  else
    echo "script already current: $INSTALL_PATH"
  fi
  { echo "# generated by update-components.sh --install ($(date -Is)); do not edit on the VM"
    write_units
  } > "$UNIT_SVC"
  write_timer > "$UNIT_TIMER"
  systemctl daemon-reload
  systemctl enable --now devcloud-update.timer >/dev/null 2>&1
  echo "timer: $(systemctl is-enabled devcloud-update.timer 2>&1)/$(systemctl is-active devcloud-update.timer 2>&1), next: $(systemctl list-timers devcloud-update.timer --no-pager 2>/dev/null | sed -n 2p)"
  echo "$SUMMARY lock=free apt=install-only gcloud=install-only docker=install-only prune=install-only"
  exit 0
fi

# ---------------------------------------------------------------- apt
step "apt-get update${DRY:+ (dry-run: lists only)}"
if [ -n "$DRY" ] || [ "$(id -u)" -eq 0 ]; then
  timeout 300 apt-get update -qq || echo "apt update rc=$? (continuing on the stale lists)"
else
  echo "not root: skipping apt-get update, simulating on the current lists"
fi

APT_CAND="$(apt-get -s dist-upgrade 2>/dev/null | awk '/^Inst /{n++} END{print n+0}')"
if [ -n "$DRY" ]; then
  APT_PART="candidates:$APT_CAND"
  echo "dry-run: $APT_CAND package(s) would be upgraded:"
  apt-get -s dist-upgrade 2>/dev/null | grep '^Inst ' | head -20 | sed 's/^/  /'
elif ! gated; then
  APT_PART="$(gate_label)"
  echo "apt dist-upgrade skipped: busy ($BUSY_WHY)"
else
  step "apt-get dist-upgrade ($APT_CAND candidate(s))"
  DEBIAN_FRONTEND=noninteractive timeout 1800 apt-get -y \
    -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=120 dist-upgrade \
    || echo "apt dist-upgrade rc=$?"
  APT_PART="upgraded:$APT_CAND"
fi

# ---------------------------------------------------------------- gcloud (only when the SDK exists)
if ! command -v gcloud >/dev/null 2>&1; then
  GCLOUD_PART="absent"
  echo "gcloud SDK not installed - skipping (jobs read secrets over the metadata token/REST)"
elif [ -n "$DRY" ]; then
  GCLOUD_PART="dry-run:$(gcloud --version 2>/dev/null | head -1 | awk '{print $NF}')"
elif ! gated; then
  GCLOUD_PART="$(gate_label)"
else
  step "gcloud components update"
  G_OLD="$(gcloud --version 2>/dev/null | awk '/Google Cloud SDK/ {print $4}')"
  timeout 600 gcloud components update --quiet >/dev/null 2>&1; G_RC=$?
  G_NEW="$(gcloud --version 2>/dev/null | awk '/Google Cloud SDK/ {print $4}')"
  if [ "$G_OLD" = "$G_NEW" ] && [ "$G_RC" -ne 0 ]; then
    GCLOUD_PART="skipped:rc($G_RC, distro-managed?)"
  else
    GCLOUD_PART="${G_OLD:-?}->${G_NEW:-?}"
  fi
fi

# ---------------------------------------------------------------- docker (only when present + daemon up)
if ! command -v docker >/dev/null 2>&1 || ! timeout 15 docker info >/dev/null 2>&1; then
  DOCKER_PART="nodocker"
  echo "docker absent or daemon not up - skipping image refresh and prune"
  PRUNE_PART="nodocker"
elif [ -n "$DRY" ]; then
  PRUNE_PART="dry-run"
  DOCKER_PART="dry-run:$(docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -v '<none>' | wc -l)-images"
  echo "dry-run: would re-pull those images (moving tags only change) and prune dangling layers"
else
  PRUNE_OUT="$(timeout 300 docker image prune -f 2>&1 | tail -1)"
  PRUNE_PART="$(printf '%s' "$PRUNE_OUT" | sed -n 's/.*Total reclaimed space: //p')"
  [ -n "$PRUNE_PART" ] || PRUNE_PART="0B"
  if ! gated; then
    DOCKER_PART="$(gate_label)"
  else
    step "docker image refresh (re-pull every image already present; capped at 12)"
    N_REF=0; N_SAME=0
    while IFS= read -r ref; do
      [ -n "$ref" ] || continue
      OLD_ID="$(timeout 15 docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null | cut -c1-12)"
      if timeout 600 docker pull -q "$ref" >/dev/null 2>&1; then
        NEW_ID="$(timeout 15 docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null | cut -c1-12)"
        if [ "$OLD_ID" != "$NEW_ID" ]; then
          N_REF=$((N_REF + 1)); echo "  refreshed $ref ${OLD_ID:-?}->${NEW_ID:-?}"
        else
          N_SAME=$((N_SAME + 1)); echo "  current   $ref @${NEW_ID:-?}"
        fi
      else
        echo "  kept      $ref (pull failed: locally built or registry unreachable)"
      fi
    done <<<"$(docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -v '<none>' | head -12)"
    DOCKER_PART="refreshed:$N_REF/same:$N_SAME"
  fi
fi

echo "$SUMMARY apt=$APT_PART gcloud=$GCLOUD_PART docker=$DOCKER_PART prune=$PRUNE_PART"
exit 0
