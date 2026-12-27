# What can a program see and press in Teams? Only in your OWN chat ("Your Name (You)").
#
#   powershell -ExecutionPolicy Bypass -File chat-check.ps1
#
# Part 1  the chat list: how the line of your own chat looks, read and unread, and whether it can be opened from there
# Part 2  a test message with lines, a web address, stars and an emoji: put into the box by a link; YOU send it. The link is
#         reliable only from another page, so Teams goes to Calendar first
# Part 3  the menu of exactly that test message, and deleting it after you typed the word delete
# At the end: the same link while a draft of yours is in the box
#
# It never presses Send, never types, moves no mouse and uses no clipboard. It reads message texts only in your own chat and
# only to find the test message. Names in the chat list stay in this window's memory. The report at the end has lengths and
# masked shapes only (Aaaa 99:99); the menu's words are shown to you but are not in the report. About 8 minutes.
param([string]$Only = '123')

$ErrorActionPreference = 'Stop'
$script:Report = @()
function Say([string]$text, [string]$color = 'Gray') { Write-Host "  $text" -ForegroundColor $color }
function Note([string]$text) { $script:Report += $text; Say $text }

# ---- Teams itself: everything that touches it. The tests replace these. --------------------------------------------------

function Start-Access {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  Add-Type -Namespace Check -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();'
  $script:AE = [System.Windows.Automation.AutomationElement]
}
function Get-TeamsWindows {
  $children = [System.Windows.Automation.TreeScope]::Children
  @($AE::RootElement.FindAll($children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object {
    $p = Get-Process -Id $_.Current.ProcessId -ErrorAction SilentlyContinue
    $p -and $p.ProcessName -eq 'ms-teams' -and $p.Path -like '*\WindowsApps\MSTeams_*'
  })
}
# Everything in a window, in order, WITHOUT texts.
function Get-Nodes($window) {
  $c = New-Object System.Windows.Automation.CacheRequest
  $c.TreeScope = [System.Windows.Automation.TreeScope]::Subtree
  foreach ($p in $AE::AutomationIdProperty, $AE::ControlTypeProperty, $AE::RuntimeIdProperty, $AE::IsInvokePatternAvailableProperty,
    $AE::IsExpandCollapsePatternAvailableProperty, $AE::IsSelectionItemPatternAvailableProperty, $AE::IsTogglePatternAvailableProperty) { $c.Add($p) }
  $top = $window.GetUpdatedCache($c)
  $out = New-Object System.Collections.ArrayList
  $stack = New-Object System.Collections.Stack
  $stack.Push(@($top, 0))
  while ($stack.Count) {
    $e, $depth = $stack.Pop()
    $can = @()
    if ($e.GetCachedPropertyValue($AE::IsInvokePatternAvailableProperty)) { $can += 'Invoke' }
    if ($e.GetCachedPropertyValue($AE::IsExpandCollapsePatternAvailableProperty)) { $can += 'Expand' }
    if ($e.GetCachedPropertyValue($AE::IsSelectionItemPatternAvailableProperty)) { $can += 'Select' }
    if ($e.GetCachedPropertyValue($AE::IsTogglePatternAvailableProperty)) { $can += 'Toggle' }
    [void]$out.Add([pscustomobject]@{ Depth = $depth; Kind = ($e.Cached.ControlType.ProgrammaticName -replace '^ControlType\.', ''); Id = $e.Cached.AutomationId
      Key = ($e.GetCachedPropertyValue($AE::RuntimeIdProperty) -join '.'); Can = $can; Element = $e })
    $kids = @($e.CachedChildren)
    for ($i = $kids.Count - 1; $i -ge 0; $i--) { if ($kids[$i]) { $stack.Push(@($kids[$i], ($depth + 1))) } }
  }
  $out.ToArray()
}
function Get-Name($node) { try { [string]$node.Element.Current.Name } catch { '' } }
function Test-Selected($node) { try { $node.Element.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected } catch { $false } }
function Use-Pattern($node, [string]$what) {
  switch ($what) {
    'Invoke' { $node.Element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
    'Toggle' { $node.Element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle() }
    'Expand' { $node.Element.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() }
    'Collapse' { $node.Element.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Collapse() }
    'Select' { $node.Element.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() }
  }
}
function Open-Link([string]$link) { Start-Process $link }
function Get-Front { [string][Check.Win]::GetForegroundWindow() }
function Ask([string]$text) { Read-Host "  $text" }
function Wait([int]$ms) { Start-Sleep -Milliseconds $ms }

# ---- What the parts mean ------------------------------------------------------------------------------------------------

function Get-Inside($nodes, [int]$at) {
  $end = $at + 1
  while ($end -lt $nodes.Count -and $nodes[$end].Depth -gt $nodes[$at].Depth) { $end++ }
  if ($end -gt $at + 1) { $nodes[($at + 1)..($end - 1)] }
}
function Find-At($nodes, [string]$like) { for ($i = 0; $i -lt $nodes.Count; $i++) { if ($nodes[$i].Id -like $like) { $i } } }

# The window that shows the own chat, or nothing.
function Get-Own {
  foreach ($w in @(Get-TeamsWindows)) {
    try { $nodes = Get-Nodes $w } catch { continue }
    $header = @(Find-At $nodes 'chat-header-*'); $pane = @(Find-At $nodes 'message-pane-layout-*'); $box = @(Find-At $nodes 'new-message-*')
    if ($header.Count -eq 1 -and $nodes[$header[0]].Id -like '*:notes' -and $pane.Count -eq 1 -and $box.Count -eq 1) {
      return [pscustomobject]@{ Window = $w; Nodes = $nodes; Pane = $pane[0]; Box = $box[0] }
    }
  }
}
function Wait-Own([int]$ms = 15000) {
  for ($t = 0; $t -le $ms; $t += 250) { $own = Get-Own; if ($own) { return $own }; Wait 250 }
}

# To Teams' Calendar page (or Calls), by the fixed id of that app.
function Leave-Chat {
  $own = Get-Own
  if (-not $own) { return $true }
  $page = foreach ($id in 'ef56c0de-36fc-4ef8-b417-3d82ba9d073c', '20c3440d-c67e-4420-9f80-0e50c39693df') { $own.Nodes | Where-Object { $_.Id -eq $id } | Select-Object -First 1 }
  $page = @($page)[0]
  if (-not $page) { return $false }
  Use-Pattern $page $(if ($page.Can -contains 'Invoke') { 'Invoke' } else { 'Toggle' })
  for ($n = 0; $n -lt 25; $n++) { Wait 200; if (-not (Get-Own)) { return $true } }
  $false
}

# Letters and digits masked; known texts as <name>, <last>.
function Get-Shape([string]$text, [string]$name, [string]$last) {
  if ($last -and $last.Length -ge 4) { $text = $text.Replace($last, [string][char]1) }
  if ($name) { $text = $text.Replace($name, [string][char]2) }
  $text = $text -creplace '\p{Lu}', 'A' -creplace '[\p{L}-[A]]', 'a' -replace '\p{Nd}', '9'
  $text.Replace([string][char]1, '<last>').Replace([string][char]2, '<name>')
}
function Get-MaskedId([string]$id) { $id -replace '[0-9]+', '#' }
function Get-Line($node, [int]$length) { '{0} {1} id=[{2}] text={3} {4}' -f $node.Depth, $node.Kind, (Get-MaskedId $node.Id), $length, ($node.Can -join ',') }

# The texts inside the box: its value line by line is not needed, only how often the test word is there.
function Read-Box($own, [string]$token) {
  $names = @(Get-Inside $own.Nodes $own.Box | Where-Object { $_.Kind -in 'Text', 'Hyperlink' } | ForEach-Object { Get-Name $_ })
  $all = $names -join "`n"
  $empty = $names.Count -eq 0 -or $names[0].Trim() -eq (Get-Name $own.Nodes[$own.Box]).Trim()
  [pscustomobject]@{ Empty = $empty; Times = [regex]::Matches($all, [regex]::Escape($token)).Count; Pieces = $names.Count; Lengths = ($names | ForEach-Object { $_.Length }) -join ',' }
}

# The one message with the test word, by its id.
function Find-Message($own, [string]$token) {
  $found = @(foreach ($i in Find-At $own.Nodes 'message-body-*') {
    $id = $own.Nodes[$i].Id -replace '^message-body-', ''
    $inside = @(Get-Inside $own.Nodes $i)
    $content = @($inside | Where-Object { $_.Id -eq "content-$id" })
    if ($content.Count -ne 1) { continue }
    $text = Get-Name $content[0]
    if ($text -like "*$token*") { [pscustomobject]@{ Id = $id; Text = $text; At = $i; Inside = $inside } }
  })
  if ($found.Count -eq 1) { $found[0] }
}

# ---- Part 1 -------------------------------------------------------------------------------------------------------------

function Test-List {
  Write-Host "`n--- 1. The chat list" -ForegroundColor Cyan
  [void](Ask 'Open your own chat in the main Teams window, then press Enter')
  [void](Get-Own); Wait 2000
  $own = Wait-Own
  if (-not $own) { Note '1: own chat not found'; return }
  $items = @($own.Nodes | Where-Object { $_.Kind -eq 'TreeItem' })
  $lengths = @($items | ForEach-Object { (Get-Name $_).Length } | Sort-Object)
  Note "1: $($items.Count) lines in the list, text lengths $($lengths[0]) to $($lengths[-1]); ids look like $((@($items | ForEach-Object { Get-MaskedId $_.Id } | Group-Object | Sort-Object Count -Descending | Select-Object -First 3).Name) -join ' ')"
  $chosen = @($items | Where-Object { Test-Selected $_ })
  Note "1: selected lines: $($chosen.Count) (1 expected: the open chat)"
  if ($chosen.Count -ne 1) { return }
  $line = $chosen[0]
  $same = Get-Name $line
  Note "1: other lines with exactly the same text: $(@($items | Where-Object { $_.Key -ne $line.Key -and (Get-Name $_) -ceq $same }).Count)"
  $header = @(Find-At $own.Nodes 'chat-header-*')[0]
  $names = @(Get-Inside $own.Nodes $header | Where-Object { $_.Kind -eq 'Text' } | ForEach-Object { Get-Name $_ } | Where-Object { $_ -and $same.Contains($_) } | Sort-Object Length -Descending)
  $name = if ($names.Count) { $names[0] } else { '' }
  $bodies = @(Find-At $own.Nodes 'content-*')
  $last = if ($bodies.Count) { Get-Name $own.Nodes[$bodies[-1]] } else { '' }
  $show = { param($label, $text) Note "1: $label`: length $($text.Length), shape '$(Get-Shape $text $name $last)', last message in it: $([bool]($last.Length -ge 4 -and $text.Contains($last)))" }
  & $show 'own chat, read' $same

  [void](Ask 'Click ANOTHER chat. In the list, right-click your own chat and choose "Mark as unread". Then press Enter')
  Wait 1000
  $now = Get-Name $line
  & $show 'own chat, unread' $now
  $front = Get-Front
  try { Use-Pattern $line 'Select' } catch { Note "1: opening from the list: refused ($($_.Exception.GetType().Name))"; return }
  $opened = Wait-Own 5000
  Note "1: opening from the list: own chat open: $([bool]$opened), Teams came to the front: $((Get-Front) -ne $front)"
  Wait 1500
  & $show 'own chat, after opening' (Get-Name $line)
}

# ---- Part 2 -------------------------------------------------------------------------------------------------------------

function Test-Text {
  Write-Host "`n--- 2. A test message" -ForegroundColor Cyan
  while ($true) {
    if ((Ask 'Open your own chat and empty its box. Then press Enter (or type skip)') -eq 'skip') { return }
    [void](Get-Own); Wait 1000
    $own = Get-Own
    if (-not $own) { Say 'I cannot see your own chat.' 'Yellow'; continue }
    if ((Read-Box $own 'pkmtest').Empty) { break }
    Say 'The box is not empty.' 'Yellow'
  }
  $token = 'pkmtest' + (Get-Random -Minimum 1000 -Maximum 9999)
  $text = "$token one`ntwo https://learn.microsoft.com/microsoftteams/`n**bold** *slanted*`n- item`n" + [char]::ConvertFromUtf32(0x1F600)
  if (-not (Leave-Chat)) { Note '2: could not go to Calendar or Calls; no link opened'; return }
  Open-Link ('msteams:/l/chat/48:notes/conversations?message=' + [uri]::EscapeDataString($text))
  $box = $null; $steady = 0; $before = ''
  for ($t = 0; $t -lt 15000 -and $steady -lt 10; $t += 250) {
    Wait 250
    $own = Get-Own
    if (-not $own) { continue }
    $box = Read-Box $own $token
    $state = "$($box.Times) $($box.Lengths)"
    if ($box.Times -gt 0 -and $state -eq $before) { $steady++ } else { $steady = 0 }
    $before = $state
  }
  if (-not $box -or $box.Times -ne 1) { Note "2: text in the box $(if ($box) { $box.Times } else { 0 }) times; not used"; Say 'Please empty the box. Do not send it.' 'Yellow'; return }
  Note "2: in the box once, $($box.Pieces) pieces, lengths $($box.Lengths) (5 lines were given)"
  Say 'Look at the box. If it is only the test text, press Send in Teams YOURSELF. I wait up to 2 minutes.' 'Green'
  $message = $null
  for ($t = 0; $t -lt 120000 -and -not $message; $t += 500) { Wait 500; $own = Get-Own; if ($own) { $message = Find-Message $own $token } }
  if (-not $message) { Note '2: not sent, or not found'; return }
  Wait 4000
  $own = Get-Own
  $again = if ($own) { Find-Message $own $token }
  if ($again) { $message = $again }
  $kinds = ($message.Inside | ForEach-Object { "$($_.Kind)$(if ($_.Id) { "[$(Get-MaskedId $_.Id)]" })" }) -join ' '
  Note "2: sent message: $kinds"
  Note "2: web address is a link: $([bool]@($message.Inside | Where-Object { $_.Kind -eq 'Hyperlink' }).Count), preview or card: $([bool]@($message.Inside | Where-Object { $_.Id -like 'attachments-*' }).Count), stars still there: $($message.Text.Contains('**')), id is a time: $($message.Id -match '^\d{13}$')"
  Note "2: line breaks kept: $(Ask 'Are the 5 lines on separate lines? (y/n)'); emoji shown: $(Ask 'Is there a smiling face? (y/n)'); bold: $(Ask 'Is the word bold really bold? (y/n)')"
  [pscustomobject]@{ Token = $token; Id = $message.Id }
}

function Test-Draft {
  [void](Ask 'Type the word  mydraft  into the box of your own chat, do NOT send it, then press Enter')
  $token = 'pkmtest' + (Get-Random -Minimum 1000 -Maximum 9999)
  if (-not (Leave-Chat)) { Note '2: draft: could not go to Calendar or Calls'; return }
  Open-Link "msteams:/l/chat/48:notes/conversations?message=$token"
  Wait 5000
  $own = Get-Own
  if (-not $own) { Note '2: draft: own chat not found'; return }
  Note "2: link while a draft is there: draft $((Read-Box $own 'mydraft').Times) times, test word $((Read-Box $own $token).Times) times"
  Say 'Please empty the box. Do not send it.' 'Yellow'
}

# ---- Part 3 -------------------------------------------------------------------------------------------------------------

# The test message, only if it is still exactly that one, with the button of its menu.
function Get-TestMessage($test) {
  $own = Get-Own
  if (-not $own) { return }
  $m = Find-Message $own $test.Token
  if (-not $m -or $m.Id -ne $test.Id) { return }
  $level = $own.Nodes[$m.At].Depth + 1
  $button = @($m.Inside | Where-Object { $_.Depth -eq $level -and $_.Kind -eq 'Button' -and $_.Can -contains 'Expand' })
  if ($button.Count -eq 1) { [pscustomobject]@{ Own = $own; Button = $button[0] } }
}
function Get-Everything { foreach ($w in @(Get-TeamsWindows)) { try { Get-Nodes $w } catch { } } }
# What appears when the menu opens, wherever in Teams it is.
function Open-Menu($found) {
  $known = @{}
  foreach ($n in (Get-Everything)) { $known[$n.Key] = 1 }
  Use-Pattern $found.Button 'Expand'
  Wait 1200
  @(Get-Everything | Where-Object { -not $known.ContainsKey($_.Key) })
}
function Close-Menu($found) { try { Use-Pattern $found.Button 'Collapse' } catch { } }

function Test-Menu($test) {
  Write-Host "`n--- 3. The menu of the test message, and deleting it" -ForegroundColor Cyan
  if (-not $test) { Note '3: skipped, there is no test message from part 2'; return }
  $found = Get-TestMessage $test
  if (-not $found) { Note '3: the button of the test message was not found'; return }
  $menu = @(Open-Menu $found)
  $labels = @($menu | ForEach-Object { Get-Name $_ })
  Note "3: $($menu.Count) new parts when the menu opens"
  for ($i = 0; $i -lt $menu.Count; $i++) {
    $script:Report += "3: $($i + 1): $(Get-Line $menu[$i] $labels[$i].Length)"
    Say ("{0,3}  {1,-10} {2}   id=[{3}]" -f ($i + 1), $menu[$i].Kind, $labels[$i], $menu[$i].Id)
  }
  Close-Menu $found
  if (-not $menu.Count) { return }
  $number = 0
  if (-not [int]::TryParse((Ask 'Which number is Delete? (Enter: none of them, delete nothing)'), [ref]$number) -or $number -lt 1 -or $number -gt $menu.Count) { Note '3: nothing deleted'; return }
  $want = $menu[$number - 1]; $label = $labels[$number - 1]
  Note "3: Delete is number $number"
  if ($want.Can -notcontains 'Invoke') { Note '3: that part cannot be pressed; nothing deleted'; return }
  if ((Ask "I will press '$label' for the message with $($test.Token), nothing else. Type delete to go on") -cne 'delete') { Note '3: nothing deleted'; return }
  # The menu closed when you came here: open it again and take the same entry of the same message.
  $found = Get-TestMessage $test
  if (-not $found) { Note '3: the test message changed; nothing deleted'; return }
  $menu = @(Open-Menu $found)
  $same = @($menu | Where-Object { $_.Kind -eq $want.Kind -and $_.Can -contains 'Invoke' -and (Get-Name $_) -ceq $label })
  if ($same.Count -ne 1 -or -not (Get-TestMessage $test)) { Close-Menu $found; Note '3: the menu changed; nothing deleted'; return }
  $known = @{}
  foreach ($n in (Get-Everything)) { $known[$n.Key] = 1 }
  Use-Pattern $same[0] 'Invoke'
  Wait 3000
  $own = Get-Own
  Note "3: afterwards the test text is still there: $([bool]($own -and (Find-Message $own $test.Token))), a message with that id: $([bool]($own -and @(Find-At $own.Nodes "message-body-$($test.Id)").Count))"
  foreach ($n in @(Get-Everything | Where-Object { -not $known.ContainsKey($_.Key) } | Select-Object -First 25)) { Note "3: new: $(Get-Line $n (Get-Name $n).Length)" }
  Say 'If Teams asks something now, answer it yourself.' 'Yellow'
}

function Start-Check {
  Start-Access
  if (-not @(Get-TeamsWindows).Count) { Say 'Teams is not open.' 'Yellow'; return }
  if ($Only -like '*1*') { Test-List }
  $test = if ($Only -match '[23]') { Test-Text }
  if ($Only -like '*3*') { Test-Menu $test }
  if ($Only -like '*2*') { Test-Draft }
  Write-Host "`n===== Report: please copy from here =====" -ForegroundColor Green
  $script:Report | ForEach-Object { Write-Host $_ }
  Write-Host "Windows language $((Get-UICulture).Name)"
}
# Loaded by the tests with a dot: nothing happens then.
if ($MyInvocation.InvocationName -ne '.') { Start-Check }
