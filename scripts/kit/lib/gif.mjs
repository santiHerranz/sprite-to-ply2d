// Minimal GIF89a encoder (global palette of up to 256 colors, LZW, infinite loop).
// Frames are opaque RGBA of the same size; with pixel art they easily fit in the palette.

function lzw(minCodeSize, idx) {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  const out = [];
  let cur = 0, bits = 0, codeSize = minCodeSize + 1, next = eoi + 1, table = new Map();
  const emit = (c) => {
    cur |= c << bits; bits += codeSize;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(clear);
  let code = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], key = (code << 8) | k, hit = table.get(key);
    if (hit !== undefined) { code = hit; continue; }
    emit(code);
    if (next === 4096) {
      emit(clear); next = eoi + 1; codeSize = minCodeSize + 1; table = new Map();
    } else {
      if (next >= (1 << codeSize)) codeSize++;
      table.set(key, next++);
    }
    code = k;
  }
  emit(code); emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

/**
 * `frames`: [{ width, height, data }] RGBA; `delayMs` per frame (number or list). Consecutive
 * identical frames are merged, adding up their time. Returns a Uint8Array with the GIF.
 */
export function encodeGif(frames, { delayMs = 100, loop = 0 } = {}) {
  const { width, height } = frames[0];
  const pal = new Map();
  const indexed = frames.map((f) => {
    if (f.width !== width || f.height !== height) throw new Error("GIF: all frames must be the same size");
    const idx = new Uint8Array(width * height);
    for (let i = 0; i < idx.length; i++) {
      const k = (f.data[i * 4] << 16) | (f.data[i * 4 + 1] << 8) | f.data[i * 4 + 2];
      let p = pal.get(k);
      if (p === undefined) {
        if (pal.size === 256) throw new Error("GIF: more than 256 colors");
        p = pal.size; pal.set(k, p);
      }
      idx[i] = p;
    }
    return idx;
  });
  const delays = frames.map((_, i) => (Array.isArray(delayMs) ? delayMs[i] : delayMs));
  const merged = [];
  indexed.forEach((idx, i) => {
    const last = merged[merged.length - 1];
    if (last && last.idx.length === idx.length && last.idx.every((v, j) => v === idx[j])) last.delay += delays[i];
    else merged.push({ idx, delay: delays[i] });
  });
  let bitsPal = 1;
  while ((1 << bitsPal) < pal.size) bitsPal++;
  const out = [];
  const u16 = (v) => out.push(v & 255, (v >> 8) & 255);
  for (const c of "GIF89a") out.push(c.charCodeAt(0));
  u16(width); u16(height); out.push(0x80 | 0x70 | (bitsPal - 1), 0, 0);
  const table = new Uint8Array(3 << bitsPal);
  for (const [k, p] of pal) { table[p * 3] = (k >> 16) & 255; table[p * 3 + 1] = (k >> 8) & 255; table[p * 3 + 2] = k & 255; }
  out.push(...table);
  out.push(0x21, 0xff, 0x0b); for (const c of "NETSCAPE2.0") out.push(c.charCodeAt(0)); out.push(3, 1); u16(loop); out.push(0);
  const minCode = Math.max(2, bitsPal);
  for (const { idx, delay } of merged) {
    out.push(0x21, 0xf9, 4, 0); u16(Math.round(delay / 10)); out.push(0, 0);
    out.push(0x2c); u16(0); u16(0); u16(width); u16(height); out.push(0);
    out.push(minCode);
    const body = lzw(minCode, idx);
    for (let i = 0; i < body.length; i += 255) { const n = Math.min(255, body.length - i); out.push(n); for (let j = 0; j < n; j++) out.push(body[i + j]); }
    out.push(0);
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}
