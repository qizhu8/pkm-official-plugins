//! The still life that the self-test draws: a real photo of an apple and one of a cup (bin/NOTICES.txt: whose they are), on one light ground. Each number puts
//! them together in another way: which one is left, how large each is, which one is mirrored, where they stand. Both are always whole.

use super::art::Pic;
use super::drawings::Dice;
use super::ink::Picture;

const THINGS: [&[u8]; 2] = [include_bytes!("../../fixtures/apple.jpg"), include_bytes!("../../fixtures/cup.jpg")];
/// The ground of both.
const GROUND: [u8; 3] = [240; 3];
/// The photo as it is put together.
const SIZE: (usize, usize) = (960, 600);

pub fn photo(seed: u64) -> Result<Pic, String> {
    let mut dice = Dice::new(seed);
    let mut things = Vec::new();
    for (jpeg, least) in THINGS.into_iter().zip([0.78, 0.86]) {
        let p = Picture::read(jpeg)?;
        let (w, h) = (p.width as usize, p.height as usize);
        let mirrored = dice.unit() < 0.5;
        let at = |x: usize, y: usize| { let k = (y * w + if mirrored { w - 1 - x } else { x }) * 3; [p.rgb[k], p.rgb[k + 1], p.rgb[k + 2]] };
        let by = least + dice.unit() * 0.1;
        things.push(Pic::new(w, h, (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).map(|(x, y)| at(x, y)).collect()).scaled((w as f64 * by) as usize, (h as f64 * by) as usize));
    }
    if dice.unit() < 0.5 {
        things.reverse();
    }
    let mut px = vec![GROUND; SIZE.0 * SIZE.1];
    let room = SIZE.0.saturating_sub(things.iter().map(|t| t.w).sum());
    let mut left = (room as f64 * dice.unit()) as usize / 2;
    for t in &things {
        // On the same table, one a little nearer than the other.
        let top = SIZE.1 - t.h - 10 - (dice.unit() * 50.0) as usize;
        for y in 0..t.h {
            for x in 0..t.w.min(SIZE.0 - left) {
                px[(top + y) * SIZE.0 + left + x] = t.px[y * t.w + x];
            }
        }
        left += t.w + (room as f64 * dice.unit()) as usize / 2;
    }
    Ok(Pic::new(SIZE.0, SIZE.1, px))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_number_is_another_still_life_and_both_things_are_whole() {
        let mut all = std::collections::HashSet::new();
        for seed in 0..12 {
            let p = photo(seed).unwrap();
            let red = |x: usize, y: usize| { let c = p.px[y * p.w + x]; c[0] as i32 - c[2] as i32 > 60 };
            assert!((0..p.h).all(|y| !red(1, y) && !red(p.w - 2, y)) && (0..p.w).all(|x| !red(x, 1) && !red(x, p.h - 2)), "{seed}: something is cut off");
            // Two things, with light ground between them.
            let columns: Vec<bool> = (0..p.w).map(|x| (0..p.h).any(|y| red(x, y))).collect();
            assert_eq!(columns.split(|c| !c).filter(|run| run.len() > p.w / 5).count(), 2, "{seed}");
            all.insert(columns);
        }
        assert_eq!(all.len(), 12);
        assert!(photo(5).unwrap().px == photo(5).unwrap().px, "the same number, the same picture");
        // For looking at them: PKM_PHOTOS=folder cargo test photo
        if let Ok(to) = std::env::var("PKM_PHOTOS") {
            for seed in 701..707 {
                let p = photo(seed).unwrap();
                let mut e = png::Encoder::new(std::fs::File::create(format!("{to}/{seed}.png")).unwrap(), p.w as u32, p.h as u32);
                e.set_color(png::ColorType::Rgb);
                e.write_header().unwrap().write_image_data(&p.px.concat()).unwrap();
            }
        }
    }
}
