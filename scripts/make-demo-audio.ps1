# Generates narration WAV files for the DropLink demo video using Windows SAPI TTS,
# then writes docs/demo/durations.json with each segment's duration in milliseconds.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/make-demo-audio.ps1
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$root = Split-Path -Parent $PSScriptRoot
$demoDir = Join-Path $root "docs\demo"
$audioDir = Join-Path $demoDir "audio"
New-Item -ItemType Directory -Force -Path $audioDir | Out-Null

$segments = Get-Content (Join-Path $demoDir "narration.json") -Raw | ConvertFrom-Json
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -eq "Microsoft Zira Desktop" } | Select-Object -First 1
if ($voice) { $synth.SelectVoice($voice.VoiceInfo.Name) }
$synth.Rate = 1

$durations = @{}
foreach ($seg in $segments) {
  $wav = Join-Path $audioDir ($seg.id + ".wav")
  $synth.SetOutputToWaveFile($wav)
  $synth.Speak($seg.text)
  $synth.SetOutputToNull()
  $out = & ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $wav
  $ms = [int]([double]$out * 1000)
  $durations[$seg.id] = $ms
  Write-Host ("{0}: {1} ms" -f $seg.id, $ms)
}
$synth.Dispose()
[System.IO.File]::WriteAllText((Join-Path $demoDir "durations.json"), ($durations | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

