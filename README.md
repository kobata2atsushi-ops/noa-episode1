# 『N.O.A.』第1話『起動』

iPhone縦画面向けのホラーミステリー探索ADV（データ駆動・画像／スクリプト分離構成）。

## 公開URL
https://kobata2atsushi-ops.github.io/noa-episode1/

## ディレクトリ構成
```text
├── index.html          # 最小限のHTMLシェル（HUD・モーダル・オーバーレイ枠）
├── css/
│   └── style.css       # スタイル・アニメーション
├── js/
│   ├── audio.js        # 共通音響エンジン（雨音・心拍・声色ビープ・ジングル・推理BGM）
│   ├── minigames.js    # 固有Canvasミニゲーム（MG1 / MG2b / MG4）
│   └── engine.js       # 汎用データ駆動ADVエンジン
├── assets/
│   ├── common/         # 共通ポートレート（face_mio.webp / face_noa.webp）
│   └── ep01/           # 第1話の背景・カットイン・アイテム画像（WebP）
└── episodes/
    └── ep01.json       # 第1話のシナリオ・エリア・判定枠・謎解き・残留思念・推理データ
```

## シナリオ編集・第2話の追加方法
- **第1話の修正**：`episodes/ep01.json` のテキストや判定枠（`x1, y1, x2, y2`）、`assets/ep01/*.webp` の画像を差し替えるだけで反映されます。
- **新エピソードの追加**：`episodes/ep02.json` と `assets/ep02/` を追加すると、`?ep=ep02` で同じエンジンから起動できます。
