//! Frames: downscale the captured BGRA screen for the model, detect what changed (32×32 tile hashes), encode JPEG.
//! Frames live in memory only.

pub const TILE: usize = 32;

/// A top-down BGRA image.
#[derive(Debug, Clone, PartialEq)]
pub struct Bgra {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

impl Bgra {
    /// Blackens the part `r` (image pixels), as far as it is inside.
    pub fn black(&mut self, r: super::Rect) {
        let whole = super::Rect { x: 0, y: 0, width: self.width as i32, height: self.height as i32 };
        let Some(r) = whole.intersect(r) else { return };
        for y in r.y as usize..(r.y + r.height) as usize {
            let at = (y * self.width + r.x as usize) * 4;
            self.data[at..at + r.width as usize * 4].chunks_mut(4).for_each(|px| px.copy_from_slice(&[0, 0, 0, 255]));
        }
    }

    /// The part `r` (image pixels), as far as it is inside.
    pub fn crop(&self, r: super::Rect) -> Option<Bgra> {
        let whole = super::Rect { x: 0, y: 0, width: self.width as i32, height: self.height as i32 };
        let r = whole.intersect(r)?;
        let (width, height) = (r.width as usize, r.height as usize);
        let mut data = Vec::with_capacity(width * height * 4);
        for y in r.y as usize..r.y as usize + height {
            let start = (y * self.width + r.x as usize) * 4;
            data.extend_from_slice(&self.data[start..start + width * 4]);
        }
        Some(Bgra { width, height, data })
    }
}

/// A top-down RGB image.
pub struct Rgb {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

/// Scale so the longer edge is at most `max_edge` (never up). Returns the image and the factor (frame px / screen px).
pub fn downscale(src: &Bgra, max_edge: usize) -> (Rgb, f64) {
    let longest = src.width.max(src.height).max(1);
    let factor = if longest > max_edge { max_edge as f64 / longest as f64 } else { 1.0 };
    let (w, h) = (((src.width as f64 * factor).round() as usize).max(1), ((src.height as f64 * factor).round() as usize).max(1));
    let mut data = vec![0u8; w * h * 3];
    // Box filter: average the source pixels each target pixel covers.
    for y in 0..h {
        let (y0, y1) = (y * src.height / h, ((y + 1) * src.height / h).max(y * src.height / h + 1).min(src.height));
        for x in 0..w {
            let (x0, x1) = (x * src.width / w, ((x + 1) * src.width / w).max(x * src.width / w + 1).min(src.width));
            let (mut r, mut g, mut b, mut n) = (0u32, 0u32, 0u32, 0u32);
            for sy in y0..y1 {
                let row = sy * src.width * 4;
                for sx in x0..x1 {
                    let i = row + sx * 4;
                    b += src.data[i] as u32;
                    g += src.data[i + 1] as u32;
                    r += src.data[i + 2] as u32;
                    n += 1;
                }
            }
            let o = (y * w + x) * 3;
            data[o] = (r / n) as u8;
            data[o + 1] = (g / n) as u8;
            data[o + 2] = (b / n) as u8;
        }
    }
    (Rgb { width: w, height: h, data }, (w as f64 / src.width.max(1) as f64))
}

/// FNV-1a hash per 32×32 tile of the screen, row-major.
pub fn tile_hashes(src: &Bgra) -> Vec<u64> {
    let (cols, rows) = (src.width.div_ceil(TILE), src.height.div_ceil(TILE));
    let mut out = vec![0xcbf29ce484222325u64; cols * rows];
    for y in 0..src.height {
        let row = y * src.width * 4;
        let tr = y / TILE;
        for tc in 0..cols {
            let (x0, x1) = (tc * TILE, ((tc + 1) * TILE).min(src.width));
            let h = &mut out[tr * cols + tc];
            // Two pixels at a time.
            let mut words = src.data[row + x0 * 4..row + x1 * 4].chunks_exact(8);
            for w in &mut words {
                *h = (*h ^ u64::from_le_bytes([w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7]])).wrapping_mul(0x9e3779b97f4a7c15).rotate_left(23);
            }
            for &byte in words.remainder() {
                *h = (*h ^ byte as u64).wrapping_mul(0x9e3779b97f4a7c15).rotate_left(23);
            }
        }
    }
    out
}

/// Fraction of tiles that differ (1.0 when the sizes differ or there was no previous frame).
pub fn changed(previous: Option<&[u64]>, current: &[u64]) -> f64 {
    match previous {
        Some(p) if p.len() == current.len() && !current.is_empty() => p.iter().zip(current).filter(|(a, b)| a != b).count() as f64 / current.len() as f64,
        _ => 1.0,
    }
}

/// Whether a window stands still, picture by picture. A caret or a small spinner is no reason to wait, and neither is a small part
/// that never stops (a film, an animation): what moves in the same tenth of the window for three pictures goes on doing so.
#[derive(Default)]
pub struct Still {
    last: Option<Vec<u64>>,
    moving: std::collections::HashSet<usize>,
    rounds: u32,
}

impl Still {
    pub fn is(&mut self, shot: &Bgra) -> bool {
        let now = tile_hashes(shot);
        let Some(last) = self.last.replace(now).filter(|l| l.len() == self.last.as_ref().map_or(0, Vec::len)) else { return false };
        let now = self.last.as_ref().expect("just put there");
        let moved: Vec<usize> = (0..now.len()).filter(|i| last[*i] != now[*i]).collect();
        let small = moved.len() * 10 <= now.len() && moved.iter().filter(|i| !self.moving.contains(i)).count() <= 1;
        self.rounds = if small && !self.moving.is_empty() { self.rounds + 1 } else { 0 };
        self.moving = moved.iter().copied().collect();
        (moved.len() as f64) < now.len() as f64 * 0.004 || self.rounds >= 2
    }
}

pub fn encode_jpeg(img: &Rgb, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let encoder = jpeg_encoder::Encoder::new(&mut out, quality.clamp(30, 95));
    encoder.encode(&img.data, img.width as u16, img.height as u16, jpeg_encoder::ColorType::Rgb).map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(w: usize, h: usize, bgra: [u8; 4]) -> Bgra {
        Bgra { width: w, height: h, data: bgra.iter().copied().cycle().take(w * h * 4).collect() }
    }

    #[test]
    fn downscales_by_the_longer_edge_and_keeps_colour() {
        let (img, f) = downscale(&solid(2560, 1440, [10, 20, 30, 255]), 1280);
        assert_eq!((img.width, img.height), (1280, 720));
        assert!((f - 0.5).abs() < 1e-9);
        assert_eq!(&img.data[..3], &[30, 20, 10]);
        let (small, f) = downscale(&solid(800, 600, [0, 0, 0, 255]), 1280);
        assert_eq!((small.width, f), (800, 1.0));
    }

    #[test]
    fn crops_a_part() {
        let mut img = solid(8, 6, [0, 0, 0, 255]);
        img.data[(2 * 8 + 3) * 4] = 77;
        let r = |x, y, width, height| crate::core::Rect { x, y, width, height };
        let part = img.crop(r(3, 2, 4, 9)).unwrap();
        assert_eq!((part.width, part.height, part.data[0], part.data.len()), (4, 4, 77, 64));
        assert!(img.crop(r(8, 0, 5, 5)).is_none());
    }

    #[test]
    fn detects_changed_tiles() {
        let a = solid(128, 64, [0, 0, 0, 255]);
        let mut b = a.clone();
        b.data[0] = 255; // one pixel of the first tile
        let (ha, hb) = (tile_hashes(&a), tile_hashes(&b));
        assert_eq!(ha.len(), 8);
        assert_eq!(changed(Some(&ha), &ha), 0.0);
        assert_eq!(changed(Some(&ha), &hb), 1.0 / 8.0);
        assert_eq!(changed(None, &hb), 1.0);
    }

    #[test]
    fn encodes_jpeg() {
        let (img, _) = downscale(&solid(64, 48, [200, 100, 50, 255]), 64);
        let jpg = encode_jpeg(&img, 70).unwrap();
        assert_eq!(&jpg[..2], &[0xFF, 0xD8]);
    }
}
