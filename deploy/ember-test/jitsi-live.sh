#!/usr/bin/env bash
# ember-test · 对本机自建 Jitsi(https://107.173.80.39)跑 ember-jitsi 实况测试(纯文字,无 ASR,LLM = DeepSeek)。
# 以 ember 用户在 /opt/lares 里跑:
#   bash deploy/ember-test/jitsi-live.sh                 # 随机房间,headful Chromium 跑在 xvfb-run 里
#   bash deploy/ember-test/jitsi-live.sh --room my-room  # 其余参数原样传给 ember-jitsi/tool/live-selfhost.mjs
# 结果:/opt/lares/.data/jitsi-live/<时间戳>/{summary.txt,chat.log,events.jsonl,bot.stderr.log}
# DeepSeek env 从 /etc/ember/ember.env 加载(sudo 读,只进本进程环境,不打印、不落盘);任何 *DASHSCOPE* 变量都会被丢掉。
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f /etc/profile.d/ember-meet.sh ] && . /etc/profile.d/ember-meet.sh
set -a; . <(sudo cat /etc/ember/ember.env); set +a
for v in $(env | grep -o '^[A-Za-z_]*DASHSCOPE[A-Za-z_]*' || true); do unset "$v"; done
export JITSI_URL="${JITSI_URL:-https://107.173.80.39}"
export EMBER_JITSI_ASR=off
export EMBER_JITSI_INSECURE_TLS=1
exec xvfb-run -a -s "-screen 0 1366x860x24" node ember-jitsi/tool/live-selfhost.mjs --headful "$@"
