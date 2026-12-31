//! Cursor paths: the agent's cursor moves visibly, at the speed the user chose (Slow · Normal · Fast · Instant). Brisk is for learning a program: seen as a
//! movement and no more; what is pressed next has a frame, and that stays.

use super::Point;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Speed {
    Slow,
    Normal,
    Fast,
    Brisk,
    Instant,
}

/// So long is Brisk on its way, however far.
pub const BRISK_MS: u64 = 40;

impl Speed {
    pub fn parse(name: &str) -> Option<Speed> {
        Some(match name {
            "slow" => Speed::Slow,
            "normal" => Speed::Normal,
            "fast" => Speed::Fast,
            "brisk" => Speed::Brisk,
            "instant" => Speed::Instant,
            _ => return None,
        })
    }

    /// Delay between typed characters (ms).
    pub fn char_delay(self) -> u64 {
        match self {
            Speed::Slow => 35,
            Speed::Normal => 12,
            Speed::Fast | Speed::Brisk => 4,
            Speed::Instant => 0,
        }
    }

    /// Pause before a click so the target highlight is visible (ms).
    pub fn click_dwell(self) -> u64 {
        match self {
            Speed::Slow => 300,
            Speed::Normal => 150,
            Speed::Fast => 60,
            Speed::Brisk | Speed::Instant => 0,
        }
    }

    /// How long a move of `distance` pixels takes (ms).
    pub fn duration(self, distance: f64) -> u64 {
        let (base, per_px, max) = match self {
            Speed::Slow => (400.0, 0.8, 1500.0),
            Speed::Normal => (150.0, 0.35, 600.0),
            Speed::Fast => (60.0, 0.12, 220.0),
            Speed::Brisk => (BRISK_MS as f64, 0.0, BRISK_MS as f64),
            Speed::Instant => return 0,
        };
        if distance < 1.0 {
            return 0;
        }
        (base + distance * per_px).min(max) as u64
    }
}

/// Points of a move from `from` to `to` with the delay before each (ms): an eased, slightly curved path, a point every
/// ~10 ms; `Instant` jumps.
pub fn path(from: Point, to: Point, speed: Speed) -> Vec<(Point, u64)> {
    let (dx, dy) = ((to.x - from.x) as f64, (to.y - from.y) as f64);
    let distance = (dx * dx + dy * dy).sqrt();
    let duration = speed.duration(distance);
    if duration == 0 {
        return vec![(to, 0)];
    }
    let steps = (duration / 10).max(2);
    let delay = duration / steps;
    // A gentle bow perpendicular to the line, at most 4 % of the distance.
    let (nx, ny) = (-dy / distance, dx / distance);
    let bow = (distance * 0.04).min(24.0);
    (1..=steps).map(|i| {
        let t = i as f64 / steps as f64;
        let e = if t < 0.5 { 4.0 * t * t * t } else { 1.0 - (-2.0 * t + 2.0).powi(3) / 2.0 };
        let arc = (std::f64::consts::PI * t).sin() * bow;
        let p = if i == steps { to } else {
            Point { x: (from.x as f64 + dx * e + nx * arc).round() as i32, y: (from.y as f64 + dy * e + ny * arc).round() as i32 }
        };
        (p, delay)
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_end_at_the_target_and_slow_is_slower() {
        let (a, b) = (Point { x: 0, y: 0 }, Point { x: 600, y: 300 });
        for speed in [Speed::Slow, Speed::Normal, Speed::Fast, Speed::Instant] {
            assert_eq!(path(a, b, speed).last().unwrap().0, b);
        }
        let total = |s| path(a, b, s).iter().map(|(_, d)| d).sum::<u64>();
        assert!(total(Speed::Slow) > total(Speed::Normal) && total(Speed::Normal) > total(Speed::Fast));
        assert_eq!(path(a, b, Speed::Instant).len(), 1);
        assert!(total(Speed::Slow) <= 1500);
    }
}
