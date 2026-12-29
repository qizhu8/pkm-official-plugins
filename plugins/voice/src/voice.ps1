# The voice of Windows for PKM: speaks into memory, plays from memory, and says whether a microphone is in use.
# One JSON object per line in and out. Nothing is written to disk.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
$back = [Console]::Out
function Answer($o) { $back.WriteLine((ConvertTo-Json -InputObject $o -Compress -Depth 4)); $back.Flush() }

$new = $null; $old = $null; $asTask = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  $asTask = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $new = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
} catch { $new = $null }
if ($null -eq $new) { Add-Type -AssemblyName System.Speech; $old = New-Object System.Speech.Synthesis.SpeechSynthesizer }

function Get-Voices {
  if ($new) { foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) { @{ id = $v.Id; name = $v.DisplayName; lang = $v.Language; gender = "$($v.Gender)" } } }
  else { foreach ($v in $old.GetInstalledVoices()) { if ($v.Enabled) { @{ id = $v.VoiceInfo.Name; name = $v.VoiceInfo.Name; lang = $v.VoiceInfo.Culture.Name; gender = "$($v.VoiceInfo.Gender)" } } } }
}
function Get-Speech($m) {
  $memory = New-Object System.IO.MemoryStream
  if ($new) {
    $new.Voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $m.voice } | Select-Object -First 1
    try { $new.Options.SpeakingRate = [Math]::Max(0.5, [Math]::Min(3, [double]$m.rate)) } catch { }
    $task = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($new.SynthesizeTextToStreamAsync([string]$m.text)))
    $null = $task.Wait(15000)
    $in = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
    $in.CopyTo($memory); $in.Dispose()
  } else {
    $old.SelectVoice([string]$m.voice)
    $old.Rate = [int][Math]::Max(-10, [Math]::Min(10, [Math]::Round(([double]$m.rate - 1) * 8)))
    $old.SetOutputToWaveStream($memory); $old.Speak([string]$m.text); $old.SetOutputToNull()
  }
  [Convert]::ToBase64String($memory.ToArray())
}
# Windows notes for every program when it last stopped using the microphone; 0: it still does.
function Test-Microphone {
  $root = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone'
  if (-not (Test-Path $root)) { return $null }
  foreach ($k in @(Get-ChildItem $root -ErrorAction SilentlyContinue) + @(Get-ChildItem "$root\NonPackaged" -ErrorAction SilentlyContinue)) {
    $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
    if ($p -and $p.PSObject.Properties['LastUsedTimeStop'] -and $p.LastUsedTimeStop -eq 0 -and $p.LastUsedTimeStart -gt 0) { return $true }
  }
  $false
}

$player = $null
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $m = $null
  try {
    $m = ConvertFrom-Json $line
    switch ($m.op) {
      'voices' { Answer @{ n = $m.n; voices = @(Get-Voices) } }
      'speak' { Answer @{ n = $m.n; wav = (Get-Speech $m) } }
      'play' {
        if ($player) { $player.Stop(); $player.Dispose() }
        $player = New-Object System.Media.SoundPlayer (New-Object System.IO.MemoryStream (, [Convert]::FromBase64String($m.wav)))
        $player.Load(); $player.Play()
        Answer @{ n = $m.n }
      }
      'hush' { if ($player) { $player.Stop() }; Answer @{ n = $m.n } }
      'mic' { Answer @{ n = $m.n; used = (Test-Microphone) } }
      default { Answer @{ n = $m.n; error = 'unknown' } }
    }
  } catch { Answer @{ n = $(if ($m) { $m.n } else { 0 }); error = [string]$_.Exception.Message } }
}
