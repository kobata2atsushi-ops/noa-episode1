# 『N.O.A.』ゲーム進行ルール＆アセット一覧

本ドキュメントは、ホラーミステリー探索ADV **『N.O.A.』** の現行仕様（`episodes/ep01.json`・`episodes/ep02.json`・`js/engine.js`・`js/minigames.js`・`assets/`）をもとに、**ゲーム進行ルール**と**全56ファイルの画像アセット**を整理した正本です。

- **公開URL**: https://kobata2atsushi-ops.github.io/noa-episode1/
- **対象コミット基準**: `12e9fe9`（2026-12-28 時点）

---

## 1. 全体構成（データ駆動）

```text
├── index.html          # HTMLシェル（HUD・会話・モーダル・カメラ・エピソード再生枠）
├── css/style.css       # スタイル・アニメーション（電波別ティント含む）
├── js/
│   ├── audio.js        # WebAudio音響（環境音・心拍・声色ビープ・ジングル・ピアノ音・推理BGM）
│   ├── minigames.js    # 固有Canvasミニゲーム（mg1: 暗闇探索 / mg2b: 鍵穴・錆落とし等 / mg4: 最終撮影）
│   └── engine.js       # 汎用データ駆動ADVエンジン（第1話・第2話共通）
├── episodes/
│   ├── ep01.json       # 第1話『起動』のシナリオ・判定枠・謎解き・残留思念・推理データ
│   └── ep02.json       # 第2話『残響』のシナリオ・判定枠・謎解き・残留思念・推理データ
├── assets/
│   ├── common/         # 共通キャラクター顔絵（2枚）
│   ├── ep01/           # 第1話専用画像（25枚）
│   └── ep02/           # 第2話専用画像（29枚）
└── docs/
    └── GAME_RULES_AND_ASSETS.md  # 本ドキュメント
```

- タイトル画面で **第1話『起動』 (`ep01`)** / **第2話『残響』 (`ep02`)** を切替可能（`?ep=ep01` / `?ep=ep02` でも起動可能）。
- 進行ロジックは原則 `episodes/*.json` で制御し、エンジン（`engine.js`）は共通処理を解釈する。

---

## 2. 共通ゲーム進行ルール

### 2.1 全体フロー

```mermaid
flowchart TD
    A["タイトル画面（話数選択）"] --> B["プロローグ（4ビート / スキップ可）"]
    B --> C["エリア探索（全5エリア）"]
    C --> D["気になる箇所をタップ調査"]
    D --> E["思念反応検知 → 📷 カメラで撮影"]
    E --> F["過去写真 vs 現代比較（間違い探し）"]
    F --> G{"エピソード配列あり？"}
    G -- "あり" --> H["顔絵付きエピソード再生"]
    G -- "なし" --> I["残留思念テキスト・考察表示"]
    H --> C
    I --> C
    D --> J["アイテム取得 / 装備して対象へ使用"]
    J --> K["ミニゲーム / キーパッド / ピアノ解除"]
    K --> C
    C --> L{"条件達成：手紙2通 + 残留思念6/6 + 圏外エリア"}
    L -- "達成" --> M["状況推理モード（全3問）"]
    M --> N["届ける場所へ2通を重ねて届ける（成仏 / 解放ルート解放）"]
    N --> O["クライマックスエリア（魂との対峙・撮影）"]
    C -. "未推理のまま強行" .-> O
    O --> P["最終選択（成仏/解放 or 未成仏封印）"]
    P --> Q["エンディング・ログ復号"]
```

### 2.2 探索・移動ルール
- **前後関係のあるマップ移動**: 任意の場所へワープはできず、`exits` に定義された隣接エリア間のみ移動可能。
- **施錠ゲート（`lockFlag`）**: 鍵やフラグが未解除の間は移動不可（例：第2話の理科室 → 理科準備室は `ep2PrepUnlocked` が必要）。
- **画面タップ探索**: 怪しい箇所はあらかじめマークせず、プレイヤーが背景をタップして調査する。
- **探索ヒント**: 現在の進捗フラグに応じた `hintRules` がガイドテキストを切り替える。
- **会話テキストUI**:
  - 1文字ずつのタイプライター表示（話者ごとに声色ビープ音が変化）。
  - 会話枠は縦幅固定で、背景イラストを圧迫しない。
  - 通常会話・エピソード再生とも **「つぎへ」ボタンは置かず**、会話枠（エピソード再生中は絵も可）をタップして文字送り完了 → 次ページへ進む。最終行の文字送り完了時のみ完了CTAボタンを表示する。

### 2.3 電波状態（オンライン / 微弱 / 圏外）とN.O.A.監視ルール
各エリアには `signal`（`online` / `weak` / `offline`）が設定され、ゲーム全体に影響する。

| 状態 | 表示・演出 | 監視の影響 | 主な制限 / メリット |
| :--- | :--- | :--- | :--- |
| `online` | 青緑系HUD・フレームティント | **N.O.A.監視中** | 手紙／メモ閲覧時に警告バナー・カメラ撮影時に監視通知が出る。状況推理モードは起動不可 |
| `weak` | 黄系HUD | **断続接続** | 通信揺らぎ演出。状況推理モードは起動不可 |
| `offline` | 暗青系HUD（`SIGNAL LOST`） | **監視遮断** | 手紙／メモを安全に閲覧可能。過去写真はローカル退避扱い。**状況推理モードが起動可能** |

- 状況推理モードの解放条件：**必要な手紙2通を取得済み** ＋ **全6枚の残留思念を解析済み（`minEchoForDeduction: 6`）** ＋ **現在地が `offline`（圏外）エリア**。

### 2.4 残留思念の3段階フロー（撮影 → 違い探し → 再生）
1. **調査先行ゲート（`spotEcho`）**:
   - エリアに入った直後はカメラ撮影ボタンは光らない。
   - 対象箇所をタップして調べると思念反応が検知され、`spotEcho` フラグが立って初めてカメラで撮影できる。
2. **撮影 & 間違い探し（`openCameraViewfinder` → `openEchoFlashback`）**:
   - カメラで撮影すると過去写真（`img`）が現像される。
   - 「👁 現代と見比べる」ボタンで現代背景（`presentImg`）と切り替えながら、過去写真上の異変箇所（`inspect.rects`）をタップする。
   - 誤タップ時は `inspect.missHint` で方向を誘導。
   - 正解すると残留思念が獲得（`State.echoAnalyzed[id] = true`）される。
3. **記憶の再生**:
   - `episode` 配列を持つ思念：ヒット演出の後、全画面オーバーレイ（`#echo-ep-overlay`）で**エピソードCG＋左右顔絵付き会話**を再生。終了後に `postActions`（例：理科室の「標本棚の足元を探る」）があれば即座に会話欄のCTAへ表示。
   - `episode` 配列を持たない思念：写真ビュー上で `memoryImg`（未設定時は `img`）と残留ボイス＋澪の考察を表示。
- **アルバム機能**: 獲得済みの写真はアルバムからいつでも見返せる。

### 2.5 アイテム・ミニゲーム・キーパッドルール
- **装備＆使用**: `canEquip: true` のアイテム（鍵・スプレー等）は所持品から構え、対象箇所をタップして使用する。
- **紙もの（`letter` / `reply`）**: 読むと監視状態に応じたバナーが出る。`s3Delivered` 未達成の間は届ける対象に使える。
- **ミニゲーム（`js/minigames.js`）**:
  - `mg1`: 暗闇を手探りでなぞる探索（障害物で心拍上昇、金属感触を長押しで回収）。
  - `mg4`: クライマックスでの最終撮影（`bgImg` を背景に、`IMG_****_SHELL.RAW` または `IMG_****_CURSED.RAW` として保存）。
  - `mg2b`: 鍵のサビ落とし用Canvas実装（`js/minigames.js` に残存。現行 `ep01.json` / `ep02.json` からの直接遷移は未使用）。
- **キーパッド種別（`keypads.*.kind`）**:
  - `phone`: 4桁電話番号入力（第1話・公衆電話）
  - `dial`: 4桁ダイヤル錠（第1話・保管庫 / 第2話・スチール書庫）
  - `piano`: 鍵盤シーケンス入力（第2話・アップライトピアノ、WebAudio `pianoNote` で発音）

### 2.6 状況推理モード・ルート分岐
- 推理モード（`deduction`）では時系列タイムライン（全6件）を眺めながら、**3問の選択問題**に答える。
- 全問正解すると `deductionSolved = true` となり、指定の届け先（`deliverSpotLabel`）に手紙2通を重ねて届ける行動が解放される。
- **2つの結末ルート**:
  - **成仏／解放ルート**（`s3Delivered` 達成後）：自我ノイズ `0%` の抜け殻のみ回収（`SHELL.RAW`）。N.O.A.の思惑（感情燃料の収集）から外れるが、器自体は進む。
  - **未成仏封印ルート**（未達のまま封印選択）：自我ノイズ `98% / 99%` のまま封印（`CURSED.RAW`）。

### 2.7 音響ルール（`js/audio.js`）
- **環境音**: 雨音（`rainMode`：屋外 / `inside` 屋内こもり）。
- **心拍音**: エリアや危険イベントで `bpm` が変動。
- **声色ビープ**: `mio` / `noa` / `spirit` / `aoi` / `narration` 等でピッチ・音色を切替。
- **演出ジングル**: アイテム獲得、思念発見（`memoryEcho`）、衝撃（`revealSting`）、通知（`noaPing`）、金属音（`metalClink`）、推理専用BGM。
- **楽器**: 第2話ピアノは WebAudio シンセで実音（`C4` / `E4` / `G4` 等）を再生。

---

## 3. 第1話『起動』（`ep01`）ルール詳細

- **舞台 / 器**: 廃駅・1997年10月14–15日 ／ 1つ目の器『**右腕のカケラ**』（蒼と律）
- **開始エリア**: `s1`（駅前） ／ **クライマックス**: `s4`（ホーム） ／ **届け先**: 駅務室の伝言箱

### 3.1 エリア接続と電波状態

```mermaid
flowchart LR
    s1["s1 駅前<br/>online"] <--> s2["s2 コンコース<br/>weak"]
    s2 <--> s3["s3 ロッカー室<br/>offline（圏外）"]
    s2 <--> s4["s4 ホーム<br/>online（クライマックス）"]
    s3 <--> s5["s5 駅務室<br/>offline（圏外）"]
```

### 3.2 残留思念（全6枚）・謎解き・アイテム

| ID | 時刻 | 場所 | 現代絵 → 過去写真 | エピソード再生 | 主な役割 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ticket` | 1997.10.14 21:50 | コンコース・券売機 | `scene2_before` → `echo_ticket` | なし | 切符・発車時刻 `2148` のヒント |
| `phone` | 1997.10.14 21:53 | コンコース・公衆電話 | `cut_phone` → `echo_phone` | なし | 公衆電話の経緯（`2148` / `1014`） |
| `locker` | 1997.10.14 21:56 | ロッカー室・4番ロッカー | `scene3_before` → `echo_locker` | なし | 4番ロッカーの理由・`s3PhotoAnalyzed` 解放 |
| `landslide` | 1997.10.15 06:18 | 駅前・土砂崩れ封鎖 | `scene1_idle` → `echo_landslide` | なし | `s3PhotoAnalyzed` 後に駅前で出現。封鎖の真相 |
| `postbox` | 1997.10.14 21:45 | ホーム・赤いポスト | `scene4_before` → `echo_postbox` | なし | 蒼が待っていた証拠 |
| `office` | 1997.10.14 21:47 | 駅務室・伝言箱 | `scene5_office` → `echo_office` | なし | 伝言箱に残された想い |

- **キーパッド**:
  - `payphone`（公衆電話 / `kind: phone`）：正解 `2148` または `1014`
  - `lockbox`（4桁ダイヤル保管庫 / `kind: dial`）：正解 `2148`（最終発車時刻）
- **アイテム**:
  - `key`（ロッカーの鍵 / 装備可） / `spray`（サビ落とし / 装備可） / `letter`（古い手紙 / 届け先で使用可） / `reply`（返事メモ / 届け先で使用可）
- **状況推理（全3問・圏外＝ロッカー室／駅務室）**:
  1. すれ違いと封鎖の真相 → 豪雨で2分遅れて最終を逃し、翌朝土砂崩れで封鎖された
  2. 蒼の本当の気持ち → 怒っておらず、ずっと傘をさして待っていた
  3. 律を救う方法 → 駅務室の「伝言箱」で律の手紙と蒼の返事を重ねて届ける

---

## 4. 第2話『残響』（`ep02`）ルール詳細

- **舞台 / 器**: 旧校舎・2013年8月18日 ／ 2つ目の器『**左腕のカケラ**』（栞と陽菜）
- **開始エリア**: `s1`（旧昇降口） ／ **クライマックス**: `s2`（渡り廊下） ／ **届け先**: 音楽室の譜面台

### 4.1 エリア接続と電波状態

```mermaid
flowchart LR
    s1["s1 旧昇降口<br/>online"] <--> s2["s2 渡り廊下<br/>weak（クライマックス）"]
    s2 <--> s3["s3 理科室<br/>online"]
    s2 <--> s4["s4 音楽室<br/>offline（圏外）"]
    s3 <-->|"要: ep2PrepUnlocked（準備室の鉄鍵）"| s5["s5 理科準備室<br/>offline（圏外）"]
```

### 4.2 残留思念（全6枚）・エピソード再生・謎解き

| ID | 時刻 | 場所 | 現代絵 → 過去写真 → 記憶CG | エピソード再生 | 主な違い探しポイント |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `entrance` | 2013.08.18 19:18 | 旧昇降口・下駄箱 | `ep02_s1_entrance` → `ep02_photo_entrance` → `ep02_echo_entrance` | **4カット**（`face_shiori`, `face_hina`, `face_mio`） | 左側の半開きの下駄箱（ゴムの描き込み無し） |
| `corridor` | 2013.08.18 19:22 | 渡り廊下・中央 | `ep02_s2_corridor` → `ep02_photo_corridor` → `ep02_echo_corridor` | **5カット**（`face_hina_worried`, `face_shiori_smile`, `face_mio`） | 左腕を掴む2人と髪留め（ゴムの描き込み無し） |
| `science` | 2013.08.18 19:28 | 理科室・黒板前 | `ep02_s3_science` → `ep02_echo_science` | なし | 黒板の文字と右奥の準備室の光 |
| `accident` | 2013.08.18 19:31 | 理科室・標本棚前 | `ep02_s3_science` → `ep02_photo_accident` → `ep02_echo_accident` | **5カット**（`face_hina_scared`, `face_shiori_hurt`, `face_mio`） | 現代には無い床の**割れた標本瓶とガラス破片**（`x:62–79, y:74–91`） |
| `music` | 2013.08.18 19:36 | 音楽室・ピアノ | `ep02_s4_music` → `ep02_photo_music` → `ep02_cut_2013` / `ep02_echo_music` | **5カット**（`face_shiori_laugh`, `face_hina_laugh`, `face_hina_worried`, `face_shiori_hurt`, `face_mio`） | 鍵盤上の光る音符 `♪ ド ♪ ミ ♪ ソ`（半透明二重露光無し） |
| `prep` | 2013.08.18 19:45 | 理科準備室・鉄机 | `ep02_s5_prep` → `ep02_echo_prep` | なし | 現代では消えている試作端末 `N.O.A. v0.12` |

- **キーパッド / ミニゲーム**:
  - `mg1`（理科室・標本棚の足元）：暗闇のガラス破片の間から `準備室の鉄鍵` を回収
  - `piano`（音楽室 / `kind: piano`）：正解シーケンス **`["C4", "E4", "G4"]`（ド → ミ → ソ）**
  - `cabinet`（理科準備室・スチール書庫 / `kind: dial`）：正解 **`0818`**（肝試しの日付）
  - `mg4`（渡り廊下・クライマックス撮影）：`ep02_s2_soul` を背景に保存（`IMG_2013_SHELL.RAW` / `IMG_2013_CURSED.RAW`）
- **アイテム**:
  - `hairtie`（青い鈴のゴム / 装備不可） / `key`（準備室の鉄鍵 / 装備可 → 理科室の右端鉄扉に使用） / `letter`（栞の隠した手紙） / `reply`（陽菜の楽譜メモ）
- **状況推理（全3問・圏外＝音楽室／理科準備室）**:
  1. 肝試しの少女と『左腕の傷』の真相 → 小学生の姉（栞）がガラスから陽菜を庇って切った
  2. 13年間すれ違った2人の想い → 互いに責めておらず、手紙と楽譜メモを残したが封鎖で届かなかった
  3. N.O.A.の狙いと解放方法 → 試作機が栞の恐怖を記録。圏外の音楽室の『譜面台』に2通を重ねて解放する

---

## 5. 画像アセット全一覧（全56ファイル）

※ 欠損・完全未使用ファイルはいずれも **0件** です。

### 5.1 共通アセット（`assets/common/`・2ファイル）

| ファイル名 | 解像度 | サイズ | JSONキー | 用途・参照話数 |
| :--- | :--- | :--- | :--- | :--- |
| `face_mio.webp` | 256×256 | 6.8KB | `face_mio` | 主人公・天野澪 顔絵（左枠） / ep01, ep02 |
| `face_noa.webp` | 256×256 | 7.0KB | `face_noa` | N.O.A. 顔絵（右枠） / ep01, ep02 |

### 5.2 第1話アセット（`assets/ep01/`・25ファイル）

| カテゴリ | ファイル名 | 解像度 | サイズ | JSONキー | 用途・備考 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 背景（現在） | `scene1_idle.webp` | 960×540 | 50.5KB | `scene1_idle` | `s1` 駅前（タイトル背景・`landslide` 現代側） |
| 背景（現在） | `scene2_before.webp` | 960×540 | 33.1KB | `scene2_before` | `s2` コンコース（`ticket` 現代側） |
| 背景（現在） | `scene3_before.webp` | 960×540 | 39.0KB | `scene3_before` | `s3` ロッカー室・初期（封筒あり / `locker` 現代側） |
| 背景（現在） | `scene3_empty.webp` | 960×540 | 37.0KB | `scene3_empty` | `s3` ロッカー室・手紙取得後 |
| 背景（現在） | `scene3_clear.webp` | 960×540 | 38.0KB | `scene3_clear` | `s3` ロッカー室・成仏／配達後 |
| 背景（現在） | `scene3.webp` | 960×540 | 36.9KB | `scene3` | `s3` ロッカー室・解錠演出カット（4番ロッカー開封） |
| 背景（現在） | `scene4_before.webp` | 960×540 | 43.0KB | `scene4_before` | `s4` ホーム・通常（`postbox` 現代側） |
| 背景（現在） | `scene4.webp` | 960×540 | 43.5KB | `scene4` | `s4` ホーム・魂出現（`s4Special.imgSoul`） |
| 背景（現在） | `scene5_office.webp` | 960×540 | 44.3KB | `scene5_office` | `s5` 駅務室（`office` 現代側） |
| プロローグ | `pro_street.webp` | 960×540 | 50.1KB | `pro_street` | 導入・雨の路地 |
| プロローグ | `pro_sister.webp` | 960×540 | 62.6KB | `pro_sister` | 導入・姉（栞）の記憶 |
| プロローグ | `pro_phone_map.webp` | 960×540 | 51.1KB | `pro_phone_map` | 導入・スマホの地図 |
| カットイン | `cut_usb.webp` | 880×495 | 47.5KB | `cut_usb` | 拾った黒いUSB |
| カットイン | `cut_phone.webp` | 880×495 | 34.3KB | `cut_phone` | 公衆電話アップ（`phone` 現代側兼用） |
| カットイン | `cut_1997.webp` | 960×540 | 70.7KB | `cut_1997` | 配達完了カット（`delivery.cutImage`） |
| カットイン | `cut_think.webp` | 880×495 | 37.9KB | `cut_think` | 状況推理モード背景（**ep02でも共用**） |
| 過去写真 | `echo_ticket.webp` | 960×540 | 61.6KB | `echo_ticket` | 残留思念 `ticket`（1997.10.14 21:50） |
| 過去写真 | `echo_phone.webp` | 960×540 | 57.0KB | `echo_phone` | 残留思念 `phone`（1997.10.14 21:53） |
| 過去写真 | `echo_locker.webp` | 960×540 | 53.0KB | `echo_locker` | 残留思念 `locker`（1997.10.14 21:56） |
| 過去写真 | `echo_landslide.webp` | 960×540 | 82.7KB | `echo_landslide` | 残留思念 `landslide`（1997.10.15 06:18） |
| 過去写真 | `echo_postbox.webp` | 960×540 | 59.5KB | `echo_postbox` | 残留思念 `postbox`（1997.10.14 21:45） |
| 過去写真 | `echo_office.webp` | 960×540 | 51.6KB | `echo_office` | 残留思念 `office`（1997.10.14 21:47） |
| アイテム | `item_key.webp` | 759×427 | 33.1KB | `item_key` | ロッカーの鍵 |
| アイテム | `item_spray.webp` | 759×427 | 21.5KB | `item_spray` | サビ落としスプレー |
| アイテム | `item_reply.webp` | 759×427 | 33.1KB | `item_reply` | 蒼の返事メモ |

### 5.3 第2話アセット（`assets/ep02/`・29ファイル）

| カテゴリ | ファイル名 | 解像度 | サイズ | JSONキー | 用途・備考 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 背景（現在） | `ep02_s1_entrance.webp` | 1280×720 | 125.4KB | `ep02_s1_entrance` | `s1` 旧昇降口（`entrance` 現代側） |
| 背景（現在） | `ep02_s2_corridor.webp` | 1280×720 | 106.9KB | `ep02_s2_corridor` | `s2` 渡り廊下（タイトル背景・`corridor` 現代側） |
| 背景（現在） | `ep02_s2_soul.webp` | 1280×720 | 111.6KB | `ep02_s2_soul` | `s2` 渡り廊下・左腕の魂（`s4Special.imgSoul`・`mg4.bgImg`） |
| 背景（現在） | `ep02_s3_science.webp` | 1280×720 | 129.4KB | `ep02_s3_science` | `s3` 理科室・現代（**床のガラス破片なし**） |
| 背景（現在） | `ep02_s4_music.webp` | 1280×720 | 97.1KB | `ep02_s4_music` | `s4` 音楽室・現代（`music` 現代側） |
| 背景（現在） | `ep02_s5_prep.webp` | 1280×720 | 112.1KB | `ep02_s5_prep` | `s5` 理科準備室・現代（`prep` 現代側） |
| プロローグ | `ep02_pro_kids.webp` | 1280×720 | 86.3KB | `ep02_pro_kids` | 導入・肝試しの2人（後ろ姿） |
| カットイン／記憶 | `ep02_cut_2013.webp` | 1280×720 | 133.9KB | `ep02_cut_2013` | 2人の笑顔の連弾（`music` エピソードCG・`memoryImg`） |
| 過去写真 | `ep02_photo_entrance.webp` | 1280×720 | 166.7KB | `ep02_photo_entrance` | `entrance` 過去写真（半開きの下駄箱のみ強調） |
| 過去写真 | `ep02_photo_corridor.webp` | 1280×720 | 138.1KB | `ep02_photo_corridor` | `corridor` 過去写真（クリーンな後ろ姿・ゴム無し） |
| 過去写真 | `ep02_photo_accident.webp` | 1280×720 | 140.1KB | `ep02_photo_accident` | `accident` 過去写真（**床に割れた標本瓶と破片あり**） |
| 過去写真 | `ep02_photo_music.webp` | 1280×720 | 158.1KB | `ep02_photo_music` | `music` 過去写真（`♪ ド ♪ ミ ♪ ソ`・二重露光無し） |
| 記憶CG／過去写真 | `ep02_echo_entrance.webp` | 1280×720 | 131.0KB | `ep02_echo_entrance` | `entrance` エピソードCG（`memoryImg`） |
| 記憶CG／過去写真 | `ep02_echo_corridor.webp` | 1280×720 | 118.5KB | `ep02_echo_corridor` | `corridor` エピソードCG（`memoryImg`） |
| 過去写真 | `ep02_echo_science.webp` | 1280×720 | 117.0KB | `ep02_echo_science` | `science` 過去写真（黒板名・準備室の光） |
| 記憶CG | `ep02_echo_accident.webp` | 1280×720 | 107.9KB | `ep02_echo_accident` | `accident` エピソードCG（2人＋左腕の傷＋鍵） |
| 記憶CG | `ep02_echo_music.webp` | 1280×720 | 116.0KB | `ep02_echo_music` | `music` エピソードCG（夜のピアノと `ド・ミ・ソ`） |
| 過去写真 | `ep02_echo_prep.webp` | 1280×720 | 121.8KB | `ep02_echo_prep` | `prep` 過去写真（`N.O.A. v0.12` 試作端末） |
| アイテム | `ep02_item_hairtie.webp` | 1280×720 | 77.5KB | `ep02_item_hairtie` | 青い鈴のヘアゴム（※ `letter` でも暫定共用） |
| アイテム | `ep02_item_key.webp` | 1280×720 | 103.1KB | `ep02_item_key` | 理科準備室の鉄鍵 |
| アイテム | `ep02_item_score.webp` | 1280×720 | 100.2KB | `ep02_item_score` | 陽菜の楽譜裏メモ（`reply`） |
| 顔絵（栞） | `face_shiori.webp` | 256×256 | 11.1KB | `face_shiori` | 栞・通常（`entrance`） |
| 顔絵（栞） | `face_shiori_smile.webp` | 256×256 | 10.7KB | `face_shiori_smile` | 栞・微笑み（`corridor`） |
| 顔絵（栞） | `face_shiori_hurt.webp` | 256×256 | 9.7KB | `face_shiori_hurt` | 栞・苦痛／我慢（`accident`, `music`） |
| 顔絵（栞） | `face_shiori_laugh.webp` | 256×256 | 13.0KB | `face_shiori_laugh` | 栞・満面の笑み（`music`） |
| 顔絵（陽菜） | `face_hina.webp` | 256×256 | 11.0KB | `face_hina` | 陽菜・通常（`entrance`） |
| 顔絵（陽菜） | `face_hina_worried.webp` | 256×256 | 11.4KB | `face_hina_worried` | 陽菜・不安（`corridor`, `music`） |
| 顔絵（陽菜） | `face_hina_scared.webp` | 256×256 | 12.1KB | `face_hina_scared` | 陽菜・怯え（`accident`） |
| 顔絵（陽菜） | `face_hina_laugh.webp` | 256×256 | 12.0KB | `face_hina_laugh` | 陽菜・満面の笑み（`music`） |

---

## 6. 今後の命名規則・アセット規格（第3話以降向け）

第2話で確立した3段階フローを標準とする場合、1話あたりの基本アセット構成は以下を目安とします。

| 種別 | 命名規則 | 推奨規格 | 1話あたり目安 |
| :--- | :--- | :--- | :--- |
| 背景（現在） | `epXX_sN_<place>.webp` | 1280×720（16:9）WebP | 5〜6枚（＋魂出現版1枚） |
| 過去写真（間違い探し） | `epXX_photo_<echoId>.webp` | 1280×720（16:9）WebP | 最大6枚（現代背景と**構図完全一致**させる） |
| エピソードCG（記憶） | `epXX_echo_<echoId>.webp` | 1280×720（16:9）WebP | エピソード再生を行う数（目安4〜6枚） |
| プロローグ／カットイン | `epXX_pro_*.webp` / `epXX_cut_*.webp` | 1280×720（16:9）WebP | 1〜3枚 |
| アイテム | `epXX_item_<id>.webp` | 1280×720（16:9）WebP | 3〜4枚 |
| キャラクター顔絵 | `face_<char>[_<expr>].webp` | 256×256（1:1）WebP | 登場人物×表情2〜4種 |

---

## 7. 現在の整理・改善ポイント（メモ）

現時点で仕様・アセット間に大きな不整合や欠損はありませんが、今後のブラッシュアップ候補として以下をメモします。

1. **専用アイテム絵の未制作分**:
   - `ep01` の `items.letter`（古い手紙）は `img: null`（テキストモーダル中心）。
   - `ep02` の `items.letter`（栞の隠した手紙）は `ep02_item_hairtie` を暫定流用中。
2. **第1話の3段階エピソード再生化**:
   - 第2話は `entrance` / `corridor` / `accident` / `music` の4つに顔絵付きエピソード再生が対応済み（残り `science` / `prep`）。
   - 第1話は全6つとも写真ビュー上の考察表示（`episode` 未設定）。必要なら同じ方式で横展開可能。
3. **共通アセットの整理**:
   - `cut_think.webp`（推理モード背景）は `assets/ep01/` にあるまま `ep02.json` からも参照中。`assets/common/` へ移すと構成がより綺麗になる。
4. **画像解像度の差**:
   - `ep01` は `960×540` / `880×495` / `759×427` 混在、`ep02` は `1280×720` に統一済み。
5. **容量目安**:
   - 共通（2枚）約0.01MB、第1話（25枚）約1.15MB、第2話（29枚）約2.53MB（全56ファイル合計 約3.69MB）。モバイル通信では十分軽量だが、今後話数が増える場合は必要話数のみプリロードを維持するのが安全。
