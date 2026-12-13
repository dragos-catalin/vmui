#!/usr/bin/env bash
# Serve the Forgejo git forge at https://git.dragoscatalin.ro from the Pi.
#   1. lego (DNS-01 via the existing Brivio ACME hook) issues the cert for the host.
#   2. Append a Caddy site block (idempotent, marked) mapping the host -> 127.0.0.1:3000.
#   3. Add a daily renewal cron that copies the new cert and reloads Caddy.
# Does NOT touch the existing home.dragoscatalin.ro block. Idempotent; re-run safely.
#
#   DOMAIN (default git.dragoscatalin.ro)  LAN_IP (default 192.168.100.232)
#   FORGE_PORT (default 3000)
set -euo pipefail
DOMAIN="${DOMAIN:-git.dragoscatalin.ro}"
LAN_IP="${LAN_IP:-192.168.100.232}"
FORGE_PORT="${FORGE_PORT:-3000}"
STATE=/srv/homepi/publish
cd "$STATE"

LE_EMAIL=$(sudo cat "$STATE"/.lego/accounts/*/*/account.json | python3 -c 'import sys,json;print(json.load(sys.stdin)["email"])')
echo "lego account email: $LE_EMAIL"
LEGO_ARGS="run --accept-tos --email $LE_EMAIL --dns exec --dns.resolvers 80.97.27.170:53,80.97.27.78:53 -d $DOMAIN --renew-days 30"
LEGO_ENV="EXEC_PATH=/usr/local/bin/brivio-acme-hook EXEC_PROPAGATION_TIMEOUT=300 EXEC_POLLING_INTERVAL=5"

echo "== lego: issue/renew $DOMAIN =="
sudo env $LEGO_ENV lego $LEGO_ARGS --no-random-sleep 2>&1 | tail -4
sudo chown -R "$USER" "$STATE/.lego"
CRT="$STATE/.lego/certificates/$DOMAIN.crt"
KEY="$STATE/.lego/certificates/$DOMAIN.key"
test -f "$CRT" || { echo "lego did not produce $CRT" >&2; exit 1; }
sudo install -m644 -o caddy -g caddy "$CRT" /etc/caddy/git.crt
sudo install -m600 -o caddy -g caddy "$KEY" /etc/caddy/git.key

echo "== caddy: ensure the git vhost =="
sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%Y%m%d%H%M%S)"
# drop any previous marked block, then append the current one
sudo sed -i '/# >>> git-vhost/,/# <<< git-vhost/d' /etc/caddy/Caddyfile
sudo tee -a /etc/caddy/Caddyfile >/dev/null <<EOF

# >>> git-vhost
https://$DOMAIN {
	bind $LAN_IP
	tls /etc/caddy/git.crt /etc/caddy/git.key
	encode zstd gzip
	reverse_proxy 127.0.0.1:$FORGE_PORT {
		header_up X-Forwarded-Proto https
		header_up X-Real-IP {remote_host}
		header_up Host {host}
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
	}
	log {
		output file /var/log/caddy/git-access.log {
			roll_size 10mb
			roll_keep 3
		}
	}
}
# <<< git-vhost
EOF
sudo mkdir -p /var/log/caddy && sudo chown caddy:caddy /var/log/caddy
if sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
	sudo systemctl reload caddy || sudo systemctl restart caddy
	echo "caddy reloaded"
else
	echo "CADDY CONFIG INVALID - restoring backup, not reloading" >&2
	sudo cp "$(ls -t /etc/caddy/Caddyfile.bak-* | head -1)" /etc/caddy/Caddyfile
	exit 1
fi

echo "== renewal cron for $DOMAIN =="
sudo tee /usr/local/bin/git-cert-renew >/dev/null <<EOF
#!/usr/bin/env bash
set -e
cd $STATE
before=\$(stat -c %Y '$CRT')
env $LEGO_ENV lego $LEGO_ARGS >>/var/log/git-cert-renew.log 2>&1 || { echo "\$(date -Is) lego failed" >>/var/log/git-cert-renew.log; exit 1; }
[ "\$(stat -c %Y '$CRT')" = "\$before" ] && exit 0
cp '$CRT' /etc/caddy/git.crt; cp '$KEY' /etc/caddy/git.key; chown caddy:caddy /etc/caddy/git.*; chmod 600 /etc/caddy/git.key
systemctl reload caddy
echo "\$(date -Is) renewed + caddy reloaded" >>/var/log/git-cert-renew.log
EOF
sudo chmod 700 /usr/local/bin/git-cert-renew
echo '40 4 * * * root /usr/local/bin/git-cert-renew' | sudo tee /etc/cron.d/git-cert-renew >/dev/null

echo "done: https://$DOMAIN -> 127.0.0.1:$FORGE_PORT (cert + vhost ready)"
echo "NOTE: the DNS A record $DOMAIN -> $LAN_IP must exist for the name to resolve."
