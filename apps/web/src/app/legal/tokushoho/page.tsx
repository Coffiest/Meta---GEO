"use client";

import Link from "next/link";

/**
 * 特定商取引法に基づく表記。有料プラン(シルバー/ゴールド/プラチナ。有料デジタルサービス)を日本の消費者に
 * 提供する以上、法律上必須のページ。事業者情報は運営者(個人事業主)の実データ。
 */

const ROWS: { label: string; value: string }[] = [
  { label: "販売業者", value: "萩原直幸(屋号:Runner Runner)" },
  { label: "運営統括責任者", value: "萩原 直幸" },
  { label: "所在地", value: "〒816-0934 福岡県大野城市曙町3-8-15-202 サンリヤン大野城曙町" },
  { label: "電話番号", value: "090-8356-6400(受付時間: 平日10時〜18時)" },
  { label: "メールアドレス", value: "hagiwara.naoyuki327@mail.kyutech.jp" },
  { label: "商品の内容", value: "ポーカーの対戦・学習Webアプリ「Poker ART」の有料プラン(デジタルサービス)。対戦は無料で、有料プランでは棋譜解析や戦略データベースなどの学習機能が使えます。お金を賭けるゲームではなく、チップの購入・換金はできません。" },
  { label: "お申し込み方法", value: "料金の画面でプランを選び、Stripeの決済画面で内容を確認して確定します。ログインせずに購入できるのは1か月分の買い切りで、購入後に登録またはログインをすると利用できます。" },
  { label: "販売価格", value: "シルバー 月額¥980、ゴールド 月額¥1,380、プラチナ 月額¥1,890(いずれも税込)。" },
  { label: "無料体験", value: "トーナメントで賞金圏に入った回数(インマネ)が10回に達するごとに、1時間だけ「7日間無料」の特別オファーが表示されます。その間に加入すると、いずれかのプランを7日間無料で試せます(別の方が無料体験に使ったカードは対象外)。体験中に解約しなければ、終了日に月額の課金が始まります。" },
  { label: "プランの変更", value: "加入中はいつでもプランを変更できます。上位プランへの変更は差額を日割りで即時請求し、下位プランへの変更は差額を日割りで次回以降の請求から差し引きます。" },
  { label: "商品代金以外の必要料金", value: "なし(通信費等はお客様負担)" },
  { label: "お支払い方法", value: "クレジットカード(月額・自動更新。ログインせずに購入する場合は1か月分の買い切り・自動更新なし)、PayPay(1か月分の買い切り・自動更新なし)。いずれもStripeを通じて決済します。PayPayは、料金の画面に表示されているときに選べます。" },
  { label: "お支払い時期", value: "クレジットカードの月額: 初回登録時、以降は毎月同日に自動課金。1か月分の買い切り(PayPay、ログインせずに購入する場合): 購入時の1回のみ。" },
  { label: "サービス提供時期", value: "決済完了後、即時利用可能(ログインせずに購入した場合は、登録またはログインをした時点から1か月)。買い切りで、いまより下のプランまたは同じプランを買い足した場合は、いまの期間が終わった後に始まります。" },
  { label: "解約について", value: "クレジットカードの月額: いつでも解約可能。解約後は当該課金期間の終了をもってサービス終了。日割り返金は行いません。期限日の自動課金ができなかった場合は、その時点で自動的に解約となります(未払いの請求は取り消されます)。1か月分の買い切り: 1か月で自動的に終了するため、解約の手続きは不要です。お客様のご都合による購入後の取り消し・返金は行いません。" },
  { label: "不具合があった場合の返金", value: "サービスの不具合により、購入した機能を利用できなかった場合は返金します。上記の電話番号またはメールアドレスへご連絡ください。" },
  { label: "動作環境", value: "最新版のモダンブラウザ(Chrome / Safari 等)" },
];

export default function TokushohoPage() {
  return (
    <div className="min-h-screen">
      <div className="max-w-md mx-auto px-4 pb-16">
        <header className="flex items-center justify-between pt-[calc(env(safe-area-inset-top)+16px)] pb-6">
          <div className="text-[11px] tracking-[0.25em] text-fg-3 font-semibold">POKER ART</div>
          <Link href="/pricing" className="text-[12px] text-n-9 hover:text-fg">
            戻る
          </Link>
        </header>

        <h1 className="text-xl font-bold text-fg mb-4">特定商取引法に基づく表記</h1>

        <div className="rounded-2xl bg-surface shadow-e0 list-rows">
          {ROWS.map((row) => (
            <div key={row.label} className="px-4 py-3">
              <div className="text-[11px] text-n-9 mb-1">{row.label}</div>
              <div className="text-[13px] text-fg leading-relaxed">{row.value}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
