# The logic of chat-check.ps1 on a pretend Teams made from the real window's tree. Not UI Automation itself.
#   pwsh -NoProfile -File chat-check.tests.ps1
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/chat-check.ps1"

$tree = Get-Content "$PSScriptRoot/../../../desktop/helper/fixtures/teams-own-chat.txt" | ForEach-Object {
  if ($_ -match '^(\d+) (\w+) id=\[(.*?)\] text=(\d+) ?(.*)$') {
    $all, $depth, $kind, $id, $length, $patterns = $Matches[0..5]
    $can = @(@{ Invoke = 'Invoke'; ExpandCollapse = 'Expand'; SelectionItem = 'Select'; Toggle = 'Toggle' }.GetEnumerator() | Where-Object { $patterns -split '[, ]' -contains $_.Key } | ForEach-Object { $_.Value })
    @{ Depth = [int]$depth; Kind = $kind; Id = $id; Name = 'x' * [int]$length; Can = $can }
  }
}
function Reset([hashtable]$with = @{}) {
  $script:Report = @()
  $script:Fake = @{ Chat = '48:notes'; Box = @(); Messages = @(); Menu = $false; Deleted = @(); Links = @(); Front = '1'; Unread = $false; Twice = $false; UserSends = $true; Answers = @{}; Swap = $false; NoPage = $false; Pressed = @(); Leaks = 0; MenuOpened = 0 }
  foreach ($k in $with.Keys) { $Fake[$k] = $with[$k] }
}
function New-Node($depth, $kind, $id, $name, $can, $key) { [pscustomobject]@{ Depth = $depth; Kind = $kind; Id = $id; Name = $name; Can = @($can); Key = $key; Element = $null } }

function Start-Access { }
function Get-TeamsWindows { 'main' }
function Get-Nodes($window) {
  if ($Fake.Chat -eq 'page') { return (New-Node 0 'Pane' '' '' @() 'p'), (New-Node 5 'Document' 'RootWebArea' '' @() 'd') }
  $out = New-Object System.Collections.ArrayList; $n = 0; $m = 0; $box = 0
  foreach ($x in $tree) {
    $n++; $id = $x.Id; $name = $x.Name
    if ($id -like 'timestamp-*') { $m++ }
    if ($id -eq '#-#fc-#ef#-b#-#' -and -not $Fake.NoPage) { $id = 'ef56c0de-36fc-4ef8-b417-3d82ba9d073c' }
    if ($id -like 'chat-header-*') { $id = "chat-header-$($Fake.Chat)" } else { $id = $id.Replace('#', "$m") }
    if ($x.Kind -eq 'TreeItem' -and $n -eq 65) { $name = "Sam Lee (You)$(if ($Fake.Unread) { ', Unread' }), 9:41" }
    if ($x.Kind -eq 'Text' -and $x.Depth -eq 15 -and $n -eq 187) { $name = 'Sam Lee (You)' }
    if ($id -like 'read-status-icon-*') {
      foreach ($msg in $Fake.Messages) {
        [void]$out.Add((New-Node 13 'Group' "message-body-$($msg.Id)" 'all' @() "b$($msg.Id)"))
        [void]$out.Add((New-Node 14 'Button' '' 'More message options' @('Expand') "m$($msg.Id)"))
        [void]$out.Add((New-Node 14 'Group' "content-$($msg.Id)" $msg.Text @() "c$($msg.Id)"))
        [void]$out.Add((New-Node 15 'Hyperlink' '' 'https' @('Invoke') "h$($msg.Id)"))
      }
    }
    if ($id -like 'new-message-*') { $box = $n; $name = 'Type a message' }
    if ($box -and $n -gt $box -and $n -le $box + 3 -and $Fake.Box.Count) { if ($n -eq $box + 1) { $Fake.Box | ForEach-Object { [void]$out.Add((New-Node 11 'Text' '' $_ @() "t$_")) } }; continue }
    if ($box -and $n -eq $box + 1) { $name = 'Type a message' }
    [void]$out.Add((New-Node $x.Depth $x.Kind $id $name $x.Can "k$n"))
  }
  if ($Fake.Menu) {
    $Fake.MenuOpened++
    [void]$out.Add((New-Node 6 'Menu' '' '' @() "menu$($Fake.MenuOpened)"))
    foreach ($label in 'Edit', 'Delete', 'Pin') { [void]$out.Add((New-Node 7 'MenuItem' '' $label @('Invoke') "item$label")) }
  }
  $out.ToArray()
}
function Get-Name($node) {
  # A text of another chat's messages would be a leak.
  if ($Fake.Chat -ne '48:notes' -and $node.Id -like 'content-*') { $Fake.Leaks++ }
  # The list line is read live, also from an old element.
  if ($node.Key -eq 'k65') { return "Sam Lee (You)$(if ($Fake.Unread) { ', Unread' }), 9:41" }
  [string]$node.Name
}
function Test-Selected($node) { $node.Key -eq 'k65' }
function Use-Pattern($node, [string]$what) {
  $Fake.Pressed += "$what $($node.Kind) $(if ($node.Kind -eq 'MenuItem') { $node.Name })".Trim()
  if ($what -eq 'Toggle') { $Fake.Chat = 'page' }
  if ($what -eq 'Select') { $Fake.Chat = '48:notes'; $Fake.Unread = $false }
  if ($what -eq 'Expand') { $Fake.Menu = $true }
  if ($what -eq 'Collapse') { $Fake.Menu = $false }
  if ($what -eq 'Invoke' -and $node.Name -eq 'Delete') { $Fake.Menu = $false; $Fake.Messages = @($Fake.Messages | Where-Object { $_.Id -ne '1700000000001' }) }
}
function Open-Link([string]$link) {
  $Fake.Links += $link
  $text = [uri]::UnescapeDataString(($link -split '[?]message=')[1])
  if ($Fake.Chat -eq '48:notes') { throw 'a link while the chat is open' }
  $Fake.Chat = '48:notes'
  if ($Fake.Box.Count) { return } # the real one leaves a draft alone
  $Fake.Box = @($text -split "`n") * $(if ($Fake.Twice) { 2 } else { 1 })
}
function Get-Front { $Fake.Front }
function Wait([int]$ms) {
  if ($ms -eq 500 -and $Fake.UserSends -and $Fake.Box.Count) { $Fake.Messages += @{ Id = '1700000000001'; Text = $Fake.Box -join "`n" }; $Fake.Box = @() }
}
function Say([string]$text, [string]$color) { }
function Write-Host { }
function Ask([string]$text) {
  if ($text -like '*ANOTHER chat*') { $Fake.Chat = '19:someone'; $Fake.Unread = $true }
  if ($text -like 'Which number*') { $Fake.Menu = $false }
  if ($Fake.Swap -and $text -like 'I will press*') { $Fake.Messages[0].Id = '1700000000002' }
  foreach ($k in $Fake.Answers.Keys) { if ($text -like "*$k*") { return $Fake.Answers[$k] } }
  'y'
}

$script:Failed = 0
function Check([string]$what, $got, $want) {
  if ("$got" -cne "$want") { $script:Failed++; [Console]::WriteLine("FAILED $what`n   got  $got`n   want $want") } else { [Console]::WriteLine("ok $what") }
}
function Has([string]$part) { [bool]@($script:Report | Where-Object { $_.Contains($part) }).Count }

Reset; Test-List
Check 'the open chat is the selected line' (Has 'selected lines: 1') $true
Check 'the name is masked' (Has "own chat, read: length 19, shape '<name>, 9:99'") $true
Check 'unread shows' (Has "own chat, unread: length 27, shape '<name>, Aaaaaa, 9:99'") $true
Check 'opened from the list' (Has 'own chat open: True, Teams came to the front: False') $true
Check 'no name in the report' ([bool]($script:Report -cmatch 'Sam|Lee')) $false
Check 'no text of another chat was read' $Fake.Leaks 0

Reset; $test = Test-Text
Check 'one link, to the own chat' ($Fake.Links.Count -eq 1 -and $Fake.Links[0].StartsWith('msteams:/l/chat/48:notes/conversations?message=pkmtest')) $true
Check 'the box' (Has 'in the box once, 5 pieces') $true
Check 'the message' (Has 'web address is a link: True, preview or card: False, stars still there: True, id is a time: True') $true
Check 'its id' $test.Id '1700000000001'
Check 'only Calendar was pressed' ($Fake.Pressed -join ', ') 'Toggle Button'

Reset @{ NoPage = $true }; $stuck = Test-Text
Check 'no Calendar: no link' "$($Fake.Links.Count) $(Has 'could not go to Calendar')" '0 True'
Reset @{ Twice = $true }; $twice = Test-Text
Check 'twice in the box: not used' ("$twice" + (Has 'text in the box 2 times; not used')) 'True'
Reset @{ UserSends = $false }; $none = Test-Text
Check 'not sent by the user: no test message' ("$none" + (Has 'not sent, or not found')) 'True'

Reset; $script:Fake.Box = @('mydraft'); Test-Draft
Check 'a draft stays' (Has 'draft 1 times, test word 0 times') $true

function With-Message([hashtable]$with) { Reset $with; $script:Fake.Messages = @(@{ Id = '1700000000000'; Text = 'my own note' }, @{ Id = '1700000000001'; Text = 'pkmtest1234 one' }); @{ Token = 'pkmtest1234'; Id = '1700000000001' } }
$test = With-Message @{ Answers = @{ 'Which number' = '3'; 'Type delete' = 'delete' } }; Test-Menu $test
Check 'exactly the test message is deleted' (($Fake.Messages | ForEach-Object { $_.Text }) -join ',') 'my own note'
Check 'only the menu and Delete were pressed' ($Fake.Pressed -join ', ') 'Expand Button, Collapse Button, Expand Button, Invoke MenuItem Delete'
Check 'the outcome' (Has 'still there: False, a message with that id: False') $true
Check 'menu words are not in the report' ([bool]($script:Report -cmatch 'Edit|Pin')) $false
$test = With-Message @{ Answers = @{ 'Which number' = '3'; 'Type delete' = 'Delete' } }; Test-Menu $test
Check 'another word than delete: nothing' "$($Fake.Messages.Count) $(Has 'nothing deleted')" '2 True'
$test = With-Message @{ Answers = @{ 'Which number' = '' } }; Test-Menu $test
Check 'no number: nothing' "$($Fake.Messages.Count) $(Has 'nothing deleted')" '2 True'
$test = With-Message @{ Swap = $true; Answers = @{ 'Which number' = '3'; 'Type delete' = 'delete' } }; $Fake.Messages = @($Fake.Messages[1], $Fake.Messages[0]); Test-Menu $test
Check 'the message is another one now: nothing' "$($Fake.Messages.Count) $(Has 'the test message changed; nothing deleted')" '2 True'
$test = With-Message @{ Chat = '19:someone' }; Test-Menu $test
Check 'another chat: nothing' "$($Fake.Pressed.Count) $($Fake.Leaks)" '0 0'

if ($script:Failed) { exit 1 }
