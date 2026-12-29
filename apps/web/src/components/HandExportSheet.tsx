"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { fetchHandExport, saveFile, type ExportTarget } from "@/lib/handExport";
import { useI18n } from "@/lib/i18n";
import { Icon } from "./Icon";
import { Loader } from "./ui/Loader";

type State = { step: "choose" } | { step: "making"; target: ExportTarget } | { step: "ready"; file: File; count: number } | { step: "failed"; target: ExportTarget };

/** ハンドの書き出し。どれを出すか選ぶ → 作る → 保存。選んだものがあれば、すぐ作り始める。 */
export function HandExportSheet({
  accessToken,
  picked,
  shown,
  onPick,
  onClose,
}: {
  accessToken: string;
  /** 一覧で選んだハンド。 */
  picked: string[] | null;
  /** 絞り込んだ一覧に、いま出ているハンド。絞り込んでいなければ null。 */
  shown: string[] | null;
  onPick: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<State>(picked ? { step: "making", target: picked } : { step: "choose" });
  const target = state.step === "making" ? state.target : null;

  useEffect(() => {
    if (!target) return;
    const stop = new AbortController();
    fetchHandExport(accessToken, target, stop.signal)
      .then((r) => setState({ step: "ready", ...r }))
      .catch(() => {
        if (!stop.signal.aborted) setState({ step: "failed", target });
      });
    return () => stop.abort();
    // 途中でログイン情報が更新されても、作り直さない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const row = (label: string, detail: string, onClick: () => void) => (
    <button type="button" onClick={onClick} style={{ ["--row-inset" as string]: "20px" }} className="list-row flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold text-fg">{label}</span>
        <span className="block text-[12px] text-fg-2">{detail}</span>
      </span>
      <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-fg-3" />
    </button>
  );
  const main = "glass-btn pressable-lg h-12 w-full bg-accent text-[15px] font-black text-on-accent";

  return (
    <Sheet onClose={onClose} label={t("hist.export")}>
      <SheetHeader title={t("hist.export")} />
      <SheetBody className="pb-5">
        {state.step === "choose" && (
          <>
            {row(t("hist.export.all"), t("hist.export.allSub"), () => setState({ step: "making", target: "all" }))}
            {shown && shown.length > 0 && row(t("hist.export.shown", { n: shown.length }), t("hist.export.shownSub"), () => setState({ step: "making", target: shown }))}
            {row(t("hist.export.pick"), t("hist.export.pickSub"), onPick)}
            <p className="px-5 pt-4 text-[12px] leading-relaxed text-fg-2">{t("hist.export.note")}</p>
          </>
        )}
        {state.step === "making" && (
          <div role="status" className="flex h-40 flex-col items-center justify-center gap-4 text-[14px] text-fg-2">
            <Loader size="md" />
            {t("hist.export.making")}
          </div>
        )}
        {state.step === "ready" && (
          <div className="px-5 pt-2">
            <p className="text-[34px] font-black tracking-[-0.02em] text-fg">{t("hist.export.count", { n: state.count })}</p>
            <p className="mb-6 mt-1 break-all text-[12px] text-fg-2">{state.file.name}</p>
            <button type="button" onClick={() => void saveFile(state.file)} className={main}>
              {t("hist.export.save")}
            </button>
          </div>
        )}
        {state.step === "failed" && (
          <div className="px-5 pt-2">
            <p className="mb-6 text-[15px] text-fg">{t("hist.export.failed")}</p>
            <button type="button" onClick={() => setState({ step: "making", target: Array.isArray(state.target) ? [...state.target] : state.target })} className={main}>
              {t("hist.export.retry")}
            </button>
          </div>
        )}
      </SheetBody>
    </Sheet>
  );
}
