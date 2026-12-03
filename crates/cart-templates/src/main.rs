//! `cart-templates [--out DIR] [--scale K]`: write the template set at scale K (default 3) as
//! `<name>@<K>x.png` for inspection. Defaults to `target/templates` in this checkout.

use std::path::PathBuf;

fn main() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut out = root.join("target/templates");
    let mut k = cart_templates::HIRES_K;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--out" => out = PathBuf::from(args.next().expect("--out DIR")),
            "--scale" => k = args.next().and_then(|s| s.parse().ok()).expect("--scale K"),
            other => {
                eprintln!(
                    "usage: cart-templates [--out DIR] [--scale K]  (unknown argument {other})"
                );
                std::process::exit(2);
            }
        }
    }
    let src = cart_templates::Sources::in_repo(&root);
    let set = cart_templates::template_set(&src, k).unwrap_or_else(|e| {
        eprintln!("cart-templates: {e}");
        std::process::exit(1);
    });
    std::fs::create_dir_all(&out).expect("create the output directory");
    for t in set.into_iter().flatten() {
        let path = out.join(format!("{}@{k}x.png", t.name));
        let png = cart_templates::encode_png(&t.rgba, t.w, t.h);
        std::fs::write(&path, &png).expect("write a template");
        println!("{} {}x{} {} bytes", path.display(), t.w, t.h, png.len());
    }
}
