// Minimal Chrome DevTools Protocol driver (no dependencies) for the demo test tools.
//
//   import { openBrowser } from './cdp.mjs';
//   const page = await openBrowser('http://127.0.0.1:8765/index.html');
//   await page.click('#m-port'); await page.waitFor('...'); await page.shot('~/tmp/claude/x.png');
//
// Chrome must already be listening: google-chrome --headless=new --remote-debugging-port=9222
// (CDP=host:port overrides).  Everything is plain JSON over the browser's WebSocket.

const CDP = process.env.CDP || '127.0.0.1:9222';

async function newTarget(url) {
  const r = await fetch(`http://${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  if (!r.ok) throw new Error('json/new ' + r.status);
  return r.json();
}

export async function openBrowser(url = 'about:blank') {
  const t = await newTarget(url);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const pending = new Map();
  const events = [];
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(JSON.stringify(msg.error)));
        else p.res(msg.result);
      }
    } else {
      events.push(msg);
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  const page = {
    target: t,
    send,
    events,
    on: (fn) => listeners.push(fn),
    async enable() {
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Log.enable');
      await send('Network.enable');
      await send('Network.setCacheDisabled', { cacheDisabled: true });   // always the files on disk
    },
    async goto(u) {
      const done = new Promise((res) => {
        const l = (m) => {
          if (m.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(l), 1); res(); }
        };
        listeners.push(l);
      });
      await send('Page.navigate', { url: u });
      await done;
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', {
        expression: expr, awaitPromise: true, returnByValue: true,
      });
      if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description
        || r.exceptionDetails.text));
      return r.result.value;
    },
    async click(sel) {
      const ok = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
        if (!e) return false; e.click(); return true; })()`);
      if (!ok) throw new Error('no element ' + sel);
    },
    async waitFor(expr, ms = 10000) {
      const t0 = Date.now();
      for (;;) {
        if (await page.eval(expr)) return;
        if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + expr);
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    async shot(path) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      (await import('fs')).writeFileSync(path, Buffer.from(r.data, 'base64'));
    },
    // canvas pixels of the demo screen as a 32-bit array (ABGR words, as ImageData holds them)
    async pixels() {
      return page.eval(`(() => { const c = document.getElementById('screen');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        return Array.from(new Uint32Array(d.buffer)); })()`);
    },
    consoleErrors() {
      return events.filter((m) =>
        (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        || m.method === 'Runtime.exceptionThrown'
        || (m.method === 'Log.entryAdded' && m.params.entry.level === 'error'
          && !/favicon/.test(m.params.entry.url || '')))
        .map((m) => JSON.stringify(m.params).slice(0, 400));
    },
    close() { ws.close(); return fetch(`http://${CDP}/json/close/${t.id}`); },
  };
  await page.enable();
  return page;
}
