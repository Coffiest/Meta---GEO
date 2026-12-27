"use client";

import { useKeptState } from "@/lib/keptState";
import { AnimatePresence, motion } from "framer-motion";
import { Icon } from "@/components/Icon";
import { Sheet } from "@/components/ui/Modal";
import { useI18n } from "@/lib/i18n";
import { SPRING_MOVE } from "@/lib/motion";
import { TrainerTab } from "./TrainerTab";

/** ホームの「プリフロップ特訓」。押すと設定のシートが出て、そこからはじめる(オーナー指示 2026-12-27)。 */
export function HomeTrainerButton({ accessToken }: { accessToken: string | undefined }) {
  const { t } = useI18n();
  const [open, setOpen] = useKeptState("homeTrainer", false);
  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING_MOVE, delay: 0.28 }}
        className="pressable-lg w-full"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t("trainer.title")}
          className="hero-btn hero-btn-plain flex w-full items-center gap-4 px-7 py-4 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[19px] font-black leading-none tracking-[-0.02em]">{t("trainer.title")}</span>
            <span className="mt-1.5 block truncate text-[12px] font-bold uppercase tracking-[0.02em] text-fg-3">{t("trainer.sub")}</span>
          </span>
          <Icon name="arrow-right" className="h-5 w-5 shrink-0 text-fg-3" />
        </button>
      </motion.div>
      <AnimatePresence>
        {open && (
          <Sheet size="large" onClose={() => setOpen(false)} label={t("trainer.title")}>
            <TrainerTab sheet accessToken={accessToken} />
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
