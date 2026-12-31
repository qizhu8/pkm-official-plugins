"""Judge a FreeCAD exam without a model:
check.py F1|F2|F3|BRACKET|SHAFT <part.FCStd|part.step> [--log timeline.txt] [--holes n (6)] [--json]
Exit 0 right; 1 wrong (shape, or not made by hand); 2 could not be read; 3 shape right, but nothing tells how it was made (STEP, or a log without readable actions).
Shape decides, sizes are only reported. By hand: the .FCStd must hold the building steps (Pad, Cut ...), not one finished shape put in by code or
import. Steps alone do not prove a hand: code can make a Pad too. Only the log of the run shows typed code, so give it whenever there is one."""
import sys, os, math, json
import FreeCAD as App, Part
import sys, os, math, json, re
A = sys.argv[1:]; JSON = '--json' in A; A = [a for a in A if a != '--json']; LOG = None
if '--log' in A: i = A.index('--log'); LOG = A[i + 1]; del A[i:i + 2]
HOLES = 6
if '--holes' in A: i = A.index('--holes'); HOLES = int(A[i + 1]); del A[i:i + 2]
LEVEL, PATH = A[0].upper(), os.path.abspath(A[1]); R = []; INFO = {}; BONUS = {}
def ok(what, good, seen=''): R.append(dict(what=what, right=bool(good), seen=str(seen))); return bool(good)

def load():
    if PATH.lower().endswith(('.step', '.stp')): return Part.read(PATH).Solids, None
    doc = App.openDocument(PATH, True); B = [o for o in doc.Objects if o.TypeId == 'PartDesign::Body']
    if B: S = [q for b in B for q in b.Shape.Solids]
    else: S = [q for o in doc.Objects if hasattr(o, 'Shape') and not o.InList for q in o.Shape.Solids]
    return S, doc

def cylinders(s):
    """full cylinders, one entry per axis+radius+side; a wall cut in several faces is joined"""
    out = []
    for f in s.Faces:
        if f.Surface.TypeId != 'Part::GeomCylinder': continue
        c = f.Surface; u0, u1, v0, v1 = f.ParameterRange; d = V(c.Axis).normalize(); p = f.valueAt((u0 + u1) / 2, (v0 + v1) / 2)
        foot = c.Center + d * (p - c.Center).dot(d); hole = f.normalAt((u0 + u1) / 2, (v0 + v1) / 2).dot(p - foot) < 0
        if max(d.x, d.y, d.z, key=abs) < 0: d = d * -1
        at = c.Center - d * c.Center.dot(d); ends = [q.Point.dot(d) for q in f.Vertexes] or [0]; area = f.Area
        for o in out:
            if o['hole'] == hole and abs(o['r'] - c.Radius) < TOL and (o['d'] - d).Length < 1e-6 and (o['at'] - at).Length < TOL: o['area'] += area; o['lo'] = min(o['lo'], *ends); o['hi'] = max(o['hi'], *ends); break
        else: out.append(dict(r=c.Radius, d=d, at=at, hole=hole, area=area, lo=min(ends), hi=max(ends)))
    for o in out: o['h'] = o['hi'] - o['lo']; o['whole'] = o['h'] > TOL and o['area'] > .97 * 2 * math.pi * o['r'] * o['h'] or o['area'] > 0 and o['h'] <= TOL
    return out

def through(s, c):
    b = s.BoundBox; L = b.DiagonalLength; m = c['at'] + c['d'] * V(b.Center).dot(c['d']); return Part.makeLine(m - c['d'] * L, m + c['d'] * L).common(s).Length < TOL
same = lambda a, b: (a['d'] - b['d']).Length < 1e-6 and (a['at'] - b['at']).Length < TOL
V = App.Vector
try: S, doc = load()
except Exception as e: print('COULD NOT READ', e); sys.exit(2)
if ok('exactly one solid', len(S) == 1, len(S)):
    s = S[0]; b = s.BoundBox; TOL = max(1e-6, b.DiagonalLength * 1e-5)
    ok('valid and closed', s.isValid() and s.isClosed()); INFO.update(box=[round(x, 2) for x in (b.XLength, b.YLength, b.ZLength)], volume=round(s.Volume, 1))
    cy = cylinders(s); holes = [c for c in cy if c['hole']]; outer = [c for c in cy if not c['hole']]; kinds = [f.Surface.TypeId.replace('Part::Geom', '') for f in s.Faces]
    INFO.update(outer_diameters=sorted({round(2 * c['r'], 3) for c in outer}), hole_diameters=[round(2 * c['r'], 3) for c in holes], faces={k: kinds.count(k) for k in set(kinds)})
    if LEVEL in ('F1', 'F2', 'F3'):
        if ok('a round disc', bool(outer), INFO['outer_diameters']):
            m = max(outer, key=lambda c: c['r']); steps = [c for c in outer if c is not m]
            ok('its rim is whole', m['whole']); ok('flat, not a rod', m['h'] < m['r'], f"{m['h']:.2f} thick, {2*m['r']:.2f} wide")
            bore = [c for c in holes if same(c, m)]; rest = [c for c in holes if not same(c, m)]
            ok('one bore in the middle', len(bore) == 1, len(bore)); INFO.update(diameter=round(2 * m['r'], 3), thickness=round(m['h'], 3), **(dict(bore=round(2 * bore[0]['r'], 3)) if bore else {})); ok('the bore goes through', bore and all(through(s, c) for c in bore))
            want = 0 if LEVEL == 'F1' else HOLES; ok(f'{want} other holes' if want else 'no other holes', len(rest) == want, len(rest)); vol = math.pi * m['r'] ** 2 * m['h']
            if want and rest:
                ok('they are whole round holes', all(c['whole'] for c in rest)); ok('they go through', all(through(s, c) for c in rest), sum(through(s, c) for c in rest)); ok('they stand along the axis', all((c['d'] - m['d']).Length < 1e-6 for c in rest)); ok('all the same size', max(c['r'] for c in rest) - min(c['r'] for c in rest) < TOL)
                D = [(c['at'] - m['at']).Length for c in rest]; ok('on one circle round the middle', max(D) - min(D) < 10 * TOL, f'{2*min(D):.3f} to {2*max(D):.3f}'); INFO['hole_circle'] = round(2 * sum(D) / len(D), 3); INFO['bolt_hole'] = round(2 * rest[0]['r'], 3)
                x = (rest[0]['at'] - m['at']).normalize(); y = m['d'].cross(x); an = sorted(math.degrees(math.atan2((c['at'] - m['at']).dot(y), (c['at'] - m['at']).dot(x))) % 360 for c in rest)
                gap = [(q - p) % 360 for p, q in zip(an, an[1:] + an[:1])]; ok('evenly spread', len(an) > 1 and max(gap) - min(gap) < .05, [round(g, 2) for g in gap])
                vol -= sum(math.pi * c['r'] ** 2 for c in rest) * m['h']
            if LEVEL == 'F3':
                hub = [c for c in steps if same(c, m) and c['r'] < m['r']]
                if ok('a hub: a smaller round on the same axis', len(hub) == 1, len(hub)):
                    h = hub[0]; ext = [q.Point.dot(m['d']) for q in s.Vertexes]; H = max(ext) - min(ext); ok('it stands out of the disc', H > m['h'] + 10 * TOL, f'{H:.2f} high in all'); ok('the hub leaves the holes free', all((c['at'] - m['at']).Length - c['r'] > h['r'] - TOL for c in rest)); vol += math.pi * h['r'] ** 2 * (H - m['h'])
                    if bore: vol -= math.pi * bore[0]['r'] ** 2 * H
                ok('a fillet (round edge)', 'Toroid' in kinds, kinds.count('Toroid')); ok('a chamfer (sloped edge)', 'Cone' in kinds, kinds.count('Cone')); t = .06
            else:
                ok('nothing else on it', not steps and len(kinds) == 4 + want, f'{len(kinds)} faces'); t = 1e-4
                if bore: vol -= math.pi * bore[0]['r'] ** 2 * m['h']
            ok('volume fits its own sizes', abs(s.Volume / vol - 1) < t, f'{s.Volume:.0f} of {vol:.0f}')
    elif LEVEL == 'BRACKET':
        pl = set()
        for f in s.Faces:
            if f.Surface.TypeId == 'Part::GeomPlane': n = f.normalAt(0, 0); pl.add(tuple(round(q, 4) + 0. for q in (n.x, n.y, n.z, f.CenterOfMass.dot(n))))
        ok('an angle: 8 flat sides', len(pl) == 8, len(pl)); ok('not a full block', s.Volume < .6 * b.XLength * b.YLength * b.ZLength, f'{s.Volume/(b.XLength*b.YLength*b.ZLength):.2f} of its box'); ok('2 holes', len(holes) == 2, len(holes)); ok('they are whole and go through', holes and all(c['whole'] and through(s, c) for c in holes)); ok('one in each leg', len(holes) == 2 and abs(holes[0]['d'].dot(holes[1]['d'])) < 1e-6)
    elif LEVEL == 'SHAFT':
        if ok('3 round steps', len(outer) == 3, len(outer)):
            m = outer[0]; ok('all on one axis', all(same(c, m) for c in outer)); r = [c['r'] for c in sorted(outer, key=lambda c: c['lo'])]; ok('each differs from its neighbour', all(abs(p - q) > TOL for p, q in zip(r, r[1:])), [round(2 * x, 2) for x in r])
            ext = [q.Point.dot(m['d']) for q in s.Vertexes]; ok('longer than wide', max(ext) - min(ext) > 2 * max(r)); ok('no holes', not holes, len(holes)); ok('both ends chamfered', kinds.count('Cone') == 2, kinds.count('Cone'))
    else: print('unknown exam', LEVEL); sys.exit(2)
if doc:
    ok('no step in error', all(o.isValid() for o in doc.Objects), [o.Label for o in doc.Objects if not o.isValid()] or '')
    sk = [o for o in doc.Objects if o.TypeId == 'Sketcher::SketchObject']; BONUS['sketches_fully_constrained'] = f"{sum(bool(o.FullyConstrained) for o in sk)} of {len(sk)}"
shape = all(r['right'] for r in R); hand = None; why = 'a STEP file does not tell how it was made'  # None = cannot tell
if doc:
    # everything the judged part is built from
    top = [o for o in doc.Objects if o.TypeId == 'PartDesign::Body'] or [o for o in doc.Objects if hasattr(o, 'Shape') and not o.InList and o.Shape.Solids]
    used = {o.Name: o for t in top for o in [t, *t.OutListRecursive]}.values()
    bare = [o.Label for o in used if o.TypeId == 'Part::Feature' and o.Shape.Solids]
    steps = [o.TypeId for o in used if o.TypeId.startswith(('PartDesign::', 'Part::')) and o.TypeId not in ('PartDesign::Body', 'PartDesign::FeatureBase', 'Part::Feature')]
    BONUS['made_with'] = [t.split('::')[1] for t in steps]
    hand = bool(steps) and not bare; why = 'the file holds its building steps' if hand else f'finished shape without steps {bare}: put in by code or import' if bare else 'no building step in the file'
if LOG:
    # two forms: '70.6 s  act      type "120 mm"; click 4,5' (plugin) and 'act      [{"type":"type","text":"6"}]' (script)
    acts = [l for l in open(LOG, encoding='utf-8', errors='replace') if re.match(r'\s*([\d.]+ s\s+)?act\s', l)]
    typed = [t for l in acts for t in re.findall(r'type "([^"]*)', l) + re.findall(r'"text"\s*:\s*"((?:\\.|[^"\\])*)"', l)]
    code = [t for t in typed if re.search(r'\bimport \w|\b(App|Gui|FreeCAD|FreeCADGui|Part)\.\w|addObject|exec\(', t)]
    if code: hand = False; why = f'code was typed: {code[0][:60]}'
    elif not acts: hand = None if hand else hand; why = 'the log holds no action I can read, so it proves nothing' if hand is None else why
    elif hand: why += f'; {len(acts)} actions in the log, {len(typed)} texts typed, none of them code'
right = False if not shape or hand is False else True if hand else None
if JSON: print(json.dumps(dict(exam=LEVEL, right=right, shape_right=shape, by_hand=hand, by_hand_why=why, checks=R, sizes=INFO, bonus=BONUS)))
else:
    print({True: 'RIGHT ', False: 'WRONG ', None: 'SHAPE RIGHT, HOW IT WAS MADE UNKNOWN '}[right] + LEVEL, os.path.basename(PATH), '' if not (shape and hand is False) else '- shape right, but NOT BY HAND')
    for r in R: print('  ', 'ok ' if r['right'] else 'NO ', r['what'], '' if r['seen'] == '' else f"({r['seen']})")
    print('  ', {True: 'ok ', False: 'NO ', None: ' ? '}[hand], 'by hand', f'({why})'); print('   sizes', INFO); print('   bonus', BONUS)
sys.stdout.flush(); os._exit({True: 0, False: 1, None: 3}[right])
