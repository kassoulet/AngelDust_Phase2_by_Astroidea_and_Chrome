// node web/tools/test-ovl.mjs [REFDIR] : decode ad2.dat with the readable port (web/js/data/ovl.js)
// and compare every one of the demo's 38 decoder calls byte for byte with the original decoder's own
// output, taken by re/probe.py blocks (blkNN.bin + sequence.json, default
// ~/tmp/claude/ad2/blocks3, override with OVLREF= or the first argument).
import fs from 'fs';
import { OvlArchive, DEMO_CALL_ORDER } from '../js/data/ovl.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.env.OVLREF || process.argv[2] || process.env.HOME + '/tmp/claude/ad2/blocks3';
const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const sequence = JSON.parse(fs.readFileSync(REF + '/sequence.json', 'utf8'));

if (sequence.length !== DEMO_CALL_ORDER.length) {
  console.log('WARNING: sequence.json has', sequence.length, 'calls, DEMO_CALL_ORDER has', DEMO_CALL_ORDER.length);
}

let exact = 0, bad = 0;
const t0 = Date.now();
// sequence.json is indexed by call, so blk07.bin is call 7; DEMO_CALL_ORDER turns a call into
// the archive entry that call decoded
for (let call = 0; call < sequence.length; call++) {
  const ref = new Uint8Array(fs.readFileSync(`${REF}/blk${String(call).padStart(2, '0')}.bin`));
  const mine = archive.decode(DEMO_CALL_ORDER[call]);
  let diff = Math.abs(ref.length - mine.length);
  const n = Math.min(ref.length, mine.length);
  let first = -1;
  for (let i = 0; i < n; i++) {
    if (ref[i] !== mine[i]) { if (first < 0) first = i; diff++; }
  }
  if (diff === 0) { exact++; console.log(`call ${call} (entry ${DEMO_CALL_ORDER[call]}) ${mine.length} bytes exact`); }
  else { bad++; console.log(`call ${call} (entry ${DEMO_CALL_ORDER[call]}) ${mine.length} vs ${ref.length} bytes, ${diff} differ, first at ${first}`); }
}
console.log(`${exact}/${sequence.length} calls exact, ${archive.entries.length} archive entries, ${Date.now() - t0} ms`);
process.exit(bad ? 1 : 0);
