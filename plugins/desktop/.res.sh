python3 - <<'P'
import re
p="CHANGELOG.md"; s=open(p).read()
def f(m):
    a,b=m.group(1),m.group(2)
    a=a.replace("Choose *Manual: Paint* beside *Start* and say what you want.","Say what you want.")
    return a
s=re.sub(r"<<<<<<< [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n",f,s,flags=re.S); open(p,"w").write(s)
P
git checkout --theirs pkm-plugin.json bin/win32-x64/pkm-desktop-helper.exe 2>/dev/null
