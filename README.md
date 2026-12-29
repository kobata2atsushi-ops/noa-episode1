# 『N.O.A.』第1話『起動』／第2話『残響』

iPhone縦画面向けのホラーミステリー探索ADV（データ駆動・画像／スクリプト分離構成）。

## 公開URL
https://kobata2atsushi-ops.github.io/noa-episode1/

## ドキュメント
- [ゲーム進行ルール＆アセット一覧](docs/GAME_RULES_AND_ASSETS.md)
- [第3話（案A）設計書：廃病院『呼び出し音』](docs/EP03_HOSPITAL_PLAN.md)
- [第4話（案B）設計書：団地『404号室』](docs/EP04_APARTMENT_PLAN.md)

## ディレクトリ構成
```text
├── index.html          # 最小限のHTMLシェル（HUD・モーダル・オーバーレイ枠）
├── css/
│   └── style.css       # スタイル・アニメーション
├── js/
│   ├── audio.js        # 共通音響エンジン（雨音・心拍・声色ビープ・ジングル・ピアノ音・推理BGM）
│   ├── minigames.js    # 固有Canvasミニゲーム（mg1 / mg2b / mg4）
│   └── engine.js       # 汎用データ駆動ADVエンジン
├── assets/
│   ├── common/         # 共通ポートレート（face_mio.webp / face_noa.webp）
│   ├── ep01/           # 第1話の背景・カットイン・過去写真・アイテム画像（WebP）
│   └── ep02/           # 第2話の背景・過去写真・記憶CG・アイテム・顔絵画像（WebP）
├── episodes/
│   ├── ep01.json       # 第1話『起動』シナリオ・判定枠・謎解き・残留思念・推理データ
│   └── ep02.json       # 第2話『残響』シナリオ・判定枠・謎解き・残留思念・推理データ
└── docs/
    └── GAME_RULES_AND_ASSETS.md  # ゲーム進行ルール・全アセット一覧
```

## シナリオ編集・新エピソード追加方法
- **既存話の修正**：`episodes/ep01.json` / `episodes/ep02.json` のテキストや判定枠（`x1, y1, x2, y2`）、`assets/epXX/*.webp` の画像を差し替えるだけで反映されます。
- **新エピソードの追加**：`episodes/epXX.json` と `assets/epXX/` を追加すると、`?ep=epXX` で同じエンジンから起動できます。
