#!/bin/bash
# window.sh <script.py>: the real FreeCAD window on a private display, for the pictures of prove.py. Called by it; needs FREECAD_DIR, TOOLS, FREECAD_HOME.
W=$FREECAD_HOME; N=${EAR_DISPLAY:-178}; mkdir -p "$W/tmp"
"$TOOLS/root/usr/bin/Xvfb" :$N -screen 0 1600x1000x24 +extension GLX -nolisten tcp >"$W/xvfb.log" 2>&1 & XP=$!; trap 'kill $XP 2>/dev/null' EXIT; sleep 2
HOME="$W" TMPDIR="$W/tmp" XDG_RUNTIME_DIR="$W/tmp" DISPLAY=:$N FREECAD_QT_QPA_PLATFORM=xcb LIBGL_ALWAYS_SOFTWARE=1 __GLX_VENDOR_LIBRARY_NAME=mesa timeout ${LIMIT:-240} "$FREECAD_DIR/AppRun" "$@"
