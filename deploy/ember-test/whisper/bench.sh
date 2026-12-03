#!/usr/bin/env bash
# usage: bash -s -- "<build> <model> <ctx:full|adapt>" ...
set -uo pipefail
B=/opt/whisper/bench
cd $B
CLIPS=${CLIPS:-"en1.wav zh1.wav en2.wav zh2.wav"}
PROMPT="以下是普通话的句子,使用简体中文。"
bench() {
  local build=$1 model=$2 ctx=$3
  /opt/whisper/src/$build/bin/whisper-server --host 127.0.0.1 --port 8179 -t 4 -m /opt/whisper/models/ggml-$model.bin -l auto >/tmp/wb.log 2>&1 &
  local pid=$!
  for i in $(seq 1 240); do curl -s -o /dev/null http://127.0.0.1:8179/ && break; sleep 0.5; done
  curl -s -o /dev/null -F file=@en1.wav -F response_format=json -F audio_ctx=512 http://127.0.0.1:8179/inference # warm
  for f in $CLIPS; do
    local dur=$(soxi -D $f)
    local extra=()
    if [ "$ctx" = adapt ]; then extra=(-F "audio_ctx=$(awk "BEGIN{v=int($dur*50)+64; if(v>1500)v=1500; print v}")"); fi
    local t
    t=$(curl -s -o /tmp/wo.json -w '%{time_total}' -F file=@$f -F response_format=json -F temperature=0.0 -F language=auto -F suppress_nst=true -F no_timestamps=true -F "prompt=$PROMPT" "${extra[@]}" http://127.0.0.1:8179/inference)
    local rss=$(ps -o rss= -p $pid)
    echo "RES|$build|$model|$ctx|$f|$dur|$t|$(awk "BEGIN{printf \"%.3f\", $t/$dur}")|rssMB=$((rss/1024))|$(tr -d '\n' </tmp/wo.json)"
  done
  kill $pid; wait $pid 2>/dev/null
}
for spec in "$@"; do bench $spec; done
echo BENCH_DONE
