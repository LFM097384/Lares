# ember-meet · 用 Windows 自带的 SAPI(System.Speech,离线)生成模拟说话人的 WAV。不用任何云 TTS。
#   pwsh -File ember-meet/sim/make-wav.ps1 [-Lang zh|en|both] [-Out .data/ember-meet/speaker.wav] [-RepeatGapSec 4] [-Text "…"]
# -Lang 缺省 zh:一段普通话会议发言(Microsoft Huihui);en 只说英文;both 先英文后中文。
# 每句之间留 1.2 s 静音(实时字幕 / whisper VAD 好断句),整段末尾留 -RepeatGapSec 秒(假麦循环播放时分隔)。
# 输出 16 kHz / 16-bit / 单声道 PCM WAV(Chromium --use-file-for-fake-audio-capture 能读),写到 .data/(已 gitignore)。
param(
  [ValidateSet('zh', 'en', 'both')][string]$Lang = 'zh',
  [string]$Out = (Join-Path $PSScriptRoot '..\..\.data\ember-meet\speaker.wav'),
  [double]$RepeatGapSec = 4,
  [string]$Text
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
# 默认文本:虚构项目、无真实人名;提到项目、截止日期、预算数字(live 测试的内容校验靠这些词)
# 英文:约 40 s 的虚构会议片段(Ember 英文演示的「Demo Speaker」念这段):项目 Project Lantern、截止日 3 月 15 日、预算 42,000 美元、一处分歧(外包用户测试 vs 自己做)
$EnText = @(
  "Good morning, everyone. Let's start with a quick update on Project Lantern, the new library search tool.",
  "The deadline for the public beta is March fifteenth, and we can't move it.",
  'The total budget is forty-two thousand dollars, and we have spent about eighteen thousand so far.',
  'The main open question is user testing. One proposal is to hire an outside agency to run it.',
  'Honestly, I disagree with that. An agency would cost too much, and our own team could run the sessions in two weeks.',
  "Let's make the decision next Tuesday. In the meantime, someone should draft a short testing plan."
)
$ZhText = @(
  '大家好，我们先过一下星河项目的进度。',
  '后端接口这周基本完成，测试环境下周一可以交付。',
  '项目的截止日期定在十二月二十日，不能再往后推。',
  '预算方面，总共批了八万元，目前用了三万五，剩下的主要留给测试和上线。'
)
if ($Text) { if ($Lang -eq 'en') { $EnText = @($Text) } else { $ZhText = @($Text) } }

$dir = Split-Path -Parent $Out
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$syn = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = $syn.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo }
$enVoice = $voices | Where-Object { $_.Culture.Name -like 'en-*' } | Select-Object -First 1
$zhVoice = $voices | Where-Object { $_.Name -like '*Huihui*' } | Select-Object -First 1
if (-not $zhVoice) { $zhVoice = $voices | Where-Object { $_.Culture.Name -like 'zh-*' } | Select-Object -First 1 }
if ($Lang -ne 'zh' -and -not $enVoice) { throw 'no English SAPI voice installed' }
if ($Lang -ne 'en' -and -not $zhVoice) { throw 'no Chinese SAPI voice installed (Settings → Time & language → Speech → add Chinese (Simplified), voice Huihui)' }

# 每句单独 SelectVoice + Speak 到原始 PCM 流,句间/段尾补零静音,最后自己写 WAV 头。
# 注意 PowerShell 变量名不分大小写:旧版 $ZH(句子)和 $zh(语音)是同一个变量,结果念的是语音对象名而不是句子(2026-12-03 查出)。
$pcm = New-Object System.IO.MemoryStream
function Add-Silence([double]$sec) { $z = New-Object byte[] ([int]($sec * 16000) * 2); $pcm.Write($z, 0, $z.Length) }
function Add-Part($voice, [string[]]$sentences) {
  $syn.SelectVoice($voice.Name)
  for ($i = 0; $i -lt $sentences.Count; $i++) {
    $ms = New-Object System.IO.MemoryStream
    $syn.SetOutputToAudioStream($ms, $fmt)
    $syn.Speak($sentences[$i])
    $syn.SetOutputToNull()
    $a = $ms.ToArray(); $pcm.Write($a, 0, $a.Length)
    Add-Silence $(if ($i -lt $sentences.Count - 1) { 1.2 } else { $RepeatGapSec })
  }
}
Add-Silence 1.5
if ($Lang -in 'en', 'both') { Add-Part $enVoice $EnText }
if ($Lang -in 'zh', 'both') { Add-Part $zhVoice $ZhText }
$syn.Dispose()
$data = $pcm.ToArray()
$fs = [System.IO.File]::Create((Join-Path (Resolve-Path -LiteralPath $dir).Path (Split-Path -Leaf $Out)))
$w = New-Object System.IO.BinaryWriter($fs)
$w.Write([Text.Encoding]::ASCII.GetBytes('RIFF')); $w.Write([int](36 + $data.Length)); $w.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt '))
$w.Write([int]16); $w.Write([int16]1); $w.Write([int16]1); $w.Write([int]16000); $w.Write([int]32000); $w.Write([int16]2); $w.Write([int16]16)
$w.Write([Text.Encoding]::ASCII.GetBytes('data')); $w.Write([int]$data.Length); $w.Write($data); $w.Close()
$len = (Get-Item -LiteralPath $Out).Length
# 只输出元数据(文件、语言、时长),不回显句子
[pscustomobject]@{ wav = (Resolve-Path -LiteralPath $Out).Path; lang = $Lang; enVoice = $(if ($Lang -ne 'zh') { $enVoice.Name }); zhVoice = $(if ($Lang -ne 'en') { $zhVoice.Name }); bytes = $len; seconds = [math]::Round(($len - 44) / 32000, 1) } | ConvertTo-Json -Compress
