"use client";

import { Sheet, SheetBody } from "@/components/ui/Modal";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { FADE, SPRING_SHEET } from "@/lib/motion";
import { PricingPanel } from "@/components/PricingPanel";
import type { PlanId } from "@/lib/subscription";

/**
 * 料金(プラン選び)はページ移動ではなく、どこからでも下から出るシートで開く(オーナー指示)。
 * `/pricing` のページは URL を直接開いたときと Stripe からの戻り先として残す。
 */
type Ctx = { openPricing: (plan?: PlanId) => void };
const PricingSheetContext = createContext<Ctx>({ openPricing: () => {} });

export function usePricingSheet(): Ctx {
  return useContext(PricingSheetContext);
}

export function PricingSheetProvider({ children }: { children: ReactNode }) {
  const [plan, setPlan] = useState<PlanId | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const openPricing = useCallback((p?: PlanId) => setPlan(p ?? "gold"), []);
  const close = useCallback(() => setPlan(null), []);
  const value = useMemo(() => ({ openPricing }), [openPricing]);
  return (
    <PricingSheetContext.Provider value={value}>
      {children}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {plan && (
              <Sheet key="pricing-sheet" size="large" onClose={close} label="プランを選ぶ" z="z-[95]">
                <SheetBody className="">
                  <PricingPanel initialPlan={plan} onClose={close} />
                </SheetBody>
              </Sheet>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </PricingSheetContext.Provider>
  );
}
