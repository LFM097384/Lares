#!/usr/bin/env bash
# ember-test · 安装 / 更新 Ember Hub。由 deploy.ps1 在服务器上以 root 运行;幂等。
#   install.sh <release 目录> [域名]
# 做的事:用户 ember-hub、目录、第一个邀请码、systemd 服务、Jitsi web 容器里 nginx 的一个站点、Let's Encrypt 证书。
# 不动 ufw / sshd / ember-docker-guard,不发布新端口。改服务器上已有的文件之前先备份到 /root/ember-hub-backup/。
set -euo pipefail
REL=${1:?release dir}; HOST=${2:-hub.107-173-80-39.sslip.io}
JITSI_HOST=107-173-80-39.sslip.io; WEB=jitsi-web-1; CFG=/opt/jitsi/.jitsi-meet-cfg/web
D=$REL/deploy/ember-hub; BK=/root/ember-hub-backup/$(date -u +%Y%m%dT%H%M%SZ)
say() { echo "[install] $*"; }
code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$@" || true; }

# ---------- 用户、目录、设置 ----------
id ember-hub >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin ember-hub
chown -R root:root "$REL"; chmod -R u=rwX,go=rX "$REL"
install -d -m 755 /opt/ember-hub /opt/ember-hub/releases
install -d -o root -g ember-hub -m 750 /etc/ember-hub
# socket 目录:hub 写,容器里的 nginx(uid/gid 1000)进;setgid 让 socket 归 1000 组
install -d -o ember-hub -g 1000 -m 2750 /var/lib/ember-hub-sock
if [ ! -e /etc/ember-hub/hub.env ]; then
  sed "s#__HOST__#$HOST#" "$D/hub.env.example" > /etc/ember-hub/hub.env; say "wrote /etc/ember-hub/hub.env"
fi
chown root:root /etc/ember-hub/hub.env; chmod 644 /etc/ember-hub/hub.env
install -m 755 "$D/ember-hub-ctl.mjs" /usr/local/sbin/ember-hub-ctl
if [ ! -s /etc/ember-hub/codes.json ]; then ember-hub-ctl codes new "first" >/dev/null; say "created the first invite code (read it with: ember-hub-ctl codes)"; fi

# ---------- 服务 ----------
PREV=$(readlink -f /opt/ember-hub/current 2>/dev/null || true)
switch() { ln -sfn "$1" /opt/ember-hub/current.new && mv -T /opt/ember-hub/current.new /opt/ember-hub/current; install -m 644 "$1/deploy/ember-hub/ember-hub.service" /etc/systemd/system/ember-hub.service; systemctl daemon-reload; systemctl restart ember-hub; }
healthy() { for _ in $(seq 1 30); do [ "$(code --unix-socket /var/lib/ember-hub-sock/hub.sock http://hub/api/config)" = 200 ] && return 0; sleep 0.5; done; return 1; }
switch "$REL"; systemctl enable ember-hub >/dev/null 2>&1
if ! healthy; then
  journalctl -u ember-hub -n 15 --no-pager | cut -c1-300
  if [ -n "$PREV" ] && [ "$PREV" != "$REL" ] && [ -d "$PREV" ]; then say "new release does not answer: back to $(basename "$PREV")"; switch "$PREV"; healthy || true; fi
  exit 1
fi
say "service up: $(basename "$REL")"

# ---------- nginx(在 Jitsi web 容器里) ----------
if ! docker inspect "$WEB" --format '{{range .Mounts}}{{.Destination}} {{end}}' | grep -qw /ember-hub; then
  install -d -m 700 "$BK"; cp -a /opt/jitsi/docker-compose.override.yml "$BK/" 2>/dev/null || true
  say "mounting the socket directory into $WEB (the container is recreated once); backup in $BK"
  install -m 644 "$REL/deploy/ember-test/invite/docker-compose.override.yml" /opt/jitsi/docker-compose.override.yml
  (cd /opt/jitsi && docker compose up -d --no-deps web 2>&1 | tail -2)
  for _ in $(seq 1 60); do [ "$(code https://$JITSI_HOST/)" = 200 ] && break; sleep 1; done
fi
SITE=ember-hub.conf; LIVE=/run/web/config/nginx/site-confs
render() { sed "s/__HOST__/$HOST/g" "$D/nginx.conf"; }
apply() { # stdin → 站点文件;检查不过就还原,绝不让 Jitsi 的 nginx 带着坏配置重启
  local tmp old; tmp=$(mktemp); old=$(mktemp); cat > "$tmp"
  if [ -f "$CFG/nginx/site-confs/$SITE" ]; then cp "$CFG/nginx/site-confs/$SITE" "$old"; fi
  docker exec -i "$WEB" sh -c "cat > $LIVE/$SITE" < "$tmp"
  if docker exec "$WEB" nginx -t -c /run/web/config/nginx/nginx.conf >/tmp/ember-hub-nginx.log 2>&1; then
    install -d -o 1000 -g 1000 "$CFG/nginx/site-confs"; install -o 1000 -g 1000 -m 644 "$tmp" "$CFG/nginx/site-confs/$SITE"
    docker exec "$WEB" /command/s6-svc -h /run/service/nginx; sleep 1; rm -f "$tmp" "$old"
  else
    tail -3 /tmp/ember-hub-nginx.log
    if [ -s "$old" ]; then docker exec -i "$WEB" sh -c "cat > $LIVE/$SITE" < "$old"; else docker exec "$WEB" rm -f $LIVE/$SITE; fi
    rm -f "$tmp" "$old"; say "nginx refused the site; nothing changed"; exit 1
  fi
}
CERT=/opt/jitsi/.jitsi-meet-cfg/storage/web/acme-certs/$HOST
if [ ! -s "$CERT/fullchain.pem" ]; then
  render | sed '/^#TLS/,$d' | apply
  say "asking Let's Encrypt for $HOST"
  docker exec "$WEB" sh -c "mkdir -p /storage/acme-webroot /storage/acme-certs/$HOST && export LE_WORKING_DIR=/storage/acme.sh && \
    { /storage/acme.sh/acme.sh --issue --server letsencrypt -d $HOST --webroot /storage/acme-webroot || [ \$? -eq 2 ]; } && \
    /storage/acme.sh/acme.sh --install-cert -d $HOST --key-file /storage/acme-certs/$HOST/key.pem --fullchain-file /storage/acme-certs/$HOST/fullchain.pem --reloadcmd '/command/s6-svc -h /run/service/nginx'" > /tmp/ember-hub-acme.log 2>&1 || { tail -5 /tmp/ember-hub-acme.log; exit 1; }
  chmod 600 "$CERT/key.pem"
fi
render | apply

# ---------- 检查 ----------
ok=1
for u in "https://$HOST/" "https://$HOST/api/config" "https://$JITSI_HOST/" "https://$JITSI_HOST/ember/healthz"; do c=$(code "$u"); echo "  $c $u"; [ "$c" = 200 ] || ok=0; done
# 只留最近 5 个版本(当前和上一个总在)
ls -1dt /opt/ember-hub/releases/*/ | sed 's#/$##' | tail -n +6 | while read -r r; do [ "$r" = "$(readlink -f /opt/ember-hub/current)" ] || [ "$r" = "$PREV" ] || rm -rf -- "$r"; done
[ $ok = 1 ] && say "done: https://$HOST" || { say "something does not answer; see above"; exit 1; }
