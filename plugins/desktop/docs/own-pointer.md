# PKM's own pointer: your mouse stays free outside of the browser, too (proposal for 0.7.0)

**The fact behind everything.** A Windows session has one real pointer and one keyboard focus. No program can add a second pointer that other
programs obey. So "its own pointer" means: PKM acts **without** the pointer and draws its own where it acts. Where a program does
not allow that, the real mouse is needed for a moment.

*Marks: ✔ documented by Microsoft · ○ known from experience, to be measured on the real PC before it is promised.*

| Way | Mouse free | Focus free | What fails |
|---|---|---|---|
| **UI Automation patterns** (Invoke, Toggle, Select, Expand, SetValue, Scroll) | ✔ no pointer in it | mostly ○; some programs come to the front when invoked | elements without a pattern; drawing, dragging, hover; SetValue skips what happens on each key (suggestions, checks) |
| **Window messages** to classic controls (`BM_CLICK`, `WM_SETTEXT`, `WM_COMMAND`) | yes | yes ○ | only old Win32 controls. Posted keys are unreliable: the program sees the real Shift and Ctrl ✔ |
| **Touch or pen injection** ✔ exists (Windows 10 1809) | no ○: the pointer jumps or hides | no ○: the touched window comes to the front | only reaches what is visible on top. No gain for this wish |
| **A second desktop** (`CreateDesktop`) | yes | yes | your open windows cannot move there; only the desktop you see gets real input; browsers and Store apps misbehave ○ |
| **Child session**: a second session of yours in a window ✔ | yes | yes | one at a time; must be turned on (administrator ○), Home edition doubtful ○; your open windows are not there, and programs that run once per profile (Outlook, browsers) clash ○ |
| **Agent workspace** of Windows 11 ✔ (its own session and account) | yes | yes | a preview, off by default; its own account has none of your sign-ins; whether PKM may use it is open |

## By kind of program (expected ○, step 1 measures it)

| Program | Without the mouse | Where the mouse is still needed |
|---|---|---|
| Web pages in Real Browser | all of it, since 0.6.0-beta.5 | – |
| Windows dialogs, Explorer, Settings, WinForms, WPF | most buttons, fields, lists, check boxes | drag and drop, custom-drawn parts, some menus |
| Office | buttons and dialogs; for contents better Office's own interface (COM) than any clicking | drawing, free placing |
| Teams, VS Code, Slack and other Electron, ordinary Edge and Chrome | buttons, links, simple fields | editors, canvas, menus that close when they lose the focus |
| Qt, Java, older special programs | from good to nothing | often everything |
| Remote desktop, games, CAD, image editors | nothing | everything |

## What I would build

1. **Measure first.** A read-only check on your PC: for the programs you have open, which elements offer which pattern. Then a harmless trial
   (Notepad, Explorer, a test window) that records whether the pointer moved or the front window changed. Its table replaces the ○ above.
2. **A ladder for each action**: pattern → message to a classic control → the real mouse. After each, PKM reads the element again and compares; it
   never tries the next rung for something that may already have happened, and never for what sends or pays.
3. **Borrowing the mouse, only as you said.** On the card: *When there is no other way: wait until I am away for a moment* (default) · *ask me* · *never*. The list
   says "needs your mouse for 1 step".
4. **PKM's pointer** (it is drawn already) goes to the element it acts on; yours is not touched. Moving your mouse and Esc twice then
   interrupt nothing, as in Real Browser; Stop does.
5. **Pictures of covered windows** by asking the window itself (`PrintWindow`) instead of the screen; a minimised window has none ○.

**Checks that must change with it.** Today they ask what is under the real pointer and which window is in front: app limit, block list, administrator
windows, passwords, hidden tabs, the review of what sends. They must ask the element and its window, right before the action. If you work in the
**same window**, PKM waits; in another one it goes on. A program that PKM's action brings to the front is noted, and that rung is not used there again.

**What I would not promise:** that it never takes the focus, or that every program works. **Not planned:** touch injection, a second desktop.
The child session is worth one experiment later, for long jobs in programs that offer nothing else.

**Done when:** you type a page in Word while PKM works through a list in Explorer and a dialog program: no lost or strange letter, the pointer
never moved by PKM, the front window never changed, and what needed the mouse waited.

*Sources: Microsoft Learn on Child Sessions, InjectTouchInput and InjectSyntheticPointerInput, the Invoke pattern; Microsoft Support on experimental agentic
features (Agent workspace); Raymond Chen, "You can't simulate keyboard input with PostMessage".*
