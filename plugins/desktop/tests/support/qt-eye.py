# For the real programs of the bench (x11.mjs): Qt's own accessibility tree of the program this runs in, over a local socket. Qt makes what
# UI Automation says on Windows from the same tree, so names, kinds, states and ids are those the plugin gets there. FreeCAD's official
# Linux build needs it: its Qt was built without the bridge to AT-SPI. Loaded by FreeCAD as the InitGui.py of a module in its own home.
#   {"op": "frames"} | {"op": "read", "at": "/0"} | {"op": "press" | "text", "at": "/0/3/1"} | {"op": "write", "at": …, "text": …}


def _eye():
    import json
    import os

    from PySide6 import QtCore, QtGui, QtNetwork, QtWidgets

    A, R, T = QtGui.QAccessible, QtGui.QAccessible.Role, QtGui.QAccessible.Text
    # The numbers of AT-SPI, which the helper knows.
    ROLES = {
        R.TitleBar: 104, R.MenuBar: 34, R.ScrollBar: 48, R.AlertMessage: 2, R.Window: 69, R.PopupMenu: 41, R.MenuItem: 35, R.ToolTip: 64, R.Document: 82, R.Dialog: 16, R.Grouping: 99,
        R.Separator: 50, R.ToolBar: 63, R.StatusBar: 54, R.Table: 55, R.ColumnHeader: 57, R.RowHeader: 58, R.Row: 90, R.Cell: 56, R.Link: 88, R.List: 31, R.ListItem: 32, R.Tree: 65, R.TreeItem: 91,
        R.PageTab: 37, R.PageTabList: 38, R.Graphic: 27, R.StaticText: 29, R.EditableText: 61, R.Button: 43, R.CheckBox: 7, R.RadioButton: 44, R.ComboBox: 11, R.ProgressBar: 42, R.Dial: 15, R.Slider: 51,
        R.SpinBox: 52, R.Canvas: 6, R.ButtonDropDown: 43, R.ButtonMenu: 43, R.ButtonDropGrid: 43, R.Terminal: 60, R.Paragraph: 73, R.WebDocument: 95,
    }
    STATES = {"modal": 16, "checked": 4, "editable": 7, "expandable": 9, "expanded": 10, "focusable": 11, "focused": 12, "multiLine": 17, "pressed": 20, "selected": 23, "checkStateMixed": 32, "hasPopup": 42}
    MOST, ROWS = 4000, 600

    def frames():
        return [w for w in QtWidgets.QApplication.topLevelWidgets() if w.isVisible() and w.width() > 2 and w.height() > 2]

    def find(at):
        steps = [int(n) for n in at.strip("/").split("/")]
        i = A.queryAccessibleInterface(frames()[steps[0]])
        for n in steps[1:]:
            i = i.child(n)
        return i

    def fresh(w):
        """Qt keeps the rows of a list as it saw them first, unless a bridge listens to what comes and goes: a view is asked anew."""
        i = A.queryAccessibleInterface(w)
        A.deleteAccessibleInterface(A.uniqueId(i))
        return A.queryAccessibleInterface(w)

    def text_of(i, role):
        t = i.text(T.Value)
        if not t and role in (61, 60, 82) and i.textInterface():
            t = i.textInterface().text(0, i.textInterface().characterCount())
        if not t and role in (42, 48, 51, 15, 52) and i.valueInterface():
            v = i.valueInterface().currentValue()
            t = "" if v is None else str(round(v, 2) if isinstance(v, float) else v)
        return t or ""

    def tell(i, at, parent, index, above, inside=False):
        s, role, r = i.state(), ROLES.get(i.role(), 39), i.rect()
        o = i.object()
        # A chosen tab and an inner window call themselves focused, too: only what has the keyboard counts, and what is chosen inside of it.
        focus = o is not None and o is QtWidgets.QApplication.focusWidget() or o is None and inside and s.focused
        bits = [bit for name, bit in STATES.items() if getattr(s, name) and (name != "focused" or focus)] + ([12] if focus and not s.focused else []) + ([] if s.disabled else [8, 24]) + ([] if s.invisible or s.offscreen else [25])
        own = i.text(T.Identifier) or (o.objectName() or o.metaObject().className() if o else "")
        name = i.text(T.Name)
        return {"at": at, "parent": parent, "index": index, "role": role, "states": bits, "name": name, "rect": [r.x(), r.y(), r.width(), r.height()],
                "value": text_of(i, role) if role in (61, 60, 82, 11, 42, 51, 15, 52) and not s.passwordEdit else None, "password": bool(s.passwordEdit), "id": f"{above}.{own}" if above and own else own or above}

    def read(at):
        out, todo = [], [(find(at), at, None, 0, "", False)]
        while todo and len(out) < MOST:
            i, path, parent, index, above, inside = todo.pop(0)
            if i is None or not i.isValid():
                continue
            if isinstance(i.object(), QtWidgets.QAbstractItemView):
                i = fresh(i.object())
            s = i.state()
            if s.invisible or s.offscreen and i.role() not in (R.Client, R.LayeredPane):
                continue
            node = tell(i, path, parent, index, above, inside)
            out.append(node)
            for n in range(min(i.childCount(), ROWS)):
                todo.append((i.child(n), f"{path}/{n}", len(out) - 1, n, node["id"], inside or i.object() is not None and i.object() is QtWidgets.QApplication.focusWidget()))
        return out

    def press(at):
        i = find(at)
        a = i.actionInterface()
        names = list(a.actionNames()) if a else []
        for n in ("Press", "Toggle", "ShowMenu"):
            if n in names:
                # A dialog it opens waits for its answer: this one is given before.
                QtCore.QTimer.singleShot(0, lambda: a.doAction(n))
                return True
        return False

    def write(at, text):
        i = find(at)
        v = i.valueInterface() if i.role() in (R.SpinBox, R.Slider, R.Dial) else None
        if v:
            v.setCurrentValue(float(text))
        else:
            i.setText(T.Value, text)
        return text_of(i, ROLES.get(i.role(), 39))

    def answer(q):
        op = q["op"]
        if op == "frames":
            return [tell(A.queryAccessibleInterface(w), f"/{n}", None, n, "") for n, w in enumerate(frames())]
        if op == "read":
            return read(q["at"])
        if op == "press":
            return press(q["at"])
        if op == "text":
            i = find(q["at"])
            return text_of(i, ROLES.get(i.role(), 39))
        if op == "write":
            return write(q["at"], q["text"])
        raise ValueError(op)

    server = QtNetwork.QLocalServer(QtWidgets.QApplication.instance())

    def came():
        c = server.nextPendingConnection()

        def ready():
            while c.canReadLine():
                try:
                    said = {"ok": answer(json.loads(bytes(c.readLine()).decode()))}
                except Exception as error:
                    said = {"error": repr(error)}
                c.write((json.dumps(said) + "\n").encode())
                c.flush()

        c.readyRead.connect(ready)
        c.disconnected.connect(c.deleteLater)
        ready()

    server.newConnection.connect(came)
    server.listen(f"{os.environ['PKM_X11_RUN']}/qt-{os.getpid()}")


_eye()
