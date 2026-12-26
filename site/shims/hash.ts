import { Buffer } from 'buffer';
const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n)), rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
function blocks(b: Uint8Array, little: boolean): DataView {
  const n = ((b.length + 8) >> 6) + 1, a = new Uint8Array(n * 64), v = new DataView(a.buffer), bits = b.length * 8;
  a.set(b); a[b.length] = 0x80;
  v.setUint32(n * 64 - (little ? 8 : 4), bits >>> 0, little); v.setUint32(n * 64 - (little ? 4 : 8), Math.floor(bits / 2 ** 32), little);
  return v;
}
const out = (h: number[], little = false) => { const a = new Uint8Array(h.length * 4), v = new DataView(a.buffer); h.forEach((x, i) => v.setUint32(i * 4, x >>> 0, little)); return a; };
const frac = (x: number) => Math.floor((x - Math.floor(x)) * 2 ** 32) | 0;
const primes = (() => { const p: number[] = []; for (let i = 2; p.length < 64; i++) if (p.every((q) => i % q)) p.push(i); return p; })();
const K256 = primes.map((p) => frac(Math.cbrt(p))), H256 = primes.slice(0, 8).map((p) => frac(Math.sqrt(p)));
function sha256(b: Uint8Array): Uint8Array {
  const v = blocks(b, false), h = [...H256], w = new Int32Array(64);
  for (let o = 0; o < v.byteLength; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = (w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) | 0; }
    let [a, c, d, e, f, g, k, l] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (l + (rotr(f, 6) ^ rotr(f, 11) ^ rotr(f, 25)) + ((f & g) ^ (~f & k)) + K256[i] + w[i]) | 0, t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      l = k; k = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
    }
    [a, c, d, e, f, g, k, l].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return out(h);
}
function sha1(b: Uint8Array): Uint8Array {
  const v = blocks(b, false), h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], w = new Int32Array(80);
  for (let o = 0; o < v.byteLength; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, c, d, e, f] = h;
    for (let i = 0; i < 80; i++) {
      const [g, k] = i < 20 ? [(c & d) | (~c & e), 0x5a827999] : i < 40 ? [c ^ d ^ e, 0x6ed9eba1] : i < 60 ? [(c & d) | (c & e) | (d & e), 0x8f1bbcdc] : [c ^ d ^ e, 0xca62c1d6];
      const t = (rotl(a, 5) + g + f + k + w[i]) | 0; f = e; e = d; d = rotl(c, 30); c = a; a = t;
    }
    [a, c, d, e, f].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return out(h);
}
const S5 = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21], K5 = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);
function md5(b: Uint8Array): Uint8Array {
  const v = blocks(b, true), h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let o = 0; o < v.byteLength; o += 64) {
    let [a, c, d, e] = h;
    for (let i = 0; i < 64; i++) {
      const r = i >> 4, [f, g] = r === 0 ? [(c & d) | (~c & e), i] : r === 1 ? [(e & c) | (~e & d), (5 * i + 1) % 16] : r === 2 ? [c ^ d ^ e, (3 * i + 5) % 16] : [d ^ (c | ~e), (7 * i) % 16];
      const t = (a + f + K5[i] + v.getInt32(o + g * 4, true)) | 0; a = e; e = d; d = c; c = (c + rotl(t, S5[r * 4 + (i % 4)])) | 0;
    }
    [a, c, d, e].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return out(h, true);
}
const ALG: Record<string, (b: Uint8Array) => Uint8Array> = { sha256, sha1, md5 };
export function createHash(name: string): any {
  const parts: Uint8Array[] = [];
  return { update(d: any, e?: string) { parts.push(typeof d === 'string' ? Buffer.from(d, (e ?? 'utf8') as BufferEncoding) : new Uint8Array(d)); return this; }, digest(e?: string) { const r = Buffer.from(ALG[name](Buffer.concat(parts))); return e ? r.toString(e as BufferEncoding) : r; } };
}
export const randomUUID = (): string => crypto.randomUUID();
export const randomBytes = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const randomInt = (a: number, b?: number): number => { const [lo, hi] = b === undefined ? [0, a] : [a, b]; return lo + Math.floor(Math.random() * (hi - lo)); };
export default { createHash, randomUUID, randomBytes, randomInt };
