import type { Metadata } from "next";
import Link from "next/link";
import { Article, Section } from "@/components/content/Article";
import { ContentAd } from "@/components/content/ContentAd";

export const metadata: Metadata = {
  title: "トーナメントで勝つための基本",
  description:
    "ポーカーのトーナメント(MTT・SNG)で勝ち残るための基本を解説。スタックをBBで数える考え方、ブラインドの上昇と打ち方の変化、バブル、ICM、ショートスタックのプッシュまで。",
  alternates: { canonical: "/tournament" },
};

export default function TournamentPage() {
  return (
    <Article
      eyebrow="Tournament"
      title="トーナメントで勝ち残るための基本"
      lead="トーナメントは、全員が同じ量のチップで始め、チップがなくなった人から順に抜けていく形式です。ブラインドが時間とともに上がり、順位によって結果が決まるため、1ハンドごとの損得だけを考えるリングゲームとは打ち方が変わります。ここでは、トーナメントならではの考え方を順に説明します。"
      updated="2026年12月"
    >
      <Section title="スタックは「BBの数」で数える">
        <p>
          トーナメントでは、持っているチップの量を<strong>ビッグブラインド(BB)の何倍か</strong>で考えます。
          同じ 20,000 チップでも、BBが 200 なら 100BB で余裕がありますが、BBが 2,000 なら 10BB しかなく、すぐに勝負が必要です。
          チップの絶対量ではなく、BBの数が、とれる作戦の幅を決めます。
        </p>
        <ul className="list-disc space-y-2 pl-5 text-n-9">
          <li><strong className="text-fg">40BB以上</strong>: 深いスタック。ポストフロップで細かく打てる。</li>
          <li><strong className="text-fg">20〜40BB</strong>: 中くらい。オープンと3ベットを中心に、無理な勝負を避ける。</li>
          <li><strong className="text-fg">15BB以下</strong>: 浅いスタック。レイズしたら降りられないので、オールインかフォールドが中心になる。</li>
        </ul>
      </Section>

      <Section title="ブラインドが上がると打ち方が変わる">
        <p>
          ブラインドは決まった時間ごとに上がるので、何もしなければ持ちチップは BB で見ると減っていきます。
          序盤はブラインドが小さく、強い手でゆっくり増やせますが、中盤以降は<strong>ブラインドとアンティを奪うこと自体</strong>が大事になります。
          後ろの席(CO・BTN)から広めにオープンし、全員が降りればそれだけでチップが増えます。
        </p>
        <p>
          逆に、ブラインドが上がったのに序盤と同じくらいタイトに待ち続けると、気づいたときには勝負できるチップが残っていません。
          自分のスタックが何BBあるかを、レベルが上がるたびに確かめる習慣をつけましょう。
        </p>
      </Section>

      <ContentAd />

      <Section title="バブル — 入賞の直前">
        <p>
          入賞(インマネ)まであと数人という時間帯を<strong>バブル</strong>と呼びます。ここでは、多くのプレイヤーが
          「入賞前に飛びたくない」と考えて、普段より慎重になります。
        </p>
        <p>
          この傾向は2つの方向に使えます。チップを多く持っているなら、相手が降りやすいことを利用して積極的にレイズし、ブラインドを集めます。
          反対に、ぎりぎりのスタックなら、入賞できるかどうかが大きな差になるので、強い手以外で大きな勝負をしないのが基本です。
        </p>
      </Section>

      <Section title="ICM — チップと順位の価値は比例しない">
        <p>
          <strong>ICM(インディペンデント・チップ・モデル)</strong>は、持ちチップの量を、最終的な順位の期待値に置き換えて考えるモデルです。
          トーナメントでは、チップを2倍にしても順位の価値は2倍にならない一方、チップを全部失えばその場で終わります。
          そのため、勝率がちょうど50%の勝負でも、入賞が近い場面では<strong>受けると損</strong>になることがあります。
        </p>
        <p>
          実戦での目安はシンプルです。入賞やファイナルテーブルが近いほど、<strong>自分より多く持っている相手との大きな勝負は避け、
          自分より少ない相手には圧力をかける</strong>。この考え方だけでも、無駄な飛び方はかなり減ります。
        </p>
      </Section>

      <Section title="ショートスタックの戦い方">
        <p>
          スタックが10〜15BBまで減ったら、レイズしてから降りる余裕はほとんどありません。この段階では、
          参加するなら最初からオールイン(<strong>プッシュ</strong>)し、相手に降りる選択を迫るのが基本です。
          オールインなら、相手が降りたときにブラインドを取れ、コールされても手が強ければ倍になります。
        </p>
        <p>
          プッシュしてよい手の範囲は、席が後ろになるほど、またスタックが少なくなるほど広がります。
          BTN や SB から、後ろに残っている人数が少ない状況では、エースを含む手や中くらいのペアでも十分に勝負になります。
        </p>
      </Section>

      <Section title="結果は「ROIとインマネ率」で振り返る">
        <p>
          トーナメントは1回ごとの結果のばらつきが大きく、1回勝った・負けたで実力は測れません。
          Poker ART では、参加費に対してどれだけ取り戻せたか(<strong>ROI</strong>)と、何回に1回入賞できたか(<strong>インマネ率</strong>)を
          積み重ねて、トーナメントの実力を見られるようにしています。数字が安定するまで回数を重ね、
          負けたトーナメントは棋譜解析で分岐点を探しましょう。基本のルールは
          <Link href="/guide" className="font-semibold text-accent underline underline-offset-2">遊び方</Link>、
          コールの判断は<Link href="/odds" className="font-semibold text-accent underline underline-offset-2">ポットオッズとアウツ</Link>で解説しています。
        </p>
      </Section>
    </Article>
  );
}
