"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FADE, SPRING_SNAPPY } from "@/lib/motion";
import { useI18n } from "@/lib/i18n";
import { Icon, type IconName } from "./Icon";
import { AlertDialog } from "./ui/Modal";
import { CountBadge } from "./friends/FriendsButton";
import type { LevelInfo, TournamentInfo } from "@/lib/socket";

function formatCountdown(endsAt: number | null, now: number): string {
  if (!endsAt) return "--:--";
  const remaining = Math.max(0, endsAt - now);
  const m = Math.floor(remaining / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function CountdownText({ endsAt, className }: { endsAt: number | null; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  return <span className={className}>{formatCountdown(endsAt, now)}</span>;
}

/**
 * 卓の左上の時計(オーナー指示 2026-12-28)。左に残り時間を大きく1つ、右に2行だけ:
 * 上「100/200(200) ave:75BB」、下にレベル・残り人数など。中身の幅だけの小さなカプセルにし、
 * 高さは 36px のまま(ここを高くすると卓が小さくなる)。押すとブラインドの一覧。
 */
export function TournamentClock({
  level,
  levelEndsAt,
  regClosesAt,
  info,
  bigBlind,
  onPress,
}: {
  level: LevelInfo | null;
  levelEndsAt: number | null;
  regClosesAt: number | null;
  info: TournamentInfo | null;
  bigBlind: number;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="table-glass pressable flex h-9 min-w-0 items-center gap-2.5 overflow-hidden rounded-full pl-3.5 pr-4 text-left tabular-nums text-fg"
    >
      <CountdownText endsAt={levelEndsAt} className="shrink-0 text-[19px] font-bold leading-none tracking-[-0.03em]" />
      <span className="flex min-w-0 flex-col gap-[3px] whitespace-nowrap leading-none">
        <span className="text-[11.5px] font-bold tracking-[-0.02em]">
          {level ? `${blindAmount(level.smallBlind)}/${blindAmount(level.bigBlind)}${level.bbAnte > 0 ? `(${blindAmount(level.bbAnte)})` : ""}` : "—"}
          {info && bigBlind > 0 && info.averageStack > 0 && (
            <span className="ml-1.5 font-semibold text-fg-2">ave:{Math.round(info.averageStack / bigBlind)}BB</span>
          )}
        </span>
        <span className="flex items-center gap-1.5 text-[9.5px] font-semibold text-fg-2">
          <span>Lv{level?.level ?? "-"}</span>
          {info && info.total > 0 && (
            <span className="flex items-center gap-0.5">
              <Icon name="user" className="h-2.5 w-2.5" />
              {info.remaining}/{info.total}
            </span>
          )}
          {regClosesAt && (
            <span>
              Reg <CountdownText endsAt={regClosesAt} className="text-crimson-300" />
            </span>
          )}
          {info?.isFinalTable && <span className="font-bold text-fg">FINAL</span>}
        </span>
      </span>
    </button>
  );
}

/** ブラインドの額。5桁からは K で縮める(10000 → 10K、12500 → 12.5K)。 */
const blindAmount = (v: number) => (v >= 10000 ? `${Math.round(v / 100) / 10}K` : String(v));

/** 右上の「…」から広がるメニュー。 */
export function SettingsPopover({
  onShowStructure,
  onShowHistory,
  onShowChatLog,
  unread = 0,
  onRetire,
  onClose,
}: {
  onShowStructure: () => void;
  onShowHistory: () => void;
  /** 卓のチャットとフレンドの DM。プレイを見ている間は渡さない。 */
  onShowChatLog?: () => void;
  /** まだ読んでいない DM の数。 */
  unread?: number;
  /** リタイア(確認を出してから抜ける)。プレイを見ている間は渡さない。 */
  onRetire?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reduce = useReducedMotion();
  const rows: { icon: IconName; label: string; badge?: number; run: () => void }[] = [
    { icon: "history", label: t("settings.handHistory"), run: onShowHistory },
    { icon: "layers", label: t("settings.blindStructure"), run: onShowStructure },
    ...(onShowChatLog ? [{ icon: "chat" as const, label: t("seat.chat"), badge: unread, run: onShowChatLog }] : []),
  ];
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      {/* 押したボタン(右上)から広がる iOS のメニュー。 */}
      <motion.div
        role="menu"
        initial={{ opacity: 0, scale: reduce ? 1 : 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: reduce ? 1 : 0.4 }}
        transition={reduce ? FADE : SPRING_SNAPPY}
        className="glass-sheet absolute right-3 top-[calc(env(safe-area-inset-top)+44px)] z-50 w-60 origin-top-right rounded-[26px] p-2"
      >
        {rows.map((r) => (
          <button
            key={r.label}
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              r.run();
            }}
            className="flex h-12 w-full items-center gap-3 rounded-[18px] px-3 text-left text-[15px] font-semibold text-fg active:bg-white/[0.12]"
          >
            <Icon name={r.icon} className="h-5 w-5 shrink-0 text-fg-2" />
            {r.label}
            {Boolean(r.badge) && <CountBadge n={r.badge!} className="ml-auto" />}
          </button>
        ))}
        {/* 取り消せない操作なので、線で分けていちばん下に赤で置く(iOS のメニューと同じ)。押しても確認が出るまでは抜けない。 */}
        {onRetire && (
          <div className="mt-1.5 border-t border-line pt-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onRetire();
              }}
              className="flex h-12 w-full items-center gap-3 rounded-[18px] px-3 text-left text-[15px] font-semibold text-crimson-300 active:bg-crimson-500/20"
            >
              <Icon name="retire" className="h-5 w-5 shrink-0" />
              {t("settings.leave")}
            </button>
          </div>
        )}
      </motion.div>
    </>
  );
}

/** リタイアの確認。右上の「…」のメニューから開く(以前は独立したボタンだった。オーナー指示 2026-12-28 で統合)。 */
export function RetireDialog({ onClose, onLeave }: { onClose: () => void; onLeave: () => void }) {
  const { t } = useI18n();
  return (
    <AlertDialog
      onClose={onClose}
      label={t("settings.leave")}
      message={t("settings.leaveConfirm")}
      actions={[
        { label: t("settings.leaveCancel"), onClick: onClose },
        {
          label: t("settings.leaveDo"),
          tone: "danger",
          onClick: () => {
            // 先に確認を閉じる。閉じずに離脱すると、確認が結果画面の前に残り続ける(オーナー指摘)。
            onClose();
            onLeave();
          },
        },
      ]}
    />
  );
}

