# 画像修正・生成 TODO リスト

> 画像生成（Nano Banana 3）のクォータ制限解除後（目安：**2027年1月1日 08:48 JST ごろ**）に実施する画像修正・本番差し替えタスクのまとめです。  
> プレイ中の **`?edit=1` → `絵コメント` タブ** で追加メモが出たら、ここに随時追記していきます。

---

## 1. 第3話『呼び出し音』（`assets/ep03/`）— 修正対象（4枚）

> **方針**: `ep03_echo_*`（エピソード再生CG）は **「2006年当時・稼働中だった清潔な病院」** として描く。  
> 前回は現代の廃墟絵を参照したため、壁の剥がれ・ひび・錆・割れ窓・カビまで引き継いでしまったので、**廃墟の背景参照は外す（またはレイアウトのみ参考にし、質感は完全に現役病院へ刷新する）**。

| 状態 | ファイルパス（`images` キー） | 修正内容 | 参照・生成メモ |
| :--- | :--- | :--- | :--- |
| `[ ]` | `assets/ep03/ep03_echo_board.webp` (`ep03_echo_board`) | **304号室・改ざんシーン**：現代と同じ廃墟感を無くし、2006年稼働中の清潔な病室（剥がれ・ひび・錆なし、綺麗なシーツと点滴台、割れていない雨の窓、明るい蛍光灯）にする | キャラ参照は `face_nao.webp` のみ。看護師長が `02:14` に二重線を引き `02:35` と書く構図は維持 |
| `[ ]` | `assets/ep03/ep03_echo_callbtn.webp` (`ep03_echo_callbtn`) | **304号室・佐伯の最期**：壁の剥がれ・汚れ・割れ窓・錆びたベッド柵を無くし、清潔な現役病室で静かにコールボタンを押すシーンへ修正 | キャラ参照は `face_toru.webp` のみ。夜間消灯後の青白い窓明かり＋赤いLED glow は維持 |
| `[ ]` | `assets/ep03/ep03_echo_drawer.webp` (`ep03_echo_drawer`) | **地下霊安室・奈央の涙**：カビ・タイルの欠け・水汚れ・サビを無くし、稼働中で冷たく清潔なステンレス保冷庫と白いタイル壁へ修正 | キャラ参照は `face_nao.webp` のみ。予備鍵とカルテ原本を抱える構図は維持 |
| `[ ]` | `assets/ep03/ep03_echo_monitor.webp` (`ep03_echo_monitor`) | **地下霊安室・`N.O.A. MED v0.04`**：荒れた廃墟タイル・埃・サビを無くし、2006年当時に裏で稼働していた清潔な霊安室＆綺麗なステンレス台車上の試作機として再生成 | `N.O.A. MED v0.04` の画面表記と心電波形・黒いケーブルの演出は維持 |

### 確認・任意候補（第3話）
- `[ ]` `assets/ep03/ep03_echo_reception.webp` (`ep03_echo_reception`)：おおむね綺麗だが、奥の壁・ガラスの汚れが気になる場合は併せて清潔感寄りに微調整。
- `[ ]` `assets/ep03/ep03_echo_lamp.webp` (`ep03_echo_lamp`)：おおむね綺麗だが、壁の剥がれ・ヒビを減らすか確認。
- **据え置き方針**：`assets/ep03/ep03_photo_*.webp`（6枚・間違い探し用過去写真）は、現代絵と1:1比較する仕様のため「現代の廃墟に過去の1点だけ写り込む心霊写真」のまま維持。

---

## 2. 第4話『404号室』（`assets/ep04/`）— 本番生成完了（29枚）

> 全29枚を AI Studio API（`gemini-nano-banana-3`）で本番生成し、目視確認・当たり判定同期まで完了済み。  
> **第3話の教訓を反映**：`ep04_echo_*.webp`（6枚）は廃墟絵を参照せず、**「2019年当時・入居者が普通に暮らしていた清潔でリアルな団地」** として生成。

- `[x]` 背景（現代・6枚）：`ep04_s1_posts`, `ep04_s2_hallway`, `ep04_s2_soul`, `ep04_s3_room404`, `ep04_s4_closet`, `ep04_s5_balcony`（`ep04_s5_balcony` の仕切り板表記を「非常時・蹴破り戸」に修正、`ep04_s2_soul` は `face_yui.webp` 参照で結衣本人として再生成済み）
- `[x]` 過去写真（1:1 間違い探し・6枚）：`ep04_photo_mailbox`, `ep04_photo_hallway`, `ep04_photo_footprint`, `ep04_photo_calendar`, `ep04_photo_balcony`, `ep04_photo_closet`
- `[x]` エピソードCG（6枚・**2019年現役の団地質感**）：`ep04_echo_mailbox`, `ep04_echo_hallway`, `ep04_echo_footprint`, `ep04_echo_calendar`, `ep04_echo_balcony`, `ep04_echo_closet`（`ep04_echo_mailbox` の重複 `403` 表記を `400` に修正済み）
- `[x]` プロローグ／成仏カット（2枚）：`ep04_pro_doorscope`, `ep04_cut_chain_open`（人物なし・夜明けの開放廊下）
- `[x]` アイテム（3枚）：`ep04_item_key`, `ep04_item_notebook`, `ep04_item_sd`
- `[x]` 顔絵（6枚・`256×256`）：`face_yui`, `face_yui_tense`, `face_yui_panic`, `face_yui_cry`, `face_yui_relief`, `face_neighbor_shadow`
- `[x]` 生成後：`episodes/ep04.json` の当たり判定座標（`zones`・`inspect.rects`・`markerX/Y`・`ghostSpot`）を実画像に合わせて同期し、オーバーレイ画像で目視確認。

---

## 3. 追加コメント用メモ欄

- 第4話・プロローグ増カット用の追加イラスト候補（現状は既存絵を仮割り当て・後日作成予定）
  - `[ ]` `ep04_pro_return`（仮）：`prologue.beats[2]` 帰宅して鍵とチェーンを掛けた直後の清潔な2019年404号室玄関カット（現在は `ep04_s3_room404` を流用）
  - `[ ]` `ep04_pro_mailslot`（仮）：`prologue.beats[4]` 玄関ドアの横長フラップ式ドアポストの隙間から外側の目・暗闇が覗き込む恐怖クローズアップ（現在は `ep04_echo_footprint` を流用）
  - `[ ]` `ep04_pro_balcony_storm`（仮）：`prologue.beats[5]` 台風前夜の2019年ベランダで強風に吹き戻されるカット（現在は `ep04_s5_balcony` を流用）
  - `[ ]` `ep04_pro_noa_lock`（仮）：`prologue.beats[6]`〜`[7]` 110番画面を塞ぐ `N.O.A. β` 偽警告のスマホ手元カット（現在は `ep04_echo_closet` / `ep04_photo_closet` を流用）

---

## 4. 第4話『404号室』— 世界観・アセット統一やり直し（方針確定）

- **A1 / B1（建物テイスト統一）**：**築20年くらいの単身者向けマンション（`みどり丘マンション`）** へ統一する。
  - 2019年当時：24歳女性が普通に住んでいる清潔な1Kマンション（フローリング・木製収納・オートロック風ロビー・モダンなインターホン）。
  - 現代：閉鎖・無人で照明が落ちた薄暗いマンション（昭和ボロボロ廃墟にはしない）。
- **A4（玄関ドアポスト形状統一）**：`ep04_s3_room404`・`ep04_photo_footprint`・`ep04_echo_footprint` すべて **「横長フラップ式（外から押し開けるとスリットになる一般的なドアポスト）」** に統一。
- **A1（集合ポスト統一）**：`ep04_s1_posts`・`ep04_photo_mailbox`・`ep04_echo_mailbox` の段数・列数（401〜408）・ロビー構造を1種類に統一。
- **A2（保留）**：`ep04_echo_hallway`（および `ep04_photo_hallway`）の **ドア下の隙間演出** は方向性を検討中のため **保留（未変更）**。
- 再生成状況（A2以外・10枚完了、当たり判定オーバーレイ確認済み）：
  - `[x]` `ep04_s1_posts` → `ep04_photo_mailbox` → `ep04_echo_mailbox`（築20年マンションの集合ポスト `401〜408` 2段×4列で3枚完全統一）
  - `[x]` `ep04_s3_room404` → `ep04_photo_footprint` / `ep04_photo_calendar`（フローリング1K＋横長フラップ式ドアポストで `ep04_echo_footprint` / `ep04_echo_calendar` と整合）
  - `[x]` `ep04_s4_closet` → `ep04_photo_closet`（築20年マンションの木製収納質感で `ep04_echo_closet` と整合）
  - `[x]` `ep04_s5_balcony` → `ep04_photo_balcony`（築20年マンションの奥行きベランダ・隔て板・階下の通りで `ep04_echo_balcony` と整合）
  - `[ ]` ※保留：`ep04_s2_hallway` / `ep04_s2_soul` / `ep04_photo_hallway` / `ep04_echo_hallway`（A2のドア下隙間演出が決まり次第まとめて統一）


