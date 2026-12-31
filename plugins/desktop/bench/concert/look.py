"""What a picture shows of a part: the part is drawn here from its file, from every usual side, and laid over the picture. No model says what is on it."""
import numpy as np
from scipy import ndimage as ni
from scipy.spatial.transform import Rotation as Ro
from PIL import Image
# FreeCAD's own views, as quaternions (x, y, z, w): image right, up and towards the viewer are the turned axes.
VIEWS = dict(isometric=(.424708, .17592, .339851, .820473), top=(0, 0, 0, 1), front=(.70710678, 0, 0, .70710678), right=(.5, .5, .5, .5), dimetric=(.567952, .103751, .146726, .803205), trimetric=(.446015, .119509, .229575, .856787), bottom=(1, 0, 0, 0), rear=(0, .70710678, .70710678, 0), left=(.5, -.5, -.5, .5))
SIZE = 420

def gray(path):
    im = Image.open(path)
    if im.mode in ('RGBA', 'LA', 'P'): im = im.convert('RGBA'); w = Image.new('RGBA', im.size, 'white'); w.alpha_composite(im); im = w
    im = im.convert('RGB'); k = min(1, 1200 / max(im.size)); return np.asarray(im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), 3)).astype(float)
def thing(rgb):
    """the largest thing that stands before the background; the background may run from one colour to another downwards"""
    h, w, _ = rgb.shape; e = max(2, w // 100); left, right = np.median(rgb[:, :e], 1), np.median(rgb[:, -e:], 1); t = np.linspace(0, 1, w)[None, :, None]
    d = np.abs(rgb - (left[:, None] * (1 - t) + right[:, None] * t)).max(2); m = ni.binary_opening(d > 14, iterations=1); m = ni.binary_closing(m, iterations=2); lab, n = ni.label(m)
    if not n: return None
    size = ni.sum(m, lab, range(1, n + 1)); m = lab == 1 + int(np.argmax(size)); return m if m.sum() > .01 * h * w else None
def box(m): y, x = np.where(m); return x.min(), y.min(), x.max() + 1, y.max() + 1

class Drawn:
    """the part from one side: outline, depth, and where a point of it comes to lie"""
    def __init__(s, verts, tris, q):
        s.R = Ro.from_quat(q).as_matrix().T if np.ndim(q) == 1 else q; p = verts @ s.R.T; lo, hi = p[:, :2].min(0), p[:, :2].max(0); s.k = (SIZE - 1) / max(hi - lo); s.lo, s.hi = lo, hi
        s.w, s.h = [int(np.ceil(v * s.k)) + 1 for v in hi - lo]; z = np.full((s.h, s.w), -1e18); a = np.c_[(p[:, 0] - lo[0]) * s.k, (hi[1] - p[:, 1]) * s.k, p[:, 2]]
        for t in tris:
            A, B, C = a[list(t)]; x0, x1 = int(np.floor(min(A[0], B[0], C[0]))), int(np.ceil(max(A[0], B[0], C[0]))); y0, y1 = int(np.floor(min(A[1], B[1], C[1]))), int(np.ceil(max(A[1], B[1], C[1]))); d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1])
            if abs(d) < 1e-9: continue
            Y, X = np.mgrid[max(0, y0):min(s.h, y1 + 1), max(0, x0):min(s.w, x1 + 1)]
            if not X.size: continue
            u = ((B[1] - C[1]) * (X - C[0]) + (C[0] - B[0]) * (Y - C[1])) / d; v = ((C[1] - A[1]) * (X - C[0]) + (A[0] - C[0]) * (Y - C[1])) / d; i = (u > -1e-3) & (v > -1e-3) & (u + v < 1.001); zz = u * A[2] + v * B[2] + (1 - u - v) * C[2]; cut = z[Y[i], X[i]]; z[Y[i], X[i]] = np.maximum(cut, zz[i])
        s.z = z; s.mask = z > -1e17
    def at(s, pts):
        """0..1 in the frame of the part, and whether it can be seen from here"""
        p = np.asarray(pts) @ s.R.T; x, y = (p[:, 0] - s.lo[0]) * s.k, (s.hi[1] - p[:, 1]) * s.k; xi, yi = np.clip(np.round(x).astype(int), 0, s.w - 1), np.clip(np.round(y).astype(int), 0, s.h - 1); near = ni.maximum_filter(s.z, 3)[yi, xi]
        return np.c_[x / (s.w - 1), y / (s.h - 1)], near - p[:, 2] < 3 / s.k * 1.5
def overlap(mask, d):
    x0, y0, x1, y1 = box(mask); m = np.asarray(Image.fromarray(mask[y0:y1, x0:x1]).resize((d.w, d.h), 0)); a = (x1 - x0) / (y1 - y0) / (d.w / d.h); return (m & d.mask).sum() / (m | d.mask).sum() * min(a, 1 / a)
def edges(rgb): return np.max([ni.gaussian_gradient_magnitude(rgb[..., c], 1.) for c in range(3)], 0)

def seen(E, frame, uv, ok, floor):
    """how much of a line that should be there has an edge in the picture"""
    x0, y0, x1, y1 = frame; pick = uv[ok]
    if len(pick) < 6: return None
    x, y = x0 + pick[:, 0] * (x1 - x0 - 1), y0 + pick[:, 1] * (y1 - y0 - 1); r = max(1, round(.004 * (x1 - x0))); m = ni.maximum_filter(E, 2 * r + 1); return float((ni.map_coordinates(m, [y, x], order=1, mode='nearest') > floor).mean())
def rims(shape):
    """each round hole: the points of its two rims, its axis place, and rims that would be there halfway to the next one"""
    out = []
    for f in shape.Faces:
        if f.Surface.TypeId != 'Part::GeomCylinder': continue
        u0, u1, v0, v1 = f.ParameterRange; p = f.valueAt((u0 + u1) / 2, (v0 + v1) / 2); c = f.Surface; ax = c.Axis; foot = c.Center + ax * (p - c.Center).dot(ax)
        if f.normalAt((u0 + u1) / 2, (v0 + v1) / 2).dot(p - foot) > 0: continue
        out.append(dict(r=c.Radius, rims=[np.array([list(e.valueAt(t)) for t in np.linspace(*e.ParameterRange, 48)[:-1]]) for e in f.Edges if e.Curve.TypeId == 'Part::GeomCircle'], at=np.array(list(foot)), axis=np.array(list(ax))))
    return out
