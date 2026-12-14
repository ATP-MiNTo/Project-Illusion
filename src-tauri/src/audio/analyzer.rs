//! Loudness, bass, mid and treble of a mono signal, once per frame. A port of the `Analyzer` in
//! `services/system-helper/scripts/audio.ps1`. Pure maths with no system calls, so it is
//! reused by every platform.
//!
//! Two band filters per band are cheaper than an FFT and do the job: bass is a 20 Hz high-pass
//! then a 4th-order 250 Hz low-pass; mid is a 20 Hz high-pass, a 4th-order 250 Hz high-pass, then
//! a 4th-order 4 kHz low-pass; treble is a 4th-order 4 kHz high-pass then a 12 kHz low-pass.

use std::f64::consts::PI;

/// The filter Q, 1/sqrt(2) (the original wrote it as 0.70710678).
const Q: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// The peaks fall by half in about 10 seconds at 60 frames a second.
pub const PEAK_DECAY: f64 = 0.998_850;
pub const PEAK_FLOOR: f64 = 0.003;

/// One analysis frame: loudness, bass, mid and treble, each 0 to 1. Numbers only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AudioFrame {
    pub l: f64,
    pub b: f64,
    pub m: f64,
    pub t: f64,
}

/// Clamps to 0..=1. NaN and negative zero become `+0.0`.
pub fn clamp01(v: f64) -> f64 {
    if v > 1.0 {
        1.0
    } else if v > 0.0 {
        v
    } else {
        0.0
    }
}

impl AudioFrame {
    pub const SILENT: AudioFrame = AudioFrame {
        l: 0.0,
        b: 0.0,
        m: 0.0,
        t: 0.0,
    };

    /// The line sent to the page, rebuilt from validated numbers: three decimals, one per frame.
    pub fn to_line(self) -> String {
        let f = AudioFrame {
            l: clamp01(self.l),
            b: clamp01(self.b),
            m: clamp01(self.m),
            t: clamp01(self.t),
        };
        format!(
            "{{\"l\":{:.3},\"b\":{:.3},\"m\":{:.3},\"t\":{:.3}}}\n",
            f.l, f.b, f.m, f.t
        )
    }
}

/// Second-order filter (RBJ cookbook), transposed direct form II.
#[derive(Clone, Debug)]
pub struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    fn new(b0: f64, b1: f64, b2: f64, a0: f64, a1: f64, a2: f64) -> Self {
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn low_pass(rate: f64, freq: f64) -> Self {
        let w = 2.0 * PI * freq.min(rate * 0.45) / rate;
        let (cs, alpha) = (w.cos(), w.sin() / (2.0 * Q));
        Self::new(
            (1.0 - cs) / 2.0,
            1.0 - cs,
            (1.0 - cs) / 2.0,
            1.0 + alpha,
            -2.0 * cs,
            1.0 - alpha,
        )
    }

    pub fn high_pass(rate: f64, freq: f64) -> Self {
        let w = 2.0 * PI * freq.min(rate * 0.45) / rate;
        let (cs, alpha) = (w.cos(), w.sin() / (2.0 * Q));
        Self::new(
            (1.0 + cs) / 2.0,
            -(1.0 + cs),
            (1.0 + cs) / 2.0,
            1.0 + alpha,
            -2.0 * cs,
            1.0 - alpha,
        )
    }

    #[inline]
    pub fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

pub struct Analyzer {
    dc: Biquad,
    bass_a: Biquad,
    bass_b: Biquad,
    mid_a: Biquad,
    mid_b: Biquad,
    mid_c: Biquad,
    mid_d: Biquad,
    treble_a: Biquad,
    treble_b: Biquad,
    treble_c: Biquad,
    sum_all: f64,
    sum_bass: f64,
    sum_mid: f64,
    sum_treble: f64,
    count: u64,
    peak_bass: f64,
    peak_mid: f64,
    peak_treble: f64,
}

impl Analyzer {
    pub fn new(rate: f64) -> Self {
        Self {
            dc: Biquad::high_pass(rate, 20.0),
            bass_a: Biquad::low_pass(rate, 250.0),
            bass_b: Biquad::low_pass(rate, 250.0),
            mid_a: Biquad::high_pass(rate, 250.0),
            mid_b: Biquad::high_pass(rate, 250.0),
            mid_c: Biquad::low_pass(rate, 4000.0),
            mid_d: Biquad::low_pass(rate, 4000.0),
            treble_a: Biquad::high_pass(rate, 4000.0),
            treble_b: Biquad::high_pass(rate, 4000.0),
            treble_c: Biquad::low_pass(rate, 12000.0),
            sum_all: 0.0,
            sum_bass: 0.0,
            sum_mid: 0.0,
            sum_treble: 0.0,
            count: 0,
            peak_bass: PEAK_FLOOR,
            peak_mid: PEAK_FLOOR,
            peak_treble: PEAK_FLOOR,
        }
    }

    /// One mono sample. No allocation.
    #[inline]
    pub fn add(&mut self, x: f64) {
        let d = self.dc.process(x);
        let b = self.bass_b.process(self.bass_a.process(d));
        let m = self.mid_d.process(
            self.mid_c
                .process(self.mid_b.process(self.mid_a.process(d))),
        );
        let t = self
            .treble_c
            .process(self.treble_b.process(self.treble_a.process(x)));
        self.sum_all += x * x;
        self.sum_bass += b * b;
        self.sum_mid += m * m;
        self.sum_treble += t * t;
        self.count += 1;
    }

    /// Samples that arrive as silence still count, so a quiet frame reads as quiet.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn add_silence(&mut self, samples: u64) {
        self.count += samples;
    }

    pub fn take(&mut self) -> AudioFrame {
        let n = self.count.max(1) as f64;
        let rms_all = (self.sum_all / n).sqrt();
        let rms_bass = (self.sum_bass / n).sqrt();
        let rms_mid = (self.sum_mid / n).sqrt();
        let rms_treble = (self.sum_treble / n).sqrt();
        self.sum_all = 0.0;
        self.sum_bass = 0.0;
        self.sum_mid = 0.0;
        self.sum_treble = 0.0;
        self.count = 0;

        // Loudness: a soft log curve from -60 dB (0) to 0 dB (1).
        let db = 20.0 * (rms_all + 1e-9).log10();
        let l = clamp01((db + 60.0) / 60.0);

        // Bass, mid and treble: relative to a slowly falling peak, so quiet and loud music both
        // fill the range.
        self.peak_bass = (self.peak_bass * PEAK_DECAY).max(rms_bass).max(PEAK_FLOOR);
        self.peak_mid = (self.peak_mid * PEAK_DECAY).max(rms_mid).max(PEAK_FLOOR);
        self.peak_treble = (self.peak_treble * PEAK_DECAY)
            .max(rms_treble)
            .max(PEAK_FLOOR);
        AudioFrame {
            l,
            b: clamp01(rms_bass / self.peak_bass),
            m: clamp01(rms_mid / self.peak_mid),
            t: clamp01(rms_treble / self.peak_treble),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48_000.0;

    fn feed_sine(a: &mut Analyzer, freq: f64, amp: f64, samples: usize, from: usize) {
        for i in from..from + samples {
            a.add(amp * (2.0 * PI * freq * i as f64 / RATE).sin());
        }
    }

    fn frame_for(freq: f64) -> AudioFrame {
        let mut a = Analyzer::new(RATE);
        // Warm the filters and the peaks over a second of 16 ms frames.
        let per = (RATE * 0.016) as usize;
        let mut f = AudioFrame::SILENT;
        for k in 0..60 {
            feed_sine(&mut a, freq, 0.9, per, k * per);
            f = a.take();
        }
        f
    }

    #[test]
    fn silence_reads_as_zero() {
        let mut a = Analyzer::new(RATE);
        a.add_silence(768);
        assert_eq!(a.take(), AudioFrame::SILENT);
        // With nothing at all too.
        assert_eq!(a.take(), AudioFrame::SILENT);
    }

    #[test]
    fn loudness_maps_minus_60_to_0_db_onto_0_to_1() {
        let level = |x: f64| {
            let mut a = Analyzer::new(RATE);
            for _ in 0..768 {
                a.add(x);
            }
            a.take().l
        };
        assert!((level(1.0) - 1.0).abs() < 1e-6, "0 dB");
        assert!(level(0.001).abs() < 1e-3, "-60 dB");
        assert!((level(0.031_622_776_6) - 0.5).abs() < 1e-3, "-30 dB");
    }

    // Each tone fills its own band against the peak, and the other bands read lower. (Bands are
    // relative to a slowly falling peak with a small floor, so a faint leak can still show.)

    #[test]
    fn a_bass_tone_lands_in_bass() {
        let f = frame_for(100.0);
        assert!(f.b > 0.95 && f.b > f.m && f.b > f.t, "{f:?}");
        assert!(f.t < 0.05, "{f:?}");
    }

    #[test]
    fn a_mid_tone_lands_in_mid() {
        let f = frame_for(1000.0);
        assert!(f.m > 0.95 && f.m > f.b && f.m > f.t, "{f:?}");
    }

    #[test]
    fn a_treble_tone_lands_in_treble() {
        let f = frame_for(8000.0);
        assert!(f.t > 0.95 && f.t > f.b && f.t > f.m, "{f:?}");
        assert!(f.b < 0.05, "{f:?}");
    }

    #[test]
    fn peaks_decay_but_never_below_the_floor() {
        let mut a = Analyzer::new(RATE);
        feed_sine(&mut a, 100.0, 1.0, 768, 0);
        a.take();
        for _ in 0..6000 {
            a.add_silence(768);
            a.take();
        }
        assert!((a.peak_bass - PEAK_FLOOR).abs() < 1e-12);
        // About half after ten seconds at 60 frames a second.
        let mut b = Analyzer::new(RATE);
        b.peak_bass = 1.0;
        for _ in 0..600 {
            b.add_silence(768);
            b.take();
        }
        assert!((0.45..0.55).contains(&b.peak_bass), "{}", b.peak_bass);
    }

    #[test]
    fn dc_is_removed_from_the_bands() {
        let mut a = Analyzer::new(RATE);
        let mut f = AudioFrame::SILENT;
        for _ in 0..60 {
            for _ in 0..768 {
                a.add(0.5);
            }
            f = a.take();
        }
        // The step at the start decays away; a steady offset leaves nothing in the bands.
        assert!(f.b < 0.05 && f.m < 0.05, "{f:?}");
    }

    #[test]
    fn high_rates_clamp_the_corner() {
        // A 12 kHz corner at 22.05 kHz is clamped to 0.45 of the rate and must stay stable.
        let mut a = Analyzer::new(22_050.0);
        for i in 0..22_050 {
            a.add((i as f64 * 0.37).sin());
        }
        let f = a.take();
        assert!(f.l.is_finite() && f.b.is_finite() && f.m.is_finite() && f.t.is_finite());
    }

    #[test]
    fn frame_line_format_clamps_and_has_three_decimals() {
        let f = AudioFrame {
            l: 0.42,
            b: 1.7,
            m: -0.2,
            t: f64::NAN,
        };
        assert_eq!(
            f.to_line(),
            "{\"l\":0.420,\"b\":1.000,\"m\":0.000,\"t\":0.000}\n"
        );
        assert_eq!(
            AudioFrame {
                l: 0.1234,
                b: 0.3,
                m: 0.2,
                t: 0.1
            }
            .to_line(),
            "{\"l\":0.123,\"b\":0.300,\"m\":0.200,\"t\":0.100}\n"
        );
        assert_eq!(
            AudioFrame {
                l: -0.0,
                b: 0.0,
                m: 0.0,
                t: 0.0
            }
            .to_line(),
            "{\"l\":0.000,\"b\":0.000,\"m\":0.000,\"t\":0.000}\n"
        );
    }
}
