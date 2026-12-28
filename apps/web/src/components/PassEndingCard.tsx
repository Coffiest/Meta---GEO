"use client";

import { motion } from "framer-motion";
import { Icon } from "@/components/Icon";
import { usePricingSheet } from "@/components/PricingSheet";
import { SPRING_MOVE } from "@/lib/motion";
import { PLAN_LABEL, useSubscriptionStatus } from "@/lib/subscription";

const SHOW_WITHIN_MS = 3 * 24 * 3600_000;

/** PayPay で買った分は自動で更新されないので、終わる3日前からホームで知らせる。押すと料金のシートが開く。 */
export function PassEndingCard({ accessToken }: { accessToken: string | undefined }) {
  const { status } = useSubscriptionStatus(accessToken);
  const { openPricing } = usePricingSheet();
  const pass = status?.pass;
  const left = pass ? new Date(pass.until).getTime() - Date.now() : 0;
  if (!pass || left <= 0 || left > SHOW_WITHIN_MS) return null;
  return (
    <motion.button
      type="button"
      onClick={() => openPricing(pass.plan)}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING_MOVE}
      className="pressable-lg flex w-full items-center gap-3 rounded-[20px] glass-panel px-4 py-3 text-left shadow-e1"
    >
      <Icon name="clock" className="h-6 w-6 shrink-0 text-fg" />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-black text-fg">
          {PLAN_LABEL[pass.plan]}は{left < 24 * 3600_000 ? "24時間以内に終わります" : `あと${Math.ceil(left / (24 * 3600_000))}日で終わります`}
        </span>
        <span className="mt-0.5 block text-[12px] text-fg-2">自動では更新されません。続けるにはもう1か月分を買ってください。</span>
      </span>
      <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-fg-3" />
    </motion.button>
  );
}
