#!/usr/bin/env bash
# Ember(炉灵)测试服务器 · 幂等初始化脚本(Ubuntu 24.04,以 root 运行;可反复跑)。
# 不含任何密钥:LLM key 只放在 /etc/ember/ember.env(本脚本只建占位文件,已存在则不动)。
#
#   Get-Content -Raw deploy/ember-test/bootstrap.sh | ssh ember-test "tr -d '\r' | bash -s"
#
# 可选环境变量:
#   EMBER_SKIP_SSHD=1     不改 sshd(首次跑时先跳过,确认 ember 用户能用 key 登录后再跑一遍)
#   EMBER_SKIP_UPGRADE=1  跳过 apt full-upgrade
#   EMBER_SKIP_BROWSER=1  跳过 Playwright/Chromium/Xvfb/PulseAudio
#   EMBER_REPO_URL        默认 https://github.com/LFM097384/Lares.git
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
say() { printf '\n[bootstrap] %s\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "run as root"; exit 1; }

APP_USER=ember
APP_DIR=/opt/lares
REPO_URL="${EMBER_REPO_URL:-https://github.com/LFM097384/Lares.git}"

# ---------- 1. base ----------
say "apt update / upgrade"
apt-get update -qq
if [ "${EMBER_SKIP_UPGRADE:-0}" != "1" ]; then
  apt-get -y -qq -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold full-upgrade
fi
apt-get install -y -qq unattended-upgrades ufw fail2ban python3-systemd curl ca-certificates gnupg git build-essential jq

say "unattended-upgrades"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

say "timezone UTC, hostname ember-test"
timedatectl set-timezone UTC
hostnamectl set-hostname ember-test
grep -qE '^127\.0\.1\.1\s+ember-test' /etc/hosts || echo '127.0.1.1 ember-test' >> /etc/hosts

say "swapfile 2G"
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
fi
swapon --show=NAME --noheadings | grep -qx /swapfile || swapon /swapfile
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab

say "user $APP_USER (key = root's authorized_keys, passwordless sudo)"
id "$APP_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos '' "$APP_USER" >/dev/null
usermod -aG sudo "$APP_USER"
echo "$APP_USER ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/90-ember
chmod 440 /etc/sudoers.d/90-ember
visudo -cf /etc/sudoers.d/90-ember >/dev/null
install -d -m 700 -o "$APP_USER" -g "$APP_USER" "/home/$APP_USER/.ssh"
touch "/home/$APP_USER/.ssh/authorized_keys"
if [ -s /root/.ssh/authorized_keys ]; then
  while IFS= read -r k; do
    [ -n "$k" ] || continue
    grep -qxF "$k" "/home/$APP_USER/.ssh/authorized_keys" || echo "$k" >> "/home/$APP_USER/.ssh/authorized_keys"
  done < /root/.ssh/authorized_keys
fi
chown "$APP_USER:$APP_USER" "/home/$APP_USER/.ssh/authorized_keys"
chmod 600 "/home/$APP_USER/.ssh/authorized_keys"

if [ "${EMBER_SKIP_SSHD:-0}" != "1" ]; then
  say "sshd hardening (00-ember.conf sorts before 50-cloud-init / 99-ctrl; first value wins)"
  [ -s /root/.ssh/authorized_keys ] && [ -s "/home/$APP_USER/.ssh/authorized_keys" ] \
    || { echo "refusing to disable password auth: authorized_keys empty"; exit 1; }
  cat > /etc/ssh/sshd_config.d/00-ember.conf <<'EOF'
# Ember test server: key-only login. Sorts first, so it beats 50-cloud-init.conf / 99-ctrl.conf.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
EOF
  sshd -t
  systemctl reload ssh
fi

say "ufw (22/tcp first, then enable)"
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 10000/udp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null

say "fail2ban (sshd, systemd backend)"
cat > /etc/fail2ban/jail.d/ember-sshd.local <<'EOF'
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
systemctl enable fail2ban >/dev/null 2>&1
systemctl restart fail2ban

# ---------- 2. runtime ----------
say "Node 24 (NodeSource)"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "24" ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs
fi
node --version

say "/etc/ember (env file: root:root 600; placeholder only if missing)"
install -d -m 700 -o root -g root /etc/ember
if [ ! -f /etc/ember/ember.env ]; then
  cat > /etc/ember/ember.env <<'EOF'
# Ember test server env. DeepSeek only. Never commit this file.
LARES_AI_LLM_KEY=REPLACE_ME
LARES_AI_LLM_BASE_URL=https://api.deepseek.com
LARES_AI_LLM_MODEL=deepseek-flash
EOF
fi
chown root:root /etc/ember/ember.env
chmod 600 /etc/ember/ember.env

cat > /etc/profile.d/ember-meet.sh <<'EOF'
# ember-meet runtime paths (no secrets)
export EMBER_PLAYWRIGHT_DIR="$HOME/.ember-meet/node_modules/playwright"
export EMBER_MEET_PROFILE="$HOME/.ember-meet/profile"
export EMBER_MEMORY_DIR="$HOME/.ember-meet/memory"
EOF

# ---------- 3. code ----------
say "repo -> $APP_DIR (owner $APP_USER)"
install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  if [ -z "$(ls -A "$APP_DIR")" ]; then
    sudo -u "$APP_USER" git clone -q "$REPO_URL" "$APP_DIR"
  else
    # 目录里已有 git archive 解出的文件:原地初始化成仓库并对齐到 origin/main
    sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && git init -q && git remote add origin '$REPO_URL' && git fetch -q origin && git reset -q --hard origin/main && git branch -q -M main && git branch -q -u origin/main"
  fi
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

say "npm install (server/ provides ws etc. for the ember-* packages)"
for d in server ember ember-meet ember-jitsi ember-desk ember-zoom ember-lares; do
  [ -f "$APP_DIR/$d/package.json" ] || continue
  # 没有 lock 的包(ember-* 都没有 npm 依赖)不生成 package-lock.json,保持工作区干净
  if [ -f "$APP_DIR/$d/package-lock.json" ]; then cmd="npm ci"; else cmd="npm install --no-package-lock"; fi
  # ember-desk 的 Windows 专属部分(托盘/协议注册)没有 npm 依赖,--omit=optional 足够
  sudo -u "$APP_USER" bash -c "cd '$APP_DIR/$d' && $cmd --no-audit --no-fund --omit=optional --loglevel=error" || say "WARN: $cmd failed in $d"
done

# ---------- 2b. browser runtime ----------
if [ "${EMBER_SKIP_BROWSER:-0}" != "1" ]; then
  say "Playwright Chromium + Xvfb + PulseAudio + CJK fonts (ember-meet/env/setup-wsl.sh as $APP_USER)"
  sudo -iu "$APP_USER" bash "$APP_DIR/ember-meet/env/setup-wsl.sh"
fi

say "done. reboot-required: $([ -f /var/run/reboot-required ] && echo yes || echo no)"
