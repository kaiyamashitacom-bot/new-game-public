// 地図の板のシェーダー。画面の画素ごとに「どのマスか → どの区画のどこか → 置き場のどこか」を計算して色を塗る。
// 六角形の式は hexMath.ts と同じ。

export const MAP_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const MAP_FS = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uStat, uDyn, uAux, uPage, uOver, uPal, uWar;
uniform int uOverlay;     // 0 なし / 1 補給の強さ / 2 建国できる所
uniform int uFog;         // 1 = aux.a を「見えるマス」として読む (霧 S2-30。見えないマスは ×0.62 + 色を 3 割抜く)
uniform vec2 uCam;       // 画面の真ん中の世界の点
uniform vec2 uRes;       // 画面の大きさ (CSS px)
uniform float uScale;    // 世界の 1 単位 = 何 CSS px
uniform float uDpr;      // 画素の比
uniform int uCols, uRows, uCS;
uniform ivec2 uSel;      // 選んだマス (表示の列・行)。なければ -1
uniform vec3 uTerr[16];  // 地形の色
uniform uint uWaterMask; // 水の地形のビット
uniform int uDirBit[6];  // 画面の辺の向き (東, 南東, 南西, 西, 北西, 北東) → 辺のビットの番号 (sim の方向)
uniform vec3 uBg;
uniform vec3 uRiver, uSurf, uLine, uFront, uRoad, uRail, uSelCol; // STYLE 2-3・2-5・3-3
uniform int uIce, uStorm, uShallow;
uniform vec3 uSeaBand[4];
uniform vec3 uLake;

out vec4 outColor;

const float S3 = 1.7320508;
const float IN = 0.8660254;   // 中心から辺までの距離
const vec2 DIRS[6] = vec2[6](vec2(1.0, 0.0), vec2(0.5, IN), vec2(-0.5, IN), vec2(-1.0, 0.0), vec2(-0.5, -IN), vec2(0.5, -IN));

struct Cell { bool ok; int shade; int terr; int river; int site; int roads; int rails; int owner; int ctrl; int supply; bool foundable; int riverSize; };

ivec2 toCell(vec2 p) {
  float q = S3 / 3.0 * p.x - p.y / 3.0, r = 2.0 / 3.0 * p.y;
  vec3 c = vec3(q, -q - r, r), rc = round(c), d = abs(rc - c);
  if (d.x > d.y && d.x > d.z) rc.x = -rc.y - rc.z;
  else if (d.y > d.z) rc.y = -rc.x - rc.z;
  else rc.z = -rc.x - rc.y;
  int row = int(rc.z);
  return ivec2(int(rc.x) + (row - (row & 1)) / 2, row);
}
vec2 cellCenter(ivec2 h) { return vec2(float(h.x) * S3 + float(h.y & 1) * S3 * 0.5, float(h.y) * 1.5); }
int wrapCol(int x) { return x - uCols * int(floor(float(x) / float(uCols))); }

Cell fetchCell(ivec2 d) {
  Cell c; c.ok = false; c.shade = 8; c.terr = 0; c.river = 0; c.site = 0; c.roads = 0; c.rails = 0; c.owner = 0; c.ctrl = 0; c.supply = 0; c.foundable = false; c.riverSize = 0;
  if (d.y < 0 || d.y >= uRows || uCols == 0) return c;
  int col = wrapCol(d.x);
  vec4 pg = texelFetch(uPage, ivec2(col / uCS, d.y / uCS), 0);
  if (pg.b < 0.5) return c;
  ivec2 slot = ivec2(floor(pg.rg * 255.0 + 0.5));
  ivec2 t = slot * uCS + ivec2(col - (col / uCS) * uCS, d.y - (d.y / uCS) * uCS);
  ivec4 s = ivec4(floor(texelFetch(uStat, t, 0) * 255.0 + 0.5));
  ivec4 y = ivec4(floor(texelFetch(uDyn, t, 0) * 255.0 + 0.5));
  c.ok = true; c.terr = s.r & 15; c.shade = s.r >> 4; c.river = s.g & 63; c.site = s.g >> 6; c.roads = s.b; c.rails = s.a;
  c.owner = y.r + y.g * 256; c.ctrl = y.b + y.a * 256;
  vec4 ax = texelFetch(uAux, t, 0);
  c.supply = int(floor(ax.r * 255.0 + 0.5));
  c.foundable = ax.a > 0.5;
  c.riverSize = int(floor(ax.g * 255.0 + 0.5));
  return c;
}
vec3 supplyColor(int v) { // atlas.ts の supplyColor と同じ
  float t = clamp(float(v) / 100.0, 0.0, 1.0);
  if (t < 0.5) return vec3(200.0, 60.0 + 140.0 * (t / 0.5), 50.0) / 255.0;
  float k = (t - 0.5) / 0.5;
  return vec3(200.0 - 120.0 * k, 200.0, 50.0 + 30.0 * k) / 255.0;
}
bool isWater(int t) { return ((uWaterMask >> uint(t)) & 1u) == 1u; }
vec3 countryColor(int id) { return texelFetch(uPal, ivec2(id - (id / 256) * 256, id / 256), 0).rgb; }
// 外交の関係 (色の表の a。atlas の REL_ALPHA): 0 なし / 1 自国 / 2 敵 / 3 同盟 / 4 不可侵
int relOf(int id) { if (id <= 0) return 0; int a = int(texelFetch(uPal, ivec2(id - (id / 256) * 256, id / 256), 0).a * 255.0 + 0.5); return (a >= 5 && a <= 45) ? (a + 5) / 10 : 0; }
vec3 relColor(int r) { return r == 1 ? vec3(0.957, 0.945, 0.918) : r == 2 ? vec3(1.0, 0.231, 0.184) : r == 3 ? vec3(0.239, 0.608, 1.0) : vec3(0.949, 0.761, 0.188); }
bool atWar(int a, int b) { return a > 0 && b > 0 && a < 256 && b < 256 && texelFetch(uWar, ivec2(a, b), 0).r > 0.5; }
float segDist(vec2 p, vec2 b) { float h = clamp(dot(p, b) / dot(b, b), 0.0, 1.0); return length(p - b * h); }
float star(vec2 p, float r) { // 5 つのとがりの星 (距離)。画面は下向きが +y なので上下を返す
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-0.809016994375, -0.587785252292);
  p.y = -p.y;
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = 0.45 * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float hh = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * hh) * sign(p.y * ba.x - p.x * ba.y);
}
// 地形の記号 (見た目部 5 章、art/tools/render.mjs の terrainMark を写した)。色に掛ける倍率 (記号の所だけ 0.85〜0.88、雪は 1.12)
float triIn(vec2 p, vec2 t, float top, float bot, float half_, float hgt) { float qx = abs(p.x - t.x), qy = p.y - t.y; return (qy <= bot && qy >= top && qx <= ((qy - top) / hgt) * half_) ? 1.0 : 0.0; }
float terrainMark(int t, vec2 p, float scale) {
  float lw = 1.1 / scale, dd = 1e9, dark = 0.86;
  if (t == 3 || t == 9) {
    // 森 3 本・密林 4 本の小さな三角の木
    bool in_ = false;
    if (t == 3) in_ = triIn(p, vec2(-0.32, 0.12), -0.2, 0.12, 0.13, 0.32) + triIn(p, vec2(0.3, 0.16), -0.2, 0.12, 0.13, 0.32) + triIn(p, vec2(0.0, -0.28), -0.2, 0.12, 0.13, 0.32) > 0.0;
    else in_ = triIn(p, vec2(-0.34, 0.1), -0.2, 0.12, 0.13, 0.32) + triIn(p, vec2(0.32, 0.12), -0.2, 0.12, 0.13, 0.32) + triIn(p, vec2(-0.05, -0.3), -0.2, 0.12, 0.13, 0.32) + triIn(p, vec2(0.05, 0.42), -0.2, 0.12, 0.13, 0.32) > 0.0;
    if (in_) dd = -1.0;
    dark = t == 3 ? 0.88 : 0.85;
  } else if (t == 4) {
    // 丘: 上に向いた弧 2 つ
    for (int i = 0; i < 2; i++) {
      vec2 o = i == 0 ? vec2(-0.25, 0.2) : vec2(0.28, -0.12);
      vec2 q = p - o;
      if (q.y < 0.02) dd = min(dd, abs(length(vec2(q.x, q.y - 0.02)) - 0.2));
    }
    dd -= lw * 0.5;
    dark = 0.88;
  } else if (t == 5) {
    // 山: とがった山 (塗り) + 雪の頭 + 左の小さな峰
    float qx = abs(p.x), qy = p.y;
    bool in_ = qy <= 0.3 && qy >= -0.36 && qx <= ((qy + 0.36) / 0.66) * 0.42;
    if (in_ && qy < -0.16) return 1.12;
    if (in_) dd = -1.0;
    float rx = abs(p.x + 0.42), ry = p.y;
    if (ry <= 0.3 && ry >= -0.08 && rx <= ((ry + 0.08) / 0.38) * 0.22) dd = -1.0;
    dark = 0.85;
  } else if (t == 6) {
    // 湿地: 短い横線
    dd = min(min(segDist(p - vec2(-0.4, 0.05), vec2(0.35, 0.0)), segDist(p - vec2(0.05, 0.05), vec2(0.35, 0.0))), min(segDist(p - vec2(-0.2, 0.3), vec2(0.4, 0.0)), segDist(p - vec2(-0.2, -0.2), vec2(0.4, 0.0)))) - lw * 0.5;
    dark = 0.88;
  } else if (t == 7) {
    // 砂漠: 点 3 つ
    dd = min(min(length(p - vec2(-0.25, 0.15)), length(p - vec2(0.25, 0.1))), length(p - vec2(0.0, -0.22))) - 1.3 / scale;
    dark = 0.88;
  } else if (t == 8) {
    // 凍土: 点線
    dd = min(min(segDist(p - vec2(-0.35, 0.0), vec2(0.2, 0.0)), segDist(p - vec2(0.05, 0.0), vec2(0.2, 0.0))), min(segDist(p - vec2(-0.15, 0.28), vec2(0.2, 0.0)), segDist(p - vec2(-0.1, -0.28), vec2(0.2, 0.0)))) - lw * 0.5;
    dark = 0.88;
  } else return 1.0;
  float a = 1.0 - smoothstep(-0.5, 0.5, dd * scale);
  return 1.0 + (dark - 1.0) * a;
}
float sdBox(vec2 p, float b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

void main() {
  vec2 fc = gl_FragCoord.xy / uDpr;
  fc.y = uRes.y - fc.y;
  vec2 w = uCam + (fc - uRes * 0.5) / uScale;
  float hexPx = uScale * S3;
  float px = 1.0 / uScale; // 1 CSS px を世界の単位で

  // 引いたとき: 色の絵 (縮小版つき) を引く
  vec2 ouv = vec2((w.x / S3 + 0.25) / float(uCols), (w.y / 1.5 + 0.5) / float(uRows));
  vec3 far = (ouv.y < 0.0 || ouv.y > 1.0) ? uBg : texture(uOver, ouv).rgb;
  float k = smoothstep(2.5, 5.0, hexPx);
  if (k <= 0.0) { outColor = vec4(far, 1.0); return; }

  ivec2 h = toCell(w);
  Cell c = fetchCell(h);
  if (!c.ok) { outColor = vec4(mix(far, uBg, k), 1.0); return; }
  bool water = isWater(c.terr);
  vec3 col = uTerr[c.terr];
  // 海の深さ (岸からの距離の帯)・湖、陸は高さの陰 (STYLE 2-3・3-2)
  if (water) {
    if (c.shade == 15) col = uLake;
    else if (c.terr == uShallow && c.shade >= 1) col = uSeaBand[min(c.shade, 4) - 1];
  } else col *= 0.84 + float(c.shade) / 15.0 * 0.32;
  // 国の色は寄るほど弱く (STYLE 3-1: 5 px で 50% → 24 px で 20%)。無主地は色を抜く
  float tintK = 0.5 - 0.3 * smoothstep(5.0, 24.0, hexPx);
  if (!water && c.owner > 0) col = mix(col, countryColor(c.owner), tintK);
  else if (!water && c.terr != uIce && c.terr != uStorm) col = mix(col, vec3(dot(col, vec3(1.0 / 3.0))), 0.45);
  // 占領地の斜線 (画面で 8 px おき)
  if (c.ctrl > 0 && c.ctrl != c.owner) {
    float st = fract((fc.x + fc.y) / 9.0);
    col = mix(col, mix(col, countryColor(c.ctrl), 0.75), step(0.5, st));
  }

  if (uOverlay == 1 && !water && c.ctrl > 0) {
    // 末端の届く所 (DQ30、GAME_RULES 7-2): 拠点から 8 以内 (100%) は濃く、8〜20 (50〜99%) は薄く、届かない所 (50% 未満) は赤を薄く
    if (c.supply >= 100) col = mix(col, vec3(0.42, 0.78, 0.38), 0.6);
    else if (c.supply >= 50) col = mix(col, vec3(0.42, 0.78, 0.38), 0.28);
    else col = mix(col, vec3(0.78, 0.24, 0.2), 0.35);
  }
  if (uOverlay == 2) col *= c.foundable ? 1.25 : 0.4;
  else if (uFog == 1 && !c.foundable) col = mix(col, vec3(dot(col, vec3(1.0 / 3.0))), 0.3) * 0.62;
  vec2 p = w - cellCenter(h);
  vec3 d = vec3(p.x, dot(p, vec2(0.5, IN)), dot(p, vec2(-0.5, IN)));
  vec3 ad = abs(d);
  int axis; float m;
  if (ad.x >= ad.y && ad.x >= ad.z) { axis = 0; m = d.x; } else if (ad.y >= ad.z) { axis = 1; m = d.y; } else { axis = 2; m = d.z; }
  int dir = m >= 0.0 ? axis : axis + 3;
  float edgePx = (IN - abs(m)) * uScale;
  Cell nb = fetchCell(toCell(cellCenter(h) + DIRS[dir] * S3));
  bool nbWater = nb.ok ? isWater(nb.terr) : true;

  // 地形の記号 (22 px から、34 px で濃さいっぱい)
  if (!water && hexPx >= 22.0) col *= 1.0 + (terrainMark(c.terr, p, uScale) - 1.0) * smoothstep(22.0, 34.0, hexPx);
  // マス目の線 (12 → 22 px で出てくる)
  col = mix(col, col * (water ? 0.92 : 0.87), smoothstep(12.0, 22.0, hexPx) * (1.0 - smoothstep(0.0, 1.0, edgePx)));
  // 岸: 陸の側は暗く、海の側は明るい波打ちぎわ
  if (water != nbWater) {
    if (water) col = mix(col, uSurf, 1.0 - smoothstep(0.0, 1.6, edgePx));
    else col = mix(col, col * 0.55, 1.0 - smoothstep(0.0, 1.1, edgePx));
  }
  // 川 (辺の上)
  if (!water && ((c.river >> uDirBit[dir]) & 1) == 1) {
    // 川の太さ = 辺の両側の大きい方 (0 は 1 とみなす。GAME_RULES 2 章 D3)
    float size = float(max(1, max(c.riverSize, nb.riverSize)));
    // 太さ 1 は 4 → 7 px で出てくる、2 以上はいつも (STYLE 3-3)
    float showR = size >= 2.0 ? 1.0 : smoothstep(4.0, 7.0, hexPx);
    float rw = max(0.6 + 0.5 * size, (0.03 + 0.025 * size) * uScale);
    col = mix(col, uRiver, showR * (1.0 - smoothstep(rw - 1.0, rw, edgePx)));
  }
  // 道路・鉄道 (中心から、つながる辺の真ん中へ。となりのマスが残りの半分を描く)
  if ((c.roads | c.rails) != 0 && hexPx > 7.0) {
    float road = 1e9, rail = 1e9;
    for (int i = 0; i < 6; i++) {
      int b = uDirBit[i];
      float sd = segDist(p, DIRS[i] * IN);
      if (((c.rails >> b) & 1) == 1) rail = min(rail, sd);
      else if (((c.roads >> b) & 1) == 1) road = min(road, sd);
    }
    float a = smoothstep(7.0, 12.0, hexPx);
    // 道路は暗いふちつき、鉄道は暗い線 (STYLE 3-3)
    float roadW = max(1.2, 0.06 * uScale);
    col = mix(col, uLine, 0.5 * a * (1.0 - smoothstep(roadW, roadW + 1.0, road * uScale)));
    col = mix(col, uRoad, a * (1.0 - smoothstep(roadW - 1.0, roadW, road * uScale)));
    float railW = max(1.2, 0.05 * uScale);
    col = mix(col, uRail, a * (1.0 - smoothstep(railW - 1.0, railW, rail * uScale)));
    // 枕木 (20 px から、弱く)
    float tie = step(0.6, fract(length(p) * 7.0)) * smoothstep(20.0, 30.0, hexPx);
    col = mix(col, uRail, 0.6 * a * tie * (1.0 - smoothstep(railW * 2.0 - 1.0, railW * 2.0, rail * uScale)));
  }
  // 国境の内側の帯 (段 E): いちばん近い辺と 2 番目に近い辺。となりが別の国 (か無主地) の陸なら、内側を国の色 60% に
  // 外交の関係のある国 (敵・同盟・不可侵・自国) は、引いた地図からずっと、内側の帯を関係の色にする (岸も。11/16 ユーザーの一覧)
  int rel = water ? 0 : relOf(c.owner);
  if (!water && c.owner > 0 && (hexPx >= 10.0 || rel > 0)) {
    float bandPx = rel > 0 ? clamp(hexPx * 0.16, 1.6, 7.0) : clamp(hexPx * 0.14, 2.0, 7.0);
    float b1 = -1e9, b2 = -1e9; int i1 = 0, i2 = 0;
    for (int i = 0; i < 6; i++) {
      float dd = dot(p, DIRS[i]);
      if (dd > b1) { b2 = b1; i2 = i1; b1 = dd; i1 = i; } else if (dd > b2) { b2 = dd; i2 = i; }
    }
    float inner = 0.0;
    for (int k = 0; k < 2; k++) {
      float ePx = (IN - (k == 0 ? b1 : b2)) * uScale;
      if (ePx >= bandPx) continue;
      int di = k == 0 ? i1 : i2;
      Cell n2 = nb;
      if (di != dir) n2 = fetchCell(toCell(cellCenter(h) + DIRS[di] * S3));
      bool edge = rel > 0 ? (!n2.ok || isWater(n2.terr) || n2.owner != c.owner) : (n2.ok && !isWater(n2.terr) && n2.owner != c.owner);
      if (edge) inner = max(inner, 1.0 - smoothstep(bandPx - 1.0, bandPx, ePx));
    }
    col = rel > 0 ? mix(col, relColor(rel), 0.9 * inner) : mix(col, countryColor(c.owner), 0.6 * inner);
  }
  // 国境 (持ち主) と前線 (支配)
  if (!water && !nbWater) {
    // 前線は戦争中の 2 か国の支配の境だけ。ほかは細い暗い国境 (STYLE 3-3)
    if (nb.ctrl != c.ctrl && atWar(c.ctrl, nb.ctrl)) {
      float fw = clamp(0.08 * uScale, 1.6, 3.5);
      col = mix(col, uFront, 1.0 - smoothstep(fw - 1.0, fw, edgePx));
    } else if (nb.owner != c.owner || nb.ctrl != c.ctrl) {
      float bw = clamp(0.04 * uScale, 0.9, 1.8);
      col = mix(col, uLine, 0.8 * (1.0 - smoothstep(bw - 0.8, bw, edgePx)));
    }
  }
  // 町・都市・首都の印 (中くらいから)
  if (c.site > 0 && hexPx > 4.0) {
    float a = smoothstep(4.0, 7.0, hexPx);
    float s;
    if (c.site == 3) s = star(p, max(0.42, 6.0 * px));
    else if (c.site == 2) s = sdBox(p, max(0.24, 3.0 * px));
    else s = length(p) - max(0.16, 2.0 * px);
    col = mix(col, vec3(0.96, 0.95, 0.92), a * (1.0 - smoothstep(-1.0, 0.0, (s - 1.4 * px) * uScale)));
    col = mix(col, c.site == 3 ? vec3(0.85, 0.2, 0.15) : vec3(0.12, 0.12, 0.14), a * (1.0 - smoothstep(-1.0, 0.0, s * uScale)));
  }
  // 選んだマス
  if (h.y == uSel.y && wrapCol(h.x) == uSel.x) col = mix(col, uSelCol, 1.0 - smoothstep(1.5, 3.0, edgePx));

  outColor = vec4(mix(far, col, k), 1.0);
}`;
