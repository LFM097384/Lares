#!/usr/bin/env bash
# ember-test · 对本机自建 Jitsi(https://107.173.80.39)跑 ember-jitsi 实况测试(LLM = DeepSeek,绝不用 DashScope)。
# 以 ember 用户在 /opt/lares 里跑:
#   bash deploy/ember-test/jitsi-live.sh                         # 纯文字(--asr off),随机房间
#   bash deploy/ember-test/jitsi-live.sh --asr whisper           # 本地 whisper:测试用户说中英文、旁听者不同意(EMBER_CONSENT=on)
#   bash deploy/ember-test/jitsi-live.sh --asr whisper --consent off   # 同意开关关:人人都转写
#   其余参数原样传给 ember-jitsi/tool/live-selfhost.mjs(--room、--whisper-lang zh、--speak-sec 90 …)
# 结果:/opt/lares/.data/jitsi-live/<时间戳>/{summary.txt,chat.log,events.jsonl,bot.stderr.log}
# DeepSeek env 从 /etc/ember/ember.env 加载(sudo 读,只进本进程环境,不打印、不落盘);任何 *DASHSCOPE* 变量都会被丢掉。
# whisper 模式的语音:/opt/whisper/bench/{en1,zh1,neg}.wav(deploy/ember-test/whisper/make-clips.ps1 用 Windows SAPI 离线合成后 scp 上来);
# 没有就用 espeak-ng 现合成(机器音,识别率差一些)。
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f /etc/profile.d/ember-meet.sh ] && . /etc/profile.d/ember-meet.sh
set -a; . <(sudo cat /etc/ember/ember.env); set +a
for v in $(env | grep -o '^[A-Za-z_]*DASHSCOPE[A-Za-z_]*' || true); do unset "$v"; done
export JITSI_URL="${JITSI_URL:-https://107.173.80.39}"
export EMBER_JITSI_INSECURE_TLS=1
ASR=off
prev=""
for a in "$@"; do [ "$prev" = "--asr" ] && ASR="$a"; prev="$a"; done
extra=()
if [ "$ASR" = whisper ]; then
  W=.data/jitsi-live/wav
  mkdir -p "$W"
  B=/opt/whisper/bench
  if [ ! -f "$W/speaker.wav" ] || [ ! -f "$W/neg.wav" ]; then
    if [ -f $B/en1.wav ] && [ -f $B/zh1.wav ] && [ -f $B/neg.wav ]; then
      sox -n -r 16000 -c 1 -b 16 "$W/s1.wav" trim 0 1.0
      sox -n -r 16000 -c 1 -b 16 "$W/s2.wav" trim 0 1.5
      sox -n -r 16000 -c 1 -b 16 "$W/s4.wav" trim 0 4.0
      sox "$W/s1.wav" $B/en1.wav "$W/s2.wav" $B/zh1.wav "$W/s4.wav" "$W/speaker.wav"
      sox "$W/s1.wav" $B/neg.wav "$W/s4.wav" "$W/neg.wav"
      rm -f "$W"/s?.wav
    else
      espeak-ng -v en-us -s 145 -w "$W/e.wav" "Hello everyone. I think we should move the product launch to next Friday, and keep the budget under five thousand dollars."
      espeak-ng -v cmn -s 145 -w "$W/z.wav" "大家好。我建议读书会改到每周三晚上，预算控制在五百元以内。"
      espeak-ng -v en-gb -s 145 -w "$W/n.wav" "This is the second participant. I have not agreed to anything, so please do not write this down."
      sox "$W/e.wav" "$W/z.wav" -r 16000 -c 1 -b 16 "$W/speaker.wav" pad 1 4
      sox "$W/n.wav" -r 16000 -c 1 -b 16 "$W/neg.wav" pad 1 4
      rm -f "$W/e.wav" "$W/z.wav" "$W/n.wav"
    fi
  fi
  extra=(--wav "$PWD/$W/speaker.wav" --neg-wav "$PWD/$W/neg.wav")
  curl -s -o /dev/null --max-time 3 "${EMBER_WHISPER_URL:-http://127.0.0.1:8178}/" || { echo "whisper-server not reachable (systemctl status ember-whisper)"; exit 1; }
fi
exec xvfb-run -a -s "-screen 0 1366x860x24" node ember-jitsi/tool/live-selfhost.mjs --headful "${extra[@]}" "$@"
