"use client";

import { useState } from "react";
import { motion } from "framer-motion";

const SUIT_GLYPH: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
// 差し込み済みカードデザインに合わせた4色デッキ(スペード=黒, ハート=赤, ダイヤ=青, クラブ=緑)
const SUIT_TEXT_CLASS: Record<string, string> = {
  s: "text-fg",
  h: "text-crimson-300",
  d: "text-azure-400",
  c: "text-mint-400",
};

/**
 * エンジンの表記("As" "10h" "Kd" 等、ランクはA/K/Q/J/2-10)を、差し込み済みデザイン
 * アセットのファイル名規則(`public/cards/{1-13}{suit}.png`、1=A, 11=J, 12=Q, 13=K)に変換する。
 */
function cardToAssetName(card: string): string {
  const suit = card.slice(-1);
  const rankStr = card.slice(0, -1);
  const rankNum = rankStr === "A" ? 1 : rankStr === "K" ? 13 : rankStr === "Q" ? 12 : rankStr === "J" ? 11 : rankStr;
  return `${rankNum}${suit}`;
}

/* カード画像の実寸。表と裏で比率が違うので、枠は面ごとに自分の比率を持つ。
   以前は両方を表面基準の固定 w×h に押し込んでいて、裏面だけ object-cover で
   **左右が切り落とされていた**。 */
const FACE_ASPECT = "aspect-[744/1039]"; // public/cards/{1-13}{suit}.png
const BACK_ASPECT = "aspect-[744/982]"; // public/cards/back_v3.png(scripts/card-back.py が書き出す寸法)

/**
 * 高さと文字サイズだけを決める。幅は面ごとの `aspect-[…]` から決まるので指定しない
 * ―― 幅を固定すると、比率の違う画像がレターボックスされるか切り抜かれるかのどちらかになる。
 * 高さを揃えてあるので、表裏が混ざって並んでも行の高さは崩れない。
 */
function dimsFor(size: "xs" | "sm" | "md" | "lg" | "xl" | "board"): string {
  // ハンド履歴のように、1行へ「自分の2枚+ボード5枚」を横スクロール無しで収めたい場所用。
  if (size === "xs") return "h-[30px] text-[7px]";
  // 小さい端末でも数字が読めるよう、席まわりのカードはわずかに大きくしてある。
  if (size === "sm") return "h-[43px] text-[10px]";
  if (size === "md") return "h-14 text-sm";
  if (size === "lg") return "h-20 text-lg";
  if (size === "xl") return "h-[72px] text-base";
  // ボードカード: 親セル(卓画像の破線スロット幅に合わせた%幅)いっぱいに描く。
  // ここだけは幅が主で高さが従になるので、高さは指定しない。
  return "w-full text-[9px]";
}

/**
 * `public/cards/{code}.png` (例: As.png, 10h.png, Kh.png) が存在すればそれを描画に使い、
 * 無ければ現行のCSS描画にフォールバックする。デザイン画像を後から public/cards/ に
 * 置くだけで、コード変更なしに反映される(詳細は public/cards/README.md 参照)。
 */
function CardFace({ card, dims }: { card: string; dims: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const rank = card.slice(0, -1);
  const suit = card.slice(-1);

  if (!imgFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 差し込みデザインは静的最適化不要な小さな画像のため素のimgでよい
      <img
        src={`/cards/${cardToAssetName(card)}.png`}
        alt={card}
        draggable={false}
        onError={() => setImgFailed(true)}
        className={`${dims} ${FACE_ASPECT} block select-none rounded-md object-contain shadow-e1 ring-1 ring-black/40`}
      />
    );
  }

  const suitClass = SUIT_TEXT_CLASS[suit] ?? "text-fg";
  return (
    <div
      className={`${dims} ${FACE_ASPECT} rounded-md bg-canvas ring-1 ring-line-strong flex flex-col items-center justify-center leading-none select-none`}
    >
      <span className={`font-semibold ${suitClass}`}>{rank}</span>
      <span className={suitClass}>{SUIT_GLYPH[suit]}</span>
    </div>
  );
}

/**
 * 伏せカード。
 *
 * 絵柄はオーナー支給の裏面デザイン。原画 `public/cards/back_source.jpg` から
 * `scripts/card-back.py` が `public/cards/back_v3.png`(744×982)を書き出す。
 * **差し替えるときはスクリプトを再実行し、上の BACK_ASPECT も出力寸法へ合わせること。**
 * (旧: `/table/bg-pattern.jpeg` 1108×1477。比率が違うので枠の指定を変えないと歪む。)
 *
 * **裏面は顔札と違い、CSSで一切クリップしない。** 絵に角丸と白い縁が描き込まれているので、
 * `rounded-md`(6px)を掛けると絵の上からさらに削ることになる。絵の角丸は幅の4.4%しかなく、
 * 自席(幅61px)でも2.7px・相手の席(幅33px)なら1.5pxなので、6pxで丸めると黒い台紙どころか
 * **白い縁と中身まで削れて四隅が切り落とされて見えていた**。台紙の黒は画像側で透過にしてある
 * (scripts/card-back.py)ので、クリップしなくても黒は出ない。
 *
 * 同じ理由で `ring` も付けない(角丸の形が絵と合わず、透明な四隅の外をなぞってしまう)。
 * 落ち影も付けない ―― box-shadow は透明部分を無視して長方形の影を落とすうえ、
 * ダーク面では元々ほとんど見えない。白い縁が卓との境目になる。
 *
 * 枠は表と裏で別々の `aspect-[…]` を持たせ、`object-contain` で描く。共通の比率に押し込むと、
 * 比率の違うほうが切り抜かれるかレターボックスされる(以前 `object-cover` で裏面の左右が
 * 切り落とされていた)。
 */
function CardBack({ dims }: { dims: string }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (!imgFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/cards/back_v3.png"
        alt=""
        draggable={false}
        onError={() => setImgFailed(true)}
        className={`${dims} ${BACK_ASPECT} block select-none object-contain`}
      />
    );
  }

  return (
    <div className={`${dims} ${BACK_ASPECT} rounded-md bg-gradient-to-br from-n-5 to-n-5 ring-1 ring-line-strong relative overflow-hidden`}>
      <div className="absolute inset-[3px] rounded-[5px] border border-n-5/30" />
      <div className="absolute inset-0 flex items-center justify-center text-fg-2/50 text-[10px] tracking-widest">♠</div>
    </div>
  );
}

export function PlayingCard({
  card,
  size = "md",
  faceDown = false,
  dealDelay = 0,
  highlight = false,
}: {
  card?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "board";
  faceDown?: boolean;
  dealDelay?: number;
  /** いまの役を作っている5枚の1枚。細いオレンジ(#FF9F0A・1.5px)の枠で囲む(オーナー指示)。 */
  highlight?: boolean;
}) {
  const dims = dimsFor(size);

  return (
    <motion.div
      // inline-block: ハンドショウ/ショウダウンの「ペラッ」めくり(Seat.tsx の FlipRevealCard)は
      // この要素を position:absolute な面の中に入れる。その文脈では、flex の並び(.flex gap-1)の
      // 外に出るため、無指定の block 要素は「中身(画像)の幅」ではなく「親の幅いっぱい」に広がって
      // しまい、枠(highlight の outline)だけがカードよりずっと大きく描かれてズレて見えていた。
      // inline-block にしておけば、flex の並びの中ではこれまでどおり(flexアイテムは inline-block
      // 指定でも強制的に block 扱いになるため無害)、flex の外では常に中身の画像の実寸に合わせて
      // 縮むので、枠が常にカードちょうどを囲む。
      className={`inline-block ${size === "board" ? "w-full" : "shrink-0"} ${highlight && !faceDown && card ? "rounded-md outline outline-[1.5px] outline-[#FF9F0A]" : ""}`}
      initial={{ opacity: 0, y: -8, scale: 0.85 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay: dealDelay, duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
    >
      {faceDown || !card ? <CardBack dims={dims} /> : <CardFace card={card} dims={dims} />}
    </motion.div>
  );
}
