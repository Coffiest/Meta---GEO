import type { Metadata } from "next";
import Link from "next/link";
import { Article, Section } from "@/components/content/Article";
import { ContentAd } from "@/components/content/ContentAd";

export const metadata: Metadata = {
  title: "ポットオッズとアウツの計算方法",
  description:
    "ポーカーで「コールするか降りるか」を数字で決めるための、アウツの数え方、4と2の法則、ポットオッズの計算をわかりやすく解説。実際の確率と早見表つき。",
  alternates: { canonical: "/odds" },
};

const OUTS_TABLE = [
  { outs: 4, hand: "ガットショット(中抜けのストレート待ち)", both: "16.5%", river: "8.7%" },
  { outs: 8, hand: "オープンエンドのストレート待ち", both: "31.5%", river: "17.4%" },
  { outs: 9, hand: "フラッシュ待ち", both: "35.0%", river: "19.6%" },
  { outs: 12, hand: "フラッシュ待ち + オーバーカード1枚", both: "45.0%", river: "26.1%" },
  { outs: 15, hand: "フラッシュ待ち + オープンエンド", both: "54.1%", river: "32.6%" },
];

export default function OddsPage() {
  return (
    <Article
      eyebrow="Math"
      title="ポットオッズとアウツで「コールするか」を決める"
      lead="ドローの手で相手のベットを受けたとき、コールするか降りるかは感覚ではなく計算で決められます。必要なのは「自分の手が完成する確率」と「払う額に対して得られる額」の2つだけです。この記事では、その2つの出し方と比べ方を順番に説明します。"
      updated="2026年12月"
    >
      <Section title="アウツとは">
        <p>
          <strong>アウツ</strong>とは、まだ配られていないカードのうち、引けば自分の手が勝てる手になるカードのことです。
          たとえば手札が A♥ 7♥ で、フロップが K♥ 9♥ 2♣ なら、残りのハートは 13枚 − 4枚 = <strong>9枚</strong>です。
          この9枚のどれかがターンかリバーで落ちればフラッシュが完成するので、アウツは9枚と数えます。
        </p>
        <p>
          数えるときの注意点は、<strong>引いても相手に負ける可能性があるカードを割り引く</strong>ことです。
          ペアのボードでフラッシュを引いても、相手がフルハウスを作っているかもしれません。慣れないうちは、
          「確実に勝ちになるカード」だけを数え、怪しいカードは半分に数えるくらいが安全です。
        </p>
      </Section>

      <Section title="4と2の法則">
        <p>
          アウツの数から、手が完成する確率をおおまかに出す方法が<strong>4と2の法則</strong>です。
        </p>
        <ul className="list-disc space-y-2 pl-5 text-n-9">
          <li>
            <strong className="text-fg">フロップで、ターンとリバーの2枚を両方見られるとき</strong>: アウツ × 4 (%)
          </li>
          <li>
            <strong className="text-fg">ターンで、リバーの1枚だけを見るとき</strong>: アウツ × 2 (%)
          </li>
        </ul>
        <p>
          フラッシュ待ち(アウツ9枚)なら、フロップでオールインになったときは約36%、ターンでは約18%です。
          実際の確率はそれぞれ35.0%と19.6%なので、目安としては十分に使えます。
          ただしフロップの「×4」は、<strong>ターンでもう一度ベットされずにリバーまで見られる場合</strong>の数字です。
          ターンでまたベットされるなら、1枚ずつ「×2」で考えるのが正確です。
        </p>
      </Section>

      <Section title="アウツ別の確率早見表">
        <p>フロップの時点で残っている47枚から計算した、実際の確率です。</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-fg">
                <th className="py-2 pr-3">アウツ</th>
                <th className="py-2 pr-3">よくある形</th>
                <th className="py-2 pr-3">リバーまでに完成</th>
                <th className="py-2">次の1枚で完成</th>
              </tr>
            </thead>
            <tbody className="text-n-9">
              {OUTS_TABLE.map((r) => (
                <tr key={r.outs} className="border-b border-line">
                  <td className="py-2 pr-3 font-semibold text-fg">{r.outs}枚</td>
                  <td className="py-2 pr-3">{r.hand}</td>
                  <td className="py-2 pr-3">{r.both}</td>
                  <td className="py-2">{r.river}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <ContentAd />

      <Section title="ポットオッズとは">
        <p>
          <strong>ポットオッズ</strong>は、コールに払う額と、コールして勝ったときに手に入る額の比率です。
          コールが得になるために最低限必要な勝率は、次の式で出せます。
        </p>
        <p className="rounded-2xl bg-surface/80 px-4 py-3 font-semibold text-fg">
          必要な勝率 = コールする額 ÷ (コール後のポットの合計)
        </p>
        <p>
          たとえばポットが100のところに相手が50をベットしたとします。あなたが50をコールすると、ポットは 100 + 50 + 50 = 200 になります。
          必要な勝率は 50 ÷ 200 = <strong>25%</strong>です。
        </p>
        <ul className="list-disc space-y-2 pl-5 text-n-9">
          <li><strong className="text-fg">ポットの3分の1のベット</strong>(100に33): 必要な勝率は約20%</li>
          <li><strong className="text-fg">ポットの半分のベット</strong>(100に50): 必要な勝率は25%</li>
          <li><strong className="text-fg">ポットと同じ額のベット</strong>(100に100): 必要な勝率は約33%</li>
        </ul>
      </Section>

      <Section title="2つを比べて決める">
        <p>
          最後に、<strong>手が完成する確率</strong>と<strong>必要な勝率</strong>を比べます。完成する確率のほうが高ければコール、
          低ければフォールドが基本です。
        </p>
        <p>
          ターンでフラッシュ待ち(次の1枚で完成する確率は約20%)のとき、相手がポットの半分をベットしてきたら、
          必要な勝率は25%なので、確率が足りません。この場合は降りるのが基本です。
          相手のベットがポットの3分の1(必要な勝率は約20%)なら、ほぼ釣り合っていて、コールしてもよい場面になります。
        </p>
        <p>
          実戦では、手が完成したあとに相手からさらにチップを取れる見込み(<strong>インプライドオッズ</strong>)も加えて考えます。
          相手のスタックが深く、完成したら大きく払ってもらえそうなら、計算上わずかに足りなくてもコールできることがあります。
        </p>
      </Section>

      <Section title="練習のしかた">
        <p>
          最初はプレイ中に毎回計算するのは大変です。プレイが終わったあとに、迷ったハンドを
          Poker ART の棋譜解析で見直し、「このときのアウツは何枚で、必要な勝率は何%だったか」を書き出してみてください。
          何十ハンドか繰り返すと、よく出る形の数字は自然に覚えられます。用語がわからないときは
          <Link href="/glossary" className="font-semibold text-accent underline underline-offset-2">用語集</Link>を、
          ルールの基本は<Link href="/guide" className="font-semibold text-accent underline underline-offset-2">遊び方</Link>を参照してください。
        </p>
      </Section>
    </Article>
  );
}
