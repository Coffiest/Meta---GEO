"use client";

import { GlassGlider } from "./ui/SegmentedTabs";
import type { PlanId } from "@/lib/subscription";

/**
 * プランを選ぶガラスのトグル。素材と動きは全タブ共通(globals.css の `.glass-tabs`)で、
 * 光る板の色だけをプランの金属色(銀・金・水色)にする。プランを区別するための色なので、
 * アクセント1色の決まりの例外(オーナー確定)。
 */
const GLIDER: Record<PlanId, { background: string; boxShadow: string }> = {
  silver: {
    background: "linear-gradient(135deg, #c0c0c055, #e0e0e0)",
    boxShadow: "0 0 18px rgba(192, 192, 192, 0.5), 0 0 10px rgba(232,228,211, 0.4) inset",
  },
  gold: {
    background: "linear-gradient(135deg, #ffd70055, #ffcc00)",
    boxShadow: "0 0 18px rgba(255, 215, 0, 0.5), 0 0 10px rgba(255, 235, 150, 0.4) inset",
  },
  platinum: {
    background: "linear-gradient(135deg, #d0e7ff55, #a0d8ff)",
    boxShadow: "0 0 18px rgba(160, 216, 255, 0.5), 0 0 10px rgba(200, 240, 255, 0.4) inset",
  },
};

export function PlanToggle({
  plans,
  labels,
  value,
  onChange,
}: {
  plans: readonly PlanId[];
  labels: Record<PlanId, string>;
  value: PlanId;
  onChange: (plan: PlanId) => void;
}) {
  const index = Math.max(0, plans.indexOf(value));
  return (
    <div role="radiogroup" aria-label="プラン" className="glass-tabs mx-auto w-full">
      <GlassGlider index={index} count={plans.length} style={GLIDER[value]} />
      {plans.map((plan) => {
        const on = plan === value;
        return (
          <button
            key={plan}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(plan)}
            className={`flex min-w-[80px] flex-1 items-center justify-center px-4 py-3 text-[14px] font-semibold tracking-[0.3px] transition-colors duration-300 ${
              on ? "text-white" : "text-[#e5e5e5] hover:text-white"
            }`}
          >
            {labels[plan]}
          </button>
        );
      })}
    </div>
  );
}
