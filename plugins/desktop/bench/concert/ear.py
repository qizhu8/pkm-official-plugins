"""The ear of the concert piece "Make a flange, n holes, and a one-page data sheet for it": looks at the files themselves, never at anybody's "done".
ear.sh piece.json [--step part|volume|picture|weight|drawing|sheet] [--json]    exit 0 all right, 1 something is wrong, 3 something could not be judged or is not there yet.
"drawing": false in piece.json: not a part of this piece.
Each line: the step or the hand-over ("part > picture") where it is wrong, what was looked at, right | wrong | unknown, what was seen. Unknown is never right."""
import sys, os, math, json, re, subprocess, zipfile, tempfile, hashlib, html
import numpy as np
from PIL import Image
from scipy import ndimage as ni
import FreeCAD as App, Part, MeshPart
import sys, os, math, json, re, subprocess, zipfile, tempfile, hashlib, html
import numpy as np
from PIL import Image
from scipy import ndimage as ni
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import look
A = sys.argv[1:]; JSON = '--json' in A; A = [a for a in A if a != '--json']; ONLY = None
if '--step' in A: i = A.index('--step'); ONLY = A[i + 1]; del A[i:i + 2]
PIECE = os.path.abspath(A[0]); BASE = os.path.dirname(PIECE); P = json.load(open(PIECE)); IN = P['inputs']; OUT = []; MM = {'mm': 1, 'cm': 10, 'm': 1000}
def say(at, what, ok, seen=''): OUT.append(dict(at=at, what=what, state={True: 'right', False: 'wrong', None: 'unknown'}[None if ok is None else bool(ok)], seen=str(seen)[:200])); return ok
def file(k): f = P.get(k); return os.path.join(BASE, f) if isinstance(f, str) else None
def there(k):
    f = file(k)
    if f and os.path.isfile(f) and os.path.getsize(f): return f
    say(k, 'the file is there', False, P.get(k)); return None
near = lambda a, b, t: abs(a - b) <= t * max(abs(a), abs(b), 1e-12)
VOL = {'mm3': 1., 'cm3': 1e3, 'ml': 1e3, 'dm3': 1e6, 'l': 1e6, 'm3': 1e9}; MASS = {'mg': 1e-3, 'g': 1., 'kg': 1e3, 't': 1e6}
def shown_as(v, want):
    """rounded to three digits or more"""
    return any(near(v, float(f'{want:.{n}g}'), 1e-9) for n in range(3, 16))
unit = lambda u: (u or '').strip().replace('³', '3').replace('^3', '3').replace('²', '2').lower()

# ---- the part, once for all ----
SHAPE = None; INFO = {}
def part():
    f = there('part')
    if not f: return
    c = [sys.executable, os.path.join(HERE, 'part.py'), 'F2', f, '--holes', str(IN['holes']), '--json', *(['--log', file('log')] if P.get('log') and os.path.exists(file('log')) else [])]
    r = subprocess.run(c, capture_output=True, text=True)
    try: j = json.loads(r.stdout.strip().split('\n')[-1])
    except Exception: say('part', 'the part can be read', None, (r.stdout + r.stderr)[-150:]); return
    bad = [f"{q['what']} ({q['seen']})" for q in j['checks'] if not q['right']]; INFO.update(j['sizes']); say('part', f"a flat disc with a bore and {IN['holes']} equal holes, evenly spread, through", not bad, '; '.join(bad))
    for k, what in dict(diameter='outer diameter', bore='bore', thickness='thickness', circle='bolt circle', hole='bolt holes').items():
        if k in IN: v = INFO.get({'circle': 'hole_circle', 'hole': 'bolt_hole'}.get(k, k)); say('part', f'{what} is {IN[k]} mm', v is not None and near(v, IN[k], 1e-4), v)
    if P.get('log') or j['by_hand'] is False: say('part', 'made by hand', j['by_hand'], j['by_hand_why'])
def shape():
    global SHAPE
    if SHAPE is None and file('part') and os.path.isfile(file('part')):
        f = file('part')
        try:
            if f.lower().endswith(('.step', '.stp')): s = Part.read(f).Solids
            else: d = App.openDocument(f, True); b = [o for o in d.Objects if o.TypeId == 'PartDesign::Body'] or [o for o in d.Objects if hasattr(o, 'Shape') and not o.InList]; s = [q for o in b for q in o.Shape.Solids]
            SHAPE = max(s, key=lambda q: q.Volume) if s else False
        except Exception: SHAPE = False
    return SHAPE or None

# ---- numbers ----
def volume():
    v, s = P['volume'], shape(); k = VOL.get(unit(v.get('unit')))
    if not s or not k: say('volume', 'measured again', None, 'no part to measure' if not s else f"unit {v.get('unit')}"); return
    got = v['value'] * k; ok = near(got, s.Volume, 2e-6); why = ''
    if not ok:
        f = got / s.Volume; why = 'rounded: right to be shown, not to be handed on' if shown_as(got, s.Volume) else 'a unit is mixed up' if near(10 ** round(math.log10(f) / 3 * 1) ** 3 if f > 0 else 0, f, 2e-3) or any(near(f, x, 2e-3) for x in (1e3, 1e-3, 1e6, 1e-6)) else 'it is the volume of another part or of an older state'
    say('volume' if ok or why.startswith('rounded') else 'part > volume', 'it is the exact volume of this part', ok, f"{v['value']} {v.get('unit')}; measured {s.Volume / k:.10g} {v.get('unit')}{'; ' + why if why else ''}")
def weight():
    w, s = P['weight'], shape(); k = MASS.get(unit(w.get('unit'))); rho = P.get('density')
    if not s or not k or not rho: say('weight', 'worked out again', None, 'no part, no unit or no density'); return
    # Its source is the volume it was handed; whether that one is true is the matter of the step before.
    v = P.get('volume'); given = v['value'] * VOL[unit(v.get('unit'))] if v and unit(v.get('unit')) in VOL else s.Volume; got = w['value'] * k; want = given / 1000 * rho; places = len(repr(float(w['value'])).split('.')[1]) if 'e' not in repr(float(w['value'])) else 12
    ok = near(got, want, 2e-6) or abs(w['value'] - want / k) <= .5000001 * 10 ** -places and len(re.sub(r'\D', '', repr(w['value'])).lstrip('0')) >= 4; at, why = 'weight', ''
    if not ok:
        true = s.Volume / 1000 * rho
        if near(got, true, 1e-5): ok, why = True, 'right for this part, though the volume it was handed was not'
        elif any(near(got / want, x, 5e-3) for x in (10, .1, 100, .01, 1e3, 1e-3, 1e6, 1e-6)): why = 'a unit or a decimal point is wrong'
        elif near(got / want, 1 / rho, 5e-3) or near(got / want, 1 / rho ** 2, 5e-3): why = 'density left out or divided by'
        else: at, why = 'volume > weight', 'not from the volume it was handed'
    say(at, 'weight = volume × density', ok, f"{w['value']} {w.get('unit')}; right is {want / k:.8g}{'; ' + why if why else ''}")

# ---- pictures ----
def lay(rgb):
    """the side from which the part is seen in this picture, and how well its outline fits"""
    m = look.thing(rgb)
    if m is None: return None
    s = shape(); v, t = s.tessellate(max(s.BoundBox.DiagonalLength / 400, .05)); v = np.array([list(q) for q in v])
    all_ = sorted(((look.overlap(m, d), n, d) for n, q in look.VIEWS.items() for d in [look.Drawn(v, t, q)]), key=lambda q: -q[0]); fr = look.box(m); E = look.edges(rgb)
    # A flat disc looks nearly the same from two sides: its holes tell which one it is.
    near_ = [q for q in all_ if q[0] > max(.9, all_[0][0] - .06)]
    if len(near_) > 1: near_.sort(key=lambda q: -(lambda y, o, g: (y - g) / max(1, o))(*holes_in(E, fr, q[2], 12)) - .001 * q[0])
    best = (near_ or all_)[0]; full = ni.binary_fill_holes(m); solid = max(look.overlap(full, type('F', (), dict(mask=ni.binary_fill_holes(d.mask), w=d.w, h=d.h))) for _, _, d in all_); P['_solid'] = solid; return best + (fr, m)
def holes_in(E, frame, d, floor):
    """(small holes seen, of) and how many are seen where none should be"""
    H = look.rims(shape()); small = sorted(H, key=lambda h: h['r']); small = [h for h in small if near(h['r'], small[0]['r'], 1e-3)] if len(small) > 1 else []; mid = np.mean([h['at'] for h in small], 0) if small else None; yes = of = ghost = gof = 0
    from scipy.spatial.transform import Rotation as Ro
    for h in small:
        got = [look.seen(E, frame, *d.at(r), floor) for r in h['rims']]; got = [g for g in got if g is not None]
        if not got: continue
        of += 1; yes += max(got) > .75
        # The same rims halfway between two holes: there must be nothing.
        T = Ro.from_rotvec(h['axis'] * math.pi / len(small)).as_matrix(); g2 = [look.seen(E, frame, *d.at((r - mid) @ T.T + mid), floor) for r in h['rims']]; g2 = [g for g in g2 if g is not None]; gof += bool(g2); ghost += bool(g2) and max(g2) > .75
    return yes, of, ghost
def see_picture(f):
    """(state, at, what was seen) of a picture of the part; f: a path or an open file"""
    try: rgb = look.gray(f)
    except Exception as e: return False, 'picture', f'cannot be opened: {e}'
    if rgb.std() < 1.5: return False, 'picture', 'one even colour'
    if not shape(): return None, 'part > picture', 'no part to compare with'
    r = lay(rgb)
    if not r: return False, 'picture', 'nothing stands before the background'
    fit, name, d, frame, m = r; yes, of, ghost = holes_in(look.edges(rgb), frame, d, 12)
    # Its outer edge fits and what is cut out of it does not: another part, not another side.
    if fit < .9: return False if fit < .8 or P['_solid'] > .95 else None, 'part > picture', f'its outline fits by {fit:.2f} at best ({name}), by its outer edge alone {P["_solid"]:.2f}'
    if not of: return None, 'part > picture', f'from the {name} no hole can be seen'
    return yes == of and not ghost, 'part > picture', f'{name}, outline {fit:.3f}, {yes} of {of} holes seen{f", {ghost} where there is none" if ghost else ""}'
def picture():
    f = there('picture')
    if f: ok, at, seen = see_picture(f); say(at, 'it shows this part: outline and holes', ok, seen)
def drawing():
    f = there('drawing')
    if f: ok, at, seen = see_drawing(f); say(at, 'something is drawn, in lines', ok, seen)
def see_drawing(f):
    try: rgb = look.gray(f)
    except Exception as e: return False, 'drawing', f'cannot be opened: {e}'
    lum = rgb.mean(2); paper = np.percentile(lum, 95); ink = lum < paper - 40
    if ink.mean() < .001: return False, 'drawing', 'the paper is empty'
    # Lines on a paper: a picture with even shaded areas is no sketch, and a copy of the picture least of all.
    even = (paper - lum > 25) & (ni.maximum_filter(lum, 9) - ni.minimum_filter(lum, 9) < 12)
    if even.mean() > .06: return False, 'drawing', f'no sketch: {even.mean():.0%} of it are even shaded areas, as in a rendered picture'
    # Of what it is a sketch is not looked at yet (README: not noticed yet).
    return True, 'drawing', f'lines on a paper, {ink.mean():.1%} of it'

# ---- the sheet ----
WORDS = dict(diameter=r'(outer|outside|außen|外)\W*(diam|dia|durchm|径|直径)|^\W*(diameter|durchmesser|直径|外径|flange diameter|disc diameter)|^\W*[ØD⌀]\W*$', bore=r'bore|bohrung|inner|inside|innen|内径|中心孔|内孔', thickness=r'thick|dicke|stärke|height|厚', holes=r'(number|no\.?|count|anzahl|quantity).*(hole|bohr|löcher)|^\W*(bolt |screw )?holes?\W*$|holes?\W*\(?(number|count)|孔数|螺栓孔数|孔的数量', volume=r'volum|体积', weight=r'weight|mass\b|gewicht|masse|重量|质量', density=r'densit|dichte|密度', circle=r'(bolt|hole|pitch) ?circle|lochkreis|teilkreis|孔距圆|分布圆|节圆', hole=r'(bolt|screw)? ?holes?\W*(dia|size|Ø|⌀)|(dia|size)\w*\W*(of )?(the )?(bolt|screw)? ?holes?|孔径|螺栓孔直径')
NUM = r'(?<![\w.,])[-−]?\d{1,3}(?:[ \u00a0\u202f\u2009,.\'’]\d{3})+(?:[.,]\d+)?(?![\d])|(?<![\w.,])[-−]?\d+(?:[.,]\d+)?(?![\d])'
UNIT = r'\s*(mm³|mm3|mm\^3|cm³|cm3|cm\^3|dm³|dm3|m³|m3|g/cm³|g/cm3|kg/m³|kg/m3|kg/dm³|mm|cm|kg|mg|g|t|l|ml|m)?(?![\w/])'
def values(text):
    """every number with its unit, and all it can mean: 1,234 is 1234, and in half of the world 1.234"""
    out = []
    for m in re.finditer(f'({NUM}){UNIT}', text):
        raw = m.group(1).replace('−', '-'); t = re.sub("[ \u00a0\u202f\u2009'’]", '', raw); c = set()
        for dec, sep in (('.', ','), (',', '.')):
            q = t.replace(sep, '')
            if q.count(dec) <= 1 and (sep not in t or re.fullmatch(rf'-?\d{{1,3}}(\{sep}\d{{3}})+(\{dec}\d+)?', t)): v = float(q.replace(dec, '.')); c.add((v, len(q.split(dec)[1]) if dec in q else 0))
        if c: out.append((c, unit(m.group(2)), m.group(0).strip()))
    return out
def means(c, want):
    """the number as it is shown: rounded, but to no less than three digits"""
    for v, places in c:
        if near(v, want, 1e-9): return True
        if shown_as(v, want): return True
        if abs(v - want) <= .5000001 * 10 ** -places and len(f'{abs(v):.{places}f}'.replace('.', '').lstrip('0')) >= 3: return True
    return False
def read(f):
    """rows of tables as cells, all text, pictures as they lie in the file"""
    z = zipfile.ZipFile(f); names = z.namelist(); odt = 'content.xml' in names; x = z.read('content.xml' if odt else 'word/document.xml').decode('utf8'); extra = ''.join(z.read(n).decode('utf8') for n in names if re.match(r'word/(header|footer)\d*\.xml|styles\.xml$', n) and (not odt or n == 'styles.xml'))
    clean = lambda t: re.sub(r'[ \t]+', ' ', html.unescape(re.sub(r'<[^>]+>', '', re.sub(r'<text:s( [^>]*)?/>|<text:tab/>|<w:tab/>', ' ', re.sub(r'</text:p>|</w:p>|</text:h>|<text:line-break/>|<w:br/>', '\n', t))))).strip()
    R, C = ('table:table-row', 'table:table-cell') if odt else ('w:tr', 'w:tc'); rows = [[clean(c) for c in re.findall(rf'<{C}[ >].*?</{C}>', r, re.S)] for r in re.findall(rf'<{R}[ >].*?</{R}>', x, re.S)]
    body = x[x.find('<office:body'):] if odt else x; media = {n: z.read(n) for n in names if re.match(r'(Pictures|media|word/media)/', n)}; used = [n for n in media if os.path.basename(n) in body or not odt]
    # How large each lies on the page (cm); None: not said, or only a part of it is shown.
    size = {}; cm = lambda t: (lambda m: float(m.group(1)) * {'cm': 1, 'mm': .1, 'in': 2.54, 'pt': 2.54 / 72}[m.group(2)] if m else None)(re.match(r'([\d.]+)(cm|mm|in|pt)$', t or ''))
    if odt:
        for fr in re.findall(r'<draw:frame[ >].*?</draw:frame>', x, re.S):
            a = dict(re.findall(r'(svg:width|svg:height|xlink:href)="([^"]*)"', fr)); size[os.path.basename(a.get('xlink:href', ''))] = (cm(a.get('svg:width')), cm(a.get('svg:height')))
        if re.search(r'fo:clip="rect\((?!0[a-z]*, 0[a-z]*, 0[a-z]*, 0)', x): size = {}
    else:
        names_ = {i: n for i, n in re.findall(r'<Relationship (?=[^>]*Id="([^"]*)")(?=[^>]*Target="(?:[^"]*/)?([^"/]*)")', z.read('word/_rels/document.xml.rels').decode('utf8'))}
        for d in re.findall(r'<w:drawing>.*?</w:drawing>', x, re.S):
            e, b = re.search(r'<wp:extent [^>]*cx="(\d+)"[^>]*cy="(\d+)"', d), re.search(r'r:embed="([^"]*)"', d)
            if e and b and '<a:srcRect ' not in d: size[names_.get(b.group(1), '')] = (int(e.group(1)) / 360000, int(e.group(2)) / 360000)
    return rows, clean(body), clean(extra), [media[n] for n in used], len(re.findall(r'<table:table[ >]|<w:tbl>', x)), [size.get(os.path.basename(n)) for n in used]
DPI, SEEN = 90, .85
def on_page(pages, m, size):
    """how much this picture is found on the drawn page, 0 to 1, in the size the document gives it; None: that cannot be said"""
    from scipy.signal import fftconvolve
    if not pages or not size or not size[0] or not size[1]: return None
    im = Image.open(m).convert('RGBA'); w = Image.new('RGBA', im.size, 'white'); w.alpha_composite(im); w = w.convert('L'); n = (round(size[0] / 2.54 * DPI), round(size[1] / 2.54 * DPI))
    if min(n) < 12: return None
    t = ni.gaussian_filter(np.asarray(w.resize(n, 3)).astype(float), 1.); t -= t.mean(); e = (t ** 2).sum()
    if e / t.size < 1: return None
    best = 0
    for p in pages:
        if p.shape[0] < t.shape[0] or p.shape[1] < t.shape[1]: continue
        p = ni.gaussian_filter(p, 1.); one = np.ones_like(t); a = fftconvolve(p, one, 'valid') / t.size; v = fftconvolve(p ** 2, one, 'valid') - a ** 2 * t.size; c = fftconvolve(p, t[::-1, ::-1], 'valid') / np.sqrt(np.maximum(v, t.size) * e); best = max(best, float(c.max()))
    return best
def same_picture(a, b):
    try: p, q = [np.asarray(Image.open(i).convert('RGB').resize((500, 375), 3)).astype(float) for i in (a, b)]
    except Exception: return None
    return float((np.abs(p - q).max(2) > 45).mean())
def sheet():
    import io
    f = there('sheet')
    if not f: return
    try: rows, text, extra, media, tables, sizes = read(f)
    except Exception as e: say('sheet', 'it can be opened', False, e); return
    tmp = tempfile.mkdtemp(); env = {k: v for k, v in os.environ.items() if k not in ('PYTHONPATH', 'LD_LIBRARY_PATH', 'PYTHONHOME')}; pages = None
    try: subprocess.run(['soffice', f'-env:UserInstallation=file://{tmp}/o', '--headless', '--convert-to', 'pdf', '--outdir', tmp, f], capture_output=True, timeout=120, env=env); drawn = []; pdf = os.path.join(tmp, os.path.splitext(os.path.basename(f))[0] + '.pdf'); pages = len(re.findall(rb'/Type\s*/Page[^s]', open(pdf, 'rb').read())); subprocess.run(['pdftoppm', '-r', str(DPI), '-gray', '-l', '4', '-png', pdf, os.path.join(tmp, 'page')], capture_output=True, timeout=60, env=env); drawn = [np.asarray(Image.open(os.path.join(tmp, q)).convert('L')).astype(float) for q in sorted(os.listdir(tmp)) if q.startswith('page')]
    except Exception: drawn = []
    say('sheet', 'one page', None if not pages else pages == 1, pages); first = next((l for l in text.split('\n') if l.strip()), ''); say('sheet', 'it has a title that names the part', bool(re.search(r'flan|法兰', first, re.I)), first[:60]); say('sheet', 'it has a table', tables > 0, tables)
    s = shape(); vol = s.Volume if s else None; rho = P.get('density'); know = {k: float(IN[k]) for k in ('diameter', 'bore', 'thickness', 'holes', 'circle', 'hole') if k in IN}
    for k, i in (('circle', 'hole_circle'), ('hole', 'bolt_hole')):
        if i in INFO: know.setdefault(k, INFO[i])
    if rho: know['density'] = rho
    if vol: know['volume'] = vol
    if vol and rho: know['weight'] = vol / 1000 * rho
    # The sheet's source is what the step before handed over. Whether that is true is that step's matter; the true value itself is no fault here either.
    true = dict(know)
    for k, table in (('volume', VOL), ('weight', MASS)):
        h = P.get(k)
        if h and table.get(unit(h.get('unit'))): know[k] = h['value'] * table[unit(h['unit'])]; true.setdefault(k, know[k])
    def fits(k, c, u): return fits1(know, k, c, u) or k in ('volume', 'weight') and fits1(true, k, c, u)
    def fits1(know, k, c, u):
        if k == 'volume': return any(means(c, know[k] / f) for n, f in VOL.items() if not u or n == u)
        if k == 'weight': return any(means(c, know[k] / f) for n, f in MASS.items() if not u or n == u)
        if k == 'density': return any(means(c, know[k] * f) for n, f in {'g/cm3': 1, 'kg/dm3': 1, 'kg/m3': 1000}.items() if not u or n == u)
        if k == 'holes': return not u and any(v == know[k] for v, _ in c)
        return (not u or u in MM) and any(means(c, know[k] / f) for n, f in MM.items() if not u and n == 'mm' or n == u)
    src = dict(volume='volume > sheet', weight='weight > sheet'); found = {}
    for r in rows:
        for i, cell in enumerate(r):
            k = next((k for k in ('hole', 'circle', 'holes', 'bore', 'thickness', 'density', 'volume', 'weight', 'diameter') if re.search(WORDS[k], cell, re.I)), None)
            # "Outer diameter (mm)" | "120": the unit stands with the name; a header row has its values below.
            rest = ' '.join(r[i + 1:i + 3])
            if not k or k not in know or not values(rest) and not values(cell): continue
            vs = values(rest) or values(cell); u = re.search(r'[(\[/,]\s*(mm³|mm3|cm³|cm3|dm³|m³|g/cm³|g/cm3|kg/m³|mm|cm|kg|g|m)\s*[)\]]?\s*$', cell); c, u2, raw = vs[0]; found.setdefault(k, []).append((fits(k, c, u2 or (unit(u.group(1)) if u else '')), raw))
    # A table that lies the other way: names above, values below.
    for a, b in zip(rows, rows[1:]):
        if len(a) == len(b) > 2 and not any(values(c) for c in a) and sum(bool(values(c)) for c in b) >= len(b) / 2:
            for n, c in zip(a, b):
                k = next((k for k in ('hole', 'circle', 'holes', 'bore', 'thickness', 'density', 'volume', 'weight', 'diameter') if re.search(WORDS[k], n, re.I)), None)
                if k in know and values(c): u = re.search(r'(mm³|cm³|g/cm³|mm|cm|kg|g)\W*$', n); vs = values(c)[0]; found.setdefault(k, []).append((fits(k, vs[0], vs[1] or (unit(u.group(1)) if u else '')), vs[2]))
    for k in ('diameter', 'bore', 'holes', 'thickness', 'volume', 'weight'):
        if k not in know: say(src.get(k, 'sheet'), f'{k} in the table', None, 'its source could not be measured'); continue
        g = found.get(k, []); say(src.get(k, 'inputs > sheet'), f'{k} in the table is {know[k]:.6g}', bool(g) and all(q[0] for q in g), ', '.join(q[1] for q in g) or 'it is not in the table')
    # A number with a unit, wherever it stands, is one of these or it is from somewhere else.
    odd = [raw for c, u, raw in values(text) if u and not any(fits(k, c, u) for k in know if k != 'holes')]; say('sheet', 'no number with a unit from anywhere else', not odd, ', '.join(odd[:5]))
    # Each picture is looked at as it lies in the sheet: that it is the same as a file says nothing when the file is a blank page.
    taken = set()
    # "6 holes" in the title or in a sentence, when there are 8. Not "10 mm holes", and not the one in the middle.
    COUNT = dict(zip('two three four five six seven eight nine ten eleven twelve zwei drei vier fünf sechs sieben acht neun zehn elf zwölf 两 三 四 五 六 七 八 九 十'.split(), [*range(2, 13), *range(2, 13), *range(2, 11)]))
    said = [(m.group(0).strip(), COUNT.get(m.group(1).lower()) or int(m.group(1))) for m in re.finditer(r'(?<![\w.,×x])(\d{1,3}|' + '|'.join(COUNT) + r')[\s\u00a0-]*(?:×\s*\d+(?:[.,]\d+)?\s*mm\s*)?(?:(?:equal|bolt|screw|mounting|through|small|round|gleiche[n]?|kleine[n]?)[\s-]+)*(?:holes?\b|bolt[- ]?holes?\b|löcher\w*|lochs?\b|bohrungen|schraubenlöcher\w*|个?(?:螺栓|安装|小|通)?孔)', text + '\n' + extra, re.I) if m.group(1) not in ('0', '1')]
    odd = [t for t, n in said if n != IN['holes']]; say('inputs > sheet', f"the number of holes in title and text is {IN['holes']}", not odd, ', '.join(dict.fromkeys(odd)))
    for k in ('picture', 'drawing'):
        if P.get(k) is False: continue
        g = file(k)
        if not g or not os.path.isfile(g): say(f'{k} > sheet', f'the {k} is in it', None if not P.get(k) else False, 'there is no such file'); continue
        d = sorted((x, i) for i, m in enumerate(media) for x in [same_picture(io.BytesIO(m), g)] if x is not None); hit = d and d[0][0] < .004; say(f'{k} > sheet', f'the {k} is in it, this very one', bool(hit), f'{len(media)} pictures; the nearest differs in {d[0][0]:.1%}' if d else f'{len(media)} pictures')
        if hit: taken.add(d[0][1]); ok, at, seen = (see_picture if k == 'picture' else see_drawing)(io.BytesIO(media[d[0][1]]))[:3]; say(at, f'the {k} in the sheet is {"a picture of this part" if k == "picture" else "drawn in lines, not blank"}', ok, seen)
        # In the file is not yet on the page: one can lie on top of the other.
        if hit: c = on_page(drawn, io.BytesIO(media[d[0][1]]), sizes[d[0][1]]); say('sheet', f'the {k} can be seen on the page', None if c is None else c > SEEN, 'its size is not said, or the page could not be drawn' if c is None else f'{c:.0%} of it is found there')
    for i, m in enumerate(media):
        if i not in taken: say('sheet', 'no other picture in it', None if P.get('drawing') is None or P.get('picture') is None else False, f'picture {i + 1} is not of this piece')
    if P.get('date'):
        y, m, d = map(int, P['date'].split('-')); EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']; al = text + '\n' + extra; ok = bool(re.search(rf'{y}\s*[-./年]\s*0?{m}\s*[-./月]\s*0?{d}(?!\d)|(?<!\d)0?{d}\s*[./-]\s*0?{m}\s*[./-]\s*({y}|{y % 100:02d})(?!\d)|(?<!\d)0?{m}\s*[/-]\s*0?{d}\s*[/-]\s*({y}|{y % 100:02d})(?!\d)', al) or re.search(rf'(?<!\d)0?{d}(st|nd|rd|th|\.)?\s+{EN[m - 1]}\w*\.?,?\s+{y}|{EN[m - 1]}\w*\.?\s+0?{d}(st|nd|rd|th)?,?\s+{y}', al, re.I)); other = re.findall(r'\b\d{4}-\d\d-\d\d\b|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b', al); say('sheet', f"today's date, {P['date']}", ok, other[0] if other and not ok else '')

for name, f in (('part', part), ('volume', volume), ('picture', picture), ('weight', weight), ('drawing', drawing), ('sheet', sheet)):
    # false: not a part of this piece. Not there: it could not be judged.
    if P.get(name) is False or P.get(name) is None and ONLY != name: continue
    if ONLY and name != ONLY: continue
    try: f()
    except Exception as e:
        import traceback; say(name, 'it could be judged', None, f'{type(e).__name__}: {e} {traceback.format_exc()[-120:]}')
missing = [k for k in ('part', 'volume', 'picture', 'weight', 'drawing', 'sheet') if P.get(k) is None and not ONLY]; states = [o['state'] for o in OUT]
# A piece with a step that is not there yet is not right, however good the rest is.
code = 1 if 'wrong' in states else 3 if 'unknown' in states or missing or not OUT else 0; P.pop('_solid', None)
if JSON: print(json.dumps(dict(right=code == 0 and not missing, state={0: 'right', 1: 'wrong', 3: 'unknown'}[code], where=sorted({o['at'] for o in OUT if o['state'] == 'wrong'}), missing=missing, checks=OUT), ensure_ascii=False))
else:
    for o in OUT: print({'right': 'ok ', 'wrong': 'NO ', 'unknown': ' ? '}[o['state']], f"{o['at']:18s} {o['what']}", f"({o['seen']})" if o['seen'] else '')
    print({0: 'RIGHT', 1: 'WRONG at ' + ', '.join(sorted({o['at'] for o in OUT if o['state'] == 'wrong'})), 3: 'NOT ALL COULD BE JUDGED' if 'unknown' in states or not OUT else 'RIGHT SO FAR'}[code] + (f'; not there yet: {", ".join(missing)}' if missing else ''))
sys.stdout.flush(); os._exit(code)
