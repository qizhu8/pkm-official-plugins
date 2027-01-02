# Changelog

## 0.7.0-beta.43

- **A task of several parts goes in stages.** Before anything is done, the model says what is wanted, which ways there are, and 2 to 6 stages, each with what shows that it is done. At the end of each one somebody else than who did it looks:
  the program where it can, else a question of its own that gets only what PKM saw. Only then the next one begins. Not right: another way; after three times you are asked. You look yourself at what is a matter of taste, and before what cannot be
  taken back. A simple task has no stages and costs nothing more; one with stages costs about 15 % more.
- The task list shows the stages. Only the present one shows its steps; one that is over takes one line with what was seen.
- **What has to stay as it is stays.** "Leave a.jpg as it is": PKM keeps a copy before it begins, compares the bytes, and puts the file back when a program wrote into it (Photos does as soon as a picture is turned). The end says so.
- What you say while it works leads to a new plan. And nothing ends while you are writing or before your words are read: a task that was just about to be done had lost them.
- The percentage of a drawing now says how much of what one sees in the picture is there. It had said 98 % where it was 89.
- A moment without an answer of the model, or an empty one, no longer ends a task.

## 0.7.0-beta.42

- **A photo is drawn with its details.** From 30 seconds on, in *In colour* and *True to the picture*: first all of it with a broad pen, then the finest pen wherever it brings the most for its time, with faces and other telling places first, and
  with up to 30 colours mixed from the picture itself. A portrait in real Paint in three minutes: eyes, mouth, strands of hair and the embroidery are there, where it was blots before (likeness of structure 0.89, was 0.56; the face alone 0.85,
  was 0.49). Soft shading still shows steps.
- **The paper fits the picture.** A new, empty paper first gets the proportions of the picture and as much of the screen as there is, by the program's own dialog. That takes 7 to 10 seconds on top of the time you gave, and Paint keeps the size for
  your next new picture. A paper on which anything was done stays as it is.
- A stroke that began on the edge of the paper could take hold of it and make the paper narrow: strokes begin inside now. And PKM's own list makes room when it lies over a large paper.
- A window of yours that lies over the program is noticed before anything is drawn, by its name. A large one had hidden the colours, and PKM said that there were none.

## 0.7.0-beta.41

- **Say what should be different, while PKM works.** At the foot of the task list is a field for your words: type, press the microphone (Windows' own voice typing), paste a picture with Ctrl+V, or frame one that is on your screen. From your
  first click PKM stands still, also when you go and fetch a picture in between; Enter sends it, Esc goes on as before. Whatever it does then hears it at once: a drawing stops and begins anew with your picture, a model reads your words next.
- **What it found is shown.** A picture that was looked up for a drawing stood there only by its title. Now you see it in the list, with *Yes*, *Another* and *Only a simple sketch*; or you say what you meant, or give your own. Of all that were
  found the model first takes the one that fits your sentence.
- The buttons of the floating list and its field stay where they are: in the lower half of the screen the text stands above them. They had moved by a line just when you went for them. A notification of Windows no longer covers the list, and
  PKM's own goes away when it is answered.
- When a window of yours lies over the place where PKM draws, it says which, and goes on when you have moved it; before, the task failed. What is already on the paper stays, and the rest is no longer taken for a smaller paper.

## 0.7.0-beta.40

- **A task nobody did before is no reason to give up.** Where PKM's own way ends (a picture that did not become like it, a text with a wrong format, a stroke a sketch lacks, an error on the way), a model now goes on, and is told what was tried and why it
  was not enough; before, the task just failed. And when the model says that it cannot, or goes round in circles, it first has to step back: what was tried is put together, and another way has to be thought of and tried, twice at most.
- **Exact places** are given in the program's own coordinates (pixels of a picture, mm of a drawing). PKM moves the pointer, reads what the program says for it, presses only when that is the wanted place, and reads it again afterwards.
  Zoom, scrolling and another screen are noticed each time. Lines at exact places are straight. Axes of a graph and breadths of lines that were measured earlier are only a guess now, too.
- **The end is checked where it counts**: a file your words name has to be there, as Windows says. Explorer hides endings, and "found.txt" had become "found.txt.txt" while the task said it was done.
- A new page in Notepad, which takes its first words as its name, is no longer taken for a file of yours. An entry of a file list can be clicked on any of its columns.

## 0.7.0-beta.39

- **Before it draws, PKM tries its pens.** How broad a pen draws was measured once and then believed for good. At another zoom, on another screen or in another window the same place of the slider draws broader or thinner: large round
  blots, and no picture. Now three strokes are tried each time and taken back (the finest, a middle one, the broadest); where one is not as broad as written down, they are measured anew and the user manual is corrected.
- **The colours it mixed are used.** When mixing took longer than its time, the palette was read while the dialog was closing, nothing was seen, and all mixed colours were dropped for the nearest plain ones. And with more time more colours
  are mixed: up to a minute of three, before it was 20 seconds whatever you gave. That time is part of what you gave, and no longer comes on top.
- **Much more is drawn in the same time.** Waiting for a look at the paper was taken for slow drawing, so that it drew less and less at a time, in the end five strokes a second. And as changing colour or breadth takes half a second in
  Paint, it now changes only where that is worth it. The Statue of Liberty in real Paint in three minutes, with breadths that were written down wrong: 91 % like the picture, of 95 % that its colours allow.

## 0.7.0-beta.38

- **The more often, the faster.** A task that is repeated by itself no longer looks twice, leaves out checks it does not need, and moves the mouse on the short way. After each time it went well it waits a little less after a press;
  when that was too little, it goes back and never waits so little there again. Measured in real Windows: moving a file between two folders took 4.6 s each time, now about 3 s.
- **Other ways are tried.** After a task went well three times, the model that checks its end is asked once whether it knows a clearly shorter way. That one is tried once the next time and then measured beside the known one (up to three
  ways); which is taken goes by how often each worked and how long it took, not by how few steps it has. Never where a step is one that you review.
- **You see it and you decide.** *Repeated by itself* stands at each program, with how often and how long it took and takes. Right click: *Delete*, or *Delete, and do not learn it again*.
- **Do not learn …**: say beforehand, in your words, what PKM is not to learn in a program ("printing, macros"). What it knows of that already goes too, and can be put back.

## 0.7.0-beta.37

- **PKM tidies up after itself.** Folder windows that a task opened are closed when it is over: done, failed, stopped by you, or when PKM itself ends. The result says how many. What you had open before, opened yourself meanwhile or
  clicked into stays, and so does the folder you asked to see ("open my Downloads", "leave it open"). After an emergency stop (Esc Esc) nothing on the screen moves any more, so they stay then.
- **Learn a program learns the program, not your things.** Your folders, files, mails and chats were taken for functions ("Go to my Taxes folder"). Now one of each kind stands for all of them ("Open a folder"), and their names go
  into no manual and to no model. What an earlier run wrote about them goes the next time you learn that program.
- **Delete what you do not want learned**: right click a function or a whole group, *Delete, and do not learn it again*. It stands under *Not to be learned* and can be put back with its proof.
- Other programs are not closed by force, as they may hold something that is not saved; the model is told to close what it only looked something up in.

## 0.7.0-beta.36

- **What a run finds out about a program is kept by itself**, in that program's user manual: which controls and fields were used and what came of them, where they stand, which commands of a
  command line worked and which did not, how long the program takes to start, and what went wrong. No model is asked and there is nothing to write; the same again is only counted, and what worked gets
  a page with its proof. Before, only *Learn a program*, tasks and drawings did this; now the mouse, fields, commands and reading in a view do it too, also in your Recipes.
- **The next run goes by it**: a button that needs a firm press gets one at once, the way to a command line is known, a program that starts slowly is waited for as long as it needs, and a control that
  keeps a whole program from answering is not asked again, on your other computers neither.
- What you typed, values, files and titles are not kept. Like every manual it is private until you share it.

## 0.7.0-beta.35

- **A program that PKM opened stays open when the task is over.** Before, FreeCAD, eDrawings or Word were ended together with PKM's own helper, with everything that was not saved. They are opened by the Windows desktop now, as with your own
  double click.
- **A program that starts slowly is waited for** (FreeCAD the first time: up to 90 seconds), and when a message box is in the way you are told what it says.
- *Use the mouse* can make the window as large as the screen first, so that a Recipe which goes by places works the same on every computer.

## 0.7.0-beta.34

Tried from beginning to end inside of a new Windows with nothing else on it.

- **Drawing in colour no longer stands still while it looks for colours.** While Paint's *Edit colors* opened, PKM read the whole window, and one empty list in that dialog then kept all of Paint from answering for 17 seconds.
  PKM goes round that list now, always.
- **An Action finds the pencil by itself.** When Paint stands on *Select* or the bucket, or a thick brush is chosen, PKM takes the pencil and looks for the sliders and the bucket by their names. No model is asked.
- **A pencil sketch is one fine pencil**: nothing is tried first, and it is there in a minute. In colour, filled outlines and true to the picture take three, if you don't say how long.
- A sketch with hardly anything on it is no longer called good.

## 0.7.0-beta.33

- **One picture in one window.** Each way of drawing is an Action of its own now: *Draw a pencil sketch*, *Draw in colour*, *Draw outlines and fill them*, *Draw it true to the picture*. While it thinks, the model takes the one
  that fits, and **the card offers the four with a click** before anything begins. Several windows only when you ask for several ways.
- **Colours never hold it up.** Mixing colours takes 20 seconds at most; then the dialog is closed and PKM draws with the colours that are there. The bar says "Mixing colours (3 of 12)".

## 0.7.0-beta.32

- **PKM thinks first and takes your mouse afterwards.** To draw a picture it is now looked for, shown by name and fetched while your mouse and keyboard are still yours; a card says that PKM is thinking, with *Cancel*.
  Only after *This one, start* does it open the program, and then it draws.
- **A question always stands in the bar**, also when you folded it. Before, only its buttons were there, under "Looking at the screen".
- Looking for a picture is said in the task list.
- When a program becomes slow while a sketch is drawn, the dark parts come first: it is a whole picture whenever it ends.

## 0.7.0-beta.31

- **Better pencil sketches**: finer lines round things, and shading back and forth as a hand does it. The score counts the lines that are drawn now.
- **New Actions for every program**: *Use the mouse* (click, hold, drag, wheel), *Type commands*, *Fill in a field*, and *Click in a view and read the number*. Recipes are made of them.
- **Clicks arrive in 3D viewers** such as eDrawings, which ignore clicks that a program marked as its own.
- Pens are chosen by the size of the paper, and each breadth of a pen is found once; the canvas keeps its size.

## 0.7.0-beta.30

- **Paint in a small window, or one that has just opened**: PKM no longer gives up with "no palette is seen". It waits for the toolbar, makes the window larger when the colours are folded away, and finds everything again at its new place.
- **What was not done stays on the screen with its reason until you click OK.** Before, that card was gone after eight seconds.

## 0.7.0-beta.29

- **Drawing in Paint works again when Opacity stood low**: PKM had taken *Opacity* for how thick a line is, and tried strokes nobody could see ("what was drawn is not seen on the paper"). It sets Opacity to full now before it draws, also when an older attempt left it low.
- **When nothing is seen of what it draws it stops and says so**, instead of trying the other ways as well.
- **"Draw an image I will show you" asks for your picture** (clipboard or a file). It no longer looks for a picture of that name on the web.
- **Every program in the list can be renamed and deleted** with a right click, also one that was only tried. Its attempts go with it; you can take that back for ten seconds.
- **One row for each program**: an attempt that knew only the name, such as "Calculator", stands with the program of that name.

## 0.7.0-beta.28

- **The mouse is careful with what is yours, too**: PKM neither draws, fills nor drags in a picture that was open before the task, not even with one click, unless your task names it or you said yes. An empty picture without a name is used at once. It knows your picture also when Windows hides the file ending. The same holds for a part in a CAD program: no key and no menu deletes or changes it for a mere question. In a viewer whose title names your file it asks once before it turns the view; your yes holds for the whole task, and after a no it neither drags nor clicks on the model and says so. Where the title names no file, as in MeshLab, it turns the view without asking. In a viewer, commands directly in a menu, such as *Rotate left*, are written down, not pressed; switches and the View menu are tried.
- **Known gaps, please save your work before a task**: where a program tells neither its text nor a name, PKM cannot see that what is open is yours. A paint program that shows neither colours nor named tools is taken for a viewer: a single click there is not stopped. In some CAD programs dragging moves a part, and your yes to turning the view holds for that, too. A CAD command whose name says nothing of a change, such as *Pad*, and a value typed into a field of your part are not stopped; Ctrl+Z takes them back. Deleting a file inside a program's own Open or Save window is not stopped. None of this has been tried on Windows.
- **A task you keep in Automation can be done with other values**: "a disc 120 mm wide" gets a field for the width, and a number PKM read in the program comes out as a number, a file as a file, so that other Actions can go on with it. With the same values it still needs no model. An Action opens its program itself. (Needs PKM 5.1.67.)
- **Three new Actions for Automation**: make a part, a document or a picture in a program on your screen. What was made lies in a folder of its own among your documents.
- **A drawing is handed on as a picture file**, never over one that is there, and a sketch of a part shows its holes.
- **A drawing that lacks a part, or has a line nobody drew, is no longer called good**; it says what is wrong: “Not right: 6 small outlines are missing, 3 lines too many.” Several pictures that are all there are not called failed because of it.
- **Several pictures drawn at once each get as much time as one alone**, and the bar says how many are being drawn and how long it takes.
- **Colours of its own**: before PKM paints a picture it mixes up to 16 colours the picture needs, where the program has a dialog for that. How this is done there PKM finds out once and keeps as “Mix any colour” in the program's manual. In a program without room for more colours they take the place of those the picture does not need, only in a window PKM opened for the drawing; the palette in your own window stays as it is.

## 0.7.0-beta.27

**You can trust what it says and does**
- **What cannot be undone stops before it happens**, in most cases. A document or window that was open before the task is yours: PKM types into it only when your task names it, or after you said yes. A file that was there before is not replaced without your yes, unless you named it. A file you name only to read from stays as it is. Text you never saved is not thrown away with “Don't save” unless you say so. PKM looks which window is in front before every key.
- **Known gaps, please save your work before a task**: dragging and drawing with the mouse are not guarded yet. Where a program does not tell what text it holds, PKM cannot see that a document without a name is yours. None of this has been tried on Windows.
- **“Done” is more than the model's word**: when PKM saw nothing happen, or a dialog is still open, the card says “Not checked” and what was missing.
- **It tells you only values it has read.** What is typed is read back from the field; another number there is put right. A value nobody could read is marked “Not checked”.
- **Names of your files are covered in every picture a model gets**: in the title, on tabs, in the status bar, in lists of files and in paths. A name you say in your task stays. While PKM learns a program these names are left out of the words, too, and a question for the web has only the program, its maker and the function. Windows that do not belong to your task are never named.
- **What is open may be yours**: in a viewer PKM sends no key that takes back, deletes, chooses everything or saves. Commands deep in its menus are written down, not pressed. With *Use this one*, when PKM learns in a window with your text, it keeps a copy first, takes back only what it typed, and never puts sample text over your words. If your text is not as it was, it says so, and *Copy my text* gives it to you.
- **“Proven” says less, and is true.** Something typed by PKM itself, a dialog that merely opened, or one sign for two functions proves nothing any more. Entries that rested on such a sign are marked *check again*.
- **PKM examines itself**: each page of a program gets one small task (“18 % of 2,450”), done with the manual only. The program works out what is right; the tree shows passed or not, with both numbers in the hover. *Test it* in the “…” asks again.

**It learns a program better**
- **How deep**: three levels, five or all. Afterwards one line says whether more opens below, with *Go deeper*. *Learn all of this* on an area or a function goes down to its end. The bar says “Level 2 of 3” and about how long it still takes.
- **What a program is for, in one line under its name**: “Looks at 3D models · turn, measure, cut open”. PKM proposes it and tries first what stands first; a click changes it.
- **Viewers** (3D parts): PKM asks once whether it may try the buttons on what is open. Icons without a name get the one their tip says. What turning and zooming do is measured in the picture.
- **It no longer stops half way** when a help window comes to the front, a dialog opens late, or a button is gone. Switches in menus are read, and the colour picker, zoom and crop no longer spoil what is tried after them.
- **It knows how large a shape becomes** from where the mouse goes down and up, and proves it with a size it has not tried.

**Tasks**
- **The same task a second time goes by itself**, without a model: a flange in FreeCAD took 184 s and 3.4 credits, then 52 s and 0.07. Where something is different a model does that one step. What sends, deletes or pays asks you every time. *Find another way* on the card starts afresh. The steps, with what was typed, stay on this computer.
- **A whole text, formatted**: “Write a manual of Notepad in Notepad, in sections, with formatting”, or a letter, a list, a report, written with the program's own functions and read back.
- **A question gets an answer in words**: “Which buttons does this window have?” opens nothing and types nothing. “Do not open another one” binds.
- It no longer gives up near a limit, and chooses the name and folder of a new file itself and tells you.

**Drawing**
- **Mixed colours in every drawing program**, also with only a very thin and a very broad pen. A colour of the palette is no longer dragged away.
- **Several ways at the same time**: a task that draws a picture in several ways opens four windows side by side, if your screen has room. In the Showroom, *One picture in four ways* lets you choose, and one click draws the whole picture that way. Each of the four gets less time, so the one in colour can be a little less like the picture than before; ask for one way only when you want it best. Not yet tried on Windows.
- **Known faults**: when a drawing program lags, a thin line that nobody drew can lie across a picture, and a pencil sketch may miss small details. It is still called done.

## 0.7.0-beta.26

- **A quick round first when the Agent explores**: everything that shows at once is pressed straight on and measured by the program, without a question to the model for each. A calculator gets telling numbers (never 0), a paint program gets every tool, shape and colour in a cell of its own on one paper, a text program a sample text in PKM's own page. Settings are set back. What shows nothing is not a failure: it gets a closer look afterwards.
- Copy result says where the time went.
- **One sentence, three drawings**: *Draw “Liberty leads people”*. PKM finds the program that draws, asks which picture, and draws it as a pencil sketch, in colour and as filled outlines, each in a window of its own that stays. On the page
  the original and the three stand beside each other with how alike they are. *As a pencil sketch* draws only that one.
- **A program PKM has never seen draws at once**: it learns only what this drawing needs (one stroke, what makes it thicker, what fills), in a few seconds, and keeps it in the manual.
- **How thick a line is, in words or px**: “a thick red line, below it a thinner one”, “3 px”. PKM measures once for each tool what its slider makes of a line, sets it, and looks whether it became that.
- **A console inside a program** (Python, macros, a terminal pane) gets nothing typed into it unless you allow it for this task: what is typed there can do everything on your computer. PKM asks once and goes on with the buttons when you say no.
- **Two programs in one task**: “Work out 18 % of 2,450 and write it in Notepad with today's date”.
- **What fails you can show**: *Let me show you* at that part, and it goes on from there. *Keep in Automation* makes an Action of a task that went well. What you start meanwhile waits in line.
- **PKM knows a program by what it is, not by its file's name.** A file that packs a viewer with one of your models is shown as that viewer ("eDrawings Viewer · opens your file") and uses the manual that is there. The file's own name goes to no model, to no web search, into no manual and into no Copy result; what it unpacks and starts is worked in, too.
- **A learning run says what came of it**: "+1 · now 10 · 21 buttons not tried yet" with a bar for how much of the program was used, what it can do now in plain words, and *Try it* with a small task on the spot. A frame shows the button that is pressed next.
- **Agent explores proves first that its page is empty**, by what the program itself says, before the first key or click that changes something: every text is read to its end, every point of the paper is compared. When a program does not tell, that counts as not empty, and PKM asks. "Use this one" is offered only for a text that PKM can put back exactly, and long texts are checked to their end.
- **I'll show it** says how long to wait before you talk, lets you choose between several microphones, and has *Test* in its bar as well. Nothing of a test is recorded or kept.
- **What exploring cannot learn stands in one line** at the end of a program: *Not by exploring · 6*. In it: what only you can do, such as signing in, what reaches outside of the program, and what PKM found
  no way for. You can show each of them; PKM never tries the first two by itself, not even to practise.
- **A button that is only an icon** has the name its tip says, where the program tells it.
- **A program in a new version**: when its manual goes with it to another folder, what was proven in the version before is marked *check again* at once.
- **Drop a program on the dock** from the file list of VS Code, or as a path. Windows does not tell PKM where a file from its own Explorer is: then paste its path.
- **Drawing is three Actions now**: *Get a picture* (its name, a file, the clipboard), *Draw a picture*, and *Compare a drawing, and mend it*. Use them in any Recipe; agents and tasks use the same
  ones. They say how far they are, stop at the next stroke, and go on with what is missing, also after PKM was closed in the middle.
- **A Recipe of the three**: Showroom › Your own picture › *As a Recipe*. It asks your permission once for all its steps and is yours to change.
- A paper with something on it is not drawn over: PKM says so, and you choose.
- *Go on* and *compare* could take an even part of a drawing, such as the sky, for the paper. They find the real one again now.

## 0.7.0-beta.25

- **Never into your text**: when a program came up with your text and gave no empty page, beta.24 could take the window for empty and work in it. PKM now types and presses nothing until an empty page is proven.
- **When something is in the way, PKM asks and waits** instead of ending: a program that shows your text and gives no empty page, one that does not open, one that was closed. It first tries by itself, sees by itself when you have cleared it, and costs nothing while it waits.
- **I'll show it with your voice, also when this computer has no voice model**: another computer of yours can listen, after your yes. The bar says where you are heard, and tries the microphone first.

## 0.7.0-beta.24

- **The real icon of a program everywhere**: dock, lists, the box of a task, the bar on your screen, the permission card and every question. Its first letter only when Windows has none.
- **Portable programs**: paste the path of an .exe, or of its folder, into the field where you choose a program. PKM finds the one with windows and shows it before you confirm. In a new folder or
  version it asks whether it is the same program, and the manual goes with it.
- **Notepad and your texts**: PKM works in an empty tab of its own and closes it at the end. Your tabs are never touched, and their names are told to nobody.
- **The Agent goes through the whole program in one run**: first everything in the window, then what one opening shows, then what opens from there. It thinks and tries at the same time, and says how many of the buttons it has used. Go on continues exactly there.
- **You are asked to show only what the Agent really could not do**, tried in two ways, each with its reason. What it has not tried yet is its own work: "10 more to try".
- The list of programs has each one once, without paths; blocked ones only when you type their name.
- **A picture to draw by its name**: PKM looks for it on Wikipedia (public domain only), or takes it from the clipboard or a file, and shows it to you before it draws.
- Drawing goes on when the paper or the colours were moved to another place in the window: PKM looks where they are now and draws what is missing.

## 0.7.0-beta.23

- **One list at the side for all of Desktop Control.** *Programs* and *Attempts* are the same in Tasks, Showroom and User manuals: only the right side changes. *Attempts* now has everything:
  tasks, learning, what you showed, and the tests of the Showroom. A click opens an entry in the tab where it belongs; right-click for copy, again and delete. A past task could not be
  opened from there in the last version; now it can.
- **Your programs as a dock**, with their icons. The ring shows how much is proven, a dot that the program is open now. Drag them into your order, right-click to rename or take one out,
  **+** to learn a new one.
- **One manual, one real program.** A manual belongs to the program at its place on your computer, not to a file name. If it was moved or removed, the dock shows a sign and asks once which
  program it is now; PKM never takes another one by itself.
- **One box for a task.** Name a program that PKM has a User manual of, or click it in the dock, and it is used; × leaves it out.
- **Draw a picture in any drawing program**: a task that names a picture file draws it stroke by stroke with the mouse and compares the result with the file. PKM finds paper and colours by
  looking and measures the pens on the paper. It says how alike the result is, and how alike it could be at most with the colours of that program. If you take the mouse, it goes on afterwards.
- **What came of everything can be read from elsewhere.** The tool `desktop_results` lists the newest attempts (programs learned, what you showed, tasks, Showroom runs) and gives the *Copy
  result* text of one. It only reads; accounts, mail addresses, paths, file names and typed text are taken out, and there are no pictures. Another computer needs your permission in Portal
  Connections, once.
- **Copy link**: right-click an attempt or a task, a program or a function (or ⋯). The link says only which computer and which one, no name and no text. Clicked on this computer it opens that
  run or that page; on another of your computers (both marked as yours, both with this version) it shows its text, read there. An agent takes the pasted link as it is.
- *Copy result* is in the same menu for every kind of attempt, without accounts, paths, file names and typed text.
- **A start that fails is no longer lost**: it is in that list with its reason, also when PKM ended before anything was written.
- *Copy result* of something you showed no longer holds the title of the program's window.

## 0.7.0-beta.22

- **Agent explores** and **I'll show it** are both always there, also while the Agent is at work and afterwards.
- **I'll show it opens the program itself** when it is not open, and starts when its window is there. With several windows open, you choose one.
- **You show what the Agent could not do**: after a run PKM asks once and lists those functions. Tick only what you can show. For each one: *Skip* or *I don't know either*; PKM does not ask you for
  that one again. You show it once, PKM practises it once at another place and checks it: then it is learned.
- **Programs by the names you use**: a program is looked up in Windows' own list, with its icon. If the name fits none or several, PKM asks once and keeps your name for it. No list of
  program names is built in any more.
- **A task across programs.** "Work out 18 % of 2,450 and write it in Notepad with today's date": each part is done in its program, from its manual. A sum is worked out by PKM as well and compared
  with the display; the number is read from the program, the date is the day's. The same words again need no model.
- **Let me show you.** A part of your own task that PKM cannot do: show it once, it is written into the manual, and the task goes on. Without an answer PKM looks for a way itself after a minute.
- **Keep in Automation.** A task that was done from the manual can become a Recipe of yours with one click, for a schedule or as a step; new Action *Do a task in a program*.
- **What you start meanwhile waits its turn**, on the page and in the bar, one line each. Stop holds the rest until you say so.
- **It says beforehand what it cannot do.** The card shows the parts of the task before anything is done. A painting needs a picture to go by: PKM finds it by its name (free pictures on Wikimedia,
  only after your click), takes yours, or draws a simple sketch; after two parts of a sketch it looks once and asks if it goes wrong. How good a picture became is measured on the paper.
- **The bar never is silent.** Opening, *Looking at the buttons · 91 buttons found*, *Thinking what to try · 6 s*, *Trying: Square root (3 of 12)*: also while it learns a program. No line is there twice; with
  the steps open the task stands on top.
- **Every task uses what is proven, by itself.** Name a program whose manual has proven functions, or let PKM open it: its proven steps are taken first, in the box on the page, in PKM Chat and for
  agents. What the manual cannot do goes on as before, in the same task. "A red rectangle" is put together from *red* and *rectangle* without trying.
- A manual keeps working after its program was looked at again: each step knows its button by what it is, not by a number. PKM never takes the window's own *Close* for a message to close.
- **A task with a User manual.** Say what you want. PKM divides it into parts you see, takes what the manual has proven, and a program checks each part
  before the next one. A part that did not come out is taken back and tried another way, at most twice; then PKM asks you. A button with another name is found again and the manual is corrected.
  At most 20 credits and 10 minutes, and nothing is saved, sent or deleted.
- **What is proven is an Action.** Every proven function of a manual can be used again with other places, texts and colours without working it out anew. How often it worked is counted, and the better way comes first.
- **Your own Actions and Recipes come first.** When one of them does a part, PKM runs it in *Automation*, with your permission and its record there. If it fails, it is not repeated: PKM asks you.
- **The bar on your screen says how each step is done**: by an Action, from the manual, worked out, or shown by you; how far it is, and when a manual was corrected. Its one question is answered there.
- **No program is known by its name for drawing any more.** PKM draws where it sees a paper with colours beside it, or where a manual says how. The tools come from the manual or from what the window calls them, a colour also by its look.
- The page has one line for each step. A click shows the rest.
- What you name in the task (a colour, a shape, a number, words in quotation marks) is what is checked. If a number of yours is in none of the parts, PKM says so and does not call it done.

## 0.7.0-beta.21

- **Learning a program tries each function once.** PKM looks at the paper before and after, and what is new is the result: a line, a rectangle, its size, colour and thickness. It no longer draws
  everything three times.
- **Shapes come out as shapes.** In the real Paint, PKM took the paper for 3 pixels high, so that every rectangle became a flat line at the top. It measures the paper rightly now, and draws
  shapes straight from corner to corner, holding at both ends.
- Before each try, tool, colour and size are as at the beginning.

## 0.7.0-beta.20

- **User manuals: your programs as a tree.** At the left, *Programs*: each program with how much of it is proven, then its areas and functions. Every level folds, also by keyboard (←→), and
  stays as you left it. A bar shows what is known of a function: where it is, how it is done, how one sees it, how to undo it. Open it for the steps, the proof and its Actions.
  A program that was tried stands there also when nothing is proven yet.
- **Attempts**: at the left, everything Desktop Control did here, by day: programs it learned, what you showed it, and tasks, with result, time and credits. Choose one kind or one program.
  The newest hundred learning runs are kept, also when PKM ends in the middle. Delete can be undone for ten seconds.
- **A learning run is the same tree**, while it goes on and afterwards: what is tried now is marked, what this run found is marked, the rest is pale (*Only this run* hides it). It says in plain
  words why something did not work; the technical details are in *Copy result*.
- **Learning goes on where it ended** (*Go on*), with any number of credits, which you can change while it runs. Learn one function alone (▶ on its line), *Look only* without credits, or *Start over*.
- **Fewer words on the page.** Names, state and one figure stay; reasons, times, credits, versions and proofs come when you point at a line, reach it by keyboard, or hold a finger on it.
- **Cautions stand where they belong**, first under the program, area or function, and a folded line shows how many are inside. Add, change or take away one yourself.
- The test window is before your other windows only while the mouse draws or a test runs. Otherwise it is an ordinary window: cover it, minimise it, move it.
- Drawing: PKM first tries how fast a program takes strokes, and goes slower when it sees that some are lost. It never begins a new sheet in the middle of a sketch.

## 0.7.0-beta.19

- **The buttons of newer Windows programs are really pressed now.** The repair of beta.18 was missing in the program for Windows that came with it. PKM looks through everything that lies at a
  place, takes away what covers a button, and when the mouse cannot reach it, presses it through the program's own interface and says so. A test now keeps that program as new as its source.
- Learn on its own: a try that PKM could not carry out is no result any more. The buttons it saw stay in the manual, also when no try worked. When something cannot be pressed, *Copy result*
  says what was there.
- With me: the microphone shows that it is on and hears you, and says when it hears nothing. Lines are drawn "on the canvas" with a tool, sliders have their numbers, and each tool is a function
  of its own. PKM can do a step or a whole function again and prove it that way. Recordings are in the list at the left, and *Learn a program* stays on top.

## 0.7.0-beta.18

- **Clicks in newer Windows programs, such as Paint of Windows 11, work again.** A button there has a small picture without a name on it. PKM took that for "the button is no longer there"
  and did not click. That stopped *Learn on its own* at every function, and could stop ordinary tasks too.
- Learn a program: the same fault twice in a row ends it instead of using up credits, and is not written into the manual. Every try begins on an empty paper. Sliders are read with their value.
- Names of accounts, mail addresses and files are masked in what goes to the model and in *Copy result*.

## 0.7.0-beta.17

- **Learn a program** (User manuals), first round, with two ways into the same manual. Only English and Chinese so far.
  - **Learn on its own**: PKM looks at the names of a program's buttons and menus, lists the functions it expects, and tries each in a new, empty window. A function
    counts as proven only when a program read its result back. You set the most credits it may cost, and can stop it.
  - **With me**: do it yourself in that program and talk. PKM writes down each step with your words, proposes what to be careful about, and writes it into the manual
    after you have read it. Only that window is recorded, never passwords, nothing during a pause (F8), and no picture goes to a model.
  - *Copy result* has the names of the buttons and the times, with what you typed masked.

## 0.7.0-beta.16

- **The page has tabs: Tasks, Showroom, User manuals**, with a list at the left as in Real Browser: past tasks, past test runs, programs. It opens where you
  left it.
- **Showroom: every test on one line.** *Test all*, a group, or one alone with ▶. A line shows ✓ or ✗ and one number; with ✗ also why. A click opens what was
  measured, with the picture of a drawing. First what was done, then the cost (none), then the time beside its limit.
- **Results are kept for each test**, with the best and the last time, and the last fifty runs stay at the left: look at one, copy it, delete it (ten seconds to
  undo), or run what failed again with the same number. Results you have now become the first run.
- *Drag between screens* is a test of its own; your mouse and Esc are one thing and come last.
- A picture you take yourself is still gone when you close its window, unless you click *Keep in PKM*.
- **User manuals** instead of *Programs PKM knows*: what to be careful about first, then each function on a line: proven, described, or to check again because the
  program has another version now. Nothing of what was known is lost. A task writes down what it found out, and of a large manual it is told only what its goal
  needs: of 96 functions about 1,000 instead of 7,000 tokens.
- The page speaks all 11 languages of PKM. The test window itself speaks English and Chinese.

## 0.7.0-beta.15

- **No white specks in a drawing any more.** The whole paper gets one colour first, so that no paper is left white however short the time is, also when you
  stop it early. Round dots are now wide enough to cover the corners between four of them, and at the end PKM looks for white places and fills them. This
  counts for dots and for outlines that are filled.
- **Much finer in the same time.** Two causes: PKM slowed itself down for good when Windows put one of a hundred movements together with the next, which does
  no harm to a dot; and it drew every dot by itself. Now it always takes the strokes that bring the picture nearest to the original, large where it is calm and
  small where there are details, and draws neighbours of one colour in one go. Calculated with the pace of a real computer (1,236 movements a second), a
  painting with many people is 96 % like the original after 30 seconds of dots (before 77 %), and 95 % with outlines (before 59 %).
- The pencil sketch needs a third less time for the same picture.
- The last strokes are looked at, too: a dot in a wrong colour is painted over.
- **How fast PKM stops when you take the mouse is measured from the moment when it happened in Windows**, not from the first tremble of your hand, and counts
  the time in Windows' queue. Above 100 ms it is a ✗ now. PKM also stops first and draws its own hint afterwards.

## 0.7.0-beta.14

- **A task can be forced to go one way.** Say for example "draw it with the mouse, nothing else": then PKM uses only the mouse, although keys or a file would be
  shorter. The ways are mouse, keyboard, buttons and fields by their names, and files or pages (`ways` of `desktop_task`). The card says which way it is. The
  program itself refuses every other way, and counts what it really sent; both stand in the result, such as "Only with the mouse: 14 clicks, 2,310 movements.
  Other ways refused: 1 × keyboard." What cannot be done that way is not done another way: PKM says so.
- **The self-test shows no wrong ✗ when somebody else presses a key in the middle.** PKM knows its own input by a mark; when a key or button without it
  spoiled a try, that one is done again. If it fails without such a disturbance, it is still a ✗.
- The desktop program is a quarter of a megabyte smaller: the pretended desktop of our tests is no longer in it.

## 0.7.0-beta.13

- **Test everything: the cup and the apple are drawn from real photos**, which stand beside the pencil sketch all the time, of the same size. They are put
  together in another way each time. It passes only when the sketch looks like them: at least 70 % of the contours and 80 % of the brightness; the lower one
  stands beside the ✓. Below the result, *Take one yourself* lets you draw a picture of your own at once. Both photos are in the public domain (CC0), see
  `bin/NOTICES.txt`. Circle, square, triangle and star stay as they were.
- **A pencil sketch shows what is in the picture**: the outlines of the main things first, then light and dark in three layers at most, never black. Contours
  are found also where only the colour changes. When the time gets short it has less hatching, not fewer outlines. Lost lines are drawn once more.
- **30 seconds are 30 seconds.** PKM measures how fast your computer is while it draws, and leaves out what matters least when the time gets short. Before, a slow
  computer could take 39.
- Dots look more like the picture: first all of it in large dots, then small ones where it differs most.

## 0.7.0-beta.12

- **Draw a picture I take**, on the plugin's page. Click *Take it*, drag a frame around anything on your screen, choose how and how long (30 seconds, 1 or 2
  minutes), and PKM draws it with your mouse beside the original, both of the same size: as dots like a printer, as outlines that it fills, as a pencil
  sketch with contours and hatching, or all three to compare. It chooses colours, pens and the bucket by clicking them, as in any drawing program.
- Then lay both over each other with a slider, mark the differences, or see the original in grey; draw the same picture in another way, or take another one.
  *Take one for me* takes a part of the screen by chance, and says so before.
- How alike they are is measured on the screen, half by the colours and half by the contours, and strictly: a face without eyes does not get 90 %.
- The picture stays in the memory of this computer until you close the window. No model sees it, nothing of it is stored. PKM's own windows are not in it,
  and a window that forbids pictures is black; PKM says so.

## 0.7.0-beta.11

- **Self-test: a red packet in a chat.** Messages come in and move everything upwards; at some moment one of them is a red packet. PKM opens it at once, then the
  coin that appears, and touches nothing else: not the red message, the blue gift card or a packet that is open already. It sees only the picture of the
  screen, without a model.
- **The figures that pop up go on until PKM misses more than half of them**: down to one picture of your screen, then smaller, then moving faster and faster. How
  hard it is stands large behind them. In the end you read its limit, and whether it is that of the screen.

## 0.7.0-beta.10

- **Self-test: figures that pop up**, each shorter than the one before, from 0.7 down to 0.03 seconds. PKM sees them only in the picture of the screen, without a
  model, and clicks them. A pale trace stays where it hit one (blue) or missed one (red). The result says how short a figure it still hits every time, and on
  the plugin's page how long it takes to see one, to find its place and to click.
- While PKM watches the screen, its own marks are left out of the pictures once and not for every picture: it sees a change some frames sooner.

## 0.7.0-beta.9

- **Paint is proven by its pixels.** `circle`, `square` and `rectangle` with a colour for the line and one for the inside. PKM sets the colours itself before
  each piece, then measures what is there: how round or how square, closed, which colours, where. If that is not what was wanted, it undoes it and draws it
  once more. A check like "a circle and a red filled square" is judged in the same way, without a model.
- **One call for each program.** With a step the model can say what has to stand there afterwards, what to do then (close it), and that the task is done.
  PKM closes and ends only when it found the proof. Three small jobs in Calculator, Notepad and Paint take three calls instead of 26.
- A longer task keeps its conversation, which costs less than starting it again.
- A task begins in the first program that was named for it, not in one of your windows that happens to be open.
- **Self-test**: the white area no longer slows down the window it is in, so points are no longer lost to PKM's own drawing. A point that Windows merged with
  the next one is a note, not a ✗, as long as the line is in place. A slower pace that only the test window needed is not used for your drawings; the
  one that 0.7.0-beta.8 found is forgotten.
- **Typing is tested in 16 languages**, with emoji, rare signs, code, Caps Lock and your input method on and off. The table shows each language.
- **Long texts are typed several times faster** in ordinary fields and in Notepad: PKM reads the field by a plain message and goes on before the program has to wait.
- Corners and ends of a line get the time they need, also in a program that is busy.

## 0.7.0-beta.8

- **The self-test shows everything on its white area**, large: what it does now, what comes next, what passed with ✓ or ✗ and one number, the seconds left.
  When it needs you, one huge sentence and a countdown. The result stays there until you close it, with *Copy result*, *Again* and *Close*.
- **It takes well under a minute** when nothing has changed: each kind of input runs once, at the pace this computer is known for. Only a run that is not
  clean makes it look for the pace, and then it says why it takes longer. *Measure the limits anew* does the full search.
- **It draws**: circle, square, triangle, star and a signature; with *Test everything* also a cube, a cylinder and a sphere at another angle and in
  another light each time, and an apple with a cup. The drawings stay to be looked at; their number draws the same ones again.
- **Long texts are typed faster and nothing is lost**, in tasks too: 1,500 characters at full speed, then PKM waits until the field has them.
- With Ctrl, Shift or Alt the pointer goes to its place first, then the key is pressed, as a hand does it.

## 0.7.0-beta.7

The basics: Calculator, Notepad and Paint, proven by the program and not by what a model says.

- **PKM goes to the program itself.** After you allow a task, often in VS Code, it brings the program to the front or opens it. It no longer asks you to.
  A program you allowed by its name also opens by its path without a second question, and *Calculator* is allowed together with what starts it.
- **What is typed is read back** and compared: the task goes on only when exactly that stands there, else it says from which character on it is different.
- **A task can say what has to be proven** (`checks`, or the numbered questions of its goal). PKM looks for the words on the screen itself. Before that a
  task is not done, and PKM reminds the model before it closes anything. The result lists each check.
- **Drawing in Paint** by what is meant: circle, rectangle, line, fill. PKM finds the paper in the picture before each piece, chooses the tool by its name and
  looks at once whether the line is there. When it cannot, it says the size of the window, where the paper is, and which tools it found.
- **After every action PKM compares the window itself.** Nothing changed: the model reads "Nothing happened" and gets no picture. In a window without
  names a small change is sent as a cut-out. A blinking caret, a button that lights up under the pointer and what moves by itself do not count.
- **An agent that wants to see the pictures of its task** asks you once, in *What it saw*, right above those pictures. You can also allow it there
  afterwards. From another machine: `desktop_task_status` with `seen`.
- Small models: *keys* is understood as *keypress*, and line breaks in a field are shown.
- With PKM 5.1.59 *Update all* waits for a running task or test, not for the list of a finished one.

## 0.7.0-beta.6

- **PKM gets to know a new program in one go.** Instead of a picture and a question to the model for each button, it rests on all of them, presses the
  harmless ones, sees what each does, goes back and checks that all is as before. What would save, print, send, delete or close is only named. What
  it finds out is kept for the next task, on this computer only: *Programs PKM knows*, where you can read it and delete it.
- For agents the same as `try_steps`: what does a drag, the wheel, a key or a click do here, and how is it undone. `guide` passes on what they know.
- **A task that reaches its limit tells you what it found**, not only what it clicked. It is warned before, and does not repeat a round of steps that
  brought nothing new.
- **What it saw** is easy to read now: the results first, then small pictures with the step and what was read; those with nothing new are folded. Click
  for a large one; copy, save or delete some. Every task shows its size, a pin keeps one, and you can undo a deletion for 10 seconds. By itself PKM
  keeps 3 days and 200 MB at most (*Settings*).
- **The agent that asked for a task can look at its pictures**, only when you tick that on the card: `desktop_task_seen`. Never the whole screen.
- Only PKM's own page can ask the plugin for what a model saw. Before, a program or agent on this computer was not refused.
- Fixed: a window that needs long to say that it has no names was asked at every look (1.8 of 2.1 seconds in one program). It is asked once now.
- After you answer a question in another window, PKM brings the program back to the front by itself. It asks for the whole screen only when a second look
  at the window did not help.

## 0.7.0-beta.5

- **PKM sees the whole program again.** Many programs are several windows: bars that float over a drawing, flyouts, dialogs. After a click on such a
  bar Windows calls the bar the window in front, and PKM looked only at that strip: the rest of the program was missing in the picture, no button
  had a name, and each step waited 10 seconds for one. Now everything of the program belongs to it, at its place; other programs stay black.
- **What it saw**: under each task you can look at the pictures and texts the model got, and save them as one file. They stay on this computer for 3
  days (*Settings* turns it off).
- The pointer rests on an icon for a moment, so that its tip with the name shows. In a program that tells no names PKM stops waiting for one after 2
  seconds. When Copilot answers through VS Code, the card says so also for a model you chose yourself.
- **PKM looks much faster.** After each step it waited until nothing moved on the whole screen, up to 2 seconds each time when anything beside the
  program moved, such as a chat that is being written. Now only the program's window counts and only it is copied, and a small part of it that never
  stops is not waited for. When the elements say too little, the picture is added to them instead of looking at everything a second time. On a
  pretended 4K screen a look took 3.0 seconds before and 0.5 now; how long it takes on yours stands in the task's details (`usage.looks`).

## 0.7.0-beta.4

- **An agent can do the work itself, planned as a whole** (`desktop_task` with `hands: true`): it looks around in words, takes one picture as a
  file for a program of its own, and gives many steps at once: lines, clicks, texts, fields, conditions. No model of PKM looks in between.
  New tools: `look_around`, `capture`, `run_stretch`, `read_back`. You allow the task once, as before; sending, paying and deleting ask you each time.
- **PKM knows what it did.** About every second it looks, on this computer, whether each step is there, and does what is missing again, slower.
  What may happen only once is never repeated on doubt: then it stops and says so.
- **When you take the mouse in the middle**, PKM waits, then looks before it goes on: is the window where it was, did you scroll, what did you
  change? Only the last steps are checked and done again where needed. What you changed stays: nothing of it is painted over or undone, and the
  agent is told. In the list you read at which step it stopped and how many it checks first.
- A step, a picture, a step, a picture: refused. Pictures are few and never part of an answer; more come only with work that was done.
- **As an Action** (*Do many steps in a window*, with the PKM that has it): says how far it is, stops at a safe point, goes on there, also after PKM
  was ended in the middle.
- **It asks you before it sends, pays or deletes**, also when an agent or a schedule began it. Each button is looked at right before it is pressed,
  so one that appears in the middle is seen too. A button without a name asks as well.
- Pictures an agent took are files on this computer; they are deleted after 3 days. Windows the task may not use are black in them.
- **The list on your screen always shows what it costs**: at the top, however many steps come, stand the credits with their limit, the real name of
  the model, the pictures sent and the time. The task is one line (… shows all of it), old steps take one line, the buttons stay at the bottom.
- **A named, small model by default**, never Auto, which does not say which model answered: Claude Haiku or GPT Luna, about 2 seconds and 0.01
  credits for a look in a test of 15 pictures each, all read right. From Copilot directly when you are signed in there (PKM 5.1.58, *Settings ›
  Accounts*); through VS Code otherwise, and the card says so. A model you chose stays.
- **It sees only the program's window.** What lies over the window is black in the picture, and without a window there is no picture. The whole
  screen only when the task cannot be done without it: then PKM asks you once, with the reason.
- **Limits that hold**: after 20 credits or 40 pictures PKM asks you (*Settings*). A caller can give lower ones; these are never raised, the task
  ends there and says what is left. A step that led back to the same screen is not done a second time in the same way; the third time ends the task.
- **The two kinds that failed in your test**: a letter that is held no longer goes to a Chinese or Japanese input method, which took it and the
  shortcut after it (what probably happened; your next test shows it). A key that is held is one press until it is let go; repeats are tested by
  themselves. A shortcut that another program keeps for itself is named so and is not called a fault of PKM.

## 0.7.0-beta.3

- **The test of mouse and keyboard no longer ends at once.** Its window handed Windows a text without a letter in it (an address that leads
  nowhere) when it drew itself for the first time. That error was found and mended under Wine, which goes on after it; that it is what ended the
  window on real Windows fits all that is known, and the next test there shows it.
- If that window does not come up for another reason, PKM opens one inside its own program, so that you get your numbers all the same; the table
  says so. When neither works, the page says in plain words what happened and what you can do. *Copy result* then has all that is known: how the
  window's program ended, its last error lines, the build of Windows, your screens and their scaling, and the limits PKM put on its own program.
- A test that came to nothing no longer takes the place of the last whole table.
- **Desktop Control has its place in Tools**: say what to do on this computer, see what runs (allow, pause, stop) and what was done, the jobs
  PKM knows how to do, and the test. You can move it like every other page; a layout of your own stays as it is. Its preferences are in
  *Settings › General*, one click on the gear away. On a computer without Windows it says so and names your Windows computers that are online.

## 0.7.0-beta.2

- **Test of mouse and keyboard** (*Settings › Desktop Control › Test now*): PKM opens a window of its own, clicks, draws, types there and counts
  what arrives, on each of your screens. No model, no pictures, about 2 minutes. At the end you move the mouse once and press Esc twice while it
  draws: the table says after how many milliseconds PKM noticed it and stood still, and how many of its last points are doubtful then. *Copy
  result* takes the table along.
- The pace at which nothing was lost is kept for this computer. The new exact paths and exact typing use it; they are not offered to agents yet.
- It also tries what works **without your mouse** (pen, touch, messages, buttons and fields by name), and says so for its own window only.
- A program that Windows moved to the Store (Paint, Notepad) is started by its name also when somebody gives its old place in *System32*.

## 0.7.0-beta.1

- **Does the rows of PKM's Jobs** (with the PKM that has them). A Job gives a table and, when it was learned already, the way; Desktop Control does
  one row at a time in Real Browser, with the same proof as before: *done* only when the page says so for this very row, else the job asks you.
- **PKM may end in the middle, also twice**: what was done is written down before the next row begins, what was just being sent is looked up in
  the tool's own list. No row is done twice, and neither the first row nor your *OK for the rest of this job* is asked for again.
- **One place asks**: the job. The card beside the page asks the same question only while the page shows it, and goes when you answered there.
  A task that ended with PKM no longer looks as if it still waited for you.
- A job you stop in a row that was not sent says that the row is open, not *to check*.
- What Desktop Control remembers of jobs has a page with a delete button. The helper no longer contains paths of the computer it was built on.
- **Saves one file for each row** (with Real Browser 0.10), as a table job and as a Job: *a menu entry, a dialog with options, a file*.
  - Before it begins it asks you **every time** for the folder and the file names: a pattern such as `{name}_{date}.tsv`, with the first three
    names as they will be. A Job asks this itself.
  - The options of the dialog are shown to you at the first row; your OK is for all rows with the same options. Others are asked about.
  - **Nothing is overwritten**: what is there stays, the new one gets *(2)*, and the row says so. Files that are there can be left out.
  - A row is done only when its file is complete at its place, with its size and number of lines. *To check*: an empty file, a web page
    instead of it, one much smaller than the others, with other content than the number of lines the page tells, or the same as another row's.
    A download that breaks off is begun again, twice at most. In the end it is looked whether all files are still there.
  - **Nothing in the tool is changed**: *Mark as completed*, *Disable*, *Delete* and the like are not pressed in such a job, whoever asks for it.
  - `desktop_task`: `job.save {folder, names}` (suggestions only), step `download`.

## 0.6.0-beta.8

- The same as 0.6.0-beta.7, packaged anew.

## 0.6.0-beta.7

- **The task list is really there.** It shrank to a thin bar whenever a card was open on its screen, chose its screen by where you had clicked
  *Allow*, stayed folded once it had been, and said neither row nor count. Now it is always open on some screen: beside the page, on the
  other screen or in a lower corner, never over tabs; with how far the job is, the rows and their results, the steps with their values, and
  what waits for you. Drag it from anywhere, change its size, fold it: kept for each arrangement of screens. It stays with the result.
- **You see what PKM does**: its own pointer glides to each place, also in pages of Real Browser, and says what it does there (click, double
  click, right-click, drag, wheel, text, keys, file). Slower, faster, step by step; a small live picture when the page is covered.
- **Any table job, without exact steps**: give the goal, the table and what must be right. The model does the first row, you look it through,
  PKM does the others without a model. Pages, Windows programs and both in one row. What is different is said at once with both values.
- **Your open page is used first** instead of another tab (Real Browser 0.9.2-beta.8), or a window of its own that you can watch.
- **Done means done.** A row is done only when the page says so for this very row after the click; else it is *to check*, never sent again. At
  the end the tool's own list is compared, and what is missing or there twice is said. Lists of items without steps need proof now, too.
- **VS Code no longer takes PKM for a screen reader** (*Screen Reader Optimized*, sounds): only windows the task works in are asked for their
  elements, only while it runs. The card says so when a task is limited to such an app.
- **No row waits for ever.** After a submit PKM looks 45 seconds (or as long as the step says) whether it worked, at most twice as long when the
  page is slow or does not answer. Then the row is *to check*, a notification says so, and the job goes on with the next.
- A stopped job leaves neither its question nor a half filled dialog in the page.
- **You drive, PKM assists.** A send, post, submit or delete now waits for your click: **the countdown that went on by itself is gone**, and so is
  its setting. When PKM needs you, Windows tells you at once, and a click leads there; sign-ins and checks for humans in a page, too.
- `desktop_task`: `job.right`, `job.way`, rows without steps. `desktop_task_status`: `list`, `asked`, `items[].calls` (0: no model was needed);
  `waitSeconds` returns when it ends or somebody is needed, not at each step.
  `pkm.desktop`: `ways.list`, `ways.forget`. Settings *Where a job works*, *Remember how a job was done*. Desktop helper rebuilt and re-pinned.

## 0.6.0-beta.6

- A job finds values that stand in the next cell of a form ("Records loaded" | 1000), as on many web tools.

## 0.6.0-beta.5

- **Works in Real Browser** (0.9.2-beta.4 or later, optional): pages of its windows without the mouse and without pictures, in a tab of the
  task's own, and on the screen for the rest, in one task with one list of steps and one permission. You can keep using the computer: in the page neither the mouse nor Esc
  interrupts it, only Pause and Stop.
- **The same steps for a table** (`job {title, rows, steps}`): 43 uploads as one job without a model. It stops at the first difference,
  and never submits a row twice, also not after a restart.
- **Review with what is really sent**: short lines read back from the page, with *OK, Submit*, *Not this one* and *OK for the rest of this job*;
  void when a value changes. Also in Needs You. No agent can answer it.
- Using the job's tab yourself pauses the job until Resume; then it reads the page again.
- **Tabs you hide from agents in Real Browser are hidden from Desktop Control**: black in pictures, not read, not clicked.
- With PKM that has kernel 0.4.0 the job and its reviews are requests of the kernel's permission for a whole task.
- `desktop_task` has `web`, `job.rows` and `job.steps`. Desktop helper rebuilt and re-pinned.

## 0.6.0-beta.4

- **Faster.** One step can hold a whole way through menus and a dialog: PKM waits for each thing by its name and for conditions, and stops
  where something is not as expected. Web pages are read to the bottom of their structure, so the model no longer asks for a picture
  before each step. A modelled upload in a web tool: 18 calls → 4 (11 when done action by action), 47,665 tokens → 14,342.
- **The steps are on the other screen.** With several screens the open task list is not on the one PKM works on. With one screen it
  is a half-transparent floating window: clicks go through it, it leaves what PKM presses and your mouse, and you can move it.
- **Jobs**: one task for a list of items with one permission, progress (*5 of 43, 2 to check*), and one Pause and Stop. An item that may
  have been submitted is never tried again.
- **A page that is open is used** instead of being opened a second time.
- *Upload file* in a menu is no longer reviewed: it opens the dialog. The button that uploads is. In a longer step the intent alone
  no longer makes every part a review; Enter, *OK* and buttons without a name still are.
- `desktop_task` has `job`; `desktop_task_status` has `job` and `usage.seconds`. The tool's description sends web pages to Real Browser first.
- Desktop helper rebuilt and re-pinned.

## 0.6.0-beta.3

- **Move the mouse and PKM waits; leave it alone and PKM goes on. Esc twice stops.** No Resume any more: it goes on when the mouse is
  still for a second, or two seconds after your last click or key. While the pointer is on a card or the task list it waits.
  *Pause* still stays until *Resume*. Setting *Continue by itself* (on).
- **It looks again before it goes on**, and plans again if the screen changed. A step you allowed that did not run yet is done once,
  without a second question, if everything is as you saw it. If it may have been sent it is never repeated. Being interrupted no
  longer ends a task.
- A countdown stands still while you move the mouse, so its buttons can be reached.
- If you keep interrupting, PKM waits until you are away for 10 seconds. If you work in the window it uses, it asks once whether you
  take over.
- An optical mouse that trembles where it lies no longer counts as you.
- Agents that work through `pkm.computer` v2 wait for the user in the same way, instead of getting an error.
- Desktop helper rebuilt and re-pinned.

## 0.6.0-beta.2

- **PKM brings windows to its screen itself.** A task has one screen: where you clicked *Allow*, or the one you chose. What PKM opens
  on another one is moved there before it goes on, and the task list says so. Your own windows are moved only when the task
  needs them, and go back when it is done. A page gets a new browser window when your browser is only open on other screens.
- If you drag a window of the task to another screen, PKM goes on there after two quiet seconds, without *Resume*. Everything else you do
  pauses it as before.
- While a program starts, the line on the other screen says that its window will be brought away from there. The card says *where you
  click Allow* instead of *where the app opens*.
- **What a task used is told in Copilot credits**, as GitHub Copilot reports them, with the model: *1.24 credits · GitHub Copilot, Auto*. Tokens,
  calls and pictures are in the details. `desktop_task_status.usage` has `copilotCredits`, `creditsReportedFor`, `answeredBy` and `details`.
- Desktop helper rebuilt and re-pinned.

## 0.6.0

- **Several screens.** PKM works on the screen with the window it uses and goes along when its app opens on another one. Cards
  appear where your mouse is; every other screen has a small line with the stop key. With more than one screen the
  permission card lets you choose one.
- **A permission is for a task, not for minutes.** *Let PKM do this on your computer?*, *Allow* or *Don't allow*. It ends with the
  task, and you are told what came of it. After 30 minutes of work, 200,000 tokens or 60 steps (settings) it asks whether to
  *keep going*, with what is done and what is left. Only an agent without a definite task is allowed for a time.
- **One question per task**, also from another machine (with a PKM that has the matching Portal). The card names the Chat or the
  machine that asks. On request it also covers the next tasks of the same one until a time.
- **The task list** replaces the task bar: docked to any edge of any screen, dragged by hand, remembered; as one line or with the
  whole task and every step. Nothing is cut, and using it does not pause the task.
- **PKM's own pointer** shows where it acts, instead of the halo.
- **`open`**: programs, files and https addresses are opened through Windows, not by typing in the window in front. Scripts, installers and
  unknown programs need *Allow this time*.
- **A blocked window in front no longer stops a task** (VS Code, right after you allowed it there). PKM leaves it alone and brings up the
  window it needs. *Your turn* always says what to do and what happens then; if PKM cannot say that, it ends and says why.
- **Fewer tokens, and you see them**: pictures only when they are needed, only changes of a window's elements, the unchanged part first.
  In three replayed tasks 27 to 42 % fewer. The card shows steps, pictures and tokens.
- Your own screenshots show PKM's cards and task list now; PKM's pictures never do. Cards have *Copy*.
- Fixed: after about six steps the model no longer knew the task, what you had answered, or the limits.
- For agents: `desktop_task_status` returns `usage`; a `pkm.computer` v2 `session.open` with `goal` is a task.
- Desktop helper 0.6.0 (rebuilt and re-pinned).

## 0.5.0

- **The plugin Teams can read and answer your own Teams chat** ("Your Name (You)"), after you allowed it once on PKM's card.
  It cannot name another chat. No mouse, keyboard, clipboard or pictures: the text comes in by Teams' own link, and *Send* is
  pressed through Windows' accessibility interface, only when the box holds exactly that text, once. Teams goes to Calendar
  first, because its link is reliable only from another page.
- It opens the chat and answers only while nobody uses the computer, and stops when you touch it. The emergency stop of a task
  and *stop every session now* end it too.
- Desktop helper 0.5.0 (rebuilt and re-pinned).

## 0.4.1

- **Another plugin can ask for a task** (`pkm.desktop` `tasks.start`), if you gave it the permission for exactly this. The
  card names the plugin, and you allow every task as before. Its text is shown and given to the model as the plugin's words,
  never as yours. It can see the state of its own tasks and stop them, nothing else.
- Other plugins can no longer read tasks that are not theirs, or pause and stop them.

## 0.4.0

- **A task bar** replaces the status bar while an agent uses your mouse and keyboard: half-transparent, always in front,
  with the emergency key as its largest text (*Press Esc twice to stop at once*), what was done, what happens now and what
  comes next. It lets clicks through, moves out of the agent's way, fades near your pointer, follows the screen's scale,
  and is not in the images the model sees.
- **When only you can do something, you are asked properly.** *Do this yourself* (sign-in, password, code, captcha,
  administrator prompt, permission, Windows' secure screen, blocked app) says where, what to do and why. While you do it PKM
  neither looks at the screen nor sends anything, and your typing is not a takeover. Then it checks that it is done and
  otherwise says what is missing, at most twice more.
- **When the agent is not sure, it asks**: which account, is this the right person, which of these. The question, the value
  it sees and the possible answers are on the screen. Until now it only paused and told the calling agent.
- Both are in PKM › Needs You too, so your phone can tell you; an answer in one place closes the other. Another agent may
  answer only ordinary questions, never about accounts, people or permissions.
- You are reminded once after 5 minutes. After 30 minutes without you (new setting) the task ends and says what was not done.
- Windows' secure screen (administrator prompt, sign-in) no longer ends a task; it is handed to you.
- The agent is told to ask before it guesses an account or a recipient, and can never ask for a password or code. What it
  types no longer appears in a step's text when the model repeats it there (everyday words and addresses stay).
- Cards follow the screen's scale (at 200 % they were half the size they should be).
- For agents: `desktop_task_status` returns `request`; `desktop_task_steer` refuses to answer a question that is the user's.
- Desktop helper 0.4.0 (rebuilt and re-pinned).

## 0.3.2

- **Tasks work with GitHub Copilot's models in VS Code.** The first step of every task failed with
  "LanguageModelChatToolMode.Required is not supported with more than one tool".
- Models write an action in several ways ("key" for "keys", "CTRL+L" for two keys, a target on "type"). They are understood
  now instead of refused; text for a certain field is typed there, not wherever the focus is.
- Tried with four Copilot models on the fake desktop, without images: 21 steps, none refused.

## 0.3.1

On a real Windows 11 computer 0.3.0 failed with only "the desktop helper exited". Its cause there is **not proven**: that
text means the helper ended after it started and before its first answer, which could not be repeated under Wine. This
version removes the crashes that were found, and says what happened if it ends again.

- **A crash of the desktop helper under Wine is fixed**: a card with an empty text or button label made it read an
  invalid address while drawing; the overlay's state stayed locked, and the next timer ended the helper. Empty texts are
  no longer drawn, and the overlay's state is never in use while the helper calls Windows.
- **It no longer ends silently.** An internal error is the answer to the request (or an event that ends the task) with
  its place in the code; a native crash leaves a line with its code and module. What it held down is let go when a
  session or the helper ends; if it was ended from outside while acting, a fresh one lets go of modifier keys and mouse
  buttons.
- **The reason is told**, in the task and in PKM's log: at which step it ended, its exit code in words (crashed, a DLL is
  missing, ended or blocked by antivirus, …) and its last error lines. A helper that runs but whose output cannot be read
  is no longer called "exited".
- **Checked before you are asked**: a model that can see images (else each model source with why it cannot be used), and
  that the helper starts and can draw the permission card. `desktop_status` shows the same check. A model source you are
  not signed in to is skipped. Where your mouse and keyboard cannot be watched, no session starts.
- **Precision touchpads**: a click on a card or the status bar counts when Windows says it comes from hardware (mouse,
  touchpad, touch, pen), so a touchpad can press Allow; clicks sent by other software or by PKM are refused as before.
  Touchpad movement and taps, which Windows may report without a device, now pause the agent. So does other software
  that moves the mouse or types while a task runs, such as remote control or the on-screen keyboard; it can never resume.
- `focus_app` no longer opens the menu bar of the app: what was typed next could go to its menus.
- Chinese button labels have enough room; names split between two reads of the helper's output stay readable.
- Desktop helper 0.3.1 (rebuilt and re-pinned).

## 0.3.0

- **"Apps: only …" is enforced.** Until now a task's app limit was only an instruction to the model. The desktop helper
  now checks the window that gets each click, scroll, drop, key and character right before it is sent, by its executable
  (never its title); outside the limit nothing is done, the agent is told which app it was, and after three refusals the
  task is handed to you. Unknown windows, the taskbar, Alt+Tab and Windows-key shortcuts are outside; dialogs of the app
  are inside; the block list still wins. The same for `apps.allow` of `pkm.computer` v2 sessions.
- The card shows the programs that are enforced (`Word` → `winword.exe`) and what is not limited: the agent still sees the
  whole screen, and these apps may open others. A limit that names no program is refused instead of ignored; window title
  words no longer limit a task.
- For every task, the block list and the password check are asked again right before each click, key and character, so a
  blocked window that comes up in between gets nothing; the block list also finds store apps (Windows Settings) by their
  program and blocked programs embedded in another app's window. Ctrl+Alt+Delete, Win+L and your stop and pause shortcuts
  cannot be put together with `key_down` within a step any more.
- Desktop helper 0.2.0 (rebuilt and re-pinned). The plugin refuses to run a limited task with a helper that does not
  confirm the limit.

## 0.2.0

- The grant ("Let PKM control this computer for N min?") is also one global approval: Activity › Approvals, the VS Code
  notice and the attention dot show it with the task, the apps, the model and how to stop; allowed there (or in a
  view's `PKM.approvalBanner`), the task starts as if allowed on the screen; decided on the screen or in PKM Chat's card,
  the approval is withdrawn. Tasks carry `approvalId` while they wait.
- Declares the `approvals` privilege (asked at install) and subscribes to `pkm.approval.changed`.
- Rebuilt with PKM SDK 1.91 and re-pinned (the committed pins of 0.1.0 no longer matched a fresh build).

## 0.1.0

- First version (Preview, Windows): Desktop Control — PKM Chat does a task on your Windows computer with its screen,
  mouse and keyboard while you watch. You allow each session (15 / 30 / 120 minutes) on the screen or on the card in
  PKM Chat; moving the mouse or typing pauses it at once, Esc twice or Ctrl+Alt+Space stops it. Sending, posting and
  deleting wait for a countdown you can stop; permanent deletes, payments, installs and anything the agent did not
  explain wait for your approval. Password fields, admin prompts and blocked apps are always handed to you. Screen
  images go only to the model you chose, as memory-only frames, and are never stored; the task history keeps words.
- The desktop helper (pkm-desktop-helper.exe) captures the screen (GDI, changed tiles), reads the window's UI
  Automation tree, sends input with SendInput, watches your physical mouse and keyboard with Raw Input and draws the
  overlay (status bar, cards, cursor halo, target highlight), all excluded from screen capture.
- Provides `pkm.computer` v2 (environment `local-desktop`) for other agents and `pkm.desktop` v1 for PKM's UI.
