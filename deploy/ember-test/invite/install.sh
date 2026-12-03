#!/usr/bin/env bash
# ember-test · 装邀请服务:ember-invite.service(用户 ember,127.0.0.1:8190 + unix socket)、
# Jitsi web nginx 的 /ember/ 反代(custom-meet.conf + docker-compose.override.yml)、邀请码 /etc/ember/invite.env。
# 以 root 跑,幂等(邀请码已存在就不动;要换码:删掉 /etc/ember/invite.env 再跑,或手改后 systemctl restart ember-invite):
#   Get-Content -Raw deploy/ember-test/invite/install.sh | ssh ember-test "tr -d '\r' | bash -s"
# 不开新端口,不动 ufw / sshd / ember-docker-guard。前提:deploy/ember-test/whisper/build.sh 已跑过。
set -euo pipefail
D=/opt/lares/deploy/ember-test/invite
CFG=/opt/jitsi/.jitsi-meet-cfg/web
install -d -o ember -g ember -m 750 /var/lib/ember-invite /var/lib/ember-invite/sock
if [ ! -s /etc/ember/invite.env ]; then
  ( umask 077; printf '# ember-invite 邀请码。不要提交、不要打印。\nEMBER_INVITE_CODE=%s\n' "$(openssl rand -base64 18 | tr '+/' '-_' | tr -d '=\n')" > /etc/ember/invite.env )
  echo "generated /etc/ember/invite.env"
fi
chown root:root /etc/ember/invite.env
chmod 600 /etc/ember/invite.env
install -m 644 $D/ember-invite.service /etc/systemd/system/ember-invite.service
systemctl daemon-reload
systemctl enable ember-invite.service >/dev/null
systemctl restart ember-invite.service
for i in $(seq 1 30); do [ -S /var/lib/ember-invite/sock/invite.sock ] && break; sleep 0.5; done
ls -la /var/lib/ember-invite/sock
# nginx:/config/nginx/custom-meet.conf 由 web 镜像启动脚本追加到 meet.conf
install -d -o 1000 -g 1000 $CFG/nginx
install -o 1000 -g 1000 -m 644 $D/custom-meet.conf $CFG/nginx/custom-meet.conf
install -m 644 $D/docker-compose.override.yml /opt/jitsi/docker-compose.override.yml
cd /opt/jitsi
docker compose up -d --no-deps --force-recreate web
for i in $(seq 1 60); do curl -s -o /dev/null -w '%{http_code}' https://107-173-80-39.sslip.io/ember/healthz | grep -q 200 && break; sleep 1; done
echo "healthz via nginx: $(curl -s https://107-173-80-39.sslip.io/ember/healthz)"
docker compose ps --format '{{.Service}} {{.Status}} {{.Ports}}'
