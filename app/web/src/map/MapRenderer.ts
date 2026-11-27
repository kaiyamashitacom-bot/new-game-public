// 地図の板を素の WebGL2 で描く。PixiJS と同じ WebGL2 の文脈を分け合う (MapView.ts)。

import { MAP_FS, MAP_VS } from './shader';
import type { ChunkAtlas, Rgb } from './atlas';
import type { Camera } from './camera';
import { LAKE_RGB, MAP_INK, SEA_BANDS } from './colors';

/** 画面の辺の向き (東, 南東, 南西, 西, 北西, 北東) → 辺のビットの番号。
 *  sim の hex.ts の方向 (0 東 / 1 北東 / 2 北西 / 3 西 / 4 南西 / 5 南東) に合わせる */
export const DEFAULT_DIR_BITS = [0, 5, 4, 3, 2, 1];

export class MapRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private u: Record<string, WebGLUniformLocation | null> = {};
  selected: [number, number] = [-1, -1];
  waterMask = 0;
  dirBits = DEFAULT_DIR_BITS;
  bg: Rgb = [0.055, 0.075, 0.1];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = compile(gl, MAP_VS, MAP_FS);
    this.vao = gl.createVertexArray()!;
    for (const n of ['uStat', 'uDyn', 'uAux', 'uOverlay', 'uFog', 'uPage', 'uOver', 'uPal', 'uCam', 'uRes', 'uScale', 'uDpr', 'uCols', 'uRows', 'uCS', 'uSel', 'uTerr', 'uWaterMask', 'uDirBit', 'uBg', 'uWar', 'uRiver', 'uSurf', 'uLine', 'uFront', 'uRoad', 'uRail', 'uSelCol', 'uIce', 'uStorm', 'uShallow', 'uSeaBand', 'uLake'])
      this.u[n] = gl.getUniformLocation(this.prog, n);
  }

  draw(atlas: ChunkAtlas, cam: Camera, pixelW: number, pixelH: number): void {
    const gl = this.gl;
    const { cols, rows } = atlas.width;
    gl.viewport(0, 0, pixelW, pixelH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    const u = this.u;
    gl.uniform2f(u.uCam, cam.cx, cam.cy);
    gl.uniform2f(u.uRes, cam.viewW, cam.viewH);
    gl.uniform1f(u.uScale, cam.scale);
    gl.uniform1f(u.uDpr, pixelW / cam.viewW);
    gl.uniform1i(u.uCols, cols);
    gl.uniform1i(u.uRows, rows);
    gl.uniform1i(u.uCS, atlas.cs);
    gl.uniform2i(u.uSel, this.selected[0], this.selected[1]);
    const terr = new Float32Array(16 * 3);
    atlas.terrainColors.forEach((c, i) => {
      if (i < 16) terr.set([c[0] / 255, c[1] / 255, c[2] / 255], i * 3);
    });
    gl.uniform3fv(u.uTerr, terr);
    gl.uniform1ui(u.uWaterMask, this.waterMask >>> 0);
    gl.uniform1iv(u.uDirBit, this.dirBits);
    gl.uniform1i(u.uOverlay, atlas.overlay === 'supply' ? 1 : atlas.overlay === 'found' ? 2 : 0);
    gl.uniform1i(u.uFog, atlas.fog && atlas.overlay !== 'found' ? 1 : 0);
    gl.uniform3f(u.uBg, this.bg[0], this.bg[1], this.bg[2]);
    const ink = MAP_INK;
    gl.uniform3fv(u.uRiver, ink.river);
    gl.uniform3fv(u.uSurf, ink.surf);
    gl.uniform3fv(u.uLine, ink.line);
    gl.uniform3fv(u.uFront, ink.front);
    gl.uniform3fv(u.uRoad, ink.road);
    gl.uniform3fv(u.uRail, ink.rail);
    gl.uniform3fv(u.uSelCol, ink.select);
    gl.uniform1i(u.uIce, atlas.iceId);
    gl.uniform1i(u.uStorm, atlas.stormId);
    gl.uniform1i(u.uShallow, atlas.shallowId);
    gl.uniform3fv(u.uSeaBand, new Float32Array(SEA_BANDS.flatMap((c) => [c[0] / 255, c[1] / 255, c[2] / 255])));
    gl.uniform3f(u.uLake, LAKE_RGB[0] / 255, LAKE_RGB[1] / 255, LAKE_RGB[2] / 255);
    const tex: [string, WebGLTexture][] = [['uStat', atlas.tStat], ['uDyn', atlas.tDyn], ['uAux', atlas.tAux], ['uPage', atlas.tPage], ['uOver', atlas.tOver], ['uPal', atlas.tPal], ['uWar', atlas.tWar]];
    tex.forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(u[name], i);
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('シェーダー: ' + gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('シェーダー: ' + gl.getProgramInfoLog(p));
  return p;
}
