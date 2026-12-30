//! The closed eye on its ground, drawn by hand so that it is smooth at every size. No window here.
#![cfg_attr(not(windows), allow(dead_code))]

pub const SIDE: f32 = 24.0;

fn curve(a: (f32, f32), c: (f32, f32), b: (f32, f32), p: (f32, f32)) -> f32 {
    // Near enough: the least distance to short pieces of it.
    let mut least = f32::MAX;
    let mut from = a;
    for i in 1..=16 {
        let t = i as f32 / 16.0;
        let u = 1.0 - t;
        let to = (u * u * a.0 + 2.0 * u * t * c.0 + t * t * b.0, u * u * a.1 + 2.0 * u * t * c.1 + t * t * b.1);
        least = least.min(line(from, to, p));
        from = to;
    }
    least
}
fn line(a: (f32, f32), b: (f32, f32), p: (f32, f32)) -> f32 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let t = (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / (dx * dx + dy * dy).max(1e-6)).clamp(0.0, 1.0);
    let (x, y) = (a.0 + t * dx - p.0, a.1 + t * dy - p.1);
    (x * x + y * y).sqrt()
}
/// How much of the pixel is ink, for a drawing 16 wide and high. The same drawing as `.rb-lid` in ui/index.html.
pub fn lid(x: f32, y: f32) -> f32 {
    let p = (x, y);
    let d = curve((1.8, 6.2), (8.0, 13.4), (14.2, 6.2), p)
        .min(line((3.9, 9.0), (2.5, 11.0), p)).min(line((8.0, 10.2), (8.0, 12.7), p)).min(line((12.1, 9.0), (13.5, 11.0), p));
    (0.75 - d + 0.35).clamp(0.0, 0.7) / 0.7
}
/// How much of the pixel lies on a ground with round corners.
pub fn ground(x: f32, y: f32, w: f32, h: f32, r: f32) -> f32 {
    let (dx, dy) = ((r - x).max(x - (w - r)).max(0.0), (r - y).max(y - (h - r)).max(0.0));
    (r - (dx * dx + dy * dy).sqrt() + 0.5).clamp(0.0, 1.0)
}
