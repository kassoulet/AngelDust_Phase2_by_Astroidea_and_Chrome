// js/player.js in node: the player itself is loaded with a stub page, so the tests run its own port
// objects.  WEB=DIR takes the player of another copy of web/.
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

export const WEB = path.resolve(process.env.WEB || new URL('..', import.meta.url).pathname);
const el = () => ({ addEventListener() {}, setAttribute() {}, style: {}, value: '',
  textContent: '', getContext: () => ({ putImageData() {} }) });
globalThis.document = { getElementById: el };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.ImageData = class { constructor(w, h) { this.data = new Uint8ClampedArray(w * h * 4); } };
globalThis.AudioWorkletNode ||= class {};
globalThis.fetch = async (url) => {
  const f = path.join(WEB, url);
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b.toString()),
    arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
};
await import(pathToFileURL(path.join(WEB, 'js/player.js')));

export const PARTS = ['order0', 'order1', 'order2', 'loops', 'order3', 'order4', 'order5', 'order6',
  'order7', 'order8'];
// a fresh port of one part, once the data is loaded
export const newPort = (id) => window.__newPort(id);
