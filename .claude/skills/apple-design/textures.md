# 質感の素材集と「作り物に見えない」ための手順

apple-design スキルの付録。RRPoker の全面リデザイン(2026-12-28)で使い、Poker ART とも共有する。
見た目の素材だけの話で、使うかどうか・どの色で使うかは各アプリの CLAUDE.md の配色が優先。
**このファイルがあることを理由に、既存の画面の色や見た目を変えない。** オーナーに頼まれたときだけ使う。

## 手順

1. いまの面の「色の役割」を書き出す(黄色の面・白い面・黒い面)。質感を足しても役割は変えない。
   黄色だった面を黒にして叱られた(「かってにいろかえるな」)。
2. 画面で一番大事な面 1 つだけに強い模様を敷く。残りは紙の粒(ほぼ見えない凹凸)にする。
   並んだカードに同じ柄を置かない。文字の多い面に強い柄を置かない。
   **模様は「何の面か」の印にする。1 つの役割に 1 つの模様、1 つの模様に 1 つの役割。** 先に役割の表を作り、
   面を部品(1 ファイル)にして全画面で使い回す。画面ごとに「変化をつける」ために柄を変えない
   (同じ偏差値のカードがホームとマイページで違う柄になり、オーナーに指摘された)。
   地の模様は全画面で 1 つ。カードや空の状態と柄がぶつからないか、空の画面でも見る。
3. 模様の上の文字は、輪郭の影か、無地の板を挟んで読めるようにする。
4. 320 / 390 / 768 / 844 横 / 1280 で撮り、320 で折れ方を見る。

5. 主役の面は、柄を貼る前に「その数字の意味を絵にできないか」を考える。RRPoker の偏差値は「平均50・ばらつき10」なので、
   偏差値の山を細い棒で描き、自分の位置で色を分けた(`lib/ratingCurve.ts`)。意味のある絵は、飾りの柄より古びない。

## 作り物(AI)に見える印と、置き換え

- 背景のぼんやり光る玉 → 消す。無地に近い下地だけにする
- 光が流れるグラデーションの文字 → 単色の板に文字を載せる
- カードの中に小さな箱を並べる → 罫と余白だけで区切る(数字の列・明細の行)
- 見出しの横の色の縦線、意味の無い点 → 消す
- 金銀銅のグラデーションの丸 → 塗り・太い線・細い線の 3 段の丸
- 画面ごとに違う戻るの位置 → 左上に固定
- 半透明の白い板をただ重ねる → 縁の光・地の濃淡・面ごとの濃さまで作る(下の「リキッドグラス」)

## リキッドグラス(全画面をガラスにするとき。RRPoker 2026-12-28)

1. 地に「透けて見えるもの」を置く。無地や薄い濃淡だけでは、いくら半透明にしても透けて見えない
   (RRPoker で「透け方が足りない」と言われた)。RRPoker は stale-emu-55 の石目を敷いた。
   **地はオーナーが渡した素材からだけ選ぶ。** 自作の「斜めの光の帯」を足して叱られた(「お前が勝手にデザインすることを禁止する」2026-12-29)。
   形と数値は元コードのまま描き、変えるのは色だけ(明るさをアプリの色へ置き換える)。
2. 縁の光は `box-shadow: inset` を 3 本: 全周の 0.5px、左上の明るい線、右下の少し弱い線。灰色の枠線は引かない。
3. ぼかし(`backdrop-filter`)は、中身の上に浮く面だけ。並ぶカードは半透明の塗りだけにする(発熱対策)。
4. 塗りは白 14〜50%。読みやすさは塗りの濃さではなく、ぼかしに足す `contrast(0.6) brightness(1.25〜1.45)` で作る
   (後ろの黒が灰色に持ち上がり、黒い文字が読める)。`brightness` を上げすぎると白く飛んで不透明に見える。
5. ヘッダーのぼかしは `::before` に付ける。ぼかしの値は CSS 変数にしない(Safari で効かなくなる)。
6. 切り替えは「滑る板」1 つ。`:has(> :nth-child(k)[aria-pressed="true"])` で番号を CSS に渡せば、画面側の書き換えは要らない。
   元の素材は chase2k25「slimy-chipmunk-97」(MIT)。

## 軽くする方法

SVG フィルター(feTurbulence など)を画面で計算すると重い。`scripts/render-textures.cjs` で先に
1 枚の webp に描き(`node scripts/render-textures.cjs 出力先の絶対パス`)、`background-image` で敷く(7 枚で約 144KB)。色を変えるときは、スクリプトの色を変えて描き直す。
`filter` や `mix-blend-mode` で画面上で色を変えない。模様は動かさない。
水玉・糸は CSS のグラデーションだけなので、そのまま使える。

## 素材と出どころ(MIT。使うときはクレジットのコメントも一緒に写す)

| 元の素材 | 向いている場所 |
| --- | --- |
| stale-emu-55(石) | 画面の地(アイボリーと金。くり返しが見えず、ガラス越しに透けて見える)と、残高など 1 画面に 1 つの主役の面(黒) |
| modern-goat-58(粒) | 紙のカード・主ボタンの革の粒。地に敷くと細かすぎて、ガラスの透けが分からない。柄に見えない薄さで |
| lovely-jellyfish-59(稲妻) | 看板。明るい色で彫りだけ残す(RRPoker では今は使っていない) |
| proud-husky-30(波紋) | 使わない。明るい色だと溶けたチーズに見え、オーナーに「ダサい」と言われた(2026-12-28) |
| neat-parrot-45(波) | 画面の地には使わない。薄くしても、くり返しの形が見えて「ダサい」と言われた(2026-12-28) |
| fuzzy-duck-40(水玉) | 使わない。空の状態が並ぶと波に見えた |
| quick-shrimp-54(糸) | 作成画面の帯。文字は無地の板に載せる(RRPoker では今は使っていない) |

## CSS(RRPoker の配色。画像は scripts/render-textures.cjs が書き出す)

色だけを差し替えて使う。Poker ART には、同じ素材を暗い地に合わせた実装がすでにある
(`apps/web/src/app/globals.css` の「From Uiverse.io」のコメントが付いた部分)。Poker ART ではそちらが正で、下の色を持ち込まない。

```css
/* From Uiverse.io by 3pple10 - https://uiverse.io/3pple10/stale-emu-55
 * MIT License, Copyright (c) chase2k25 (chandu.exe), 3pple10 */
.tx-obsidian { background: url(/textures/obsidian.webp) 60% 40% / cover #0B0A07 }
.app-bg { background: url(/textures/stone-ivory.webp) 50% 0 / cover #FBF1CD } /* 画面の地 */

/* From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/modern-goat-58
 * MIT License, Copyright (c) chase2k25 (chandu.exe) */
.tx-paper { background: url(/textures/paper.webp) 0 0 / 128px 128px #fff }
.tx-yellow { background: url(/textures/grain-yellow.webp) 0 0 / 128px 128px #F2A900 }

/* From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/lovely-jellyfish-59 (pulse)
 * MIT License, Copyright (c) chase2k25 (chandu.exe) */

/* 明るい面の質感。元が黄色・白だった看板は、色を変えずに凹凸だけを付ける(オーナー確定 2026-12-28) */
.tx-pulse-ivory { background: url(/textures/pulse-ivory.webp) 60% 30% / cover #FAF5DD }
.tx-obsidian-ivory { background: url(/textures/obsidian-ivory.webp) 50% 40% / cover #FAF5DD }

/* From Uiverse.io by MikeAndrewDesigner - https://uiverse.io/MikeAndrewDesigner/fuzzy-duck-40
 * MIT License, Copyright (c) MikeAndrewDesigner (Mike Andrew) */
:root {
  --tx-beads:
    radial-gradient(25% 25% at 25% 25%, #FEFCF2 99%, transparent 101%) 28px 28px / 56px 56px,
    radial-gradient(25% 25% at 25% 25%, #FEFCF2 99%, transparent 101%) 0 0 / 56px 56px,
    radial-gradient(50% 50%, #FBF4D2 98%, transparent) 0 0 / 28px 28px,
    repeating-conic-gradient(#FBF4D2 0 50%, #FEFCF2 0 100%) 14px 0 / 56px 28px;
}

/* From Uiverse.io by denverdelamasa - https://uiverse.io/denverdelamasa/quick-shrimp-54
 * MIT License, Copyright (c) denverdelamasa (wyane) */
.tx-strands {
  --k: 240,199,1;
  background:
    radial-gradient(at bottom right, rgba(var(--k),0.92) 0 6.25px, rgba(var(--k),0.08) 6.25px 12.5px, rgba(var(--k),0.6) 12.5px 18.75px, rgba(var(--k),0.1) 18.75px 25px, rgba(var(--k),0.14) 25px 31.25px, rgba(var(--k),0.6) 31.25px 37.5px, rgba(var(--k),0.08) 37.5px 43.75px, transparent 43.75px 50px),
    radial-gradient(at top left, transparent 0 6.25px, rgba(var(--k),0.08) 6.25px 12.5px, rgba(var(--k),0.6) 12.5px 18.75px, rgba(var(--k),0.14) 18.75px 25px, rgba(var(--k),0.1) 25px 31.25px, rgba(var(--k),0.6) 31.25px 37.5px, rgba(var(--k),0.08) 37.5px 43.75px, rgba(var(--k),0.92) 43.75px 50px, transparent 50px 125px);
  background-blend-mode: multiply;
  background-size: 50px 50px;
  background-color: #FCF7DD;
}

/* 透明度を下げる・コントラストを上げる設定では、柄をやめて無地にする */
@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) {
  .tx-obsidian { background: #000 }
  .tx-pulse-ivory, .tx-obsidian-ivory { background: #FCF7DD }
  .tx-paper, .section-card, .con-panel, .a-card, .a-list { background-image: none }
}
```
