import { describe, expect, it } from 'vitest';
import { crcOfKey, parseIndex } from './index';

const idx = (o: unknown) => parseIndex(JSON.stringify(o))!;

describe('parseIndex', () => {
  it('is null unless the text is a JSON object', () => {
    for (const t of ['', 'nope', '[]', '[{"a":1}]', 'null', '"x"', '42', '{"a":'])
      expect(parseIndex(t)).toBeNull();
    expect(parseIndex('{}')!.size).toBe(0);
  });

  it('maps 8-hex CRC keys to entries; other keys map nothing', () => {
    const i = idx({
      '0123ABCD': { 'support-texture': 'GBA/support-texture/0123ABCD.png', wheel: 'GBA/wheel/0123ABCD.png' },
      deadbeef: { wheel: 'GB/wheel/deadbeef.png' },
      '123': { wheel: 'x' },
      '0123ABCDE': { wheel: 'x' },
      'not-hex!': { wheel: 'x' },
    });
    expect(i.size).toBe(2);
    expect(i.get(0x0123abcd)).toEqual({
      real: 'GBA/support-texture/0123ABCD.png',
      logo: 'GBA/wheel/0123ABCD.png',
    });
    expect(i.get(0xdeadbeef)).toEqual({ logo: 'GB/wheel/deadbeef.png' });
    expect(i.get(0x123)).toBeUndefined();
  });

  it('reads a CRC key the way u32::from_str_radix does (a leading + is accepted)', () => {
    expect(crcOfKey('+123ABCD')).toBe(0x123abcd);
    expect(crcOfKey('-123ABCD')).toBeUndefined();
    expect(crcOfKey('0x12ABCD')).toBeUndefined();
    expect(crcOfKey('FFFFFFFF')).toBe(0xffffffff);
    expect(crcOfKey(' 0123ABC')).toBeUndefined();
  });

  it('a non-object entry still maps its CRC, to an empty entry', () => {
    const i = idx({ '0000000A': 'junk', '0000000B': null, '0000000C': { 'support-texture': 7 } });
    expect(i.get(0xa)).toEqual({});
    expect(i.get(0xb)).toEqual({});
    expect(i.get(0xc)).toEqual({});
  });

  it('applies slug aliases in byte-sorted key order, so a slug overrides a CRC key whatever the JSON order', () => {
    const json =
      '{"zelda-dx":{"wheel":"GBC/wheel/zelda-dx.png","crcs":["0000ABCD","nothex","+000ABCE"]},' +
      '"0000ABCD":{"wheel":"GBC/wheel/0000ABCD.png"},' +
      '"aaa-first":{"wheel":"GBC/wheel/aaa-first.png","crcs":["0000ABCE"]}}';
    const i = parseIndex(json)!;
    // Sorted: "0000ABCD" < "aaa-first" < "zelda-dx": the last writer of each CRC wins.
    expect(i.get(0xabcd)).toEqual({ logo: 'GBC/wheel/zelda-dx.png' });
    expect(i.get(0xabce)).toEqual({ logo: 'GBC/wheel/zelda-dx.png' });
    expect(i.size).toBe(2);
  });

  it('sorts integer-like keys by bytes, not first as JS objects list them', () => {
    // JS lists "12345678" (an array index) before "0ABCDEF0"; byte order puts "0ABCDEF0" first.
    const i = idx({
      '12345678': { wheel: 'GB/wheel/12345678.png' },
      '0ABCDEF0': { wheel: 'GB/wheel/0ABCDEF0.png', crcs: ['12345678'] },
    });
    expect(i.get(0x12345678)).toEqual({ logo: 'GB/wheel/12345678.png' });
  });

  describe('look', () => {
    const lookOf = (look: unknown) =>
      idx({ '00000001': { wheel: 'GB/wheel/00000001.png', look } }).get(1)!.look;

    it('is read only when sure is true', () => {
      expect(lookOf({ sure: true, ground: 'AABBCC', band: null })).toEqual({ ground: 'aabbcc' });
      expect(lookOf({ sure: false, ground: 'aabbcc', band: null })).toBeUndefined();
      expect(lookOf({ sure: 'true', ground: 'aabbcc', band: null })).toBeUndefined();
      expect(lookOf({ ground: 'aabbcc', band: null })).toBeUndefined();
    });

    it('reads a band (size as f32, colour lower-cased)', () => {
      expect(
        lookOf({ sure: true, ground: '000000', band: { colour: 'FF8800', edge: 'left', size: 0.1 } }),
      ).toEqual({
        ground: '000000',
        band: { colour: 'ff8800', edge: 'left', size: Math.fround(0.1) },
      });
    });

    it('a missing band key counts as no band', () => {
      expect(lookOf({ sure: true, ground: '000000' })).toEqual({ ground: '000000' });
    });

    it.each([
      [{ sure: true, ground: '#000000', band: null }],
      [{ sure: true, ground: '00000', band: null }],
      [{ sure: true, ground: '000000', band: { colour: 'ff0000', edge: 'middle', size: 0.1 } }],
      [{ sure: true, ground: '000000', band: { colour: 'ff0000', edge: 'top', size: 0.5 } }],
      [{ sure: true, ground: '000000', band: { colour: 'ff0000', edge: 'top', size: 0 } }],
      [{ sure: true, ground: '000000', band: { colour: 'ff0000', edge: 'top', size: '0.1' } }],
      [{ sure: true, ground: '000000', band: { colour: 'red', edge: 'top', size: 0.1 } }],
      [{ sure: true, ground: '000000', band: 'top' }],
    ])('anything malformed means no look at all: %j', (look) => {
      expect(lookOf(look)).toBeUndefined();
    });
  });
});
