#!/bin/bash
# The ear of the concert piece in FreeCAD's own Python: ear.sh piece.json [--step name] [--json]. FREECAD_DIR: the unpacked program; else that of the bench (PKM_X11_TOOLS).
D=$(cd "$(dirname "$0")" && pwd); F=${FREECAD_DIR:-${PKM_X11_TOOLS:-$HOME/.cache/pkm-x11}/freecad}/usr; [ -x "$F/bin/python" ] || { echo "FreeCAD is not there: set FREECAD_DIR"; exit 2; }
W=$(mktemp -d "${TMPDIR:-/dev/shm}/ear.XXXXXX"); trap 'rm -rf "$W"' EXIT
env FREECAD_DIR="${F%/usr}" TOOLS="${PKM_X11_TOOLS:-$HOME/.cache/pkm-x11}" HOME="$W" TMPDIR="$W" PYTHONPATH="$F/lib:$F/Mod/PartDesign:$F/Mod/Sketcher:$F/Mod/Part" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 "$F/bin/python" "$D/${EAR_PROGRAM:-ear.py}" "$@"
