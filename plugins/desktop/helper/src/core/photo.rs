//! The photo of a cup and an apple that the self-test draws (bin/NOTICES.txt: whose it is). Each number shows another part of it, half of them mirrored; cup
//! and apple are always whole.

use super::art::Pic;
use super::drawings::Dice;
use super::ink::Picture;

const PHOTO: &[u8] = include_bytes!("../../fixtures/cup-and-apple.jpg");
/// How much may be missing at the left, top, right and bottom before something of cup or apple is: parts of its width and height.
const SPARE: [f64; 4] = [0.105, 0.065, 0.085, 0.06];

pub fn photo(seed: u64) -> Result<Pic, String> {
    let p = Picture::read(PHOTO)?;
    let (w, h) = (p.width as usize, p.height as usize);
    let mut dice = Dice::new(seed);
    let [l, t, r, b] = SPARE.map(|s| dice.unit() * s);
    let (x0, y0, x1, y1) = ((l * w as f64) as usize, (t * h as f64) as usize, ((1.0 - r) * w as f64) as usize, ((1.0 - b) * h as f64) as usize);
    let mirrored = dice.unit() < 0.5;
    let at = |x: usize, y: usize| {
        let k = (y * w + if mirrored { x1 - 1 - (x - x0) } else { x }) * 3;
        [p.rgb[k], p.rgb[k + 1], p.rgb[k + 2]]
    };
    Ok(Pic::new(x1 - x0, y1 - y0, (y0..y1).flat_map(|y| (x0..x1).map(move |x| (x, y))).map(|(x, y)| at(x, y)).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_number_shows_another_part_and_cup_and_apple_are_always_whole() {
        let (mut sizes, mut mirrored) = (Vec::new(), 0);
        for seed in 0..12 {
            let p = photo(seed).unwrap();
            // Cup and apple are the only red things.
            let red = |x: usize, y: usize| { let c = p.px[y * p.w + x]; c[0] > 120 && c[0] as i32 - c[1] as i32 > 70 };
            let (columns, rows) = (|x: usize| (0..p.h).filter(|y| red(x, *y)).count(), |y: usize| (0..p.w).filter(|x| red(*x, y)).count());
            assert!(columns(1) + columns(p.w - 2) < p.h / 20 && rows(1) + rows(p.h - 2) < p.w / 20, "{seed}: something is cut off");
            let light = |from: usize| (0..p.h * (p.w / 2)).filter(|k| p.px[k / (p.w / 2) * p.w + from + k % (p.w / 2)].iter().all(|v| *v > 180)).count();
            mirrored += (light(0) < light(p.w / 2)) as usize;
            sizes.push((p.w, p.h));
        }
        sizes.sort();
        sizes.dedup();
        assert!(sizes.len() >= 11 && (2..=10).contains(&mirrored), "{sizes:?} {mirrored}");
        assert!(photo(5).unwrap().px == photo(5).unwrap().px, "the same number, the same picture");
    }
}
