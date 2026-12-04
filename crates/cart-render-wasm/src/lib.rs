//! wasm-bindgen surface for the render Worker: one function per `RenderEngine` method (web/src/render/api.ts).
//!
//! Bytes cross as `Uint8Array`s; structured arguments and results cross as JSON strings in the shapes of
//! web/src/types.ts and web/src/render/api.ts. Errors are thrown as JS `Error`s. The logic lives in plain functions
//! returning `Result<_, String>` so that it is tested natively; the exported wrappers only convert errors.

use cart_render::bake::{self, Crop};
use cart_render::compose::Compose;
use cart_render::face::LabelArt;
use cart_render::geom::Mould;
use cart_render::house_label::{self, Band, Look};
use cart_render::shell::{self, Outline, ShellChoice, ShellFinish, System};
use cart_render::CartSpec;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

/// The renderer's API version; the Worker checks it against the version it was built for.
#[wasm_bindgen(js_name = apiVersion)]
pub fn api_version() -> u32 {
    cart_render::API_VERSION
}

/// Straight RGBA pixels (`Rgba` in api.ts). `takeData` moves the pixels out; call it once, then `free()`.
#[wasm_bindgen]
pub struct Pixels {
    width: u32,
    height: u32,
    data: Vec<u8>,
}

#[wasm_bindgen]
impl Pixels {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }

    #[wasm_bindgen(js_name = takeData)]
    pub fn take_data(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.data)
    }
}

fn js(e: String) -> JsError {
    JsError::new(&e)
}

// ---------------------------------------------------------------------------------------------------------------
// The exported functions.

/// `RenderEngine.thumbnail`. `spec` is the CartSpec JSON without its bytes (`label` is `"art"`, `"text"` or
/// `"none"`); `header` is `CartSpec.header` and `art` the label bytes (empty unless `label` is `"art"`).
#[wasm_bindgen]
pub fn thumbnail(spec: &str, header: &[u8], art: &[u8]) -> Result<Pixels, JsError> {
    thumbnail_of(spec, header, art).map_err(js)
}

/// `RenderEngine.png`: the `sizePx` × `sizePx` PNG (1000 when absent). `settings` is the `Settings` JSON (`artHost` is ignored).
#[wasm_bindgen]
pub fn png(spec: &str, header: &[u8], art: &[u8], settings: &str) -> Result<Vec<u8>, JsError> {
    png_of(spec, header, art, settings).map_err(js)
}

/// `RenderEngine.bakeLabel`. `system` is `"GBA"`, `"GB"` or `"GBC"`; `crop` is the `Crop` JSON.
#[wasm_bindgen(js_name = bakeLabel)]
pub fn bake_label(source: &[u8], system: &str, crop: &str) -> Result<Vec<u8>, JsError> {
    bake_of(source, system, crop).map_err(js)
}

/// `RenderEngine.labelFromArt`. `art` is the `ArtKind` JSON.
#[wasm_bindgen(js_name = labelFromArt)]
pub fn label_from_art(image: &[u8], system: &str, art: &str) -> Result<Vec<u8>, JsError> {
    label_from_art_of(image, system, art).map_err(js)
}

/// `RenderEngine.probeLabel`, as `LabelProbe` JSON.
#[wasm_bindgen(js_name = probeLabel)]
pub fn probe_label(png: &[u8]) -> String {
    probe_json(png)
}

/// `RenderEngine.headerFacts`, as `HeaderFacts` JSON.
#[wasm_bindgen(js_name = headerFacts)]
pub fn header_facts(system: &str, header: &[u8]) -> Result<String, JsError> {
    header_facts_json(system, header).map_err(js)
}

/// `RenderEngine.decodePreview`.
#[wasm_bindgen(js_name = decodePreview)]
pub fn decode_preview(source: &[u8], max_side: u32) -> Result<Pixels, JsError> {
    let (data, width, height) = bake::decode_preview(source, max_side).map_err(js)?;
    Ok(Pixels {
        width,
        height,
        data,
    })
}

// ---------------------------------------------------------------------------------------------------------------
// JSON shapes (web/src/types.ts, web/src/render/api.ts).

#[derive(Deserialize)]
struct SpecJson {
    system: String,
    stem: String,
    #[serde(default)]
    shell: Option<ShellJson>,
    label: String,
}

#[derive(Deserialize)]
struct ShellJson {
    outline: String,
    colour: String,
    finish: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsJson {
    size_px: Option<f64>,
    fill_percent: Option<f64>,
    padding_px: Option<f64>,
    shadow: Option<bool>,
    shadow_strength: Option<f64>,
    background: Option<String>,
}

#[derive(Deserialize)]
struct CropJson {
    zoom: Option<f64>,
    cx: Option<f64>,
    cy: Option<f64>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum ArtJson {
    Real,
    Logo {
        stem: String,
        #[serde(default)]
        look: Option<LookJson>,
    },
}

#[derive(Deserialize)]
struct LookJson {
    ground: String,
    #[serde(default)]
    band: Option<BandJson>,
}

#[derive(Deserialize)]
struct BandJson {
    colour: String,
    edge: String,
    size: f64,
}

fn parse<'a, T: Deserialize<'a>>(what: &str, json: &'a str) -> Result<T, String> {
    serde_json::from_str(json).map_err(|e| format!("bad {what} JSON: {e}"))
}

fn system_of(s: &str) -> Result<System, String> {
    match s {
        "GBA" => Ok(System::Gba),
        "GB" => Ok(System::Gb),
        "GBC" => Ok(System::Gbc),
        _ => Err(format!("unknown system {s:?}")),
    }
}

/// Six hex digits, as slot-mini's index (art/index.rs `rgb`) and `cart_shell.txt` write colours.
fn rgb(s: &str) -> Option<[u8; 3]> {
    if s.len() != 6 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let at = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok();
    Some([at(0)?, at(2)?, at(4)?])
}

fn hex(c: [u8; 3]) -> String {
    format!("{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}

fn choice_of(j: &ShellJson) -> Result<ShellChoice, String> {
    let outline = match j.outline.as_str() {
        "auto" => Outline::Auto,
        "notched" => Outline::Notched,
        "rounded" => Outline::Rounded,
        o => return Err(format!("unknown outline {o:?}")),
    };
    let finish = match j.finish.as_str() {
        "solid" => ShellFinish::Solid,
        "clear" => ShellFinish::Clear,
        "glitter" => ShellFinish::Glitter,
        f => return Err(format!("unknown finish {f:?}")),
    };
    let colour = rgb(&j.colour).ok_or_else(|| format!("bad shell colour {:?}", j.colour))?;
    Ok(ShellChoice {
        outline,
        colour,
        finish,
    })
}

fn spec_of<'a>(
    json: &'a SpecJson,
    header: &'a [u8],
    art: &'a [u8],
) -> Result<CartSpec<'a>, String> {
    let label = match json.label.as_str() {
        "art" => LabelArt::Png(art),
        "text" => LabelArt::Text,
        "none" => LabelArt::None,
        l => return Err(format!("unknown label {l:?}")),
    };
    Ok(CartSpec {
        system: system_of(&json.system)?,
        stem: &json.stem,
        header,
        shell: json.shell.as_ref().map(choice_of).transpose()?,
        label,
    })
}

/// A JS number setting as an integer in `lo..=hi`; missing or NaN is the default.
fn whole(v: Option<f64>, default: u32, hi: u32) -> u32 {
    match v {
        Some(v) if !v.is_nan() => v.round().clamp(0.0, f64::from(hi)) as u32,
        _ => default,
    }
}

/// `background`: missing or `""` is transparent, otherwise `#rrggbb` (the `#` optional, any case).
fn background_of(v: Option<&str>) -> Result<Option<[u8; 3]>, String> {
    match v.map(|v| v.strip_prefix('#').unwrap_or(v)) {
        None | Some("") => Ok(None),
        Some(c) => rgb(c)
            .map(Some)
            .ok_or_else(|| format!("settings: background {c:?} is not a #rrggbb colour")),
    }
}

fn settings_of(json: &str) -> Result<Compose, String> {
    let s: SettingsJson = parse("settings", json)?;
    let d = Compose::default();
    Ok(Compose {
        size: whole(s.size_px, d.size, u32::MAX).max(1),
        fill_percent: s.fill_percent.unwrap_or(d.fill_percent),
        padding_px: whole(s.padding_px, d.padding_px, 200),
        shadow: s.shadow.unwrap_or(d.shadow),
        shadow_strength: whole(s.shadow_strength, d.shadow_strength, 100),
        background: background_of(s.background.as_deref())?,
    }
    .clamped())
}

/// An `ArtLook` as slot-mini's index reads one (art/index.rs `look`): a bad ground, or a band that is there but
/// bad, drops the whole look.
fn look_of(j: &LookJson) -> Option<Look> {
    let ground = rgb(&j.ground)?;
    let band = match &j.band {
        None => None,
        Some(b) => {
            let size = b.size as f32;
            if !(size > 0.0 && size < 0.5) {
                return None;
            }
            Some(Band::parse(&b.edge, size, &rgb(&b.colour)?)?)
        }
    };
    Some(Look { ground, band })
}

// ---------------------------------------------------------------------------------------------------------------
// The operations.

fn thumbnail_of(spec: &str, header: &[u8], art: &[u8]) -> Result<Pixels, String> {
    let json: SpecJson = parse("spec", spec)?;
    let face = cart_render::thumbnail(&spec_of(&json, header, art)?);
    Ok(Pixels {
        width: face.w,
        height: face.h,
        data: face.rgba,
    })
}

fn png_of(spec: &str, header: &[u8], art: &[u8], settings: &str) -> Result<Vec<u8>, String> {
    let json: SpecJson = parse("spec", spec)?;
    let spec = spec_of(&json, header, art)?;
    Ok(cart_render::render_png(&spec, settings_of(settings)?))
}

fn bake_of(source: &[u8], system: &str, crop: &str) -> Result<Vec<u8>, String> {
    let c: CropJson = parse("crop", crop)?;
    let d = Crop::default();
    let crop = Crop {
        zoom: c.zoom.unwrap_or(d.zoom),
        cx: c.cx.unwrap_or(d.cx),
        cy: c.cy.unwrap_or(d.cy),
    };
    bake::bake_label(source, system_of(system)?, crop)
}

fn label_from_art_of(image: &[u8], system: &str, art: &str) -> Result<Vec<u8>, String> {
    let system = system_of(system)?;
    let made = match parse("art", art)? {
        ArtJson::Real => house_label::real_label(image, system),
        ArtJson::Logo { stem, look } => {
            let look = look.as_ref().and_then(look_of);
            house_label::logo_label(image, look.as_ref(), &stem, system)
        }
    };
    made.ok_or_else(|| "the art is not an image slot-mini can make a label from".to_string())
}

fn probe_json(png: &[u8]) -> String {
    let p = bake::probe_label(png);
    let mut v = serde_json::json!({ "ok": p.ok, "width": p.width, "height": p.height });
    if let Some(reason) = p.reason {
        v["reason"] = reason.into();
    }
    v.to_string()
}

fn header_facts_json(system: &str, header: &[u8]) -> Result<String, String> {
    let system = system_of(system)?;
    let c = shell::default_choice(system, header);
    let outline = match c.outline {
        Outline::Auto => "auto",
        Outline::Notched => "notched",
        Outline::Rounded => "rounded",
    };
    let finish = match c.finish {
        ShellFinish::Solid => "solid",
        ShellFinish::Clear => "clear",
        ShellFinish::Glitter => "glitter",
    };
    let auto_shape = match shell::mould_for(system, header, None) {
        Mould::Gba => "gba",
        Mould::Notched => "notched",
        Mould::Rounded => "rounded",
    };
    Ok(serde_json::json!({
        "defaultShell": { "outline": outline, "colour": hex(c.colour), "finish": finish },
        "autoShape": auto_shape,
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gb_header(cgb: u8) -> Vec<u8> {
        let mut h = vec![0u8; 0x150];
        h[0x134..0x139].copy_from_slice(b"TESTS");
        h[0x143] = cgb;
        let sum = h[0x134..0x14d]
            .iter()
            .fold(0u8, |x, b| x.wrapping_sub(*b).wrapping_sub(1));
        h[0x14d] = sum;
        h
    }

    #[test]
    fn settings_are_read_and_clamped() {
        let s = settings_of(
            r#"{"fillPercent":120,"paddingPx":-3.6,"shadow":false,"shadowStrength":70.5,"artHost":"x"}"#,
        )
        .unwrap();
        assert_eq!(
            s,
            Compose {
                size: 1000,
                fill_percent: 100.0,
                padding_px: 0,
                shadow: false,
                shadow_strength: 71,
                background: None,
            }
        );
        assert_eq!(settings_of("{}").unwrap(), Compose::default());
        assert_eq!(settings_of(r#"{"sizePx":512}"#).unwrap().size, 512);
        assert_eq!(settings_of(r#"{"sizePx":4096}"#).unwrap().size, 1000);
        assert_eq!(settings_of(r#"{"sizePx":-5}"#).unwrap().size, 64);
        assert_eq!(settings_of(r#"{"paddingPx":999}"#).unwrap().padding_px, 200);
        assert!(settings_of("[").is_err());
        let bg = |j: &str| settings_of(j).map(|s| s.background);
        assert_eq!(bg(r#"{"background":""}"#), Ok(None));
        assert_eq!(
            bg(r##"{"background":"#1a2B3c"}"##),
            Ok(Some([0x1a, 0x2b, 0x3c]))
        );
        assert_eq!(bg(r#"{"background":"ffffff"}"#), Ok(Some([255, 255, 255])));
        for bad in [
            r##""#fff""##,
            r#""red""#,
            r##""#12345g""##,
            r##""#1234567""##,
        ] {
            assert!(bg(&format!(r#"{{"background":{bad}}}"#)).is_err(), "{bad}");
        }
    }

    #[test]
    fn specs_are_read() {
        let json: SpecJson = parse(
            "spec",
            r#"{"system":"GBC","stem":"A (USA)","shell":{"outline":"rounded","colour":"A0b0c0","finish":"clear"},"label":"text"}"#,
        )
        .unwrap();
        let spec = spec_of(&json, &[], &[]).unwrap();
        assert_eq!(spec.system, System::Gbc);
        assert_eq!(
            spec.shell,
            Some(ShellChoice {
                outline: Outline::Rounded,
                colour: [0xa0, 0xb0, 0xc0],
                finish: ShellFinish::Clear
            })
        );
        assert!(matches!(spec.label, LabelArt::Text));
        for bad in [
            r#"{"system":"NES","stem":"","label":"text"}"#,
            r#"{"system":"GB","stem":"","label":"words"}"#,
            r##"{"system":"GB","stem":"","label":"none","shell":{"outline":"auto","colour":"#fff000","finish":"solid"}}"##,
            r#"{"system":"GB","stem":"","label":"none","shell":{"outline":"auto","colour":"fff000","finish":"matte"}}"#,
        ] {
            let json: SpecJson = parse("spec", bad).unwrap();
            assert!(spec_of(&json, &[], &[]).is_err(), "{bad}");
        }
    }

    #[test]
    fn thumbnails_and_pngs_have_their_sizes() {
        let header = gb_header(0xc0);
        let t = thumbnail_of(
            r#"{"system":"GBC","stem":"Synthetic","label":"text"}"#,
            &header,
            &[],
        )
        .unwrap();
        assert_eq!((t.width, t.height, t.data.len()), (312, 337, 312 * 337 * 4));
        let png = png_of(
            r#"{"system":"GBA","stem":"Synthetic","label":"none"}"#,
            &[],
            &[],
            r#"{"fillPercent":90,"paddingPx":0,"shadow":true,"shadowStrength":40}"#,
        )
        .unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(&png[16..24], &[0, 0, 3, 0xe8, 0, 0, 3, 0xe8]);
        let small = png_of(
            r#"{"system":"GBA","stem":"Synthetic","label":"none"}"#,
            &[],
            &[],
            r#"{"sizePx":256,"fillPercent":90,"paddingPx":0,"shadow":true,"shadowStrength":40}"#,
        )
        .unwrap();
        assert_eq!(&small[16..24], &[0, 0, 1, 0, 0, 0, 1, 0]);
    }

    #[test]
    fn header_facts_name_the_default() {
        let v: serde_json::Value =
            serde_json::from_str(&header_facts_json("GBC", &gb_header(0xc0)).unwrap()).unwrap();
        assert_eq!(v["autoShape"], "rounded");
        assert_eq!(v["defaultShell"]["outline"], "rounded");
        assert_eq!(v["defaultShell"]["finish"], "clear");
        let v: serde_json::Value =
            serde_json::from_str(&header_facts_json("GB", &gb_header(0)).unwrap()).unwrap();
        assert_eq!(v["autoShape"], "notched");
        assert_eq!(v["defaultShell"]["outline"], "notched");
        let v: serde_json::Value =
            serde_json::from_str(&header_facts_json("GBA", &[]).unwrap()).unwrap();
        assert_eq!(v["autoShape"], "gba");
        assert_eq!(v["defaultShell"]["outline"], "auto");
        assert_eq!(v["defaultShell"]["colour"].as_str().unwrap().len(), 6);
        assert!(header_facts_json("SNES", &[]).is_err());
    }

    #[test]
    fn looks_are_read_as_the_index_reads_them() {
        let look = |j: &str| look_of(&serde_json::from_str::<LookJson>(j).unwrap());
        assert_eq!(
            look(r#"{"ground":"102030"}"#),
            Some(Look {
                ground: [0x10, 0x20, 0x30],
                band: None
            })
        );
        let banded =
            look(r#"{"ground":"102030","band":{"colour":"ffeedd","edge":"left","size":0.2}}"#)
                .unwrap();
        assert_eq!(banded.band.unwrap().edge, house_label::Edge::Left);
        assert_eq!(look(r#"{"ground":"10203"}"#), None);
        assert_eq!(
            look(r#"{"ground":"102030","band":{"colour":"ffeedd","edge":"left","size":0.5}}"#),
            None
        );
        assert_eq!(
            look(r#"{"ground":"102030","band":{"colour":"ffeedd","edge":"middle","size":0.2}}"#),
            None
        );
        assert!(label_from_art_of(b"junk", "GBA", r#"{"kind":"real"}"#).is_err());
        assert!(label_from_art_of(b"junk", "GBA", r#"{"kind":"sticker"}"#).is_err());
    }

    #[test]
    fn probes_are_json() {
        let v: serde_json::Value = serde_json::from_str(&probe_json(b"nope")).unwrap();
        assert_eq!(v["ok"], false);
        assert!(v["reason"].is_string());
    }
}
