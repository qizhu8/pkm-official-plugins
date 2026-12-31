# The ear of the concert piece
`ear.sh <play>/home/piece.json [--step part|volume|picture|weight|drawing|sheet] [--json]` looks at the files themselves, never at a "done".
Exit 0 right · 1 something is wrong, and where · 3 something could not be judged (never counts as right). JSON: `right`, `state`, `where`, `missing`, `checks`.

Noticed: part (sizes, number of holes, one solid, through, made by code) · volume not exact (rounded is right only as display) · picture blank or of another part ·
weight not volume × density · drawing blank or a copy of the picture · sheet: a number that is not its source's, a row, picture, date, title or table missing, two pages,
a picture in it that is blank, of another part, or neither of the two.

Not noticed yet:
- a drawing of another or an older picture
- a drawing that is half done, or lacks its holes
- a picture from a side that is none of FreeCAD's usual ones: "could not be judged"
- a picture of a part that is the same but for its size
- a number without a unit outside of the table
- a macro that was started from a menu, without code being typed

A check is added when a real run passes that should have failed. Proof with faults put in on purpose: `EAR_PROGRAM=prove.py ./ear.sh <work folder>`.
