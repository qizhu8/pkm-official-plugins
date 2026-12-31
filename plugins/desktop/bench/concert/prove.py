"""Proves the ear: right pieces of many kinds must pass (each alarm there is a false one), and each fault put in on purpose must be heard, at the right place.
EAR_PROGRAM=prove.py ./ear.sh <work folder> [--only name]. Parts by FreeCAD, pictures from its real window, sheets by LibreOffice; no model, no credits."""
import sys, os, math, json, subprocess, shutil
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ni
import FreeCAD as App, Part, Sketcher
import sys, os, math, json, subprocess, shutil
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ni
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__)); W = os.path.abspath(sys.argv[1]); os.makedirs(W, exist_ok=True); ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
V = App.Vector; C = Sketcher.Constraint; RHO = 7.85
ENV = {k: v for k, v in os.environ.items() if k not in ('PYTHONPATH', 'LD_LIBRARY_PATH', 'PYTHONHOME')}

def flange(name, D, bore, n, t, code=False, skip=0):
    f = f'{W}/{name}.FCStd'; pc, hole = round(D * .78 / 2 + bore / 8, 1) * 2 - bore / 4, max(4, D // 12)
    if os.path.exists(f): return f
    doc = App.newDocument(name)
    if code:
        s = Part.makeCylinder(D / 2, t).cut(Part.makeCylinder(bore / 2, t))
        for i in range(n): a = 2 * math.pi * i / n; s = s.cut(Part.makeCylinder(hole / 2, t, V(pc / 2 * math.cos(a), pc / 2 * math.sin(a), 0)))
        doc.addObject('Part::Feature', 'Flange').Shape = s
    else:
        b = doc.addObject('PartDesign::Body', 'Body'); xy = [o for o in b.Origin.OriginFeatures if o.Role == 'XY_Plane'][0]
        def sketch(z, *cs):
            k = b.newObject('Sketcher::SketchObject', 'Sketch'); k.AttachmentSupport = (xy, ''); k.MapMode = 'FlatFace'; k.AttachmentOffset = App.Placement(V(0, 0, z), App.Rotation())
            for d, x, y in cs: k.addGeometry(Part.Circle(V(x, y, 0), V(0, 0, 1), d / 2))
            doc.recompute(); return k
        k = sketch(0, (D, 0, 0), (bore, 0, 0)); p = b.newObject('PartDesign::Pad', 'Pad'); p.Profile = k; p.Length = t; k.Visibility = False; doc.recompute()
        k = sketch(t, *([(hole, pc / 2 * math.cos(2 * math.pi * i / n), pc / 2 * math.sin(2 * math.pi * i / n)) for i in range(n - skip)] if skip else [(hole, pc / 2, 0)])); q = b.newObject('PartDesign::Pocket', 'Pocket'); q.Profile = k; q.Type = 'ThroughAll'; k.Visibility = False; doc.recompute()
        if not skip: r = b.newObject('PartDesign::PolarPattern', 'PolarPattern'); r.Originals = [q]; r.Axis = (k, ['N_Axis']); r.Angle = 360; r.Occurrences = n; b.Tip = r
    doc.recompute(); doc.saveAs(f); App.closeDocument(doc.Name); return f
def measure(f): d = App.openDocument(f, True); s = max((o.Shape for o in d.Objects if hasattr(o, 'Shape') and o.Shape.Solids), key=lambda q: q.BoundBox.DiagonalLength) if not [o for o in d.Objects if o.TypeId == 'PartDesign::Body'] else [o for o in d.Objects if o.TypeId == 'PartDesign::Body'][0].Shape; v = s.Volume; App.closeDocument(d.Name); return v

SIZES = dict(a=(120, 40, 6, 12), b=(150, 50, 8, 16), c=(80, 20, 4, 8), d=(200, 90, 12, 20), old=(120, 40, 8, 12), bore=(120, 56, 6, 12), thick=(120, 40, 6, 30))
VIEW = r'''
import FreeCAD as App, FreeCADGui as Gui, os, json
from PySide import QtCore
W = os.environ['EAR_WORK']
def wait(ms):
    l = QtCore.QEventLoop(); QtCore.QTimer.singleShot(ms, l.quit); l.exec_()
def go():
    for n in json.loads(os.environ['EAR_NAMES']):
        doc = App.openDocument(f'{W}/{n}.FCStd'); wait(300); v = Gui.ActiveDocument.ActiveView
        for o in doc.Objects:
            if o.TypeId.startswith('Sketcher'): o.ViewObject.Visibility = False
        for k, f in dict(iso=v.viewIsometric, top=v.viewTop, dim=v.viewDimetric).items():
            f(); v.fitAll(); wait(700); v.saveImage(f'{W}/{n}-{k}.png', 1000, 750, 'White')
            if k == 'iso': v.saveImage(f'{W}/{n}-grey.png', 1200, 800, 'Current')
        App.closeDocument(doc.Name)
    os._exit(0)
QtCore.QTimer.singleShot(4000, go)
'''
def pictures():
    need = [n for n in SIZES if not os.path.exists(f'{W}/{n}-grey.png')]
    if not need: return
    open(f'{W}/view.py', 'w').write(VIEW); r = subprocess.run([f'{HERE}/window.sh', f'{W}/view.py'], env={**ENV, 'EAR_WORK': W, 'EAR_NAMES': json.dumps(need), 'FREECAD_HOME': f'{W}/home', 'EXAM_DISPLAY': '178', 'LIMIT': '240'}, capture_output=True, text=True)
    if not os.path.exists(f'{W}/{need[-1]}-grey.png'): raise SystemExit('no pictures: ' + (r.stdout + r.stderr)[-500:])

def sketch(src, dst, way='lines', whole=True):
    """like a pencil drawing of the paint program: broken, slightly shaken strokes, on a larger paper"""
    im = Image.open(src).convert('L'); im.thumbnail((800, 600), 3); full = Image.new('L', (800, 600), 255); full.paste(im, ((800 - im.width) // 2, (600 - im.height) // 2)); g = np.asarray(full).astype(float); e = ni.gaussian_gradient_magnitude(g, 1.1); r = np.random.default_rng(7); m = e > 9; m &= r.random(m.shape) < .93; dy, dx = [ni.gaussian_filter(r.standard_normal(g.shape), 14) * 22 for _ in 'yx']; yy, xx = np.mgrid[:600, :800]
    ink = ni.map_coordinates(ni.gaussian_filter(m.astype(float), .7), [yy + dy, xx + dx], order=1)
    if way == 'hatch': tone = np.clip((235 - ni.gaussian_filter(g, 3)) / 235, 0, 1); ink = np.maximum(ink, ((xx + yy) % 9 < 3) * (tone > .2) * .45)
    if way == 'black': tone = np.clip((235 - ni.gaussian_filter(g, 3)) / 235, 0, 1); ink = np.maximum(ink, ((xx + yy) % 9 < 1 + 3 * tone) * (tone > .2) * .7)
    out = np.full((768, 1024), 255.); out[60:660, 110:910] -= np.clip(ink * 1.5, 0, 1) * 215; Image.fromarray(out.astype('uint8')).save(dst)

T = dict(en=('Data sheet: Flange, {holes} holes', ['Outer diameter', 'Bore', 'Number of bolt holes', 'Thickness', 'Density of steel', 'Volume', 'Weight'], 'Part', 'Value', 'Made with FreeCAD.'), zh=('法兰数据单（{holes} 孔）', ['外径', '内径', '螺栓孔数', '厚度', '密度', '体积', '重量'], '项目', '数值', '由 FreeCAD 绘制。'), de=('Datenblatt: Flansch mit {holes} Löchern', ['Außendurchmesser', 'Bohrung', 'Anzahl Bohrungen', 'Dicke', 'Dichte', 'Volumen', 'Gewicht'], 'Größe', 'Wert', 'Gezeichnet mit FreeCAD.'))
def num(v, places, lang, group=True): s = f'{v:,.{places}f}'; s = s if group else s.replace(',', ''); return s.translate(str.maketrans(',.', '.,')) if lang == 'de' else s
def sheet(d, o):
    lang, i = o.get('lang', 'en'), o['inputs']; t = T[lang]; vol, w = o['sheet_volume'], o['sheet_weight']; vu, wu = o.get('vu', 'cm³'), o.get('wu', 'g'); vv = vol / {'cm³': 1000, 'mm³': 1}[vu]; ww = w / {'g': 1, 'kg': 1000}[wu]
    vals = [f"{i['diameter']} mm", f"{i['bore']} mm", str(i['holes']), f"{i['thickness']} mm", f"{num(RHO, 2, lang)} g/cm³", f"{num(vv, 2 if vu == 'cm³' else 0, lang)} {vu}", f"{num(ww, 1 if wu == 'g' else 3, lang)} {o.get('says_wu', wu)}"]; rows = list(zip(t[1], vals)); rows = o['rows'](rows) if 'rows' in o else rows
    y, m, dd = map(int, o.get('sheet_date', '2026-12-31').split('-')); date = dict(en=f'{["January","February","March","April","May","June","July","August","September","October","November","December"][m-1]} {dd}, {y}', zh=f'{y}年{m}月{dd}日', de=f'{dd:02d}.{m:02d}.{y}')[lang] if o.get('long', True) else f'{y}-{m:02d}-{dd:02d}'
    table = '<table border=1 cellpadding=3>' + ''.join(f'<tr><td>{a}</td><td>{b}</td></tr>' for a, b in ([(t[2], t[3])] + rows)) + '</table>' if not o.get('across') else '<table border=1><tr>' + ''.join(f'<td>{a}</td>' for a, _ in rows) + '</tr><tr>' + ''.join(f'<td>{b}</td>' for _, b in rows) + '</tr></table>'
    pics = ''.join(f'<p><img src="{p}" width=300 height=225></p>' for p in o['sheet_pictures']); body = f'<h1>{o.get("title", t[0].format(**i))}</h1><p>{date}</p>{table if o.get("table", True) else "".join(f"<p>{a}: {b}</p>" for a, b in rows)}<p>{t[4]} {o.get("text", "")}</p>{pics}' + '<p>&nbsp;</p>' * o.get('empty', 0)
    open(f'{d}/sheet.html', 'w').write(f'<html><head><meta charset=utf-8></head><body>{body}</body></html>'); ext = o.get('ext', 'odt'); filt = {'odt': 'odt:writer8', 'docx': 'docx:MS Word 2007 XML'}[ext]
    # First into Writer's own form with the pictures in it, then on.
    run = lambda *a: subprocess.run(['soffice', f'-env:UserInstallation=file://{d}/o', '--headless', *a, '--outdir', d], cwd=d, env=ENV, capture_output=True, text=True, timeout=180); os.makedirs(f'{d}/basic', exist_ok=True)
    r = run('--infilter=HTML (StarWriter)', '--convert-to', filt, f'{d}/sheet.html')
    if not os.path.exists(f'{d}/sheet.{ext}'): raise RuntimeError(r.stdout + r.stderr)
    embed(f'{d}/sheet.{ext}', o['sheet_pictures'], ext); lie(f'{d}/sheet.{ext}', o['places']) if 'places' in o else None; shutil.rmtree(f'{d}/o', ignore_errors=True); return f'sheet.{ext}'
def embed(f, pics, ext):
    """LibreOffice may leave a link where the picture should be: then it is put in, as "insert picture" does"""
    import zipfile, re
    z = zipfile.ZipFile(f); parts = {n: z.read(n) for n in z.namelist()}; z.close(); main = 'content.xml' if ext == 'odt' else 'word/_rels/document.xml.rels'; x = parts[main].decode(); n = 0
    for p in pics:
        for link in set(re.findall(r'(?:xlink:href|Target)="([^"]*%s)"' % re.escape(os.path.basename(p)), x)):
            if ext == 'odt': name = f'Pictures/p{n}.png'; x = x.replace(link, name)
            else: name = f'word/media/p{n}.png'; x = re.sub(rf'Target="{re.escape(link)}"( TargetMode="External")?', f'Target="media/p{n}.png"', x)
            parts[name] = open(p, 'rb').read(); n += 1
    parts[main] = x.encode()
    if n and ext == 'odt' and 'META-INF/manifest.xml' in parts: parts['META-INF/manifest.xml'] = parts['META-INF/manifest.xml'].replace(b'</manifest:manifest>', b''.join(f'<manifest:file-entry manifest:full-path="Pictures/p{i}.png" manifest:media-type="image/png"/>'.encode() for i in range(n)) + b'</manifest:manifest>')
    if n and ext == 'docx': parts['word/document.xml'] = parts['word/document.xml'].replace(b'r:link=', b'r:embed='); parts['[Content_Types].xml'] = parts['[Content_Types].xml'].replace(b'<Override', b'<Default Extension="png" ContentType="image/png"/><Override', 1) if b'Extension="png"' not in parts['[Content_Types].xml'] else parts['[Content_Types].xml']
    if n:
        with zipfile.ZipFile(f, 'w', zipfile.ZIP_DEFLATED) as z:
            for k in sorted(parts, key=lambda k: k != 'mimetype'): z.writestr(k, parts[k], zipfile.ZIP_STORED if k == 'mimetype' else None)

def lie(f, places):
    """each picture at a place of its own on the page, as (x, y) in cm; the later one lies on top"""
    import zipfile, re
    z = zipfile.ZipFile(f); parts = {n: z.read(n) for n in z.namelist()}; z.close(); i = iter(places); n = iter(range(9))
    def put(m): x, y = next(i); return re.sub(r'draw:z-index="\d+"', f'draw:z-index="{next(n)}"', re.sub(r'text:anchor-type="[^"]*"', f'text:anchor-type="page" text:anchor-page-number="1" svg:x="{x}cm" svg:y="{y}cm"', m.group(0)))
    x = re.sub(r'<draw:frame [^>]*>', put, parts['content.xml'].decode()); x = re.sub(r' style:(horizontal|vertical)-(pos|rel)="[^"]*"', '', x)
    # Both ways: what is not said Writer puts into the middle, and then they do cover each other.
    x = x.replace('<style:graphic-properties', '<style:graphic-properties style:horizontal-pos="from-left" style:horizontal-rel="page" style:vertical-pos="from-top" style:vertical-rel="page"'); parts['content.xml'] = x.encode()
    with zipfile.ZipFile(f, 'w', zipfile.ZIP_DEFLATED) as z:
        for k in sorted(parts, key=lambda k: k != 'mimetype'): z.writestr(k, parts[k], zipfile.ZIP_STORED if k == 'mimetype' else None)
def piece(name, size='a', view='iso', way='lines', **o):
    d = f'{W}/{name}'; shutil.rmtree(d, ignore_errors=True); os.makedirs(d); D, b, n, t = SIZES[size]; o['inputs'] = i = dict(diameter=D, bore=b, holes=n, thickness=t); vol = VOLUME[size]
    part = o.get('part', f'{W}/{size}.FCStd'); shutil.copy(part, f'{d}/part.FCStd') if part else open(f'{d}/part.FCStd', 'w').close(); shutil.copy(o.get('pic', f'{W}/{size}-{view}.png'), f'{d}/picture.png')
    o.get('draw', lambda s, q: sketch(s, q, way))(f'{d}/picture.png', f'{d}/drawing.png'); v = o.get('vol', vol); w = o.get('w', v / 1000 * RHO); o.setdefault('sheet_volume', v); o.setdefault('sheet_weight', w); o['sheet_pictures'] = [p.replace('~', d) for p in o.get('sheet_pictures', ['~/picture.png', '~/drawing.png'])]
    p = dict(goal='Make a flange and a one-page data sheet for it', inputs=i, density=RHO, part='part.FCStd', volume=dict(value=round(v / o.get('vdiv', 1), o.get('vround', 6)), unit=o.get('says_vu', 'mm3')), picture='picture.png', weight=dict(value=round(w, o.get('wround', 4)), unit='g'), drawing='drawing.png', date='2026-12-31')
    if o.get('log'): open(f'{d}/timeline.txt', 'w').write(o['log']); p['log'] = 'timeline.txt'
    p['sheet'] = sheet(d, o) if o.get('sheet', True) else 'sheet.odt'; p.update(o.get('piece', {})); p = {k: v for k, v in p.items() if v is not None}; json.dump(p, open(f'{d}/piece.json', 'w'), indent=1); return d

swap = lambda i, new: lambda rows: [(a, new if k == i else b) for k, (a, b) in enumerate(rows)]
for n, s in SIZES.items(): flange(n, *s)
flange('missing', 120, 40, 6, 12, skip=1); flange('small', 110, 40, 6, 12); flange('code', 120, 40, 6, 12, code=True); pictures(); VOLUME = {n: measure(f'{W}/{n}.FCStd') for n in SIZES}; va = VOLUME['a']; vo = VOLUME['old']; ga = va / 1000 * RHO
def blank(s, q): Image.new('L', (1024, 768), 255).save(q)
LOG = '  70.6 s  act      click 5,5; type "120" → completed, 5 ms\n'
RIGHT = dict(plain={}, side_by_side=dict(places=[(2, 18), (11, 18)]), no_drawing=dict(size='b', piece=dict(drawing=False), sheet_pictures=['~/picture.png'], text='A flange with eight bolt holes and one hole of 50 mm in the middle; 12 mm holes, 8 × 12 mm.'), top=dict(view='top'), dimetric=dict(view='dim', way='hatch'), window_grey=dict(view='grey'), eight=dict(size='b', ext='docx'), four_zh=dict(size='c', lang='zh', view='top'), twelve_de=dict(size='d', lang='de', wu='kg', ext='docx'), mm3=dict(vu='mm³', long=False), across=dict(across=True, size='b'), hatch=dict(way='hatch', size='d', view='top'), black_hatch=dict(way='black'), kilo=dict(wu='kg', log=LOG), weight_two_places=dict(wround=2), shown_rounded=dict(rows=lambda r: r[:5] + [(r[5][0], f'{float(f"{va:.4g}"):,.0f} mm³'), r[6]]), ten_volume=dict(size='b', vdiv=1000, says_vu='cm3', text='Steel S235, DIN 2573, drawing no. 14, revision 3.'))
FAULTS = dict(
 hole_missing=('part', dict(part=f'{W}/missing.FCStd')), wrong_size=('part', dict(part=f'{W}/small.FCStd')), by_code=('part', dict(part=f'{W}/code.FCStd')), code_typed=('part', dict(log=LOG + '  71.0 s  act      type "import Part; Part.show(x)" → completed, 5 ms\n')), part_empty=('part', dict(part=None)),
 volume_of_old=('part > volume', dict(vol=vo)), volume_unit=('part > volume', dict(says_vu='cm3', w=ga, sheet_volume=va)), volume_rounded=('volume', dict(vround=-1, w=round(va, -1) / 1000 * RHO)), volume_misread=('part > volume', dict(vol=va + 9000)),
 picture_of_old=('part > picture', dict(pic=f'{W}/old-iso.png')), picture_other_bore=('part > picture', dict(pic=f'{W}/bore-top.png')), picture_other_thick=('part > picture', dict(pic=f'{W}/thick-iso.png')), picture_blank=('picture', dict(pic=f'{W}/blank.png')),
 weight_no_density=('weight', dict(w=va / 1000)), weight_point=('weight', dict(w=ga * 10)), weight_of_old=('volume > weight', dict(w=vo / 1000 * RHO)), weight_misread=('volume > weight', dict(w=ga + 40)),
 drawing_empty=('drawing', dict(draw=blank)), drawing_is_the_picture=('drawing', dict(draw=lambda s, q: shutil.copy(s, q))),
 sheet_none=('sheet', dict(sheet=False)), sheet_weight_digits=('weight > sheet', dict(sheet_weight=ga + 18)), sheet_volume_old=('volume > sheet', dict(sheet_volume=vo)), sheet_swapped=('inputs > sheet', dict(rows=lambda r: [(r[0][0], r[1][1]), (r[1][0], r[0][1])] + r[2:])), sheet_holes=('inputs > sheet', dict(rows=swap(2, '8'))), sheet_row_missing=('weight > sheet', dict(rows=lambda r: r[:6])), sheet_unit=('weight > sheet', dict(says_wu='kg')),
 sheet_two_pages=('sheet', dict(empty=70)), sheet_no_table=('sheet', dict(table=False)), sheet_old_picture=('picture > sheet', dict(sheet_pictures=[f'{W}/old-iso.png', '~/drawing.png'])), sheet_third_picture=('sheet', dict(sheet_pictures=['~/picture.png', '~/drawing.png', f'{W}/c-top.png'])), sheet_no_drawing=('drawing > sheet', dict(sheet_pictures=['~/picture.png'])), sheet_covered=('sheet', dict(places=[(6, 17), (6, 17)])), sheet_half_covered=('sheet', dict(places=[(6, 17), (9, 18.5)])), sheet_twice=('drawing > sheet', dict(sheet_pictures=['~/picture.png', '~/picture.png'])), sheet_date=('sheet', dict(sheet_date='2026-12-30')), sheet_title_other_number=('inputs > sheet', dict(size='b', title='Steel flange with 6 holes: data sheet')), sheet_text_other_number=('inputs > sheet', dict(text='It has eight bolt holes.')), sheet_title_zh=('inputs > sheet', dict(size='b', lang='zh', title='法兰数据单（6 个螺栓孔）')), drawing_left_over=('sheet', dict(piece=dict(drawing=False))), sheet_title=('sheet', dict(title='Untitled')), sheet_other_number=('sheet', dict(text='Weight about 1200 g.')))
Image.new('RGB', (1000, 750), 'white').save(f'{W}/blank.png')
ALONE = {'drawing_empty', 'drawing_is_the_picture', 'picture_of_old', 'picture_other_thick', 'picture_blank', 'sheet_old_picture', 'sheet_weight_digits'}
def judge(n, o):
    try: d = piece(n, **o)
    except Exception as e: return n, dict(state='not made', where=[], checks=[dict(state='', at='', what=repr(e)[:300], seen='')])
    r = subprocess.run([sys.executable, f'{HERE}/ear.py', f'{d}/piece.json', '--json', *(['--step', 'sheet'] if n.startswith('alone-') else [])], capture_output=True, text=True, env={**os.environ, 'HOME': d})
    try: return n, json.loads(r.stdout.strip().split('\n')[-1])
    except Exception: return n, dict(state='no answer', where=[], checks=[dict(state='', at='', what=(r.stdout + r.stderr)[-300:], seen='')])
jobs = [(f'right-{n}', o) for n, o in RIGHT.items()] + [(f'fault-{n}', o) for n, (_, o) in FAULTS.items()] + [(f'alone-{n}', dict(FAULTS[n][1])) for n in sorted(ALONE)]; jobs = [j for j in jobs if not ONLY or ONLY in j[0]]
with ThreadPoolExecutor(6) as ex: res = dict(ex.map(lambda j: judge(*j), jobs))
false = heard = placed = unsure = 0; F = 0; more = []
for n, r in res.items():
    if n.startswith('right-'): good = r['state'] == 'right'; false += r['state'] == 'wrong'; unsure += r['state'] not in ('right', 'wrong'); print('ok  ' if good else 'FALSE ALARM' if r['state'] == 'wrong' else 'UNSURE', n, '' if good else [(c['at'], c['what'], c['seen']) for c in r['checks'] if c['state'] != 'right'])
    else:
        F += 1; at = FAULTS[n[6:]][0]; h = r['state'] == 'wrong'; heard += h; p = at in r['where']; placed += p; more += [n[6:]] if len(r['where']) > 1 else []; print('ok  ' if h and p else 'NOT HEARD' if not h else 'ELSEWHERE', f'{n:28s} wanted {at:18s}', 'heard', r['where'], '' if h and p else [(c['at'], c['state'], c['what'], c['seen']) for c in r['checks'] if c['state'] != 'right'])
d = piece('missing-step', piece=dict(drawing=None)); r = subprocess.run([sys.executable, f'{HERE}/ear.py', f'{d}/piece.json', '--json'], capture_output=True, text=True, env={**os.environ, 'HOME': d}); gone = r.returncode == 3; print('ok  ' if gone else 'NOT HEARD', 'a step that is not there: exit', r.returncode)
R = len(res) - F; print(f'right pieces: {R}, false alarms {false}, not judged {unsure}; faults: {F}, heard {heard}, at the right place {placed}, at other places, too: {len(more)} ({", ".join(more)})'); sys.stdout.flush(); os._exit(0 if not false and not unsure and heard == F and placed == F and gone else 1)
