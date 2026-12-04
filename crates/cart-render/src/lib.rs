//! slot-mini's cart pipeline, ported and parameterised by scale (docs/ARCHITECTURE.md §6).
//!
//! Pure: no file system, environment, clock, threads or randomness. Bytes in, bytes out.

pub mod bake;
pub mod canvas;
pub mod compose;
pub mod face;
pub mod geom;
pub mod header;
pub mod house_label;
pub mod label;
pub mod layers;
pub mod recolour;
pub mod shell;
pub mod templates;
pub mod text;

use canvas::Sprite;
use compose::Compose;
use face::{CartFace, LabelArt};
use geom::Mould;
use shell::{Shell, ShellChoice, System};
use templates::TemplateSet;

/// The renderer's API version, bumped whenever the WASM surface changes.
pub const API_VERSION: u32 = 1;

/// Everything that decides how one cart looks (`CartSpec` in web/src/render/api.ts).
#[derive(Copy, Clone, Debug)]
pub struct CartSpec<'a> {
    pub system: System,
    /// Exact ROM stem; the text label is made from it.
    pub stem: &'a str,
    /// The first ≤ 0x150 bytes of the ROM.
    pub header: &'a [u8],
    /// The effective choice; `None` is the header default.
    pub shell: Option<ShellChoice>,
    pub label: LabelArt<'a>,
}

impl CartSpec<'_> {
    pub fn mould(&self) -> Mould {
        shell::mould_for(self.system, self.header, self.shell)
    }

    pub fn shell(&self) -> Shell {
        shell::shell_for(self.system, self.header, self.shell)
    }

    /// The cart face at the set's scale, steps 1–4 of ARCHITECTURE §6.2 (slot-mini `cart_face_with`).
    pub fn face(&self, set: &TemplateSet) -> CartFace {
        face::cart_face(set, self.mould(), &self.shell(), self.stem, self.label)
    }

    /// The face with a clear cart's interior and board under it (step 5), straight RGBA. A solid face is
    /// returned as it is.
    pub fn flat(&self, set: &TemplateSet) -> CartFace {
        let face = self.face(set);
        let shell = self.shell();
        if !layers::shows_interior(&shell) {
            return face;
        }
        let flat = layers::flatten(set, self.mould(), &shell, &face);
        CartFace {
            rgba: flat.to_rgba(),
            w: face.w,
            h: face.h,
        }
    }

    /// Step 5 premultiplied, as `compose` takes it (no round trip through straight alpha).
    pub fn flat_sprite(&self, set: &TemplateSet) -> Sprite {
        let face = self.face(set);
        let shell = self.shell();
        if layers::shows_interior(&shell) {
            layers::flatten(set, self.mould(), &shell, &face)
        } else {
            Sprite::from_rgba(face.w, face.h, &face.rgba)
        }
    }
}

/// The grid thumbnail: the flattened face at device scale with slot-mini's own templates (DECISIONS D12).
pub fn thumbnail(spec: &CartSpec) -> CartFace {
    spec.flat(templates::device())
}

/// The S × S output (1000 × 1000 by default), straight RGBA: the k = 3 flattened face fitted, centred and
/// shadowed (steps 6–7).
pub fn render_rgba(spec: &CartSpec, settings: Compose) -> Vec<u8> {
    compose::compose(&spec.flat_sprite(templates::hires()), settings).to_rgba()
}

/// The S × S PNG (`RenderApi.png`, step 8), S = `settings.size` clamped.
pub fn render_png(spec: &CartSpec, settings: Compose) -> Vec<u8> {
    let size = settings.clamped().size;
    compose::encode_png(&render_rgba(spec, settings), size, size)
}
