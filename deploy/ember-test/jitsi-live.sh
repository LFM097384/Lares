#!/usr/bin/env bash
# ember-test · 对本机自建 Jitsi(https://107-173-80-39.sslip.io,Let's Encrypt 证书)跑 ember-jitsi 实况测试(LLM = DeepSeek,绝不用 DashScope)。
# 以 ember 用户在 /opt/lares 里跑:
#   bash deploy/ember-test/jitsi-live.sh                         # 纯文字(--asr off),随机房间
#   bash deploy/ember-test/jitsi-live.sh --asr whisper                # 本地 whisper,缺省 consent off(人人视为已同意,不发「同意」,回答公开)
#   bash deploy/ember-test/jitsi-live.sh --asr whisper --consent on   # 旧行为:测试用户先「@炉灵 同意」,旁听者不同意 → 旁听者不转写
#   其余参数原样传给 ember-jitsi/tool/live-selfhost.mjs(--room、--whisper-lang zh、--speak-sec 90 …)
# 结果:/opt/lares/.data/jitsi-live/<时间戳>/{summary.txt,chat.log,events.jsonl,bot.stderr.log}
# DeepSeek env 从 /etc/ember/ember.env 加载(sudo 读,只进本进程环境,不打印、不落盘);任何 *DASHSCOPE* 变量都会被丢掉。
# whisper 模式的语音:测试用户 = .data/ember-meet/speaker.wav(中文,make-wav.ps1 -Lang zh);没有就拼 /opt/whisper/bench/{zh1,zh2}.wav;
# 旁听者 = /opt/whisper/bench/neg.wav(英文)。都没有就用 espeak-ng 现合成(机器音,识别率差一些)。
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f /etc/profile.d/ember-meet.sh ] && . /etc/profile.d/ember-meet.sh
set -a; . <(sudo cat /etc/ember/ember.env); set +a
for v in $(env | grep -o '^[A-Za-z_]*DASHSCOPE[A-Za-z_]*' || true); do unset "$v"; done
export JITSI_URL="${JITSI_URL:-https://107-173-80-39.sslip.io}"
unset EMBER_JITSI_INSECURE_TLS JITSI_INSECURE   # 真证书:严格校验 TLS
ASR=off
prev=""
for a in "$@"; do [ "$prev" = "--asr" ] && ASR="$a"; prev="$a"; done
extra=()
if [ "$ASR" = whisper ]; then
  W=.data/jitsi-live/wav
  mkdir -p "$W"
  B=/opt/whisper/bench
  Z=.data/ember-meet/speaker.wav   # 中文会议发言:ember-meet/sim/make-wav.ps1 -Lang zh(SAPI Huihui)生成后 scp 上来
  # 测试用户只说中文;每次重建(不复用旧的中英混合 speaker.wav)
  if [ -f "$Z" ]; then
    sox "$Z" -r 16000 -c 1 -b 16 "$W/speaker.wav"
  elif [ -f $B/zh1.wav ] && [ -f $B/zh2.wav ]; then
    sox -n -r 16000 -c 1 -b 16 "$W/s1.wav" trim 0 1.0
    sox -n -r 16000 -c 1 -b 16 "$W/s4.wav" trim 0 4.0
    sox "$W/s1.wav" $B/zh1.wav "$W/s1.wav" $B/zh2.wav "$W/s4.wav" "$W/speaker.wav"
    rm -f "$W"/s?.wav
  else
    espeak-ng -v cmn -s 145 -w "$W/z.wav" "大家好，我们先过一下星河项目的进度。项目的截止日期定在十二月二十日。预算总共批了八万元。"
    sox "$W/z.wav" -r 16000 -c 1 -b 16 "$W/speaker.wav" pad 1 4
    rm -f "$W/z.wav"
  fi
  if [ ! -f "$W/neg.wav" ]; then
    if [ -f $B/neg.wav ]; then
      sox -n -r 16000 -c 1 -b 16 "$W/s1.wav" trim 0 1.0
      sox -n -r 16000 -c 1 -b 16 "$W/s4.wav" trim 0 4.0
      sox "$W/s1.wav" $B/neg.wav "$W/s4.wav" "$W/neg.wav"
      rm -f "$W"/s?.wav
    else
      espeak-ng -v en-gb -s 145 -w "$W/n.wav" "This is the second participant. I have not agreed to anything, so please do not write this down."
      sox "$W/n.wav" -r 16000 -c 1 -b 16 "$W/neg.wav" pad 1 4
      rm -f "$W/n.wav"
    fi
  fi
  extra=(--wav "$PWD/$W/speaker.wav" --neg-wav "$PWD/$W/neg.wav")
  curl -s -o /dev/null --max-time 3 "${EMBER_WHISPER_URL:-http://127.0.0.1:8178}/" || { echo "whisper-server not reachable (systemctl status ember-whisper)"; exit 1; }
fi
exec xvfb-run -a -s "-screen 0 1366x860x24" node ember-jitsi/tool/live-selfhost.mjs --headful "${extra[@]}" "$@"
