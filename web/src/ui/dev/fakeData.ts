// Synthetic library for the fakes (track C builds against these until Phase 3 wires the real services).
// Every header here is generated; no ROM data, no label art we have no right to (.claude/rules/testing.md).

import type { RomInfo, System } from '../../types';

interface Seed {
  system: System;
  stem: string;
  title: string;
  code: string;
  /** GB/GBC 0x143 */
  cgb?: number;
  ext?: string;
}

const SEEDS: Seed[] = [
  // GBA
  { system: 'GBA', stem: 'Pokemon - Emerald Version (USA, Europe)', title: 'POKEMON EMER', code: 'BPEE' },
  {
    system: 'GBA',
    stem: 'Pokemon - Ruby Version (USA, Europe) (Rev 2)',
    title: 'POKEMON RUBY',
    code: 'AXVE',
  },
  { system: 'GBA', stem: 'Pokémon - Version Saphir (France)', title: 'POKEMON SAPP', code: 'AXPF' },
  { system: 'GBA', stem: 'Advance Wars (USA) (Rev 1)', title: 'ADVANCEWARS', code: 'AWRE' },
  { system: 'GBA', stem: 'Mario & Luigi - Superstar Saga (USA)', title: 'MARIO&LUIGIU', code: 'A88E' },
  { system: 'GBA', stem: 'Golden Sun [T-En]', title: 'Golden_Sun_A', code: 'AGSE' },
  { system: 'GBA', stem: 'F-Zero.Maximum.Velocity.v1.1', title: 'F-ZERO ADVAN', code: 'AFZE' },
  { system: 'GBA', stem: 'Metroid - Zero Mission (USA)', title: 'ZEROMISSIONE', code: 'BMXE' },
  { system: 'GBA', stem: 'Boktai - The Sun Is in Your Hand (USA)', title: 'BOKTAI', code: 'U3IE' },
  { system: 'GBA', stem: 'Drill Dozer (USA)', title: 'DRILL DOZER', code: 'V49E' },
  { system: 'GBA', stem: 'Game Boy Advance Video - Animated Shorts (USA)', title: 'GBA VIDEO', code: 'MSKE' },
  { system: 'GBA', stem: 'ポケットモンスター エメラルド', title: 'POKEMON EMER', code: 'BPEJ' },
  { system: 'GBA', stem: 'Homebrew Demo.v2.final', title: 'DEMO', code: 'ZZZE' },
  { system: 'GBA', stem: '#Unlicensed Test Cart', title: 'TEST', code: 'ZZZE' },
  {
    system: 'GBA',
    stem: 'Zelda - The Minish Cap (Europe) (En,Fr,De,Es,It)',
    title: 'GBAZELDA MC',
    code: 'BZMP',
  },
  { system: 'GBA', stem: 'Kirby & The Amazing Mirror (USA)', title: 'KIRBY AM', code: 'B8KE' },
  // NFD spelling (e + combining acute): its key is the NFC form.
  { system: 'GBA', stem: 'Pokémon Pinball - Ruby & Sapphire (USA)', title: 'POKE PINBALL', code: 'BPPE' },
  { system: 'GBA', stem: 'Yoshi Topsy-Turvy (USA)', title: 'YOSHI', code: 'KYGE' },
  // GB
  { system: 'GB', stem: 'Tetris (World) (Rev A)', title: 'TETRIS', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'Pokemon - Red Version (USA, Europe)', title: 'POKEMON RED', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'Pokemon - Blue Version (USA, Europe)', title: 'POKEMON BLUE', code: '', cgb: 0x00 },
  { system: 'GB', stem: "Kirby's Dream Land (USA, Europe)", title: 'KIRBY DREAM LAND', code: '', cgb: 0x00 },
  {
    system: 'GB',
    stem: 'Super Mario Land 2 - 6 Golden Coins (UE) (V1.2) [!]',
    title: 'MARIOLAND2',
    code: '',
    cgb: 0x00,
  },
  { system: 'GB', stem: "Link's Awakening [b1]", title: 'ZELDA', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'Dr. Mario (World)', title: 'DR.MARIO', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'Mole Mania (USA, Europe) (SGB Enhanced)', title: 'MOLE MANIA', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'ドンキーコング', title: 'DONKEY KONG', code: '', cgb: 0x00 },
  { system: 'GB', stem: 'a = b test', title: 'TEST', code: '', cgb: 0x00 },
  {
    system: 'GB',
    stem: 'Pokemon - Yellow Version (USA, Europe) (CGB+SGB Enhanced)',
    title: 'POKEMON YELLOW',
    code: '',
    cgb: 0x80,
  },
  // GBC
  {
    system: 'GBC',
    stem: 'Pokemon - Crystal Version (USA, Europe) (Rev 1)',
    title: 'PM_CRYSTAL',
    code: 'BYTE',
    cgb: 0xc0,
  },
  {
    system: 'GBC',
    stem: 'Pokemon - Gold Version (USA, Europe)',
    title: 'POKEMON_GLD',
    code: 'AAUE',
    cgb: 0x80,
  },
  {
    system: 'GBC',
    stem: 'Pokemon - Silver Version (USA, Europe)',
    title: 'POKEMON_SLV',
    code: 'AAXE',
    cgb: 0x80,
  },
  { system: 'GBC', stem: 'Tetris (World) (Rev A)', title: 'TETRIS DX', code: '', cgb: 0x80 },
  { system: 'GBC', stem: 'Wario Land 3 (World) (En,Ja)', title: 'WARIOLAND3', code: 'AW8A', cgb: 0xc0 },
  { system: 'GBC', stem: 'Shantae (USA)', title: 'SHANTAE', code: 'BHSE', cgb: 0xc0 },
  { system: 'GBC', stem: "Kirby Tilt 'n' Tumble (USA)", title: 'KIRBY TNT', code: 'KTNE', cgb: 0xc0 },
  {
    system: 'GBC',
    stem: 'Pokemon Pinball (USA) (Rumble Version)',
    title: 'POKEPINBALL',
    code: 'VPHE',
    cgb: 0x80,
  },
  { system: 'GBC', stem: 'Zelda - Oracle of Seasons.v1', title: 'ZELDA DIN', code: 'AZ7E', cgb: 0x80 },
  { system: 'GBC', stem: 'Ünïcödé Ðemo (Homebrew)', title: 'UNICODE', code: '', cgb: 0xc0 },
  { system: 'GBC', stem: 'Dragon Warrior I & II (USA)', title: 'DRAGON WARRIOR', code: 'AEDE', cgb: 0x80 },
  { system: 'GBC', stem: 'Command Master (Japan)', title: 'COMMAND MASTER', code: 'KCEJ', cgb: 0xc0 },
];

function ascii(buf: Uint8Array, at: number, text: string, max: number): void {
  for (let i = 0; i < Math.min(text.length, max); i++) buf[at + i] = text.charCodeAt(i) & 0x7f;
}

export function gbaHeader(title: string, code: string): Uint8Array {
  const h = new Uint8Array(0xc0);
  h.set([0x2e, 0x00, 0x00, 0xea], 0);
  ascii(h, 0xa0, title, 12);
  ascii(h, 0xac, code, 4);
  ascii(h, 0xb0, '01', 2);
  h[0xb2] = 0x96;
  let chk = 0;
  for (let i = 0xa0; i <= 0xbc; i++) chk = (chk - h[i]!) & 0xff;
  h[0xbd] = (chk - 0x19) & 0xff;
  return h;
}

export function gbHeader(title: string, code: string, cgb: number): Uint8Array {
  const h = new Uint8Array(0x150);
  h.set([0x00, 0xc3, 0x50, 0x01], 0x100);
  ascii(h, 0x134, title, cgb ? 11 : 16);
  if (code) ascii(h, 0x13f, code, 4);
  h[0x143] = cgb;
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - h[i]! - 1) & 0xff;
  h[0x14d] = x;
  return h;
}

function crcOf(i: number): string {
  return ((Math.imul(i + 1, 2654435761) >>> 0) ^ 0x5a5a5a5a).toString(16).padStart(8, '0').slice(-8);
}

const EXT: Record<System, string> = { GBA: 'gba', GB: 'gb', GBC: 'gbc' };
const FOLDER: Record<System, string> = { GBA: 'GBA', GB: 'GB', GBC: 'GBC' };

/** `count` carts: the seeds, then numbered copies of them. CRCs are filled in later by the fake ingest. */
export function makeRoms(count = SEEDS.length): RomInfo[] {
  const out: RomInfo[] = [];
  for (let i = 0; i < count; i++) {
    const s = SEEDS[i % SEEDS.length]!;
    const copy = Math.floor(i / SEEDS.length);
    const stem = copy === 0 ? s.stem : `${s.stem} (copy ${copy})`;
    const key = stem.normalize('NFC');
    const header = s.system === 'GBA' ? gbaHeader(s.title, s.code) : gbHeader(s.title, s.code, s.cgb ?? 0);
    out.push({
      id: `${s.system}/${key}`,
      system: s.system,
      stem,
      key,
      path: `Roms/${FOLDER[s.system]}/${stem}.${s.ext ?? EXT[s.system]}`,
      size: s.system === 'GBA' ? 16 * 1024 * 1024 : 1024 * 1024,
      lastModified: 1_700_000_000_000 + i * 1000,
      header,
      title: s.title,
      gameCode: s.code,
      cgbFlag: s.system === 'GBA' ? undefined : (s.cgb ?? 0),
      crc: undefined,
      headerWarning: i % 17 === 5 ? 'Header checksum is wrong' : undefined,
    });
  }
  return out;
}

export const fakeCrc = crcOf;

/** Stems with an imported `Labels/<SYS>/<stem>.png` on the fake SD card. */
export const IMPORTED_LABEL_STEMS = new Set([
  'Pokemon - Emerald Version (USA, Europe)',
  'Advance Wars (USA) (Rev 1)',
  'Golden Sun [T-En]',
  'Pokemon - Red Version (USA, Europe)',
  'Shantae (USA)',
  'Wario Land 3 (World) (En,Ja)',
  'ポケットモンスター エメラルド',
]);

/** The fake card's `Labels/cart_shell.txt`. */
export const USER_SHELLS = [
  'Advance Wars (USA) (Rev 1) = auto 2f5cc0 solid',
  'Tetris (World) (Rev A) = rounded ec94b4 clear',
  'Dr. Mario (World) = notched e9a826 solid',
  "Link's Awakening [b1] = auto 86b9bf glitter",
  'Metroid - Zero Mission (USA) = auto',
  '',
].join('\n');

/** The fake card's `App/slot-mini/data/cart_shell.txt`. */
export const SYSTEM_SHELLS = ['Metroid - Zero Mission (USA) = auto c2332e clear', ''].join('\n');
