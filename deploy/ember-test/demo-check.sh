#!/usr/bin/env bash
# ember-test · one-command smoke test of the English demo flow, through the real invite service:
#   https://107-173-80-39.sslip.io/ember/api/start (lang=en, demo speaker) → a simulated "Checker" joins, reads the chat,
#   asks "@Ember what is the budget?", gets the minutes released, ends the meeting. Prints PASS/FAIL per step.
# Run as ember in /opt/lares:   bash deploy/ember-test/demo-check.sh [--url https://…] [--question "@Ember …"]
# The invite code is read from /etc/ember/invite.env via sudo into this process only; it is never printed.
# Needs: ember-invite.service, ember-whisper.service, .data/ember-meet/demo-en.wav (make-wav.ps1 -Lang en on Windows).
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f /etc/profile.d/ember-meet.sh ] && . /etc/profile.d/ember-meet.sh
set -a; . <(sudo cat /etc/ember/invite.env); set +a
for v in $(env | grep -o '^[A-Za-z_]*DASHSCOPE[A-Za-z_]*' || true); do unset "$v"; done
unset EMBER_JITSI_INSECURE_TLS JITSI_INSECURE   # trusted Let's Encrypt certificate: strict TLS
export JITSI_URL="${JITSI_URL:-https://107-173-80-39.sslip.io}"
exec xvfb-run -a -s "-screen 0 1366x860x24" node ember-jitsi/tool/demo-check.mjs --headful "$@"
#
