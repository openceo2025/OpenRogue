# 素材の出どころ

Open Rogue に含まれる素材と、ビルドに組み込まれるライブラリの出どころの記録です。素材を足したり作り直したりしたら、ここを更新してください。

## ライセンス

このリポジトリのコード、ワークブック、ドット絵、音声は、すべて [MIT ライセンス](../LICENSE)です。

## ドット絵

- **場所：** `public/content/default/default.fods` の絵のシート（`item-art`、`tile-art`、`player-art-001`、`enemy-art-001` など）。
- **作り方：** 2026年9月、このプロジェクトのために AI（Claude）の支援で描きました。外部の画像や素材は使っていません。
- **矢の絵**　2026年12月28日に Codex がこのゲーム用に描いた16×16のドット絵です。木・鉄・銀の矢（道具26〜28）は既存の共通パレットを使用しています。MITライセンスです。
- **草と巻物、稽古場**　同日、Codex が道具29〜34と主人公2を既存の絵の色違いとして作り、マップ14・15をワークブック上に配置しました。元の絵と共通パレットはこのプロジェクトのものです。外部素材は使っていません。いずれもMITライセンスです。
- **仮の絵：** 絵のない記録に出る「？」の絵は `src/ui/art.ts` にあります。同じくこのプロジェクトで描いたものです。

- **画面演出：** タイトルの月夜の門（`src/ui/entrance.ts`）、壁の光や影（`src/scene/light.ts`）、照準や地図は2026年12月、このプロジェクト用にコードで描いたものです。外部素材は使っていません。プレイヤーや地形などの絵は従来どおりワークブックから読み込みます。

## 音声

すべて `public/content/default/assets/audio/` にある、22,050Hz・16ビット・モノラルの WAV です。外部の音源やサンプルは使っていません。

| ファイル | 使われる場面 | 作り方 |
| --- | --- | --- |
| `bgm-dungeon.wav` | ダンジョンの BGM（ループ） | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-attack.wav` | 自分の攻撃が当たった | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-hit.wav` | 敵の攻撃を受けた | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-defeat.wav` | 敵をたおした | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-item.wav` | 道具を使った | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-message.wav` | 冒険の始まり・経路移動中の発見 | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-clear.wav` | 脱出成功 | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-gameover.wav` | ゲームオーバー | 2026年12月、`scripts/make-sounds.ts` で合成 |
| `se-swing.wav` | 攻撃が空振りした | 2026年9月、このプロジェクトのスクリプトで合成（スクリプトは残っていない） |
| `se-equip.wav` | 装備した・外した | 同上 |
| `se-pickup.wav` | 道具を拾った | 同上 |
| `se-levelup.wav` | レベルが上がった | 同上 |
| `se-stairs.wav` | 階段を下りた | 同上 |

- **作り直した経緯：** 2026年7月の最初のコミットにあった8つの音は、作り方の記録がなく、出どころが分かりませんでした。公開の前に、オーナーの指示で2026年12月8日に作り直し、元の音は使っていません。
- **作り直し方：** `npm run make:sounds` が上の表の「2026年12月」の8つを書き出します。乱数は種が固定されているので、何度実行しても同じファイルになります。`--only se-hit` で1つだけ、`--out <フォルダ>` で別の場所に書き出せます。
- **9月の5つ：** このプロジェクトのために波形から合成したものですが、そのスクリプトは一時フォルダごと失われました。作り直す時は `scripts/make-sounds.ts` に定義を足してください。

## ビルドに組み込まれるライブラリ

| ライブラリ | ライセンス | 用途 |
| --- | --- | --- |
| phaser 3.90 | MIT | 描画と音声 |
| eventemitter3 | MIT | phaser が使う |
| ajv 8 | MIT | セーブとリプレイの検証 |
| fast-deep-equal、json-schema-traverse、require-from-string | MIT | ajv が使う |
| fast-uri | BSD-3-Clause | ajv が使う |

開発にだけ使うもの（TypeScript、Vite、Vitest、tsx）はビルドに含まれません。
