#!/usr/bin/env bash
# ember-test · 本地 ASR:在 /opt/whisper 下编译 whisper.cpp(CPU + OpenBLAS)、下载多语言模型、装 ember-whisper.service。
# 以 root 跑,幂等:
#   Get-Content -Raw deploy/ember-test/whisper/build.sh | ssh ember-test "tr -d '\r' | bash -s"
# 模型文件不进 git;whisper-server 只绑 127.0.0.1:8178,以系统用户 whisper 运行。
set -euo pipefail
TAG=${WHISPER_TAG:-v1.9.6}
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq cmake git libopenblas-dev pkg-config sox espeak-ng >/dev/null
id whisper >/dev/null 2>&1 || useradd --system --home-dir /opt/whisper --shell /usr/sbin/nologin whisper
mkdir -p /opt/whisper/models /opt/whisper/bench
cd /opt/whisper
[ -d src ] || git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp src
cd src
git describe --tags
# 这台机器是 Ivy Bridge(E5-2680 v2:有 AVX,没有 AVX2/FMA);OpenBLAS 版比纯 ggml CPU 版快 ~10%
cmake -B build-blas -DCMAKE_BUILD_TYPE=Release -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=OpenBLAS -DWHISPER_BUILD_TESTS=OFF -DWHISPER_SDL2=OFF >/dev/null
cmake --build build-blas -j4 --config Release 2>&1 | tail -1
cd /opt/whisper/models
for m in base small small-q5_1 large-v3-turbo-q5_0; do
  f=ggml-$m.bin
  if [ ! -s "$f" ]; then curl -fsSL -o "$f.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$f" && mv -f "$f.part" "$f"; fi
done
ls -la /opt/whisper/models
chown -R whisper:whisper /opt/whisper
install -m 644 /opt/lares/deploy/ember-test/whisper/ember-whisper.service /etc/systemd/system/ember-whisper.service
systemctl daemon-reload
systemctl enable ember-whisper.service >/dev/null
systemctl restart ember-whisper.service
for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:8178/ && break; sleep 1; done
systemctl --no-pager --lines=3 status ember-whisper.service | head -5
ss -ltnp | grep 8178
