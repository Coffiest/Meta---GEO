"use client";

import type { ReactNode } from "react";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { CLASSIFICATION_META, DISPLAY_CLASSIFICATION_ORDER } from "@/lib/classification";
import { HAND_POSITIONS, HAND_SORTS, isFiltered, NO_FILTER, type HandFilter } from "@/lib/handFilter";
import { useI18n } from "@/lib/i18n";

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`glass-btn pressable flex h-11 min-w-0 items-center justify-center gap-1 whitespace-nowrap px-0.5 text-[13px] font-bold ${on ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"}`}
    >
      {children}
    </button>
  );
}

function Group({ title, cols, children }: { title: string; cols: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[12px] font-bold text-fg-2">{title}</h3>
      <div className={`grid gap-1.5 ${cols}`}>{children}</div>
    </section>
  );
}

const toggle = <T,>(list: readonly T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

/** 履歴のハンドの並べ替えと絞り込み。選んだ瞬間に後ろの一覧へ効く。 */
export function HandFilterSheet({ value: f, onChange, onClose, count }: { value: HandFilter; onChange: (f: HandFilter) => void; onClose: () => void; count: number }) {
  const { t } = useI18n();
  const set = (part: Partial<HandFilter>) => onChange({ ...f, ...part });
  return (
    <Sheet onClose={onClose} label={t("hist.filter")}>
      <SheetHeader
        title={t("hist.filter")}
        trailing={
          isFiltered(f) && (
            <button type="button" onClick={() => onChange(NO_FILTER)} className="pressable px-2 py-2 text-[14px] font-bold text-accent">
              {t("hist.reset")}
            </button>
          )
        }
      />
      <SheetBody className="px-5 pb-1">
        <Group title={t("hist.sort")} cols="grid-cols-2">
          {HAND_SORTS.map((s) => (
            <Chip key={s} on={f.sort === s} onClick={() => set({ sort: s })}>
              {t(`hist.sort.${s}`)}
            </Chip>
          ))}
        </Group>
        <Group title={t("hist.hands")} cols="grid-cols-3">
          <Chip on={f.joined} onClick={() => set({ joined: !f.joined })}>
            {t("hist.joined")}
          </Chip>
          {(["won", "lost"] as const).map((r) => (
            <Chip key={r} on={f.result === r} onClick={() => set({ result: f.result === r ? null : r })}>
              {t(`hist.${r}`)}
            </Chip>
          ))}
        </Group>
        <Group title={t("hist.position")} cols="grid-cols-6">
          {HAND_POSITIONS.map((p) => (
            <Chip key={p} on={f.positions.includes(p)} onClick={() => set({ positions: toggle(f.positions, p) })}>
              {p}
            </Chip>
          ))}
        </Group>
        <Group title={t("hist.badge")} cols="grid-cols-4">
          {DISPLAY_CLASSIFICATION_ORDER.map((c) => (
            <Chip key={c} on={f.badges.includes(c)} onClick={() => set({ badges: toggle(f.badges, c) })}>
              <ClassificationBadge classification={c} size={16} />
              <span className="text-[11px] tracking-[-0.08em]">{CLASSIFICATION_META[c].label}</span>
            </Chip>
          ))}
        </Group>
      </SheetBody>
      <div className="shrink-0 px-5 pb-5 pt-2">
        <button type="button" onClick={onClose} className="glass-btn pressable-lg h-12 w-full bg-accent text-[15px] font-black text-on-accent">
          {t("hist.show", { n: count })}
        </button>
      </div>
    </Sheet>
  );
}
