# Answered on 27 December (Teams 26351): the link is reliable only while the own chat is not open. See DESIGN.md, "The link".
#
# Which Teams link puts a text into your own chat exactly once?
#
#   powershell -ExecutionPolicy Bypass -File link-check.ps1 -Address you@company.com
#
# It opens links that prefill a test text in your OWN chat ("Your Name (You)") and counts how often the text is in the box.
# It never presses Send, never types, never clicks, and reads the box only while your own chat is open. It prints counts and
# times, no message texts. You empty the box between the steps. About 5 minutes. Copy the table at the end.
param([Parameter(Mandatory = $true)][string]$Address, [switch]$Https, [int]$Seconds = 12)

$ErrorActionPreference = 'Stop'
if ($Address -notmatch '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$') { throw 'Address must be your own e-mail address.' }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$All = [System.Windows.Automation.Condition]::TrueCondition
$Below = [System.Windows.Automation.TreeScope]::Descendants

function Get-Windows {
  $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $All) | Where-Object {
    $p = Get-Process -Id $_.Current.ProcessId -ErrorAction SilentlyContinue
    $p -and $p.ProcessName -eq 'ms-teams' -and $p.Path -like '*\WindowsApps\MSTeams_*'
  }
}

# How often $token is in the box of the own chat, and what else is there. Ids and types first; texts only of the own chat.
function Read-Box([string]$token) {
  foreach ($w in @(Get-Windows)) {
    $c = New-Object System.Windows.Automation.CacheRequest
    $c.Add($AE::AutomationIdProperty); $c.Add($AE::ControlTypeProperty)
    $on = $c.Activate()
    try { $found = $w.FindAll($Below, $All) } catch { continue } finally { $on.Dispose() }
    $header = @($found | Where-Object { $_.Cached.AutomationId -like 'chat-header-*' })
    $box = @($found | Where-Object { $_.Cached.AutomationId -like 'new-message-*' })
    if ($header.Count -ne 1 -or $header[0].Cached.AutomationId -notlike '*:notes' -or $box.Count -ne 1) { continue }
    try {
      $value = $box[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
      $first = $box[0].FindFirst($Below, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)))
      $empty = (-not $first) -or ($first.Current.Name.Trim() -eq $box[0].Current.Name.Trim()) -or ($value.Trim() -eq '')
    } catch { continue }
    return Measure-Text $value $token $empty
  }
  return $null
}

function Measure-Text([string]$value, [string]$token, [bool]$empty) {
  $times = if ($token) { [regex]::Matches($value, [regex]::Escape($token)).Count } else { 0 }
  $other = if ($empty) { 0 } else { ($value -replace [regex]::Escape($token), '' -replace '\s', '').Length }
  [pscustomobject]@{ Times = $times; Other = $other; Empty = $empty }
}

function Wait-Ready([string]$chat, [string]$draft) {
  while ($true) {
    Write-Host ''
    if ($draft) { Write-Host "  In your own chat, type this into the box and do NOT send it:  $draft" }
    else { Write-Host '  In your own chat, empty the box (Ctrl+A, Delete). Do not send anything.' }
    if ($chat -eq 'other') { Write-Host '  Then click ANOTHER chat, so that your own chat is not open.' } else { Write-Host '  Leave your own chat open.' }
    Read-Host '  Then press Enter here' | Out-Null
    [void](Read-Box ''); Start-Sleep -Milliseconds 1500
    $now = Read-Box $draft
    if ($chat -eq 'other') { if (-not $now) { return }; Write-Host '  Your own chat is still open.'; continue }
    if (-not $now) { Write-Host '  I cannot see your own chat. Open it in the main Teams window.'; continue }
    if ($now.Empty) { return }
    Write-Host '  The box is not empty.'
  }
}

$to = [uri]::EscapeDataString($Address)
$short = 'msteams:/l/chat/0/0?users=' + $to
$steps = @(
  @{ N = '1 users link, own chat open';                Chat = 'own';   Link = "$short&message={0}" },
  @{ N = '2 users link, own chat open, once more';     Chat = 'own';   Link = "$short&message={0}" },
  @{ N = '3 users link, another chat open';            Chat = 'other'; Link = "$short&message={0}" },
  @{ N = '4 chat first, text 2 s later (as PKM does)'; Chat = 'other'; Link = "$short&message={0}"; First = $short },
  @{ N = '5 with the host name, own chat open';        Chat = 'own';   Link = "msteams://teams.microsoft.com/l/chat/0/0?users=$to&message={0}" },
  @{ N = '6 by chat id, own chat open';                Chat = 'own';   Link = 'msteams:/l/chat/48:notes/conversations?message={0}' },
  @{ N = '7 by chat id, another chat open';            Chat = 'other'; Link = 'msteams:/l/chat/48:notes/conversations?message={0}' },
  @{ N = '8 two lines, own chat open';                 Chat = 'own';   Link = "$short&message={0}%0Asecond" },
  @{ N = '9 a draft is there';                         Chat = 'other'; Link = "$short&message={0}"; Draft = 'mydraft' }
)
# Through the web browser, which may ask whether to open Teams.
if ($Https) { $steps += @{ N = '10 https, own chat open'; Chat = 'own'; Link = "https://teams.microsoft.com/l/chat/0/0?users=$to&message={0}" } }

$table = foreach ($s in $steps) {
  Write-Host "`n--- $($s.N)" -ForegroundColor Cyan
  Wait-Ready $s.Chat $s.Draft
  $token = 'pkmtest' + (Get-Random -Minimum 1000 -Maximum 9999)
  if ($s.First) { Start-Process $s.First; Start-Sleep -Seconds 2 }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  Start-Process ($s.Link -f $token)
  $last = ''; $log = @(); $end = $null
  while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
    $r = Read-Box $token
    $now = if (-not $r) { 'own chat not open' } else { "text x$($r.Times)" + $(if ($r.Other) { " + $($r.Other) other characters" }) }
    if ($r) { $end = $r }
    if ($now -ne $last) { $log += ('{0:0.0}s {1}' -f $clock.Elapsed.TotalSeconds, $now); Write-Host "  $($log[-1])"; $last = $now }
    Start-Sleep -Milliseconds 150
  }
  [pscustomobject]@{ Step = $s.N; Times = $(if ($end) { $end.Times } else { '-' }); Other = $(if ($end) { $end.Other } else { '-' }); When = $log -join ' | ' }
}
Write-Host "`nPlease empty the box in your own chat once more. Nothing was sent." -ForegroundColor Green
$teams = (@(Get-Windows)[0] | ForEach-Object { (Get-Process -Id $_.Current.ProcessId).Path }) -replace '.*MSTeams_([0-9.]+)_.*', '$1'
Write-Host "Teams $teams, Windows language $((Get-UICulture).Name)"
$table | Format-Table -AutoSize -Wrap | Out-String -Width 200 | Write-Host
