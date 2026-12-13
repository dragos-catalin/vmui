#!/bin/sh
# Unlock + mount the encrypted data partition at boot.
#
# The key lives on the PC, not here (root is a different disk on this Pi, so a stolen
# microSD - or a stolen Pi - yields an encrypted blob and no key). This asks the PC's
# keyserver on the LAN. If it does not answer (PC off, or the Pi moved to another network)
# the partition simply stays unmounted: the root filesystem is untouched, so the Pi boots
# normally and you can unlock by hand from Vatra/SSH:
#
#   printf '%s' '<key from .private/pi-data.key>' | sudo cryptsetup luksOpen --key-file - /dev/mmcblk0p1 cryptdata
#   sudo mount /srv/data
#   sudo systemctl start docker
#
# Installed to /usr/local/bin/luks-unlock
set -e

DEV=/dev/mmcblk0p1
NAME=cryptdata
TOKEN_FILE=/etc/luks-keyserver.token
SERVER_FILE=/etc/luks-keyserver.host
RETRIES=30

if [ -e "/dev/mapper/$NAME" ]; then
  echo "$NAME is already open"
  mountpoint -q /srv/data || mount /srv/data
  exit 0
fi

if [ ! -f "$TOKEN_FILE" ]; then echo "missing $TOKEN_FILE"; exit 1; fi
if [ ! -f "$SERVER_FILE" ]; then echo "missing $SERVER_FILE"; exit 1; fi
TOKEN=$(cat "$TOKEN_FILE")
SERVER=$(cat "$SERVER_FILE")
# The host file holds the address; accept it with or without the port, because an address
# without one silently sends this to port 80 (where nothing answers, so it just hangs).
case "$SERVER" in
  *:*) ;;
  *) SERVER="$SERVER:8788" ;;
esac

i=0
opened=0
while [ "$i" -lt "$RETRIES" ]; do
  KEY=$(curl -fsS -m 5 -H "Authorization: Bearer $TOKEN" "http://$SERVER/key" 2>/dev/null || true)
  if [ -n "$KEY" ]; then
    if printf '%s' "$KEY" | cryptsetup luksOpen --key-file - "$DEV" "$NAME"; then
      opened=1
      break
    fi
    echo "the keyserver answered but the key did not open $DEV"
    exit 1
  fi
  i=$((i + 1))
  sleep 2
done

if [ "$opened" -ne 1 ]; then
  echo "the keyserver at $SERVER did not answer after $RETRIES tries; unlock by hand"
  exit 1
fi

mount /srv/data
echo "$NAME opened and /srv/data mounted"
