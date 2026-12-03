//! wasm-bindgen surface for the render Worker.

use wasm_bindgen::prelude::*;

/// The renderer's API version; the Worker checks it against the version it was built for.
#[wasm_bindgen(js_name = apiVersion)]
pub fn api_version() -> u32 {
    cart_render::API_VERSION
}
