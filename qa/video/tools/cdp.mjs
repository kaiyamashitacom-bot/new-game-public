// 使い方の動画の画面写真を撮る道具 (検証部)。この Mac の Chrome を headless で動かし、DevTools の口 (CDP) で操作する。
// 外へは何も送らない (手元の 127.0.0.1 の画面とサーバーだけ)。
//   node qa/video/tools/cdp.mjs launch <prof>          Chrome を headless で起こす (9333 番)
//   node qa/video/tools/cdp.mjs nav <url>
//   node qa/video/tools/cdp.mjs eval '<js>'            ページの中で JS を動かし、結果を出す
//   node qa/video/tools/cdp.mjs click <x> <y>          (CSS の px)
//   node qa/video/tools/cdp.mjs drag <x1> <y1> <x2> <y2>
//   node qa/video/tools/cdp.mjs type '<文字>'
//   node qa/video/tools/cdp.mjs shot <file.png>
//   node qa/video/tools/cdp.mjs kill
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const PORT = 9333;
// ふだんは iPhone 16 の横向き (852×393) を倍率 2.25 で撮る (1917×884)。VIDEO_VIEW=desk で PC (1280×720 × 1.5)
// VIDEO_VIEW=tall で iPhone の縦向き (393×852)
const DESK = process.env.VIDEO_VIEW === 'desk';
const TALL = process.env.VIDEO_VIEW === 'tall';
const W = DESK ? 1280 : TALL ? 393 : 852;
const H = DESK ? 720 : TALL ? 852 : 393;
const DSF = DESK ? 1.5 : 2.25;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [, , cmd, ...args] = process.argv;

async function page() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const p = list.find((x) => x.type === 'page');
  if (!p) throw new Error('ページがない');
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let id = 0;
  const wait = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && wait.has(m.id)) {
      const { r, j } = wait.get(m.id);
      wait.delete(m.id);
      m.error ? j(new Error(JSON.stringify(m.error))) : r(m.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((r, j) => {
      const i = ++id;
      wait.set(i, { r, j });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: !DESK });
  return { send, close: () => ws.close() };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mouse(send, type, x, y, buttons = 0) {
  await send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1,
    pointerType: 'mouse',
  });
}

if (cmd === 'launch') {
  const p = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${args[0]}`,
      `--window-size=${W},${H}`,
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-component-update',
      '--lang=ja',
      'about:blank',
    ],
    { detached: true, stdio: 'ignore' },
  );
  p.unref();
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/json/version`);
      console.log('起きた pid', p.pid);
      process.exit(0);
    } catch {
      await sleep(200);
    }
  }
  console.log('起きない');
  process.exit(1);
}

const { send, close } = await page();
try {
  if (cmd === 'nav') {
    await send('Page.navigate', { url: args[0] });
    await sleep(Number(args[1] ?? 2500));
  } else if (cmd === 'eval') {
    const r = await send('Runtime.evaluate', { expression: args[0], awaitPromise: true, returnByValue: true });
    console.log(r.exceptionDetails ? 'エラー: ' + JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails) : JSON.stringify(r.result.value, null, 1));
  } else if (cmd === 'click') {
    const [x, y] = args.map(Number);
    await mouse(send, 'mouseMoved', x, y);
    await mouse(send, 'mousePressed', x, y, 1);
    await mouse(send, 'mouseReleased', x, y, 0);
    await sleep(600);
  } else if (cmd === 'drag') {
    const [x1, y1, x2, y2] = args.map(Number);
    const n = 16;
    await mouse(send, 'mouseMoved', x1, y1);
    await mouse(send, 'mousePressed', x1, y1, 1);
    for (let k = 1; k <= n; k++) {
      await mouse(send, 'mouseMoved', x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n, 1);
      await sleep(30);
    }
    await mouse(send, 'mouseReleased', x2, y2, 0);
    await sleep(600);
  } else if (cmd === 'type') {
    await send('Input.insertText', { text: args[0] });
  } else if (cmd === 'shot') {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    mkdirSync(dirname(args[0]), { recursive: true });
    writeFileSync(args[0], Buffer.from(r.data, 'base64'));
    console.log('撮った', args[0]);
  } else if (cmd === 'kill') {
    await send('Browser.close').catch(() => undefined);
  } else {
    console.log('知らない命令', cmd);
  }
} finally {
  close();
}
