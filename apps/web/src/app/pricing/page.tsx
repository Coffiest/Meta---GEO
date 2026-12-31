import type { Metadata } from "next";
import { PlanCatalog } from "@/components/PlanCatalog";
import { PricingPanel } from "@/components/PricingPanel";

export const metadata: Metadata = { title: "料金プラン", description: "Poker ART の有料プランの内容と価格、購入の流れ。" };

export default function PricingPage() {
  return (
    <>
      <PricingPanel />
      <PlanCatalog />
    </>
  );
}
