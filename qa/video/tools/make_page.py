#!/usr/bin/env python3
# 使い方の動画風のページ (1 枚の HTML) を作る (検証部)。scenes.json と shots/ の写真から。
#   python3 -I qa/video/tools/make_page.py qa/video/scenes.json qa/video/shots qa/video/stormring_guide.html
# 写真は macOS の sips で JPEG (横 1280) にして、HTML の中に埋め込む (外の CDN・外への通信なし)。iPhone の Safari で見られる。
import base64
import json
import subprocess
import sys
import tempfile
from pathlib import Path

scenes_path, shot_dir, out_path = map(Path, sys.argv[1:4])
doc = json.loads(scenes_path.read_text())

imgs = {}
with tempfile.TemporaryDirectory() as tmp:
    for sc in doc['scenes']:
        name = sc.get('img')
        if not name or name in imgs:
            continue
        jpg = Path(tmp) / (Path(name).stem + '.jpg')
        subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '72', '--resampleWidth', '1280',
                        str(shot_dir / name), '--out', str(jpg)], check=True, capture_output=True)
        imgs[name] = 'data:image/jpeg;base64,' + base64.b64encode(jpg.read_bytes()).decode()

# 写真の px (1917×884) を割合にする
SW, SH = 1917, 884
data = []
for sc in doc['scenes']:
    for c in sc['caps']:
        box = c.get('box')
        data.append({
            'card': bool(sc.get('card')),
            'head': sc.get('head', ''),
            'chapter': sc.get('chapter', ''),
            'img': sc.get('img', ''),
            't': c['t'],
            'd': c['d'],
            'box': [box[0] / SW * 100, box[1] / SH * 100, box[2] / SW * 100, box[3] / SH * 100] if box else None,
        })

html = '''<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>嵐の環 遊び方</title>
<style>
:root { --bg: #0e1116; --band: #090b0e; --ink: #f4f4ef; --muted: #9ea6b3; --accent: #dbb35a; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--ink);
  font-family: -apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif; -webkit-text-size-adjust: 100%; }
body { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100dvh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.player { width: min(100vw, calc((100dvh - 150px) * 1917 / 884)); max-width: 1400px; }
.stage { position: relative; width: 100%; aspect-ratio: 1917 / 884; background: #000; overflow: hidden; border-radius: 6px; }
.stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; transition: opacity .35s; }
.card { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; padding: 4%; background: var(--bg); transition: opacity .35s; }
.card h1 { margin: 0; font-size: clamp(28px, 7vw, 84px); font-weight: 800; letter-spacing: .04em; }
.card hr { width: 12%; border: 0; border-top: 4px solid var(--accent); margin: 3% 0; }
.card p { margin: 0; color: var(--muted); font-size: clamp(14px, 2.6vw, 34px); line-height: 1.5; white-space: pre-line; }
.box { position: absolute; border: 4px solid var(--accent); border-radius: 10px; box-shadow: 0 0 12px rgba(219,179,90,.7), 0 0 0 9999px rgba(0,0,0,.38);
  transition: all .35s; pointer-events: none; }
.band { background: var(--band); border-top: 2px solid var(--accent); padding: 8px 14px 10px; min-height: 92px; }
.chapter { color: var(--accent); font-weight: 700; font-size: 13px; min-height: 18px; }
.cap { text-align: center; font-weight: 700; font-size: clamp(15px, 2.3vw, 28px); line-height: 1.45; white-space: pre-line; margin-top: 2px; }
.bar { position: relative; height: 6px; background: rgba(255,255,255,.12); cursor: pointer; }
.bar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--accent); }
.ctl { display: flex; gap: 8px; align-items: center; justify-content: center; padding: 10px 0 4px; flex-wrap: wrap; }
.ctl button { min-width: 48px; min-height: 44px; border-radius: 10px; border: 1px solid #2a313c; background: #1a2029; color: var(--ink);
  font-size: 18px; font-family: inherit; }
.ctl button.main { background: var(--accent); color: #111; border-color: var(--accent); min-width: 72px; font-weight: 700; }
.ctl select { min-height: 44px; border-radius: 10px; background: #1a2029; color: var(--ink); border: 1px solid #2a313c; font-size: 15px; padding: 0 8px; font-family: inherit; }
.time { color: var(--muted); font-size: 13px; min-width: 88px; text-align: center; font-variant-numeric: tabular-nums; }
.hint { color: var(--muted); font-size: 12px; text-align: center; margin: 4px 0 0; }
@media (orientation: landscape) and (max-height: 500px) {
  .player { width: min(100vw, calc((100dvh - 118px) * 1917 / 884)); }
  .band { min-height: 66px; padding: 4px 12px 6px; }
  .cap { font-size: 15px; }
  .ctl { padding-top: 4px; } .hint { display: none; }
}
</style>
</head>
<body>
<div class="player">
  <div class="stage" id="stage" aria-live="polite">
    <img id="imgA" alt=""><img id="imgB" alt="" style="opacity:0">
    <div class="box" id="box" hidden></div>
    <div class="card" id="card"><h1 id="cardH"></h1><hr><p id="cardP"></p></div>
  </div>
  <div class="band"><div class="chapter" id="chap"></div><div class="cap" id="cap"></div></div>
  <div class="bar" id="bar"><i id="fill"></i></div>
  <div class="ctl">
    <button id="prev" aria-label="前へ">◀</button>
    <button id="play" class="main" aria-label="止める">❚❚</button>
    <button id="next" aria-label="次へ">▶</button>
    <span class="time" id="time"></span>
    <select id="jump" aria-label="章へ飛ぶ"></select>
  </div>
  <p class="hint">画面を押すと止まる・進む。横向きにすると大きく見られます。音はありません。</p>
</div>
<script>
const IMGS = __IMGS__;
const S = __DATA__;
const total = S.reduce((a, s) => a + s.d, 0);
const starts = []; { let t = 0; for (const s of S) { starts.push(t); t += s.d; } }
const $ = (id) => document.getElementById(id);
let i = 0, t0 = 0, playing = true, front = 'A', shownImg = '', raf = 0, pausedAt = 0;
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// 章の一覧
const seen = new Set();
S.forEach((s, k) => {
  const name = s.card ? (k === 0 ? 'はじめ' : 'おわり') : s.chapter;
  if (seen.has(name)) return; seen.add(name);
  const o = document.createElement('option'); o.value = k; o.textContent = name; $('jump').appendChild(o);
});

function show(k) {
  i = Math.max(0, Math.min(S.length - 1, k));
  const s = S[i];
  $('chap').textContent = s.chapter;
  $('cap').textContent = s.card ? '' : s.t;
  if (s.card) {
    $('cardH').textContent = s.head; $('cardP').textContent = s.t; $('card').style.opacity = 1;
  } else {
    $('card').style.opacity = 0;
    if (s.img !== shownImg) {
      const next = front === 'A' ? $('imgB') : $('imgA');
      const cur = front === 'A' ? $('imgA') : $('imgB');
      next.src = IMGS[s.img]; next.style.opacity = 1; cur.style.opacity = 0;
      front = front === 'A' ? 'B' : 'A'; shownImg = s.img;
    }
  }
  const b = $('box');
  if (s.box && !s.card) {
    b.hidden = false;
    Object.assign(b.style, { left: s.box[0] + '%', top: s.box[1] + '%', width: s.box[2] + '%', height: s.box[3] + '%' });
  } else b.hidden = true;
  let sel = 0; $('jump').querySelectorAll('option').forEach((o) => { if (+o.value <= i) sel = o.value; }); $('jump').value = sel;
}
function seekTo(k) { show(k); t0 = performance.now() - starts[i] * 1000; pausedAt = starts[i]; tick(); }
function now() { return playing ? (performance.now() - t0) / 1000 : pausedAt; }
function tick() {
  const t = Math.min(total, now());
  let k = i; while (k + 1 < S.length && t >= starts[k + 1]) k++; while (k > 0 && t < starts[k]) k--;
  if (k !== i) show(k);
  $('fill').style.width = (t / total * 100) + '%';
  $('time').textContent = `${fmt(t)} / ${fmt(total)}`;
  if (t >= total && playing) setPlay(false);
  if (playing) raf = requestAnimationFrame(tick);
}
function setPlay(p) {
  if (p === playing) return;
  if (p) { if (pausedAt >= total) pausedAt = 0, show(0); t0 = performance.now() - pausedAt * 1000; }
  else pausedAt = now();
  playing = p; $('play').textContent = p ? '❚❚' : '▶'; $('play').setAttribute('aria-label', p ? '止める' : '流す');
  cancelAnimationFrame(raf); tick();
}
$('play').onclick = () => setPlay(!playing);
$('stage').onclick = () => setPlay(!playing);
$('prev').onclick = () => seekTo(now() - starts[i] > 1.5 ? i : i - 1);
$('next').onclick = () => seekTo(i + 1);
$('jump').onchange = (e) => seekTo(+e.target.value);
$('bar').onclick = (e) => {
  const r = $('bar').getBoundingClientRect(); const t = (e.clientX - r.left) / r.width * total;
  let k = 0; while (k + 1 < S.length && t >= starts[k + 1]) k++; seekTo(k);
};
document.addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); setPlay(!playing); }
  if (e.key === 'ArrowRight') seekTo(i + 1);
  if (e.key === 'ArrowLeft') seekTo(i - 1);
});
show(0); t0 = performance.now(); tick();
</script>
</body>
</html>
'''
html = html.replace('__IMGS__', json.dumps(imgs)).replace('__DATA__', json.dumps(data, ensure_ascii=False))
out_path.write_text(html)
print(f'できた {out_path} {len(html) / 1e6:.1f} MB・写真 {len(imgs)} 枚・字幕 {len(data)} 個')
