# 実装者への引き継ぎメモ

コードの地図と、これまでの開発ではまった所をまとめます。2026年12月8日時点の内容です。コードが変わったら、このメモも直してください。

## リポジトリの地図

| 場所 | 役割 |
| --- | --- |
| `public/content/default/default.fods` | 組み込みのゲームの全データ。**唯一の原本**（約1.4MB、24シート）。 |
| `public/content/override/override.fods` | 上書きワークブックのひな形（見出しだけ）。 |
| `public/content/default/assets/audio/` | BGM と効果音（WAV 13個）。 |
| `docs/workbook-format.md` | ワークブックの形式の説明書。人と AI エージェントの両方が読む。 |
| `src/core/types.ts` | ゲームのデータの型（`ContentPack`、`EntityDefinition`、`GameSnapshot` など）。 |
| `src/core/gameProtocol.ts` | コマンド、イベント、保存される状態、各種の上限とバージョン。 |
| `src/core/GameEngine.ts` | ルール本体（約1150行）。移動、攻撃、敵の行動、道具、階の移動、経験値。 |
| `src/core/mapGenerator.ts` | 部屋と通路のマップ生成。 |
| `src/core/geometry.ts` | 方向、距離、視界、経路探索、斜めの角の判定。 |
| `src/core/melee.ts` | 通常攻撃のダメージ幅と会心時の計算。エンジンと戦況欄で共有。 |
| `src/core/seededRandom.ts` | シードつき乱数（xorshift32）。 |
| `src/core/gameSerialization.ts` | セーブとリプレイの検証、内容のハッシュ。 |
| `src/core/itemText.ts` | 道具の名前と効果の日本語の説明。 |
| `src/core/content.ts`、`contentRules.ts` | `ContentCatalog` と、遊べるかどうかの規則。 |
| `src/core/workbook/fods.ts` | `.fods` の読み書き（外部の XML パーサーなし）。 |
| `src/core/workbook/records.ts` | シートを読んで部品（行、フロア、レイアウト、絵）にする。問題はセル単位で報告（約1640行）。 |
| `src/core/workbook/resolve.ts` | 初期と上書きを部品ごとに重ね、だめな上書きは初期値に戻す。 |
| `src/core/workbook/presentation.ts` | 表計算ソフトでの見え方（見出しの保護、色、選択肢の一覧）。ゲームは読まない。 |
| `src/core/workbook/migrate.ts` | 形式バージョン3から4への移行。 |
| `src/core/workbook/edit.ts` | ワークブックを書き換える部品（行、列、フロア、絵、マップ）と、書き戻し。`npm run workbook` が使う。 |
| `src/core/playtestBot.ts` | 自動プレイのボット。`npm run playtest` とテストが使う。 |
| `src/core/fixtures/testWorkbooks.ts` | テスト用のワークブックを組み立てる部品。 |
| `src/scene/RogueScene.ts` | Phaser の描画。イベントを順に演出する。ルールは判断しない。 |
| `src/scene/light.ts`、`src/ui/entrance.ts` | 視界で切り抜く光と影、タイトル背景。ゲームの乱数は使わない。 |
| `src/ui/field.ts` | 視界内の敵・射程・通常ダメージの目安・隣接する敵の向き替え。 |
| `src/ui/chart.ts`、`src/ui/route.ts` | 地図の描画と座標変換、探索済み経路と中断判定。経路は保存せず、実際の1歩ずつを保存する。 |
| `src/ui/hud.ts` | まわりの HTML（状態、装備、バッグ、ログ、各種ダイアログ、タイトル、結果）。 |
| `src/ui/settings.ts` | 設定（ブラウザに保存される好み）。 |
| `src/ui/directionKeys.ts` | 矢印キーと WASD の同時押しを斜め移動にする。 |
| `src/ui/art.ts` | ドット絵を HTML 用の画像にする。絵のない記録の仮の絵。 |
| `src/main.ts` | エンジン、描画、HTML をつなぎ、キー・クリック・タッチをコマンドに変える。 |
| `src/embedded.ts` | 1ファイル版用。ワークブックと音声をスクリプトに埋め込む。 |
| `scripts/validate-content.ts` | `npm run validate:content`。 |
| `scripts/playtest.ts` | `npm run playtest`。自動プレイ。 |
| `scripts/migrate-workbook.ts` | `npm run migrate:workbook`。 |
| `scripts/workbook.ts` | `npm run workbook`。初期ワークブックとひな形を書き換える道具。 |
| `scripts/make-sounds.ts` | `npm run make:sounds`。BGM と効果音8つを波形から合成する。 |
| `schemas/` | セーブとリプレイの JSON Schema。 |
| `.github/workflows/` | `check.yml`（push のたびにテストなど）と `pages.yml`（`main` を GitHub Pages に公開）。 |
| `docs/asset-provenance.md` | ドット絵、音声、ライブラリの出どころ。素材を足したら更新する。 |

## データの流れ

```text
default.fods ─┐
              ├─ parseFods ─ parseWorkbook ─ resolveWorkbooks ─ ContentPack ─ ContentCatalog
override.fods ┘      (fods.ts)   (records.ts)     (resolve.ts)                  (content.ts)
                                                                                    │
キー・パッド・タップ ─ GameCommand ─ GameEngine.dispatch ─ { events, snapshot } ────┤
     (main.ts)                         (GameEngine.ts)                              │
                                                              RogueScene.present(events, snapshot)
                                                              Hud.render({ snapshot, ... })
```

- **読み込み：** `loadGameContent(defaults, override)` が上の流れを全部行います。ブラウザ、`validate:content`、自動プレイ、テストが同じ関数を使います。
- **部品：** `records.ts` は1つのワークブックを「部品」の集まりにします。部品は、一覧シートの1行、あるシナリオの全フロア、`map-NNN` シート、1つの記録の絵、パレットの1キー、`game` シートです。上書きはこの単位で置き換わり、この単位で初期値に戻ります。
- **遊べるかの検査：** 初期ワークブックは全部が検査されます。上書きを重ねた後は、開始シナリオとそれが使うマップ・プレイヤーだけが検査されます（`resolve.ts` の `applyPlayabilityRules`）。
- **記録の ID：** `enemy-004` のように種類と3桁の番号です。絵のキーも同じです。

## エンジンの約束ごと

- **入口は1つ。** すべての入力は `GameEngine.dispatch(command)` を通り、番号つきのイベントの列と、その時点の `snapshot` が返ります。描画はイベントを演出し、最後に `snapshot` に合わせます。
- **乱数。** `randomInt(範囲, 用途, events)` が状態の中の乱数列（冒険の本体の列）から引き、`RandomDrawn` イベントを出します。戦闘、ドロップ、敵のうろつき、ワープはこの列です。階に入る時の生成（マップの形、最初に置く敵と道具）だけは、`deriveSeed(シード, 階の番号)` から作るその階専用の列で行い、イベントは出しません。だから同じシードなら、途中の行動に関係なく同じ階になります。新しい「階の作り」に乱数を使う時は、本体の列ではなく、この階専用の列を使ってください。
- **ターンの進み方。** プレイヤーの行動の後に `endPlayerTurn` が敵の行動、敵の自然発生（`spawnOverTime`）、自然回復、ターン数の更新を行います。自然発生は、その階で過ごしたターン数（状態の `floorStartTurn` から数える）が `spawnTurns` の倍数になった時に、本体の乱数列で敵を選び、見えない場所に置き、`EntitySpawned` イベントを出します。満腹度（状態の `fullness`、プレイヤーに `fullness` がある時だけ）は、ターン数が `hungerTurns` の倍数の時に1減り、`FullnessChanged` イベントを出します。0の間は毎ターンHPが1減り、自然回復しません。向きを変えるだけの操作と、壁や敵にぶつかった移動はターンを進めません。
- **メッセージは状態の一部。** ログの文も状態に入り、セーブの照合に使われます。文言を変えると、同じ操作でも状態が変わります。
- **バージョン。** ルール、乱数の使い方、メッセージ、状態の形のどれかを変えたら `ENGINE_VERSION` を上げます。古いセーブとリプレイは読み込めなくなります（公開前なので許容しています）。
- **セーブ。** `serialize()` はシード、全コマンド、最終状態を書き出します。`GameEngine.restore()` は全コマンドを再生し、最終状態が一致しなければ拒否します。内容のハッシュ（`contentHash`、敵・道具・タイル・マップ・シナリオから作る。音声と絵は含まない）が違うワークブックでは復元できません。
- **中断セーブ。** ブラウザの `localStorage` に、シナリオごとに4つのキー（`open-rogue.run.<シナリオ>.meta`、`.state`、`.tail`、`.summary`）で保存します（`src/ui/suspend.ts`）。`meta` はシード、バージョン、今の階より前のコマンド、`state` は今の階に入った時の状態、`tail` は今の階のコマンドです。毎コマンドで書き換えるのは `tail` と `summary` だけです。再開は `GameEngine.resume()` がチェックポイントから行い、だめなら全コマンドを再生します。コマンドは `src/core/commandCode.ts` の短い表記（`1:6t8aw` のような形）で持ちます。コマンドを足したら、この表記にも足してください（表記を変える時は `COMMAND_CODE_VERSION` を上げる）。
- **スキーマは厳格。** `schemas/` の2つのファイルは、コマンドの種類、道具の効果、カテゴリ、敵の行動の種類、状態の項目を全部列挙していて、知らない項目を拒否します。**コマンド、効果、カテゴリ、状態の項目を足したら、必ず両方のスキーマを直してください。** 2026年9月に「階段を下りる」コマンドを足した時にこれを忘れ、階を移動したセーブが全部復元できなくなっていました（12月7日に修正）。いまは `src/core/playtestBot.test.ts` が組み込みのゲームを1回通して保存・復元するので、同じ漏れはテストで見つかります。
- **`snapshot` は全部見えている。** `snapshot.entities` には視界の外の敵も入っています。隠すのは描画側です。罠のように「知らないはずのもの」を足す時は、`snapshot` に入れないでください。自動プレイも `snapshot` を読みます。

計測値（開発用 PC、2026年12月7日）：

| 項目 | 値 |
| --- | --- |
| `snapshot()` 1回 | 約0.05ミリ秒 |
| 敵のいる階での「待機」1回 | 約0.2ミリ秒 |
| 2,073コマンドのセーブの復元 | 約200ミリ秒（1コマンドあたり約0.1ミリ秒） |
| 5階を通す自動プレイ1回 | 約570ターン、約0.1秒 |
| 99階を通す自動プレイ1回 | 約3万ターン、約3秒（1コマンドあたり、エンジン約0.08ミリ秒、ボット約0.01ミリ秒） |

## ワークブックを変えるとき

### 読み込み側のしくみ

- **一覧シートは見出しの名前で読みます。** 列の順番は自由です。知らない列名や必須の列の欠けは、そのシート全体を使えなくします。だから、**新しい列は必ず省略できる形で足してください**。そうすれば古い上書きワークブックがそのまま読めます。
- **列の定義は `records.ts` の先頭にあります。** `LIST_COLUMNS`（書き出す順）、`REQUIRED_COLUMNS`（必須）、`FLOOR_COLUMNS`、選択肢の一覧（`ENEMY_AI`、`ITEM_CATEGORIES`、`ITEM_EFFECTS`、`MAP_GENERATORS`）。
- **行の読み取りは `FieldReader` を使います。** `reader.integer(列, 最小, 最大, 必須か)`、`reader.choice`、`reader.reference`（他の記録の番号）、`reader.text`、`reader.boolean`。問題はセルの位置と直し方つきで自動的に集まります。
- **`floors` シートは特別です。** `enemies` と `items` の後ろに、`enemy`・`weight` の組と `item`・`weight` の組が繰り返されます。見出しの読み取りは `readFloorsSheet` にあり、今は決まった列名と2種類の組しか受け付けません。
- **絵は `ART_KINDS`（player、enemy、item、tile）ごとです。** 静止画は `item-art` のようなシートに目印の行（`[item 5]`）で積み、アニメーションは `enemy-art-004` のように1枚ずつです。ピクセルは C 列からです。

### 道具の効果を1つ足すと触る場所

`weaponUp` という名前が出てくる場所がそのまま一覧になります。

- `src/core/types.ts`（`ItemEffectType`）
- `src/core/workbook/records.ts`（`ITEM_EFFECTS`、量が要らない効果の一覧）
- `src/core/GameEngine.ts`（`applyItemEffect`、使えない時の扱い）
- `src/core/itemText.ts`（短い要約と説明文）
- `src/ui/hud.ts`（使う前の注意書き `useWarning`）
- `src/scene/RogueScene.ts`（`itemUseEffect` の演出）
- `scripts/playtest.ts`（自動プレイが使うかどうか）
- `schemas/game-save-v3.schema.json`（効果の列挙）
- `docs/workbook-format.md`

場所が多いので、第2段階の最初に効果を1か所の表にまとめます（[stage-2-mechanics.md](stage-2-mechanics.md) の作業 2-0）。

### default.fods の直し方

`default.fods` を作っていたスクリプトは失われました。今後は必ず今のファイルを読んで直します。

- **表計算ソフトで直す：** LibreOffice Calc で開いて編集し、Flat XML ODF Spreadsheet（`.fods`）のまま保存します。LibreOffice が保存したファイルもゲームは同じように読めます（テストあり）。
- **道具で直す：** `npm run workbook -- <コマンド>` が、読み込み、1つの変更、ゲームと同じ手順での検査、書き戻しを行います。検査で問題が出たら何も書きません。書き戻した後、ゲームが読む内容のうち変わった記録の ID を表示します（例：`Changed: enemy-001`）。

  ```sh
  npm run workbook -- row enemies 4 attack=6 name=青スライム        # 行を変える・足す（空の値はセルを消す）
  npm run workbook -- column players bagSize                     # 列を足す（note の前に入る。--after で位置を指定）
  npm run workbook -- floor 2 10 map=3 enemies=8 items=6 enemySpawns=4:3,5:2 itemSpawns=1:5
  npm run workbook -- art-get enemy 4 enemy-4.txt                # 絵を文字で取り出す（ファイル名を省くと画面に出す）
  npm run workbook -- art-set enemy 4 enemy-4.txt                # 文字から絵を描く
  npm run workbook -- layout-get 1 map-1.txt                     # 手描きマップを文字で取り出す
  npm run workbook -- layout-set 1 map-1.txt
  npm run workbook -- --dry-run row enemies 4 attack=6           # 検査と変わる記録の表示だけ
  npm run workbook -- --file override row enemies 4 attack=6     # 上書きのひな形を直す
  ```

  - **対象：** 既定は `default.fods`、`--file override` でひな形の `override.fods`。どちらもその場で書き換えます。ほかのワークブックは `--file <パス>` で読み、結果は必ず `--out <別のファイル>` に書きます（既にあるファイルは `--force` がないと上書きしません）。
  - **絵の文字の形：** 先頭に `size 16`、コマが複数なら `frameRate 4`（省くとコマ数と同じ）。そのあと空行で区切ってコマごとに、1行1ピクセル列の並びを書きます。1文字が1ピクセルで、`.` は透明です。2〜3文字のキーを使う時は、その行をキーごとに空白で区切ります。`#` で始まる行は注釈です。
  - **絵の置き場所：** 1コマで、積み上げ式のシート（`item-art` など）と大きさが同じなら、そこに積みます。複数コマなら `enemy-art-004` のような専用のシートを作り、積み上げ式の方からは消します。同じ記録の絵が2か所に残ることはありません。
  - **マップの文字の形：** `startX 3`、`startY 3`、`grid` の行の後にタイル番号を空白区切りで1行ずつ、`placements` の行の後に `enemy 2 27 22` のような配置を1行ずつ。
  - **新しい列：** 読み込み側（`records.ts`）が知らない列名を足すと、そのシート全体が読めなくなるので、道具は書きません。先に読み込み側に列を足してから使います。
  - **書き戻しの約束：** 何も変えずに書き戻すと、同じバイト列になります（2026年12月8日に一度書き戻して、行末の空セルだけを取り除きました）。LibreOffice で開いて保存し直したファイルも、ゲームは同じ内容として読みます。
- **色の扱い：** 書き戻しでは、パレットの色でピクセルのセルを、タイルの色で手描きマップのセルを塗ります。タイルの色は、ワークブックに書かれていた色（`Tile_N` のスタイル）をそのまま使い、新しく描いたタイルは絵で一番多い色を使います。
- **書き戻しで失われるもの：** セルの値は全部残ります。列幅や色などの見た目は `workbookPresentation` が作り直します。人が LibreOffice で付けた独自の書式は消えます。だから、この方法を使うのは自分たちの `default.fods` とひな形の `override.fods` だけにし、他人の上書きワークブックは上書き保存しないでください（`migrate:workbook` と同じく、別のファイルに書き出します）。
- **大きさの上限：** 1ファイル2,000万文字、2,000シート、1シート2,000行、1,024列です（`WORKBOOK_LIMITS`）。積み上げ式の絵のシートは16ピクセルの絵1つで18行ほど使うので、1シートに100個ほどが上限です。

### LibreOffice での確認

LibreOffice は `C:\Program Files\LibreOffice\program\soffice.exe` にあります。

- **目で見る：** ワークブックを開き、絵とマップのセルに色が付いていること、見出しが保護されていること、選択肢の列に一覧が出ることを確かめます。
- **保存し直したファイルのテスト：** `src/core/workbook/fixtures/libreoffice-saved.fods` は、テスト用のワークブックを LibreOffice で保存し直したものです。形式を変えたら作り直します。
  1. `writeFods({ sheets: bookSheets(libreOfficeFixtureBook()) })` の結果を一時ファイルに書く（数行のスクリプトで足ります。どちらの関数も `src/core/fixtures/testWorkbooks.ts` と `src/core/workbook/fods.ts` にあります）。
  2. `soffice.exe --headless --convert-to fods --outdir <出力先> <一時ファイル>` を実行する。
  3. 出力されたファイルを `libreoffice-saved.fods` に上書きし、`npm test` を通す。
- **知っておくこと：**
  - LibreOffice は、条件付きの色のスタイルを「そのスタイルを使う最初のシート」にしか適用しません。だから `presentation.ts` は絵とマップのシートごとに別名のスタイルを作っています。まとめないでください。
  - ワークブックを開いている間は `.~lock.*#` というファイルができます。開発サーバーと `.gitignore` は無視します。
  - 見出しの行を固定する設定も書き出していますが、ヘッドレス変換では落ちるため、実際に効くかは未確認です。

## 画面まわり

- **視界は固定。** プレイ画面は常に17×11マスです（`RogueScene.ts` の `VIEW_COLUMNS`、`VIEW_ROWS`）。画面の大きさで変わるのはマスの大きさだけです。`main.ts` の `fitView` が計算します。
- **Phaser の入力は切ってあります。** キー、クリック、タッチは DOM のイベントで受け、`main.ts` がコマンドに変えます。
- **リサイズの順番。** `scale.resize()` を先に、`scale.setZoom()` を後に呼びます。逆にすると、ページが裏で読み込まれた時にキャンバスが1×1ピクセルのまま戻りません。
- **HTML は毎ターン作り直しています。** `Hud.render` が状態バー、サイドパネル、ダイアログを `innerHTML` で書き換えます。設定ダイアログだけは、スライダーを動かしている最中に作り直さないよう `renderedModal` で抑えています。高速に何ターンも進める機能（ダッシュなど）を入れる時は、ここが重くないか測ってください。
- **ワークブックの文字は信用しない。** 名前や説明を HTML に入れる時は必ず `escapeHtml` を通します。第3段階で他人のワークブックを読み込むようになるので、新しい表示を足す時は特に守ってください。
- **演出はイベントの順に時間をずらして並べます。** `RogueScene.present` が、プレイヤーの移動、敵の移動、攻撃、ダメージの順に遅延を積みます。知らないイベントは無視され、最後に `syncActors` が全員を `snapshot` の位置に合わせます。途中で現れた敵や道具は、ここで絵が作られます。
- **入力は3通り、コマンドは同じ。** キーボード（`onKey` と `DirectionKeys`）、画面のパッド（`bindPad`、押しっぱなしで繰り返し）、マップのタップ（`bindMapTouch`、触れると向き、離すと1歩）。新しい操作は3通りすべてで使えるようにします。
- **ブラウザに残すもの。** 設定（`settings.ts`）、中断セーブ（`suspend.ts`）、シナリオ別の最高記録（`bestRecords.ts`、`open-rogue.best-record.<シナリオ>`）、最後に選んだシナリオ（`open-rogue.scenario`）。どれも保存できなくても遊べるようにしてあります。読む時は壊れた値を想定してください（最高記録は整数だけ受け付けます）。
- **タイトルのシナリオ。** 開始シナリオと、`listed` が TRUE のシナリオを番号順に出します（`main.ts` の `offered`）。シナリオを切り替えると、同じシードでエンジンを作り直し、`Hud.setGoalTile` で地図の階段の色も切り替えます。
- **設定は好みだけ。** `settings.ts` の項目はブラウザに保存される好みです。ルールや難しさを変える項目は足しません（ワークブックの役目です）。

## 確認の道具

- **テスト用のワークブック。** `testWorkbooks.ts` の `defaultTestBook()` は、5×5の部屋にスライム1体と薬草1つの小さなゲームです。`withChanges((book) => { ... })` で書き換え、`loadTestContent({ defaults, override })` で本物の読み書きと解決を通します。`player()`、`enemy()`、`herb()`、`weapon()`、`armor()`、`roomsMap()`、`smallGrid()` が行やレイアウトを作ります。
- **問題の文言のテスト。** `resolve.test.ts` は英語の文言の一部を見ています。文言を変えたらテストも直します。
- **自動プレイ。** `src/core/playtestBot.ts` の `PlaytestBot.choose` が1手を決めます。回復、装備、強化、雷、食事、見えている道具を拾うこと（袋が一杯なら弱い装備や3つ目の同じ道具を捨てる）、階段探し、未探索への移動、休憩（階段でも、降りる前に休む）を知っています。`playRun(catalog, scenarioId, seed)` が1回分を最後まで遊び、倒した相手（`defeatedBy`）と各階に着いた時のターン、レベル、HP、攻撃、防御（`arrivals`）を返します。数字を比べる時は、同じ `--scenario`、`--runs`、`--seed` で変更前後を取ります。コマンドの上限（8,000 か 階数×1,000 の大きい方）で終わらなかった回は「Unfinished」として別に数えます。ボットは新しい人より上手です。
- **結果の見張り。** `src/core/playtestBot.test.ts` は、組み込みのゲームの1回分を保存・復元・リプレイし、シード1〜5の結末（到達階、ターン数、レベルなど）を `src/core/__snapshots__/playtestBot.test.ts.snap` と比べます。ルールや初期データを意図して変えた時は `npx vitest run -u src/core/playtestBot.test.ts` で記録を更新し、コミットにそう書きます。意図していないのに変わった時は原因を調べます。
- **ブラウザ。** `.claude/launch.json` は追跡していません。無ければ次の内容で作ります。

  ```json
  {
    "version": "0.0.1",
    "configurations": [
      { "name": "open-rogue", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev", "--", "--port", "5180", "--strictPort"], "port": 5180 },
      { "name": "open-rogue-standalone", "runtimeExecutable": "npx", "runtimeArgs": ["vite", "preview", "--mode", "standalone", "--port", "5181", "--strictPort"], "port": 5181 }
    ]
  }
  ```

  公開サイトのようにサブフォルダから動くかを確かめるには、`dist/` を一時フォルダの `<root>/open-rogue/` にコピーし、そのフォルダを静的に配る小さなサーバー（Node の `http` で20行ほど）を設定に足して、`http://localhost:<port>/open-rogue/` を開きます。

- **ブラウザでの確認のこつ。**
  - 画面が裏に回っていると描画が止まり、スクリーンショットが真っ黒になることがあります。その時は DOM の文字（ターン数、ログ、ダイアログの見出し）で確かめます。
  - キャンバスの中の文字は DOM から読めません。演出の確認はスクリーンショットで行います。
  - 特定の場面（階段の上など）を作るには、Node でエンジンを動かしてそこまでの操作列を求め、ブラウザにキー入力として流すと確実です。
  - 合成したタッチのイベントでは `setPointerCapture` が例外を出します。確認の時だけ無効にします。

## ビルドと配布

- **リポジトリと公開サイト：** https://github.com/openceo2025/OpenRogue 、https://openceo2025.github.io/OpenRogue/ 。2025年の Pyxel 版は `openceo2025/OpenRogue-pyxel`（アーカイブ済み、読むだけ）。
- **開発：** `npm run dev`。`public/content/` のファイルを保存するとページが再読み込みされます。
- **通常ビルド：** `npm run build` が `dist/` に出します。ワークブックと音声は別ファイルのままで、スクリプト、ワークブック、音声はページからの相対パスで読み込むので、どのフォルダに置いても動きます。
- **自動チェック：** `.github/workflows/check.yml` が、push とプルリクエストのたびに、テスト、内容チェック、2つのビルド、はじまりの迷宮の自動プレイ30回と果てなき縦穴の5回を行います。
- **公開サイト：** `.github/workflows/pages.yml` が、`main` が変わるたびにテストと内容チェックを通してから `dist/` を GitHub Pages に公開します。リポジトリの設定で Pages の公開元を「GitHub Actions」にする必要があります。公開サイトからは `content/default/default.fods` をそのままダウンロードできます。
- **1ファイル版：** `npm run build:standalone` が `dist-standalone/` に出します。ワークブックは文字列として、音声は data URL として1つのスクリプトに入ります。ファイルを取りに行けない場所（Claude のアーティファクトなど）で動かすためのものです。音声は Phaser のローダーを通さず WebAudio で直接デコードしています。
- **アーティファクト：** オーナーは1ファイル版をアーティファクトとして公開し、リンクでテスターに渡しています。中身は2026年9月19日時点のビルドです。ページは、タイトル、ビルドされた CSS を入れた `<style>`、`<div id="app">`、`game.js` を読む `<script type="module">` だけの HTML と、ビルドされたスクリプトを `game.js` として添えたものでした。**更新はオーナーに頼まれた時だけ**にしてください。
- **大きさ：** 1ファイル版のスクリプトは約3.8MB（gzip で約0.8MB）です。

## 過去にはまった所

- **エンジンのメソッド名。** 公開の `attack()` と内部の `strike()` があります。同じ名前を付けると衝突します。
- **`floors` の参照。** 1つの部品に複数の行が入るので、セルの位置と参照は `rows.N.列名` という名前で持っています。
- **バナーの消え残り。** 裏のタブでは CSS アニメーションが止まるので、タイマーでもクラスを外しています。
- **シェル。** Windows です。Bash のヒアドキュメントに引用符の多いスクリプトを直接書くと壊れます。複雑な編集はスクリプトをファイルに書いてから実行してください。
- **一時ファイル。** 作業用のスクリプトを一時フォルダに置くと、後で消えます。残す価値のあるものは `scripts/` に入れてください。

## 既知の不具合と負債

- 道具の「防具」（`armor`）は、初期データではすべて盾です。
- ワークブックの問題表示、`validate:content` の出力、`migrate:workbook` の出力は英語です。
- シードを URL で指定できるのは最初の1回だけで、画面から指定する手段はありません。
- 音声13個のうち5個（9月に合成）は、作ったスクリプトが失われています。残り8個は `npm run make:sounds` で作り直せます（[docs/asset-provenance.md](../asset-provenance.md)）。
