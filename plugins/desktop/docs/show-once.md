# Show once, repeat without a model (proposal)

**For whom.** "I did it once, or PKM did it once with me. Now the same for these 43 rows." Today each row is worked out by a model
again: minutes and credits, and each time a new chance of a mistake.

**What is kept.** After a task that worked: *Repeat this for a list…*. PKM turns its steps into a **routine**:

- *Where*: the page's address or the program, and each element by role and name, inside what surrounds it ("*Actions* in the row
  with *510729*", "*Readers* in the dialog *Upload Normal task*"). Never coordinates; a step that only had a point in a picture cannot be
  kept and is said so.
- *What*: click, type, choose, upload a file by path, wait for something.
- *Values that differ* become columns: file, row, number. PKM proposes them (what was typed, picked or named in the goal); the user
  corrects the table. Everything else stays word for word.
- *Checks before and after each step*, taken from what was seen: the menu belongs to that row; the dialog shows the file's name;
  *Records loaded: 1,000*. The user can add a check in words of the page. No passwords, ever.

**How it runs.** No model. For each row and step: look, check, act, check. If anything differs (no such element, two of them, another
text, a new dialog) that row stops before the next action. Then the user chooses: *let PKM look at it* (now a model, for this
row only), *skip*, *stop*. States of a row: open, done, failed, **unknown**. The button that submits is pressed **at most once for each
row**: that it is going to be pressed is written down first; if the result cannot be read the row is *unknown* and stays so until the
user says what happened. After a restart the job goes on with the open rows only.

**What the user confirms.** One permission for the job (table, what is submitted, how many). Before each submit the values are read
back from the page and shown as short lines. Three ways, chosen on the card and changeable while it runs: *ask me each time*
(default), *the first 3, then only when something differs*, *only when something differs*. Payments and deleting for good always
ask. If a value changes after the yes, the yes is void.

**Which way it acts.** In a Real Browser window through Real Browser (`snapshot`, `act`, `upload`, `wait`): elements by role and name are
exact there, no mouse, no pictures, and the user can work on. Windows' own dialogs and programs through Desktop Control's elements,
with the mouse, one after the other. One routine may mix both; the file dialog mostly disappears, because `upload` takes the path.

**Where it lives.** As an **Action** in PKM's Action Library (`pkm.workflows`), not a second library: it has versions, admission
by the user, runs with a journal, schedules and *Needs you* already. New is one Action kind, `desktop.routine` (steps, columns,
checks as data; no code), whose runner is Desktop Control. The job keeps the panel and the history it has now. An Action that changes
is admitted again. Started from: the finished task's card, Automation › Action Library, a Recipe step (`pkm.automation.step`), or
an agent, which gives the table and cannot answer the reviews.

**First, small.** 1. Done in 0.6.0-beta.5: jobs in Real Browser with steps once and a table of rows, stop at the first difference.
2. *Repeat this for a list…* from a finished task, kept in Desktop Control. 3. The Action kind. Not planned: recording the user's own
mouse, loops and branches (that is a program: a Recipe).

**Open.** Pages that change names with the language; tables that load rows while scrolling; whether *the first 3* is a good number.
