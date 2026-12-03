# 03: File formats, slot-mini compatibility spec

Status: research, read-only. Sources are pinned:

- slot-mini at `57fa101` (2026-12-03). Its store code is copied from slot at `e66715d`.
- slot at `07c4a33`.
- cart-studio-web at `2ea681d`.

Every `reference/...:<line>` points into those checkouts.

**What this covers.** It specifies everything cart-art reads from or writes to a slot-mini SD card, apart from the
art service protocol, so that a TypeScript implementation can be byte-compatible with slot-mini:

- ROM recognition
- ROM headers
- stems and keys
- `cart_shell.txt`
- `Labels/`
- CRC32

**How it was checked.** The claims marked *(verified)* were confirmed by running slot-mini's own code on native
Linux (rustc 1.96.1), in a scratch crate outside the repo that depends on
`reference/slot-mini/crates/slot-mini-store` and `slot-mini-ui` by path. The TypeScript reference port in §4.9 was
differential-tested against `slot_mini_store::{ini, cart_shell}` on 20,000 generated cases, with 0 mismatches. The
cases covered CRLF, BOM, U+0085, U+00A0, NFC/NFD, `=`, `#`, `;`, `[`, tabs and duplicates. The only differences
came from inputs where slot-mini itself is non-deterministic (§4.5).

---

## 1. ROM recognition

### 1.1 What slot-mini does

slot-mini never sniffs a ROM to decide its system. The **folder** decides it.

- It walks `Roms/<dir_name>` for each platform in `Platform::ALL = [Gba, Gbc, Gb]`
  (reference/slot-mini/crates/slot-mini-store/src/platform.rs:19, src/scan.rs:81-88). The folder names are `GBA`,
  `GB` and `GBC` (platform.rs:30-37). There is no GBAV system in slot-mini (platform.rs:3).
- The path join is exact-case: `root.join("Roms").join(platform.dir_name())` (scan.rs:82). FAT and exFAT are
  case-insensitive, so this only matters on case-sensitive filesystems.
- A file is a ROM when its **last** extension matches, ASCII case-insensitively (platform.rs:60-68):
  ```rust
  Platform::Gba | Platform::Gbav => &["gba", "bin", "zip", "7z"],
  Platform::Gb | Platform::Gbc => &["gb", "gbc", "dmg", "bin", "zip", "7z"],
  ```
  (platform.rs:48-49). A `.gba` in `Roms/GB` is not a cart, and neither is a `.gb` in `Roms/GBA`
  (tests/scan.rs:124-129).
- The walk covers the platform folder and **one level of subfolders** (scan.rs:112-146). It skips:
  - every entry whose name starts with `.` (scan.rs:126-128, 193-197). This covers macOS `._` AppleDouble files
    (tests/scan.rs:73-81).
  - the subfolders `Imgs`, `Images` and `media` (scan.rs:133, 149).
- Symlinks to files count as files (scan.rs:162-168). The resulting list is sorted (scan.rs:144).
- Names that are not valid UTF-8 are skipped (`file_stem().and_then(|s| s.to_str())`, scan.rs:89). That case does
  not arise in a browser.
- **Archives.** `.zip` and `.7z` files are listed as carts, but nothing unpacks them. The header readers (§2) and
  `rom_crc` (§6) read the archive file's own bytes. So on the device, a zipped ROM's default shell comes from
  whatever bytes sit at 0xAC (GBA) or 0x134-0x14A (GB) of the archive. That is usually the default or DMG shell.

### 1.2 How slot and Cart Studio differ

| | slot-mini | slot | Cart Studio web |
|---|---|---|---|
| ROM root | `Roms/<SYS>/` + 1 subfolder level | `Games/<SYS>/`, flat (reference/slot/crates/slot-store/src/scan.rs:75) | `Games/<SYS>/`, flat |
| Systems | GBA, GBC, GB | GBA, GBAV, GBC, GB (slot platform.rs:16) | GBA, GBAV, GBC, GB (reference/cart-studio-web/web/card.js:7) |
| Extensions | see above | `gba`; `gb`, `gbc` (slot platform.rs:57-58) | `gba`; `gb`, `gbc` (card.js:15) |
| Platform folder case | exact | exact | case-insensitive (card.js:19) |

### 1.3 Rules for cart-art (BRIEF §5.1)

- **Onion SD root** (`Roms/{GBA,GB,GBC}/`): use slot-mini's rules exactly (§1.1). The platform is the folder.
  Treat `zip` and `7z` as "not supported yet", as the brief says.
  - **Recommendation:** also list `dmg` and `bin`. slot-mini shows them as carts, so a user would expect labels
    for them.
- **slot card** (`Games/<SYS>/`): use the folder as the platform. A `GBAV` folder has no slot-mini equivalent, so
  do not export its labels into a slot-mini `Labels/` zip.
- **Plain folder** (no platform folders): nothing in the references covers this. The platform must still be one of
  `GBA`, `GB` or `GBC`, because it chooses the `Labels/<SYS>/` folder (§5.1). That folder must be the one the ROM
  will sit in on the card (`Roms/<SYS>`), whatever the ROM's header says.
  - **Proposal:** `.gba` → GBA, `.gbc` → GBC, `.gb` → GB, and let the user override per cart or per folder.
  - Do **not** infer GB or GBC from the CGB flag. A `.gbc` with flag 0x00 placed in `Roms/GBC` must still get
    `Labels/GBC/`. The flag only chooses its shell (§2.3).
- **Optional sanity check** (not in the ROM-recognition path of slot-mini). slot-mini's GBA launch check
  `header_clean` requires:
  - `head[3] == 0xEA`
  - `head[0xB2] == 0x96`
  - a file of at most 16 MiB
  - at least 0xB3 bytes

  (reference/slot-mini/crates/slot-mini-store/src/gba.rs:36-48)

  slot-mini has no GB equivalent: it validates no logo or checksum anywhere in `gb.rs`. Do not use this check to
  reject files. At most, use it to show a warning.

---

## 2. Headers, `Class`, default shells, synthetic headers

### 2.1 GBA header (reference/slot-mini/crates/slot-mini-store/src/gba.rs)

- Title: 12 bytes at 0xA0 (gba.rs:10-11). Game code: 4 bytes at 0xAC (gba.rs:13-14).
- `header_title_code` reads the 16 bytes 0xA0..0xB0 in one `read_exact` (gba.rs:24-34). A file shorter than 0xB0
  bytes gives `None`, and the title and code stay `""` (scan.rs:28-35; tests/scan.rs:83-90).
- Each field is decoded by `text_from_bytes` (gba.rs:57-61):
  ```rust
  let end = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
  let text = std::str::from_utf8(&buf[..end]).ok()?.trim();
  (!text.is_empty()).then(|| text.to_string())
  ```
  It takes the bytes up to the first NUL, decodes them as **strict** UTF-8 (invalid → `None` → `""`), and applies
  Rust `trim` (§4.3). The code is **not** checked for upper case or ASCII, so `bpee` stays `bpee`. That matches no
  table entry (*verified*: `bpee` → default 35353a).
- When `cart.code` is empty, the shell lookup reads the code again via `header_code`, which also reads at 0xAC
  (shell.rs:110-115; header_index.rs:65-72). The result is the same.

### 2.2 GB/GBC header (reference/slot-mini/crates/slot-mini-store/src/gb.rs)

```rust
const TITLE_OFF: u64 = 0x134;  const TITLE_LEN: usize = 11;
const CGB_OFF: u64 = 0x143;
const CODE_OFF: usize = 0x13f; const DEST_OFF: usize = 0x14a;
pub const HEADER_LEN: usize = 0x150;
```
(gb.rs:10-17)

`Header::parse(bytes)` (gb.rs:28-46) returns `None` unless `bytes.len() >= 0x150`. Otherwise:

- `title`: the 11 bytes at 0x134, cut at the first NUL, decoded with `String::from_utf8_lossy`, then `trim`.
  - Only 11 bytes are read, so the 16-byte titles of old carts are cut: `POKEMON YELLOW` reads as `POKEMON YEL`
    (tests/gb.rs:122-128).
  - The `title()` used for display is separate. It uses strict UTF-8 and returns `None` when the title is empty
    (gb.rs:70-76).
- `code`: the 4 bytes at 0x13F, kept only if **every** byte is `A-Z` or `0-9`. Otherwise it is `""`
  (gb.rs:32-42). For example, `LOW\0` at the tail of a long title is not a code (tests/gb.rs:122-128).
- `cgb`: the byte at 0x143.
- `japan`: `byte[0x14A] == 0` (gb.rs:44).

`Class` (gb.rs:84-101):

```rust
pub enum Class { Original, DualMode, ColourOnly }
fn class_of(flag: Option<u8>) -> Class {
    match flag {
        Some(0xc0) => Class::ColourOnly,
        Some(0x80) => Class::DualMode,
        _ => Class::Original,
    }
}
```

- Only exactly 0xC0 and 0x80 count. 0x42 and 0x40 are `Original` (tests/gb.rs:83-96).
- A file shorter than 0x144 bytes has no flag (`cgb_flag` is `None`), so it is `Original`.
- A file of 0x144 to 0x14F bytes has no `Header`, but its class still comes from the flag at 0x143 (gb.rs:78-82,
  91-93; shell.rs:136-138).

### 2.3 Default shell and shape (reference/slot-mini/crates/slot-mini-ui/src/shell.rs, cart.rs)

When the cart has a `ShellChoice`, its colour and finish are used (`clear` maps to `Translucent`, shell.rs:117-125).
Otherwise the default is chosen as follows.

**GBA** (shell.rs:127-129, 211-229). Look up the code in this order:

1. `EXACT` with the first 4 chars of the code.
2. `EXACT` with the first 3 chars.
3. `FAMILY` with the first byte.
4. `DEFAULT_SHELL`.

| key | colour | finish | | key | colour | finish |
|---|---|---|---|---|---|---|
| AXV | c2332e | Translucent | | U3I, U32, U33 | d9dbd8 | Translucent |
| AXP | 2f5cc0 | Translucent | | V49 | a9513b | Solid |
| BPE | 399c3c | Translucent | | KYGE, KYGP | 2f8f4e | Solid |
| BPR | d85224 | Solid | | RZW | 5f6264 | Translucent |
| BPG | 63b044 | Solid | | RZWJ | eceee8 | Solid |
| family `M` | c6c6c9 | Solid | | default | 35353a | Solid |

Sources: shell.rs:24-52.

- `RZWJ` wins over `RZW` because the 4-char key is tried first.
- `KYGJ` matches nothing, so it gets the default (*verified*).

**GB/GBC** (shell.rs:135-156). With a `Header`, the order is:

1. `GB_CODES`, using the 4-char then the 3-char form of `h.code`.
2. `GB_OVERSEAS_TITLES`, only when `!h.japan`, matching the exact `h.title`.
3. `flag_shell(h.class())`.

Without a `Header`, it is `flag_shell(class(rom))`.

- `GB_CODES` (shell.rs:60-73):

  | code | colour | finish |
  |---|---|---|
  | AAU | b38b3a | Solid |
  | AAUJ | 333031 | Solid |
  | AAX | a9aaa7 | Solid |
  | AAXJ | 333031 | Solid |
  | BYT, BXT | 86b9bf | Glitter |
  | KTN, KKK | ec94b4 | Translucent |
  | KCE | 1f9fb6 | Translucent |
  | VCA | f0a95e | Translucent |
  | VPHJ | e2b413 | Solid |
  | BMG | 333031 | Solid |

- `GB_OVERSEAS_TITLES` (shell.rs:75-79): `POKEMON RED` c0282c, `POKEMON BLU` 2b3a88, `POKEMON YEL` e9a826. All are
  Solid.
- `flag_shell` (shell.rs:54-58, 150-156):

  | Class | colour | finish |
  |---|---|---|
  | Original (DMG) | 9a978f | Solid |
  | DualMode | 333031 | Solid |
  | ColourOnly | 7c7a8a | Translucent |

**GB shape** (`gb_shell_of`, reference/slot-mini/crates/slot-mini-ui/src/cart.rs:115-127):

- An explicit `notched` or `rounded` outline wins.
- Otherwise `ColourOnly` → Rounded and `Original`/`DualMode` → Notched.
- The GB/GBC **folder** does not affect the final shape. `folder_gb_shell` (cart.rs:78-88), which treats GBC as
  Rounded, is only a placeholder used before the header is read. A flag-0x00 ROM in `Roms/GBC` renders Notched in
  DMG grey (*verified*).

**Label well sizes** (`label_size`, cart.rs:288-291; constants cart.rs:25-52):

| Shape | x, y | size | aspect |
|---|---|---|---|
| GBA | 48, 50 | 264×136 | 1.941 |
| GB Notched | 44, 95 | 223×199 | 1.1206 |
| GB Rounded | 45, 110 | 223×199 | 1.1206 |

The cart sizes are GBA 360×212 and GB 312×337 (*verified*).

### 2.4 Synthetic-header recipe (for fixtures)

No checksum, logo or entry point is checked anywhere on the scan or shell path. So a fixture only needs these
bytes, with everything else zero:

- **GBA:** `len = 0xB0`. Put the code ASCII at 0xAC..0xB0 and the title (optional) at 0xA0..0xAC. A file shorter
  than 0xB0 bytes has no code.
- **GB/GBC:** `len = 0x150`. Set:
  - the title at 0x134 (≤ 11 bytes)
  - the code at 0x13F (4 bytes, `[A-Z0-9]`)
  - the flag at 0x143
  - the destination at 0x14A (0 means Japan)

  To test the flag-only path, use `len` 0x144..0x14F. For "no flag", use `len < 0x144`.

This mirrors `header_rom` in reference/slot-mini/crates/slot-mini-store/tests/gb.rs:98-106. Expected results
(*verified* through `slot_mini_ui::shell_for` and `gb_shell_of`):

| Fixture | Default shell | Shape |
|---|---|---|
| GBA `BPEE` | 399c3c Translucent | n/a |
| GBA `AXVE` | c2332e Translucent | n/a |
| GBA `KYGE` | 2f8f4e Solid | n/a |
| GBA `KYGJ` | 35353a Solid | n/a |
| GBA `RZWJ` | eceee8 Solid | n/a |
| GBA `RZWE` | 5f6264 Translucent | n/a |
| GBA `MSKE` | c6c6c9 Solid | n/a |
| GBA `ZZZZ`, `""`, `bpee`, 16-byte file | 35353a Solid | n/a |
| GBA `U3IP` | d9dbd8 Translucent | n/a |
| GB `TETRIS`, flag 00, dest 01 | 9a978f Solid | Notched |
| GB `ZELDA`, flag 80 | 333031 Solid | Notched |
| GB flag C0 | 7c7a8a Translucent | Rounded |
| GB `POKEMON RED`, dest 01 | c0282c Solid | Notched |
| GB `POKEMON RED`, dest 00 | 9a978f Solid | Notched |
| GB `PM_CRYSTAL`, code `BYTE`, C0 | 86b9bf Glitter | Rounded |
| GB code `AAUJ`, 80, dest 00 | 333031 Solid | Notched |
| GB code `AAUE`, 80 | b38b3a Solid | Notched |
| GB file 0x144 bytes, flag C0 (no header) | 7c7a8a Translucent | Rounded |
| GB file 0x143 bytes | 9a978f Solid | Notched |
| GB `POKEMON YELLOW` (reads `POKEMON YEL`), 80, dest 01 | e9a826 Solid | Notched |
| GB code `VPHJ`, 80 | e2b413 Solid | Notched |
| GB code `VPHE`, 80 | 333031 Solid (flag) | Notched |

---

## 3. Stem and key

- **Stem**: the file name without its **last** extension. slot-mini uses Rust `Path::file_stem` (scan.rs:89), and
  reference/slot-mini/docs/SYNC.md:53 says the same. For names that pass §1.1 (not hidden, with a listed
  extension), this equals `name.slice(0, name.lastIndexOf('.'))`, as in Cart Studio (card.js:29). Examples
  (*verified*):

  | File name | Stem | Extension |
  |---|---|---|
  | `a.b.gba` | `a.b` | `gba` |
  | `a..gba` | `a.` | `gba` |
  | `Game.GBA` | `Game` | `GBA` (accepted) |
  | `foo.` | `foo` | `""` (rejected) |
  | `.gba` | `.gba` | none (hidden anyway) |

  Keep the stem's exact code points. **Never trim or normalise the stem itself.**
- **Shell key** = `key(stem) = stem.nfc().collect()` (cart_shell.rs:79-81), using `unicode-normalization` 0.1.26
  (reference/slot-mini/Cargo.lock:2208-2209). In TypeScript this is `stem.normalize('NFC')`. Any Unicode-version
  skew between the two is negligible for file names.
  - Shells are keyed by the stem **only, not by platform**: `shells.get(&key(stem))` (scan.rs:100), and
    reference/slot-mini/docs/SYNC.md:362 says shell lines are keyed by stem alone. `Tetris.gb` and `Tetris.gba`
    share one `cart_shell.txt` line.
  - Labels are per platform.
- **Label lookup** is different. `labels.get(&format!("{stem}.png").to_lowercase())` looks in a map from
  `name.to_lowercase()` to the real name, built from `Labels/<SYS>/` with dotfiles skipped (scan.rs:92-94, 151-160).
  - The match is Unicode-lowercase and case-insensitive, and it is **not NFC-normalised**.
  - An NFD `Pokémon.png` will not pair with an NFC `Pokémon.gba` on the device.
  - The extension must be `.png` in any case (`pokemon emerald.PNG` pairs, tests/scan.rs:43-53).
  - JS `toLowerCase()` and Rust `to_lowercase()` both apply Unicode full default lowercase mapping, including final
    sigma.
- **Stems that cannot have a shell line.** `ini::set` refuses any key that does not read back as itself (§4.6). A
  cart whose stem has leading or trailing whitespace (`Game .gba`), starts with `#`, `;` or `[`, or contains `=`
  **can have a label but never a shell line**. On read, such a line would parse under a different key, which never
  equals `key(stem)`. Cart Studio exposes this as `shell_key_ok` (reference/cart-studio-web/src/choice.rs:83-85),
  and cart-art should disable shell editing for these stems.
- **Cart identity in cart-art** (BRIEF §5.1, "key by NFC stem"): use `platform + "/" + NFC(stem)` for labels, as
  Cart Studio does (card.js:66-69), and `NFC(stem)` alone for shells. When writing a label file name, use the ROM's
  own spelling (see §5.3).

---

## 4. `cart_shell.txt`

### 4.1 Files and precedence

- System layer: `App/slot-mini/data/cart_shell.txt` (cart_shell.rs:12). Read only. Nothing in slot-mini writes it.
  The only reader besides scan is `write_choice`'s `auto` decision (cart_shell.rs:130). slot uses
  `Config/cart_shell.txt` instead (reference/slot/crates/slot-store/src/cart_shell.rs:5).
- User layer: `Labels/cart_shell.txt` (cart_shell.rs:13). The device's cart studio writes it via `write_choice`
  (reference/slot-mini/crates/slot-mini/src/app.rs:1275).
- Scan reads both with `read_to_string(..).unwrap_or_default()` and layers them (scan.rs:75-79).

### 4.2 Encoding

- UTF-8. When scanning, a file that is not valid UTF-8 (or is missing) is **the empty string**: every line in it is
  lost, not only the bad one (scan.rs:75).
- When writing, `write_choice` treats a missing file as `""`, but **any other read error, including invalid UTF-8,
  aborts the write** and leaves the file untouched (cart_shell.rs:124-128; tests/cart_shell.rs:229-237).
- **A BOM is not stripped.** It becomes part of the first key (`"\u{feff}A"`), because U+FEFF is not Rust
  whitespace (*verified*). So a BOM-prefixed first line never matches its cart.
  - `set_line` on such a file appends a second line rather than replacing it: `"\u{feff}A = 1\n"` with `A=2` gives
    `"\u{feff}A = 1\nA = 2\n"` (*verified*).
- **TypeScript implications:**
  - Decode with `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })`. `File.text()` and the default
    `TextDecoder` strip the BOM and replace invalid bytes with U+FFFD, which is not what slot-mini does.
  - If decoding throws: on import, treat the layer as `""`; on export, refuse to write shells (Cart Studio does the
    same with `shellReadFailed`, reference/cart-studio-web/web/studio.js:1236-1238).
  - Encode output with `TextEncoder` (UTF-8, no BOM).

### 4.3 Lines and whitespace (exact Rust semantics)

**Lines** (`str::lines`):

- Split on `\n`. A trailing `\r` is removed **only from lines terminated by `\n`**.
- A final unterminated line keeps its trailing `\r` (*verified* on rustc 1.96.1: `set("…\nC D = …\r", "B", None)`
  keeps the `\r`).
- A lone `\r` in mid-line is ordinary content: `"A = 1\rB = 2\n"` parses as one entry `A` → `"1\rB = 2"`
  (*verified*).
- `""` has no lines, and a trailing `\n` does not add an empty line.

**Whitespace** for `trim` and `split_whitespace` is Unicode `White_Space`: U+0009-000D, U+0020, U+0085, U+00A0,
U+1680, U+2000-200A, U+2028, U+2029, U+202F, U+205F and U+3000. JavaScript's `trim()` and `\s` differ in two places
(*verified* in Node 22):

- JS treats **U+FEFF** as whitespace, and Rust does not.
- JS does **not** treat **U+0085** as whitespace, and Rust does.

Use the explicit set in §4.9.

### 4.4 Entries (`ini.rs`)

reference/slot-mini/crates/slot-mini-store/src/ini.rs:15-34, verbatim:

```rust
pub fn parse(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for line in text.lines() {
        let Some((key, value)) = entry(line) else { continue; };
        out.insert(key.to_string(), value.to_string());
    }
    out
}

fn entry(line: &str) -> Option<(&str, &str)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') || line.starts_with(';') || line.starts_with('[') {
        return None;
    }
    let (key, value) = line.split_once('=')?;
    let key = key.trim();
    (!key.is_empty()).then_some((key, value.trim()))
}
```

Consequences, all tested or *verified*:

- Comments are only whole lines whose first non-whitespace character is `#` or `;`. There are no inline comments:
  `X = rounded 112233 solid # c` has the value `rounded 112233 solid # c`, which does not parse.
- `[section]` lines are skipped, and sections have no meaning (`[S]\nX = …` still yields X).
- The split is at the **first** `=`. A key cannot contain `=`, and a value can (`a = b = c` → `("a", "b = c")`).
- Spaces around `=` are optional (`X=rounded 112233 solid` works). Tabs work too.
- `"Trailing ="` gives the value `""`. `"= orphaned"` and lines with no `=` are skipped (tests/ini.rs:28-44).
- Within one layer, if the **same raw key** appears twice, the later line wins (tests/ini.rs:46-53).

### 4.5 Values: `ShellChoice`

reference/slot-mini/crates/slot-mini-store/src/cart_shell.rs:37-76:

```rust
let mut words = value.split_whitespace();
let outline = match words.next()? { "auto" => Outline::Auto, "notched" => Outline::Notched, "rounded" => Outline::Rounded, _ => return None };
let hex = words.next()?;
if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
...
let finish = match words.next()? { "solid" => ShellFinish::Solid, "clear" => ShellFinish::Clear, "glitter" => ShellFinish::Glitter, _ => return None };
words.next().is_none().then_some(ShellChoice { outline, colour, finish })
```
```rust
format!("{outline} {r:02x}{g:02x}{b:02x} {finish}")   // to_value
```

The grammar, with WS as in §4.3:

```
value   = WS* outline WS+ hex6 WS+ finish WS*
outline = "auto" | "notched" | "rounded"          ; exact, lower case
hex6    = 6 * [0-9A-Fa-f]                         ; ASCII only, no '#'
finish  = "solid" | "clear" | "glitter"           ; exact, lower case
```

- Any run of Unicode whitespace separates words, including tabs, NBSP and U+3000.
- Hex is case-insensitive on read. `to_value` always writes single spaces and lower-case hex
  (`rounded 86B9BF glitter` → `rounded 86b9bf glitter`, tests/cart_shell.rs:24-29).
- For GBA, `outline` is parsed but ignored, because GBA has one shape. Write `auto` for GBA carts, as the device
  does.
- The ten values tested as no choice (tests/cart_shell.rs:33-47) are covered in §7.2. Also *verified* as no choice:
  `rounded #ffffff solid`, `AUTO`, `Auto`, full-width hex digits, and anything with a trailing `# comment`.

`choices` and `layered` (cart_shell.rs:83-100), verbatim:

```rust
pub fn choices(text: &str) -> HashMap<String, ShellChoice> {
    crate::ini::parse(text).into_iter()
        .filter_map(|(stem, value)| Some((key(&stem), ShellChoice::parse(&value)?)))
        .collect()
}

pub fn layered(system: &str, labels: &str) -> HashMap<String, ShellChoice> {
    let mut out = choices(system);
    for (stem, value) in crate::ini::parse(labels) {
        if value.trim() == "auto" {
            out.remove(&key(&stem));
        } else if let Some(choice) = ShellChoice::parse(&value) {
            out.insert(key(&stem), choice);
        }
    }
    out
}
```

So, in the **labels** layer:

| Line | Effect |
|---|---|
| A parseable value | Replaces the system entry for `key(stem)`. |
| Exactly `auto` (case-sensitive, after trim) | Deletes the system entry, so the cart goes back to its default. |
| Anything else, including `Auto`, `nonsense` or `""` | **Ignored**: the system entry survives. |

In the **system** layer, unparseable lines are dropped, and a bare `auto` means nothing.

*Verified* examples:

- `layered("A = rounded 111111 solid\nB = notched 222222 clear\n", "A = auto\nB = nonsense\nC = Auto\n")` →
  `{B: notched 222222 clear}`.
- An `auto aabbcc clear` value is a full choice: auto outline, explicit colour. It is not a reset.

**Non-determinism.** If one layer holds two lines whose raw keys differ but have the same NFC form (an NFD and an NFC
`Pokémon`), the `HashMap` iteration order picks the winner. Repeated runs of the same binary give different answers:

- `choices("Pokémon = rounded 111111 solid\nPokémon = rounded 222222 solid\n")` returned both values
  across 40 runs.
- The labels layer `"Pokémon(NFC) = auto\nPokémon(NFD) = notched 333333 clear\n"` returned both `{}` and
  `{Pokémon: notched…}` (*verified*).

cart-art must pick one rule. **Recommendation:** within a layer, the last line in file order wins. Never write such
files: `set_line` already collapses them (§4.7).

### 4.6 `ini::set`, the line editor

reference/slot-mini/crates/slot-mini-store/src/ini.rs:40-67, verbatim:

```rust
pub fn set(text: &str, key: &str, value: Option<&str>) -> std::io::Result<String> {
    let probe = format!("{key} = {}", value.unwrap_or("x"));
    if probe.lines().count() != 1 || entry(&probe) != Some((key, value.unwrap_or("x"))) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput,
            format!("cannot hold the entry {probe:?}")));
    }
    let entry_line = value.map(|v| format!("{key} = {v}"));
    let mut out = String::with_capacity(text.len() + probe.len() + 1);
    let mut replaced = false;
    for line in text.lines() {
        let is_this_key = entry(line).is_some_and(|(k, _)| k == key);
        if !is_this_key {
            out.push_str(line);
            out.push('\n');
        } else if let (false, Some(new)) = (replaced, &entry_line) {
            out.push_str(new);
            out.push('\n');
            replaced = true;
        }
    }
    if let (false, Some(new)) = (replaced, &entry_line) {
        out.push_str(new);
        out.push('\n');
    }
    Ok(out)
}
```

- **The probe refuses** any key or value that would not read back as itself:
  - keys with leading or trailing whitespace, keys containing `=`, empty keys, keys starting with `#`, `;` or `[`
  - values with a newline, or with leading or trailing whitespace (`" v"`)

  (tests/ini.rs:112-125, 271-281; *verified*). `Some("")` is accepted and writes `A = \n`.
- The **first** matching line is replaced in place. Later duplicates of that raw key are dropped. A key that is not
  found is appended at the end.
- `None` removes every line with that raw key.
- Matching uses the parsed key, so `Emeralds = x`, `# Emerald = x`, `[Emerald]` and `= Emerald` are not `Emerald`
  (tests/ini.rs:152-175).
- Every other line is kept **byte for byte**, except that each line is re-terminated with `\n`. The output
  therefore:
  - always uses LF
  - always ends in `\n` (unless empty)
  - strips a `\r` from lines that ended in `\r\n`

  Examples: `"# keep\r\nA = 1\r\nB = 2"` with `A=rounded 112233 solid` gives
  `"# keep\nA = rounded 112233 solid\nB = 2\n"`. `set("", "X", None)` gives `""` (*verified*).
- The output separator is always `" = "`.

### 4.7 `set_line` and `write_choice`

reference/slot-mini/crates/slot-mini-store/src/cart_shell.rs:105-116, verbatim:

```rust
pub fn set_line(text: &str, stem: &str, value: Option<&str>) -> std::io::Result<String> {
    let mut text = text.to_string();
    let want = key(stem);
    let others: Vec<String> = crate::ini::parse(&text)
        .into_keys()
        .filter(|k| key(k) == want && *k != want)
        .collect();
    for raw in others {
        text = crate::ini::set(&text, &raw, None)?;
    }
    crate::ini::set(&text, &want, value)
}
```

- `set_line` first removes every line whose raw key is a *different spelling* with the same NFC form. It then sets
  the line under the **NFC** spelling.
  - The removal order follows HashMap order, but the result does not depend on it.
  - An NFD line is replaced, not doubled (tests/cart_shell.rs:287-300). Example: NFD and NFC `Pokémon` lines with
    `auto` give `"Pokémon(NFC) = auto\n"` (*verified*).
  - Cart Studio's `merge_cart_shells` differs: it writes the stem's **own** spelling
    (reference/cart-studio-web/src/choice.rs:65-81). slot-mini reads both the same way, but the bytes differ. Follow
    slot-mini.
- `write_choice(root, stem, choice)` (cart_shell.rs:118-142) chooses the value:
  - `Some(c)` → `c.to_value()`.
  - `None` (reset) → `"auto"` **if** `choices(system)` contains `key(stem)`. Otherwise it **removes** the line
    (tests/cart_shell.rs:259-285).
  - It then writes atomically. The device calls it only when the shell changed (app.rs:1275).

### 4.8 Export algorithm for cart-art (BRIEF §5.5)

```
text   := decoded Labels/cart_shell.txt from the import ("" if absent); abort shells if undecodable (§4.2)
system := choices(decoded App/slot-mini/data/cart_shell.txt, or "" if absent/undecodable)
for each cart whose shell the user changed, in a fixed order (e.g. platform then stem):
    if !keyOk(cart.stem): skip and report it (§3)
    value := cart.choice ? toValue(cart.choice)
           : system.has(NFC(cart.stem)) ? "auto" : null
    text  := setLine(text, cart.stem, value)
write Labels/cart_shell.txt = UTF-8(text)       // also when unchanged, if any shell was touched
```

- Never write `App/slot-mini/`.
- Two carts with the same NFC stem on different platforms share a line. The last edit wins, so cart-art should warn
  or edit both together.
- The PC app's `merge_shells` only adds keys that are missing (reference/slot-mini/crates/slot-mini-pc/src/import.rs:228-253).
  It is not the model for edits.

### 4.9 TypeScript reference port (differentially tested, 20,000 cases, 0 mismatches)

```ts
const WS = new Set([0x09,0x0a,0x0b,0x0c,0x0d,0x20,0x85,0xa0,0x1680,0x2000,0x2001,0x2002,0x2003,0x2004,
  0x2005,0x2006,0x2007,0x2008,0x2009,0x200a,0x2028,0x2029,0x202f,0x205f,0x3000].map((c) => String.fromCodePoint(c)));
export function rustTrim(s: string): string {
  const cps = [...s]; let a = 0, b = cps.length;
  while (a < b && WS.has(cps[a])) a++;
  while (b > a && WS.has(cps[b - 1])) b--;
  return cps.slice(a, b).join('');
}
export function rustLines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n');
  const last = parts.pop()!;                                   // '' when text ends with '\n'
  const out = parts.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (last !== '') out.push(last);                             // unterminated: keeps a trailing '\r'
  return out;
}
function entry(line: string): [string, string] | null {
  line = rustTrim(line);
  if (line === '' || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) return null;
  const at = line.indexOf('='); if (at < 0) return null;
  const key = rustTrim(line.slice(0, at));
  return key === '' ? null : [key, rustTrim(line.slice(at + 1))];
}
export function iniParse(text: string): Map<string, string> {   // later raw-key duplicate wins
  const m = new Map<string, string>();
  for (const l of rustLines(text)) { const e = entry(l); if (e) m.set(e[0], e[1]); }
  return m;
}
export function iniSet(text: string, key: string, value: string | null): string {
  const v = value ?? 'x', probe = `${key} = ${v}`, e = entry(probe);
  if (rustLines(probe).length !== 1 || !e || e[0] !== key || e[1] !== v) throw new RangeError(`cannot hold the entry ${probe}`);
  const line = value === null ? null : `${key} = ${value}`;
  let out = '', replaced = false;
  for (const l of rustLines(text)) {
    const en = entry(l);
    if (!(en && en[0] === key)) out += l + '\n';
    else if (!replaced && line !== null) { out += line + '\n'; replaced = true; }
  }
  if (!replaced && line !== null) out += line + '\n';
  return out;
}
export const shellKey = (stem: string) => stem.normalize('NFC');
export const keyOk = (stem: string) => { try { iniSet('', stem, null); return true; } catch { return false; } };
type Choice = { outline: 'auto' | 'notched' | 'rounded'; colour: string /* 6 lower hex */; finish: 'solid' | 'clear' | 'glitter' };
export function parseChoice(value: string): Choice | null {
  const words: string[] = []; let cur = '';
  for (const ch of value) { if (WS.has(ch)) { if (cur) words.push(cur); cur = ''; } else cur += ch; }
  if (cur) words.push(cur);
  if (words.length !== 3) return null;
  const [o, hex, f] = words;
  if (!['auto', 'notched', 'rounded'].includes(o) || !['solid', 'clear', 'glitter'].includes(f) || !/^[0-9A-Fa-f]{6}$/.test(hex)) return null;
  return { outline: o as Choice['outline'], colour: hex.toLowerCase(), finish: f as Choice['finish'] };
}
export const toValue = (c: Choice) => `${c.outline} ${c.colour} ${c.finish}`;
export function choices(text: string): Map<string, Choice> {
  const m = new Map<string, Choice>();
  for (const [k, v] of iniParse(text)) { const c = parseChoice(v); if (c) m.set(shellKey(k), c); }
  return m;
}
export function layered(system: string, labels: string): Map<string, Choice> {
  const out = choices(system);
  for (const [stem, value] of iniParse(labels)) {
    if (rustTrim(value) === 'auto') out.delete(shellKey(stem));
    else { const c = parseChoice(value); if (c) out.set(shellKey(stem), c); }
  }
  return out;
}
export function setLine(text: string, stem: string, value: string | null): string {
  const want = shellKey(stem);
  for (const raw of [...iniParse(text).keys()].filter((k) => shellKey(k) === want && k !== want)) text = iniSet(text, raw, null);
  return iniSet(text, want, value);
}
```

Notes on the port:

- Rust's `HashMap` "later wins" on equal raw keys is reproduced by `Map.set`.
- Equal NFC forms within one layer are resolved by file order. slot-mini leaves this undefined (§4.5).

---

## 5. `Labels/`

### 5.1 Layout

```
Labels/GBA/<stem>.png
Labels/GB/<stem>.png
Labels/GBC/<stem>.png
Labels/cart_shell.txt
```

- Sources: scan.rs:86-94; device writer reference/slot-mini/crates/slot-mini/src/art/make.rs:99-103;
  reference/slot-mini/README.md:225-236.
- The `<SYS>` folder is the folder the ROM sits in under `Roms/`, not its header class.
- The file name is matched case-insensitively and without NFC (§3).
- slot also has `Labels/GBAV/` (reference/slot/site/docs/guide/storage.md:12). slot-mini ignores it.
- Dotfiles in `Labels/<SYS>/` are ignored (scan.rs:157).
- If several files differ only by case (possible on a case-sensitive filesystem only), which one is paired is
  undefined (HashMap collect, scan.rs:155-159).

### 5.2 Content the device accepts

- **PNG only.** The path is looked up as `.png`, and the bytes are decoded by
  `slot_mini_ui::decode_png_bytes` (reference/slot-mini/crates/slot-mini-ui/src/art.rs:64-104) with `png` 0.17.16
  (reference/slot-mini/Cargo.lock:1441-1442). A JPEG or WebP renamed to `.png` fails, and the cart falls back to a
  text label. The device's own fetcher converts WebP and JPEG to PNG before writing (make.rs).
- `normalize_to_color8` expands palette, low bit depth and tRNS, and strips 16-bit to 8. So any standard colour
  type, bit depth or interlace works. The `Indexed => return None` arm (art.rs:101) is unreachable after expansion.
  - Only the first frame of an APNG is used (art.rs:78).
  - The decode limit is 64 MiB (`Limits { bytes: 64 << 20 }`, art.rs:74). Stay under about 16 Mpx RGBA.
- **EXIF orientation is applied** if an `eXIf` chunk appears before the first IDAT (art.rs:71, 106-115). **Do not
  emit `eXIf`.** Bake the orientation into the pixels.
- **Crop.** The label is scaled to *cover* the well (§2.3 sizes), centre-cropped, and box-averaged
  (`cover_rgba`, art.rs:18-61). There is no crop metadata, so the crop must be baked in (BRIEF §5.5). Export at the
  well's aspect ratio so that the device's own crop is a no-op:
  - GBA 264:136 (1.941)
  - GB/GBC 223:199 (1.1206)

  Reference sizes:

  | Source | GBA | GB/GBC |
  |---|---|---|
  | Device-made labels (reference/slot-mini/crates/slot-mini-ui/src/house_label.rs:18-22) | 1280×661 | 1024×901 |
  | slot's docs (reference/slot/site/docs/guide/customizing.md:11-13) | 1280×661 | 1024×914 |

  1024×901 is a known mismatch: the test asserting it is `#[ignore]`d, with the note "GB_H (901) predates the
  223x199 label well" (house_label.rs:652-661). 1024×914 is the right GB aspect.
- **Alpha.** On first paint the label is alpha-blended over the shell (`paste_label`,
  reference/slot-mini/crates/slot-mini-ui/src/cart.rs:689-706). But the device's label cache stores **RGB only**
  (reference/slot-mini/crates/slot-mini/src/label_cache.rs:111-116) and reloads alpha as 255 (label_cache.rs:291-297).
  So a transparent label looks different after a restart. **Export opaque PNGs**, as the device's own labels are
  (house_label `Label::full` premultiplies onto black).
- The optional `tEXt` chunk `slot-label` (`logo rrggbb` / `text rrggbb`, house_label.rs:16, 272-297, 309, 463) is
  only read inside house_label. Omit it.

### 5.3 Writing the export zip

- Entry names are `Labels/<SYS>/<stem>.png`, using the ROM file's **own spelling** of the stem (not NFC), exactly
  as the device writes it (make.rs:99-103) and as Cart Studio zips it
  (reference/cart-studio-web/web/studio.js:1219). The device pairing is not NFC-aware (§3). If the user's ROM
  folder and the card disagree on NFC or NFD, the label will not pair. Warn on non-ASCII stems.
- The device never overwrites an existing label (`write_new`, make.rs:127-138). An extracted zip *does* overwrite,
  which is the user's intent.
- Cart Studio's zip writer (reference/cart-studio-web/src/zip.rs:4-13) is a safe model:
  - store-only
  - general-purpose flag bit 11 (UTF-8 names) set, which non-ASCII stems need
  - version 20
  - fixed DOS date 1980-01-01, for reproducibility
  - no Zip64
- **Carry-over.** Cart Studio also copies **every existing `Labels/` file** it read into the zip, unless it rewrote
  that file (studio.js:1252-1265). So its zip can replace the folder. BRIEF §5.5 asks only for touched carts plus
  `cart_shell.txt`. Such a zip must be **merged** into `Labels/`, not used to replace it. Either tell users so or
  adopt Cart Studio's carry-over.
- `Labels/cart_shell.txt` in the zip is the §4.8 output. Include it whenever any shell changed or any label
  carry-over includes it.

---

## 6. CRC32

- **Algorithm:** `crc32fast::Hasher` over the **entire file**, streamed in 64 KiB reads
  (reference/slot-mini/crates/slot-mini/src/art/jobs.rs:164-175; crc32fast 1.5.4, reference/slot-mini/Cargo.lock:310-311).
  This is the IEEE CRC-32 (zlib/PNG): reflected polynomial 0xEDB88320, init 0xFFFFFFFF, final XOR 0xFFFFFFFF, with
  the check value `crc("123456789") = cbf43926` (*verified*).
- No header is stripped and no padding is removed. For `.zip` and `.7z` files, the CRC is of the **archive file**,
  not the ROM inside.
- The art index keys are 8 hex characters, parsed with `u32::from_str_radix(key, 16)`, so either case is accepted
  (reference/slot-mini/crates/slot-mini/src/art/index.rs:57-61).
- **Recommendation:** format as 8 lower-case digits, zero-padded.
- Streaming in TypeScript: a table-driven or slice-by-8 implementation over `ReadableStream` chunks gives the same
  value whatever the chunk boundaries are.
- Cart Studio's `Crc32` streams the same way (reference/cart-studio-web/src/rom.rs).

---

## 7. Test vectors for Vitest

Strings use JS escapes. Each vector is either from slot-mini's tests (cited) or *verified* against slot-mini at
`57fa101`. Vectors that need files (scan) should be expressed over an in-memory file list.

### 7.1 `iniParse`

| text | result (sorted entries) |
|---|---|
| `"  Spaced Out   =   stretch  \n"` | `[["Spaced Out","stretch"]]` (tests/ini.rs:28-44) |
| `"Trailing =\n"` | `[["Trailing",""]]` (same) |
| `"= orphaned\n[section]\n# c = d\n; e = f\nno equals\n"` | `[]` (same) |
| `"Emerald = one\nEmerald = two\n"` | `[["Emerald","two"]]` (tests/ini.rs:46-53) |
| `"a = b = c\n"` | `[["a","b = c"]]` |
| `"A = 1\rB = 2\n"` | `[["A","1\rB = 2"]]` |
| `"﻿A = rounded 112233 solid\nB = notched aabbcc clear\n"` | `[["B","notched aabbcc clear"],["﻿A","rounded 112233 solid"]]` |
| `"\u0085A = 1\u0085\n"` | `[["A","1"]]` |
| `"A = 1﻿\n"` | `[["A","1﻿"]]` |
| `" A =  1 \n"` | `[["A","1"]]` |
| `"[S]\nX = rounded 112233 solid\n"` | `[["X","rounded 112233 solid"]]` |
| `"X = rounded 112233 solid # comment\n"` | `[["X","rounded 112233 solid # comment"]]` |

### 7.2 `parseChoice` / `toValue`

**Round-trips:** every combination of outline (`auto`, `notched`, `rounded`), finish (`solid`, `clear`, `glitter`)
and colour (`000000`, `ffffff`, `86b9bf`) (tests/cart_shell.rs:11-23).

**Normalised forms:**

| Input | `toValue` |
|---|---|
| `"rounded 86B9BF glitter"` | `"rounded 86b9bf glitter"` (tests/cart_shell.rs:24-29) |
| `"rounded\t112233\tsolid"` | `"rounded 112233 solid"` |
| `" rounded 112233 solid "` | `"rounded 112233 solid"` |
| `"rounded 112233 solid "` | `"rounded 112233 solid"` |
| `"rounded  112233   solid"` | `"rounded 112233 solid"` |

**`null` (not a choice):**

- From tests/cart_shell.rs:33-47:
  - `""`
  - `"auto"`
  - `"auto 86b9bf"`
  - `"auto 86b9bf solid extra"`
  - `"square 86b9bf solid"`
  - `"auto 86b9b solid"`
  - `"auto 86b9bg solid"`
  - `"auto 86b9bf matte"`
  - `"Auto 86b9bf solid"`
- Also *verified*:
  - `"rounded #ffffff solid"`
  - `"AUTO"`
  - `"rounded ＡＡＡＡＡＡ solid"` (full-width digits)
  - `"rounded 112233 solid # comment"`

### 7.3 `choices` / `layered`

| Call | Result |
|---|---|
| `choices("# c\nA = rounded 112233 solid\nB = nonsense\nC = auto aabbcc clear\n")` | size 2; A outline `rounded`; C finish `clear` (tests/cart_shell.rs:50-56) |
| `choices("A = rounded 112233 solid\r\nB = notched AABBCC clear\r\n")` | `{A: "rounded 112233 solid", B: "notched aabbcc clear"}` |
| `choices(x)` for `x` ∈ {`"a = b = c\n"`, `"X = AUTO\n"`, `"X = auto\n"`, `"X =   Auto  \n"`, `"X = rounded #ffffff solid\n"`} | `{}` |
| `choices("X\t=\trounded\t112233\tsolid\n")` and `choices("X=rounded 112233 solid\n")` | `{X: "rounded 112233 solid"}` |

`layered` with the system layer `"Both = rounded 111111 solid\nSystemOnly = notched 222222 clear\nBackToAuto = rounded 333333 glitter\n"`
and the labels layer `"Both = auto 444444 clear\nLabelsOnly = auto 555555 solid\nBackToAuto = auto\n"` gives
(tests/cart_shell.rs:92-143):

| Key | Result |
|---|---|
| Both | `auto 444444 clear` |
| SystemOnly | `notched 222222 clear` |
| LabelsOnly | `auto 555555 solid` |
| BackToAuto | absent |
| Neither | absent |

Other `layered` calls:

| Call | Result |
|---|---|
| `layered("", "Pak = auto c2332e clear\n")` | `{Pak: "auto c2332e clear"}` (tests/cart_shell.rs:145-166) |
| `layered("A = rounded 111111 solid\nB = notched 222222 clear\n", "A = auto\nB = nonsense\nC = Auto\n")` | `{B: "notched 222222 clear"}` |
| `layered("", "Pokémon = auto e2b413 clear\n")` | the key `"Pokémon"` maps to `auto e2b413 clear`, and the reverse also holds (tests/cart_shell.rs:168-205) |

### 7.4 `iniSet`

With `T = "# keep me\n\nA = 1\nB = 2\nA = 3\nnot an entry\n"` (tests/ini.rs:253-269):

| Call | Result |
|---|---|
| `iniSet(T,"A","9")` | `"# keep me\n\nA = 9\nB = 2\nnot an entry\n"` |
| `iniSet(T,"C","4")` | `"# keep me\n\nA = 1\nB = 2\nA = 3\nnot an entry\nC = 4\n"` |
| `iniSet(T,"A",null)` | `"# keep me\n\nB = 2\nnot an entry\n"` |

Further vectors (*verified*):

| Call | Result |
|---|---|
| `iniSet("A = 1\r","A","2")` | `"A = 2\n"` |
| `iniSet("A = 1\rB = 2\n","B","3")` | `"A = 1\rB = 2\nB = 3\n"` |
| `iniSet("X = 1\n\n\n","A","2")` | `"X = 1\n\n\nA = 2\n"` |
| `iniSet("X = 1","A","")` | `"X = 1\nA = \n"` |
| `iniSet("X = 1","A﻿","v")` | `"X = 1\nA﻿ = v\n"` |
| `iniSet("", "A", null)` | `""` |

**Throws**, from tests/ini.rs:112-125 and 271-281, plus *verified* cases:

| key | value |
|---|---|
| `" Tetris"` | `"x"` |
| `"Tetris "` | `"x"` |
| `"Cheats = On"` | `"x"` |
| `"#1 Racer"` | `"x"` |
| `";Notes"` | `"x"` |
| `"[Section]"` | `"x"` |
| `""` | `"x"` |
| `"[Hack] Game"` | `"x"` |
| `"a=b"` | `"x"` |
| `" A"` | `null` |
| `"A"` | `"x\ny"` |
| `"A"` | `" v"` |

**Accepted keys** (`keyOk` is true, tests/ini.rs:177-200):

- `Emerald`
- `Pokemon - Emerald Version (USA, Europe)`
- `Mario & Luigi`
- `Rhythm Tengoku (J) [!]`
- `F-Zero: Maximum Velocity`
- `Yoshi's Island`
- `50%`
- `Dr. Mario`

### 7.5 `setLine`

| Call | Result |
|---|---|
| `setLine("# keep\r\nA = 1\r\nB = 2", "A", "rounded 112233 solid")` | `"# keep\nA = rounded 112233 solid\nB = 2\n"` |
| `setLine("Pokémon = rounded 111111 solid\nPokémon = notched 222222 clear\n", "Pokémon", "auto")` | `"Pokémon = auto\n"` |
| `setLine("", "New", "auto")` | `"New = auto\n"` |
| `setLine("", "New", null)` | `""` |
| `setLine("A = 1", "B", "2")` | `"A = 1\nB = 2\n"` |
| `setLine("﻿A = 1\n", "A", "2")` | `"﻿A = 1\nA = 2\n"` |
| `setLine("X = 1", "Game﻿", "auto")` | `"X = 1\nGame﻿ = auto\n"` |

`setLine` throws for these stems: `"Game "`, `"#Game"`, `"a=b"` and `"[Hack] Game"`.

The reset rule from §4.8 (tests/cart_shell.rs:259-285):

- The system file has `Kirby = auto 112233 solid` and the reset value is `null` → write `"auto"`. The layered result
  then lacks `Kirby`.
- There is no system entry → remove the line.

### 7.6 Headers, class and default shell

Use the §2.4 table directly: build each ROM with the recipe, then assert the code, title, class, default shell and
shape. Also include:

- `Header.parse` of a 0x14F-byte buffer → null.
- `Header.parse(header_rom("POKEMON_GLD","AAUE",0x80,0x01))` → `{title:"POKEMON_GLD", code:"AAUE", class:DualMode, japan:false}`.
- `header_rom("POKEMON RED","",0,0)` → `japan:true`, `code:""` (tests/gb.rs:107-120).
- GBA `text_from_bytes`:

  | Input | Result |
  |---|---|
  | `"POKEMON EMER"` | `"POKEMON EMER"` |
  | `"ADVANCEWARS\0"` | `"ADVANCEWARS"` |
  | `"KIRBY      \0"` | `"KIRBY"` |
  | 12 zero bytes | null |
  | 12 × `0xFF` | null, because UTF-8 is strict (gba.rs:57-61, 67-78; tests/scan.rs:92-101) |

### 7.7 Stems and label pairing

**Stems:**

| File name | Stem |
|---|---|
| `"a.b.gba"` | `"a.b"` |
| `"a..gba"` | `"a."` |
| `"Pokemon (USA).zip"` | `"Pokemon (USA)"` |
| `"Game.GBA"` | `"Game"` (accepted for GBA) |

**Rejected names:** `"foo."`, `".gba"`, `"._Metroid Fusion.gba"` and `"notes.txt"`.

**Label pairing:**

- ROM `Pokemon Emerald.gba` pairs with `Labels/GBA/pokemon emerald.PNG` (tests/scan.rs:43-53).
- ROM `Tetris.gb` plus `Labels/GB/Tetris.png` gives a GB label. `Tetris.gba` gets no label (tests/scan.rs:146-164).
- ROM `Pokémon.gba` with `Labels/GBA/Pokémon.png` → **no pair** on the device (scan.rs:92-94).

### 7.8 CRC32

| Input | CRC32 |
|---|---|
| empty | `00000000` |
| `"123456789"` | `cbf43926` |
| 0x150 zero bytes | `2d28a891` |
| bytes 0..255 repeated 1024 times (256 KiB) | `c790bff6` |
| 0x10000 × `0xFF` then `0x00` | `43b82864` |

The last vector crosses a 64 KiB chunk boundary. Test it with several chunk sizes.

---

## 8. Calling slot-mini's parser from a native Rust test

This was checked by building it: a scratch crate with a path dependency on
`reference/slot-mini/crates/slot-mini-store`, and one on `slot-mini-ui`, builds and runs offline on native Linux.

- **Native only.** `slot-mini-store` does **not** compile for `wasm32-unknown-unknown`. `saves.rs` uses `libc::time`
  and `libc::tm` (reference/slot-mini/crates/slot-mini-store/src/saves.rs:27-48), which gives 3 errors (*verified*).
  It must never be a normal dependency of `cart-render` or `cart-render-wasm`, only a `[dev-dependencies]` entry or a
  dependency of a test-only crate.
- **Wiring.** Our root `Cargo.toml` excludes `reference` from the workspace. A path dependency into it still works.
  The dependency inherits `version.workspace`, `edition.workspace`, `rust-version` (1.96) and `[lints]` from
  **slot-mini's** workspace root, `reference/slot-mini/Cargo.toml`.
  - Its dependencies are `unicode-normalization = "0.1"` and `libc` (slot-mini-store/Cargo.toml).
  - Our `Cargo.lock` gains `unicode-normalization`, `tinyvec`, `tinyvec_macros` and `libc`.
  - Our toolchain (1.97, rust-toolchain.toml) satisfies its `rust-version`.
  - CI must check out submodules.

  ```toml
  # crates/format-oracle/Cargo.toml   (publish = false; test-only)
  [dev-dependencies]
  slot-mini-store = { path = "../../reference/slot-mini/crates/slot-mini-store" }
  slot-mini-ui    = { path = "../../reference/slot-mini/crates/slot-mini-ui" }   # only for default-shell parity
  serde_json = "1"
  tempfile = "3"
  ```
- **Public API you can call.** The crate name is `slot_mini_store`.

  | Module or item | Functions | Source |
  |---|---|---|
  | `cart_shell` | `choices`, `layered`, `set_line`, `key`, `write_choice` | src/lib.rs:14 |
  | `ini` | `parse`, `set` | src/lib.rs:20 |
  | `gb` | `Header::parse`, `Header::class`, `header`, `title`, `cgb_flag`, `class`, `Class` | src/lib.rs:17 |
  | root | `header_title_code`, `header_code`, `ShellChoice`, `Outline`, `ShellFinish`, `CART_SHELL_FILE`, `LABELS_SHELL_FILE` | src/lib.rs:41, 44 |
  | root | `scan`, `rom_files`, `listing`, `Platform`, `Cart` | src/lib.rs:45-48 |
  | `slot_mini_ui` | `shell_for(&Cart)`, `gb_shell_of`, `label_size`, `LABEL_*`, `GB_LABEL_*` | slot-mini-ui/src/lib.rs:57-82 |

  - `gb::class_of` is private. Use `Header::class()`, or `gb::class(path)` with a temp file.
  - Path-based readers need real files, so write them with `tempfile`.
  - `scan(root)` exercises the whole pairing (stems, label case-folding and shells) on a temp directory.
- **Suggested shape.** Keep one fixture file of cases, for example `web/src/formats/__fixtures__/slot-vectors.json`,
  holding inputs and expected outputs, read by both sides:
  - A Rust test in `crates/format-oracle/tests/parity.rs` deserialises the inputs, calls the slot-mini function, and
    asserts that the stored expectation equals slot-mini's answer. A `UPDATE_VECTORS=1` mode could rewrite the
    expectations.
  - Vitest runs the TypeScript port over the same file.

  This way a submodule bump that changes slot-mini fails CI in Rust, and a TypeScript regression fails it in Vitest.
  - Compare `HashMap` results as sorted pairs.
  - Leave inputs with two NFC-equal raw keys in one layer **out** of the exact-match vectors, because slot-mini is
    non-deterministic there (§4.5). Test them in TypeScript only, against cart-art's chosen rule.
  - A generated differential fuzz, as used for this report, is cheap to keep as an `#[ignore]` test.
- **Constraints from repo rules.** `.claude/rules/renderer.md` forbids I/O in `cart-render` and asks to depend on
  slot-mini through the submodule path where a function is pure and compiles for wasm. The store crate fails the
  wasm half of that test, so `cart_shell` and `ini` logic for the browser must be a port. Use the TypeScript port in
  §4.9, or a Rust port with the attribution header, citing
  `crates/slot-mini-store/src/{ini.rs,cart_shell.rs}` at `57fa101`. The native oracle test then guards it.
