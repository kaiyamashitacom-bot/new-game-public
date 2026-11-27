# 嵐の環 (Stormring)

ブラウザで遊ぶ、リアルタイムの国づくり戦略ゲーム。六角形のマスの架空の世界で、建国・生産・研究・外交・戦争をする。
世界はサーバーの上で動き続け、人のいない国はコンピューターが動かす。

## フォルダ
- `app/` コード (npm workspaces)
  - `packages/sim/` ゲームの中身 (刻みの計算、同じ入力なら必ず同じ結果)
  - `packages/data/` 数値の表・`packages/worldgen/` 世界の地図づくり
  - `web/` 画面 (React + pixi.js)・`server/` サーバー (Cloudflare Workers + Durable Objects)
- `design/` 設計書 (ルールは `design/GAME_RULES.md`)・`world/` 世界・`art/` 絵・`qa/` 検証

## 動かし方
```bash
cd app
npm install
npm test          # 試験
npm run dev        # 画面 (ひとり遊び)
```

## 音
BGM：魔王魂
