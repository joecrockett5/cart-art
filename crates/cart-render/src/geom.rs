// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/cart.rs (CART_W/H, GB_CART_W/H, label_panel, *_LABEL_*, Spec, Shape)
//   crates/slot-mini-ui/src/bitmaps.rs (Mould)
// Changes: the cart's size and label box are parameterised by an integer scale k; at k = 1 they are
//   slot-mini's constants. GB/GBC label boxes are absolute device pixels, so they scale as k × constant.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

/// The three cart outlines slot-mini draws (`bitmaps::Mould`).
#[derive(Copy, Clone, PartialEq, Eq, Debug, Hash)]
pub enum Mould {
    /// Game Boy Advance cart.
    Gba,
    /// Game Boy pak (`GbShell::Notched`).
    Notched,
    /// Game Boy Color pak (`GbShell::Rounded`).
    Rounded,
}

/// cart.rs:178-180.
pub const SEATED_W: u32 = 240;
const SEATED_H: u32 = 141;
const GB_SEATED_H: u32 = 259;

/// cart.rs:16-21: 360 × 212 and 312 × 337.
pub const CART_W: u32 = 360;
pub const CART_H: u32 = (CART_W * SEATED_H + SEATED_W / 2) / SEATED_W;
pub const GB_CART_W: u32 = 312;
pub const GB_CART_H: u32 = (GB_CART_W * GB_SEATED_H + SEATED_W / 2) / SEATED_W;

/// cart.rs:25-32: the GBA label box as fractions of the cart, x 48..312, y 50..186 of 360 × 212.
pub const fn label_panel(w: u32, h: u32) -> (u32, u32, u32, u32) {
    (
        (w * 133 + 500) / 1000,
        (h * 236 + 500) / 1000,
        (w * 867 + 500) / 1000,
        (h * 877 + 500) / 1000,
    )
}

const LABEL_X: u32 = label_panel(CART_W, CART_H).0;
const LABEL_Y: u32 = label_panel(CART_W, CART_H).1;
const LABEL_W: u32 = label_panel(CART_W, CART_H).2 - LABEL_X;
const LABEL_H: u32 = label_panel(CART_W, CART_H).3 - LABEL_Y;

/// cart.rs:41-44.
const GB_LABEL: (u32, u32, u32, u32) = (44, 95, 223, 199);
/// cart.rs:49-52.
const GBC_LABEL: (u32, u32, u32, u32) = (45, 110, 223, 199);

/// A cart's size and label box at scale `k` (k = 1 is the device).
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Geom {
    pub mould: Mould,
    pub k: u32,
    pub w: u32,
    pub h: u32,
    /// `(x, y, w, h)` of the label well.
    pub label: (u32, u32, u32, u32),
}

impl Mould {
    /// slot-mini's `spec(shape)` sizes and label box at device scale.
    pub const fn device(self) -> Geom {
        let (w, h, label) = match self {
            Mould::Gba => (CART_W, CART_H, (LABEL_X, LABEL_Y, LABEL_W, LABEL_H)),
            Mould::Notched => (GB_CART_W, GB_CART_H, GB_LABEL),
            Mould::Rounded => (GB_CART_W, GB_CART_H, GBC_LABEL),
        };
        Geom {
            mould: self,
            k: 1,
            w,
            h,
            label,
        }
    }

    /// The same at scale `k`: every length is k × the device length.
    pub const fn at(self, k: u32) -> Geom {
        let d = self.device();
        Geom {
            mould: self,
            k,
            w: d.w * k,
            h: d.h * k,
            label: (d.label.0 * k, d.label.1 * k, d.label.2 * k, d.label.3 * k),
        }
    }

    pub const fn is_gb(self) -> bool {
        !matches!(self, Mould::Gba)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_constants_match_slot_mini() {
        assert_eq!((CART_W, CART_H, GB_CART_W, GB_CART_H), (360, 212, 312, 337));
        assert_eq!(Mould::Gba.device().label, (48, 50, 264, 136));
    }

    #[test]
    fn the_gba_panel_at_three_is_three_times_the_device_panel() {
        // 02 §3: label_panel(1080, 636) = 144..936, 150..558, exactly 3×.
        let (x0, y0, x1, y1) = label_panel(3 * CART_W, 3 * CART_H);
        assert_eq!((x0, y0, x1 - x0, y1 - y0), Mould::Gba.at(3).label);
        assert_eq!(Mould::Notched.at(3).label, (132, 285, 669, 597));
        assert_eq!(Mould::Rounded.at(3).label, (135, 330, 669, 597));
    }
}
