//! The decisions behind the wallpaper window, with no operating system call: where the window
//! goes, which desktop layout Explorer has, and what the polling readings mean. Compiled and
//! tested everywhere; only Windows and macOS call it.
// Windows uses some of these and macOS the rest, so each platform leaves some unused.
#![allow(dead_code)]

/// A rectangle by its edges, in whole pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub const fn new(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        Self {
            left,
            top,
            right,
            bottom,
        }
    }

    pub fn width(&self) -> i32 {
        self.right.saturating_sub(self.left)
    }

    pub fn height(&self) -> i32 {
        self.bottom.saturating_sub(self.top)
    }

    fn area(&self) -> i64 {
        i64::from(self.width().max(0)) * i64::from(self.height().max(0))
    }

    fn overlap(&self, other: &Self) -> i64 {
        let w = self.right.min(other.right) - self.left.max(other.left);
        let h = self.bottom.min(other.bottom) - self.top.max(other.top);
        i64::from(w.max(0)) * i64::from(h.max(0))
    }
}

/// `target` (screen coordinates) as seen from a parent window whose top-left corner is at
/// `parent_origin` on the screen. The parent spans the whole virtual screen, so its origin can be
/// negative when a monitor sits left of or above the primary one.
pub fn rect_in_parent(target: Rect, parent_origin: (i32, i32)) -> Rect {
    Rect::new(
        target.left - parent_origin.0,
        target.top - parent_origin.1,
        target.right - parent_origin.0,
        target.bottom - parent_origin.1,
    )
}

/// The windows the desktop is made of, as the search found them (handles as plain numbers).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DesktopWindows {
    /// Whether the search found `Progman`.
    pub progman: Option<isize>,
    /// `SHELLDLL_DefView` as a child of `Progman` (the Windows 11 24H2 layout).
    pub progman_defview: Option<isize>,
    /// A `WorkerW` as a child of `Progman` (the 24H2 layout).
    pub progman_workerw: Option<isize>,
    /// The `WorkerW` that follows the top-level window that holds `SHELLDLL_DefView` (the layout
    /// before 24H2).
    pub workerw_after_defview_host: Option<isize>,
}

/// Where the wallpaper window goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Attach {
    /// Before 24H2: a child of the empty `WorkerW` behind the icons.
    WorkerW { parent: isize },
    /// 24H2 and later: a child of `Progman`, placed just below `SHELLDLL_DefView` (the icons) and
    /// so above the `WorkerW` that draws the wallpaper.
    Progman { parent: isize, below: isize },
    /// Explorer has no usable desktop (it is restarting).
    Missing,
}

/// Picks the layout from what exists, not from a build number: `Progman` holding both
/// `SHELLDLL_DefView` and a `WorkerW` is the 24H2 layout; otherwise the `WorkerW` after the
/// top-level window with `SHELLDLL_DefView` is the parent.
pub fn decide_attach(found: &DesktopWindows) -> Attach {
    if let (Some(parent), Some(below), Some(_)) =
        (found.progman, found.progman_defview, found.progman_workerw)
    {
        return Attach::Progman { parent, below };
    }
    match found.workerw_after_defview_host {
        Some(parent) => Attach::WorkerW { parent },
        None => Attach::Missing,
    }
}

/// `SHQueryUserNotificationState`: QUNS_BUSY (2), QUNS_RUNNING_D3D_FULL_SCREEN (3) and
/// QUNS_PRESENTATION_MODE (4) mean a full-screen app or game, or a presentation.
pub fn fullscreen_state_blocks(state: i32) -> bool {
    matches!(state, 2..=4)
}

/// The session is locked when the input desktop cannot be opened, or is not `Default`.
pub fn desktop_locked(opened: bool, name: Option<&str>) -> bool {
    !opened || name.is_some_and(|n| !n.eq_ignore_ascii_case("Default"))
}

/// Whether `window` covers all of `area`, give or take `tolerance` pixels on each edge (a
/// maximised window overhangs its work area by the border).
pub fn covers(window: Rect, area: Rect, tolerance: i32) -> bool {
    area.width() > 0
        && area.height() > 0
        && window.left <= area.left + tolerance
        && window.top <= area.top + tolerance
        && window.right >= area.right - tolerance
        && window.bottom >= area.bottom - tolerance
}

/// Whether the window's bounds are exactly the display's (a full-screen window).
pub fn same_bounds(window: Rect, display: Rect) -> bool {
    window == display
}

/// Whether the window fills most of the display (a maximised window; the Dock and the menu bar
/// stay outside it).
pub fn mostly_covers(window: Rect, display: Rect) -> bool {
    let shown = display.area();
    shown > 0 && window.overlap(&display) * 100 >= shown * 85
}

/// The overlay's size, and the least room left around it, in logical pixels.
const OVERLAY: (f64, f64) = (980.0, 700.0);
const OVERLAY_MARGIN: f64 = 16.0;

/// `physical` pixels of a monitor in the units its windows are placed in, and how many of those
/// units one logical pixel is. macOS places windows in points (one space for monitors of any
/// scale), the others in physical pixels.
fn units(physical: Rect, scale: f64, points: bool) -> (Rect, f64) {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    if !points {
        return (physical, scale);
    }
    let to = |v: i32| (f64::from(v) / scale).round() as i32;
    let rect = Rect::new(
        to(physical.left),
        to(physical.top),
        to(physical.right),
        to(physical.bottom),
    );
    (rect, 1.0)
}

fn centre_in(area: Rect, width: i32, height: i32) -> Rect {
    let left = area.left + (area.width() - width) / 2;
    let top = area.top + (area.height() - height) / 2;
    Rect::new(left, top, left + width, top + height)
}

/// Where the overlay goes on a monitor: its own size, never more than the work area less the
/// margin, in the middle of it. `work` is in physical pixels; the answer is in placement units.
pub fn overlay_rect(work: Rect, scale: f64, points: bool) -> Rect {
    let (work, unit) = units(work, scale, points);
    let px = |v: f64| (v * unit).round() as i32;
    let margin = px(OVERLAY_MARGIN);
    let width = px(OVERLAY.0).min(work.width() - 2 * margin).max(1);
    let height = px(OVERLAY.1).min(work.height() - 2 * margin).max(1);
    centre_in(work, width, height)
}

/// A square of `side` logical pixels in the middle of a monitor, in placement units.
pub fn square_rect(monitor: Rect, side: f64, scale: f64, points: bool) -> Rect {
    let (monitor, unit) = units(monitor, scale, points);
    let side = (side * unit).round() as i32;
    centre_in(monitor, side, side)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_target_is_moved_into_the_parents_coordinates() {
        let primary = Rect::new(0, 0, 1920, 1080);
        // A monitor to the left of the primary one puts the virtual screen's origin at -1280.
        assert_eq!(
            rect_in_parent(primary, (-1280, -100)),
            Rect::new(1280, 100, 3200, 1180)
        );
        assert_eq!(rect_in_parent(primary, (0, 0)), primary);
        let r = rect_in_parent(primary, (0, 0));
        assert_eq!((r.width(), r.height()), (1920, 1080));
    }

    fn found() -> DesktopWindows {
        DesktopWindows {
            progman: Some(10),
            ..DesktopWindows::default()
        }
    }

    #[test]
    fn the_layout_comes_from_what_exists() {
        // Before 24H2: Progman has no such children; a top-level window holds the icons.
        let old = DesktopWindows {
            workerw_after_defview_host: Some(30),
            ..found()
        };
        assert_eq!(decide_attach(&old), Attach::WorkerW { parent: 30 });
        // 24H2: Progman holds the icons and a WorkerW.
        let new = DesktopWindows {
            progman_defview: Some(11),
            progman_workerw: Some(12),
            ..found()
        };
        assert_eq!(
            decide_attach(&new),
            Attach::Progman {
                parent: 10,
                below: 11
            }
        );
        // The 24H2 layout wins when both are seen.
        let both = DesktopWindows {
            workerw_after_defview_host: Some(30),
            ..new
        };
        assert!(matches!(decide_attach(&both), Attach::Progman { .. }));
        // Icons in Progman without the WorkerW is not the 24H2 layout.
        let half = DesktopWindows {
            progman_defview: Some(11),
            ..found()
        };
        assert_eq!(decide_attach(&half), Attach::Missing);
        assert_eq!(decide_attach(&DesktopWindows::default()), Attach::Missing);
    }

    #[test]
    fn the_overlay_is_centred_and_clamped_to_the_work_area() {
        let work = Rect::new(0, 0, 1920, 1040);
        assert_eq!(
            overlay_rect(work, 1.0, false),
            Rect::new(470, 170, 1450, 870)
        );
        // A monitor left of the primary one, at 150 %: physical units.
        let left = overlay_rect(Rect::new(-2560, 0, 0, 1400), 1.5, false);
        assert_eq!(left, Rect::new(-2015, 175, -545, 1225));
        // Too small: the work area less the margin on each side.
        let small = overlay_rect(Rect::new(0, 0, 800, 600), 1.0, false);
        assert_eq!(small, Rect::new(16, 16, 784, 584));
        let scaled = overlay_rect(Rect::new(0, 0, 1280, 720), 2.0, false);
        assert_eq!(scaled, Rect::new(32, 32, 1248, 688));
        // Points (macOS): the physical work area is divided by the scale.
        let retina = overlay_rect(Rect::new(3840, 76, 6720, 1800), 2.0, true);
        assert_eq!(retina, Rect::new(2150, 119, 3130, 819));
        // A nonsense scale counts as 1.
        assert_eq!(
            overlay_rect(work, 0.0, false),
            overlay_rect(work, 1.0, false)
        );
        assert!(overlay_rect(Rect::new(0, 0, 10, 10), 1.0, false).width() >= 1);
    }

    #[test]
    fn the_number_label_sits_in_the_middle_of_its_monitor() {
        let second = Rect::new(1920, -200, 4480, 1240);
        assert_eq!(
            square_rect(second, 190.0, 1.0, false),
            Rect::new(3105, 425, 3295, 615)
        );
        assert_eq!(
            square_rect(second, 190.0, 2.0, false),
            Rect::new(3010, 330, 3390, 710)
        );
        assert_eq!(
            square_rect(second, 190.0, 2.0, true),
            Rect::new(1505, 165, 1695, 355)
        );
    }

    #[test]
    fn full_screen_states() {
        for blocked in [2, 3, 4] {
            assert!(fullscreen_state_blocks(blocked), "{blocked}");
        }
        // 1 is not present, 5 accepts notifications, 6 is quiet time, 7 is a full-screen store app.
        for free in [0, 1, 5, 6, 7, -1] {
            assert!(!fullscreen_state_blocks(free), "{free}");
        }
    }

    #[test]
    fn locked_when_the_input_desktop_is_not_the_default() {
        assert!(!desktop_locked(true, Some("Default")));
        assert!(!desktop_locked(true, Some("default")));
        assert!(!desktop_locked(true, None));
        assert!(desktop_locked(true, Some("Winlogon")));
        assert!(desktop_locked(false, None));
        assert!(desktop_locked(false, Some("Default")));
    }

    #[test]
    fn covering_the_work_area() {
        let work = Rect::new(0, 0, 1920, 1040);
        assert!(covers(Rect::new(-8, -8, 1928, 1048), work, 2));
        assert!(covers(work, work, 0));
        assert!(!covers(Rect::new(100, 100, 1500, 900), work, 2));
        assert!(!covers(Rect::new(0, 0, 1920, 1000), work, 2));
        assert!(!covers(work, Rect::new(0, 0, 0, 0), 2), "empty area");
    }

    #[test]
    fn full_screen_and_mostly_covered_on_a_display() {
        let display = Rect::new(0, 0, 1728, 1117);
        assert!(same_bounds(display, display));
        assert!(!same_bounds(Rect::new(0, 38, 1728, 1117), display));
        // Maximised under the menu bar, above the Dock.
        assert!(mostly_covers(Rect::new(0, 38, 1728, 1050), display));
        assert!(!mostly_covers(Rect::new(200, 200, 1000, 700), display));
        // A window on another display does not count.
        assert!(!mostly_covers(Rect::new(1728, 0, 3456, 1117), display));
        assert!(!mostly_covers(display, Rect::new(0, 0, 0, 0)));
    }
}
