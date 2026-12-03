//! Writes the k = 3 template set into `OUT_DIR/templates/<name>@3x.png` with crates/cart-templates
//! (DECISIONS D5). Nothing generated is committed. Build scripts run natively, also for the wasm target.

use std::path::PathBuf;

fn main() {
    let manifest =
        PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let src = cart_templates::Sources::in_repo(&manifest.join("../.."));
    println!("cargo:rerun-if-changed=build.rs");
    for input in src.inputs() {
        println!("cargo:rerun-if-changed={}", input.display());
    }

    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR")).join("templates");
    std::fs::create_dir_all(&out).expect("create OUT_DIR/templates");
    let k = cart_templates::HIRES_K;
    let set = cart_templates::template_set(&src, k).unwrap_or_else(|e| {
        panic!("cart templates: {e} (is the reference/ submodule checked out? git submodule update --init)")
    });
    for ((name, ..), template) in cart_templates::TEMPLATES.iter().zip(set) {
        // An alias is written empty; `TemplateSet::rgba` falls back to the asset it duplicates.
        let png = template
            .map(|t| cart_templates::encode_png(&t.rgba, t.w, t.h))
            .unwrap_or_default();
        std::fs::write(out.join(format!("{name}@{k}x.png")), png).expect("write a template");
    }
}
