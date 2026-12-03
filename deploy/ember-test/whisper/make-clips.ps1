# ember-test · 用 Windows 自带 SAPI(离线,不用云 TTS)生成 whisper 基准 / 实况测试用的语音片段(16 kHz 单声道 PCM WAV)。
#   pwsh -File deploy/ember-test/whisper/make-clips.ps1 [-Out .data/whisper-clips]
#   然后 scp .data/whisper-clips/*.wav ember-test:/opt/whisper/bench/
# en1/zh1 = 实况测试里「测试用户」说的话;neg = 不同意的第二个模拟用户说的话;en2/zh2 = 额外基准。
param([string]$Out = (Join-Path $PSScriptRoot '..\..\..\.data\whisper-clips'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$dir = $Out
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$items = @(
  @{ f = 'en1'; v = 'Microsoft Zira Desktop'; t = 'Hello everyone. I think we should move the product launch to next Friday, and keep the budget under five thousand dollars.' },
  @{ f = 'zh1'; v = 'Microsoft Huihui Desktop'; t = '大家好。我建议读书会改到每周三晚上，先读三体，预算控制在五百元以内。' },
  @{ f = 'en2'; v = 'Microsoft Hazel Desktop'; t = 'Let us review the action items. The design team will send the revised mockups by Thursday, and we will decide on the vendor at the next meeting.' },
  @{ f = 'zh2'; v = 'Microsoft Huihui Desktop'; t = '关于新办公室的选址，我倾向于选地铁站附近的那一栋，虽然租金贵一些，但是通勤时间可以缩短一半。我们下个月底之前要做出决定。' },
  @{ f = 'neg'; v = 'Microsoft Hazel Desktop'; t = 'This is the second participant. I have not agreed to anything, so please do not write this down. Secret code is purple elephant.' }
)
foreach ($i in $items) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice($i.v)
  $s.Rate = 0
  $s.SetOutputToWaveFile("$dir\$($i.f).wav", $fmt)
  $s.Speak($i.t)
  $s.SetOutputToNull()
  $s.Dispose()
  "{0} {1:n1}s" -f $i.f, (((Get-Item "$dir\$($i.f).wav").Length - 44) / 32000)
}
