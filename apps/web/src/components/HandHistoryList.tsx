"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { evLossText } from "@/lib/classification";
import { applyHandFilter, filterCount, isFiltered, needsBadges, NO_FILTER, type HandFilter } from "@/lib/handFilter";
import { MAX_EXPORT_PICKS } from "@/lib/handExport";
import { saveHandFavorite } from "@/lib/handFavorites";
import { useI18n } from "@/lib/i18n";
import { useKeptState } from "@/lib/keptState";
import { useAllReviewBadges } from "@/lib/reviewBadges";
import { HandExportSheet } from "./HandExportSheet";
import { HandFilterSheet } from "./HandFilterSheet";
import { Icon } from "./Icon";
import { PlayingCard } from "./PlayingCard";
import { ReviewBadgeButton } from "./ReviewBadgeButton";
import { SwipeFavoriteRow } from "./SwipeFavoriteRow";
import { Loader } from "./ui/Loader";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

export interface HistoryRow {
  handId: string;
  playedAt: string;
  position: string;
  holeCards: string[];
  board: string[];
  deltaChips: number;
  bigBlind: number;
  tournamentId: string;
  tournamentLabel: string;
  isFavorite: boolean;
  joined?: boolean;
}

/** 一度に並べる数(1000件を一度に描くと重い)。 */
const PAGE = 100;

/** 履歴の「ハンド」の一覧。上のボタンで絞り込みと並べ替え(オーナー指示 2026-12-28)。そのときは新しい1000件から選ぶ。 */
export function HandHistoryList({
  rows: recent,
  accessToken,
  favorites,
  onOpen,
}: {
  rows: HistoryRow[];
  accessToken: string;
  /** お気に入りだけの一覧(もう全部が手元にある)。 */
  favorites: boolean;
  onOpen: (h: HistoryRow) => void;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useKeptState<HandFilter>("lobby.handFilter", NO_FILTER);
  const [open, setOpen] = useKeptState("lobby.handFilterOpen", false);
  const [more, setMore] = useState<HistoryRow[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [exporting, setExporting] = useKeptState("lobby.handExportOpen", false);
  /** 書き出すハンドを選んでいる間の、選んだもの。選んでいないときは null。 */
  const [picked, setPicked] = useKeptState<string[] | null>("lobby.handPicks", null);
  const active = isFiltered(filter);
  const wide = active || picked !== null;
  const wantMore = wide && !favorites && more === null;

  useEffect(() => {
    if (!wantMore) return;
    let alive = true;
    void fetch(`${SERVER_URL}/api/lobby/history?all=1`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<HistoryRow[]>) : null))
      .catch(() => null)
      // 取れなかったときは、手元の100件から選ぶ。
      .then((json) => alive && setMore(json ?? []));
    return () => {
      alive = false;
    };
  }, [wantMore, accessToken]);

  const rows = useMemo(() => {
    if (!wide || favorites || !more?.length) return recent;
    // 星と新しいハンドは、手元の一覧のほうが新しい。
    const seen = new Map(recent.map((h) => [h.handId, h]));
    return [...recent, ...more.filter((h) => !seen.has(h.handId))];
  }, [wide, favorites, more, recent]);
  const tournamentIds = useMemo(() => [...new Set(rows.map((h) => h.tournamentId))], [rows]);
  const badges = useAllReviewBadges(tournamentIds, accessToken, needsBadges(filter));
  const list = useMemo(() => applyHandFilter(rows, filter, badges.of), [rows, filter, badges]);
  const count = filterCount(filter);
  const pickSet = useMemo(() => new Set(picked ?? []), [picked]);
  const togglePick = (id: string) =>
    setPicked((p) => (p === null ? p : p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_EXPORT_PICKS ? [...p, id] : p));
  const allPicked = list.length > 0 && list.slice(0, MAX_EXPORT_PICKS).every((h) => pickSet.has(h.handId));
  const change = (f: HandFilter) => {
    setFilter(f);
    setLimit(PAGE);
  };

  return (
    <>
      <div className="mb-3 flex gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`glass-btn pressable flex h-11 min-w-0 flex-1 items-center justify-center gap-2 px-4 text-[14px] font-bold ${active ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"}`}
        >
          <Icon name="filter" className="h-4 w-4 shrink-0" />
          <span className="truncate">{active ? `${t(`hist.sort.${filter.sort}`)}${count > 0 ? ` + ${count}` : ""}` : t("hist.filter")}</span>
        </button>
        {picked === null && (
          <button type="button" onClick={() => setExporting(true)} className="glass-btn pressable flex h-11 shrink-0 items-center justify-center gap-2 bg-white/[0.12] px-4 text-[14px] font-bold text-fg">
            <Icon name="share" className="h-4 w-4 shrink-0" />
            {t("hist.export")}
          </button>
        )}
      </div>

      {(wantMore || badges.waiting > 0) && (
        <div role="status" className="mb-3 flex items-center justify-center gap-2 text-[12px] text-fg-2">
          <Loader size="sm" />
          {badges.waiting > 0 && t("hist.waiting", { n: badges.waiting })}
        </div>
      )}

      {/* トナメごとには区切らない。1手=1行、全行を細い線で区切る(Apple Music と同じ。オーナー指示)。 */}
      <div className={`-mx-4 ${picked !== null ? "pb-16" : ""}`}>
        {list.slice(0, limit).map((h) => (
          <HandRow
            key={h.handId}
            h={h}
            evLoss={filter.sort === "evLoss" ? badges.of(h.tournamentId)?.ev?.[h.handId] : undefined}
            accessToken={accessToken}
            picked={picked === null ? null : pickSet.has(h.handId)}
            onPick={() => togglePick(h.handId)}
            onToggle={() => {
              // 「すべて」の新しい100件の外にある行は、ここの控えの印も変える。
              setMore((m) => m && m.map((x) => (x.handId === h.handId ? { ...x, isFavorite: !h.isFavorite } : x)));
              void saveHandFavorite(accessToken, h.handId, !h.isFavorite);
            }}
            onOpen={() => onOpen(h)}
          />
        ))}
      </div>
      {list.length > limit && (
        <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="pressable w-full py-3 text-[14px] font-bold text-accent">
          {t("hist.more")}
        </button>
      )}
      {list.length === 0 && !wantMore && badges.waiting === 0 && (
        <div className="py-10 text-center">
          <p className="text-[15px] font-bold text-fg">{t("hist.none")}</p>
          <p className="mt-1 text-[12px] text-fg-2">{t("hist.noneSub")}</p>
        </div>
      )}

      <AnimatePresence>{open && <HandFilterSheet key="filter" value={filter} onChange={change} onClose={() => setOpen(false)} count={list.length} />}</AnimatePresence>
      <AnimatePresence>
        {exporting && (
          <HandExportSheet
            key="export"
            accessToken={accessToken}
            picked={picked?.length ? picked : null}
            shown={active || favorites ? list.slice(0, MAX_EXPORT_PICKS).map((h) => h.handId) : null}
            onPick={() => {
              setPicked([]);
              setExporting(false);
            }}
            onClose={() => setExporting(false)}
          />
        )}
      </AnimatePresence>
      {picked !== null &&
        !exporting &&
        !open &&
        // 画面の切り替えの動き(transform)の中に置くと、画面の下に固定できない。
        createPortal(
          <div className="pointer-events-none fixed inset-x-0 bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] z-40 flex justify-center px-4">
            <div className="glass-sheet pointer-events-auto flex w-full max-w-md items-center gap-1 rounded-full p-2">
              <button type="button" onClick={() => setPicked(null)} className="pressable h-11 px-3 text-[14px] font-bold text-accent">
                {t("hist.export.cancel")}
              </button>
              <button
                type="button"
                onClick={() => setPicked(allPicked ? [] : list.slice(0, MAX_EXPORT_PICKS).map((h) => h.handId))}
                className="pressable h-11 min-w-0 flex-1 truncate px-1 text-[14px] font-bold text-accent"
              >
                {t(allPicked ? "hist.export.none" : "hist.export.every")}
              </button>
              <button
                type="button"
                disabled={picked.length === 0}
                onClick={() => setExporting(true)}
                className="glass-btn pressable h-11 shrink-0 bg-accent px-4 text-[14px] font-black tabular-nums text-on-accent disabled:opacity-40"
              >
                {t("hist.export.do", { n: picked.length })}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function HandRow({
  h,
  evLoss,
  accessToken,
  picked,
  onPick,
  onToggle,
  onOpen,
}: {
  h: HistoryRow;
  evLoss: number | undefined;
  accessToken: string;
  /** 書き出すハンドを選んでいる間だけ、選んだかどうか。 */
  picked: boolean | null;
  onPick: () => void;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const rounded = Math.round((h.bigBlind > 0 ? h.deltaChips / h.bigBlind : 0) * 10) / 10;
  const info = (
    <div className="min-w-0 flex-1">
      <div className="mb-1.5 flex items-center gap-2 text-[11px] text-n-9">
        <span className="whitespace-nowrap tabular-nums">
          {new Date(h.playedAt).toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
        </span>
        <span className="rounded bg-white/[0.08] px-1.5 py-[1px] text-[11px] font-semibold text-fg">{h.position}</span>
        {h.isFavorite && <Icon name="star" filled className="h-3 w-3 shrink-0 text-fg-2" />}
        {/* 収支はカードと同じ段に置くと、7枚並んだとき狭い端末で重なる。日時の段の右端に置く。EVロス順のときは、並びの元の数字を出す。 */}
        {evLoss !== undefined ? (
          <span className="ml-auto shrink-0 text-[12px] font-bold tabular-nums text-fg">EV {evLossText(evLoss)}bb</span>
        ) : (
          <span className={`ml-auto shrink-0 text-[13px] font-bold tabular-nums ${h.deltaChips > 0 ? "text-mint-400" : h.deltaChips < 0 ? "text-crimson-300" : "text-fg"}`}>
            {rounded === 0 ? "±0bb" : `${rounded > 0 ? "+" : ""}${rounded}bb`}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {h.holeCards.map((c, i) => (
          <PlayingCard key={i} card={c} size="sm" dealDelay={0} />
        ))}
        <span className="w-1.5" />
        {h.board.map((c, i) => (
          <PlayingCard key={`b-${i}`} card={c} size="sm" dealDelay={0} />
        ))}
      </div>
    </div>
  );
  // 選んでいる間は、行のどこを押しても選べる(写真アプリと同じ)。
  if (picked !== null) {
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={picked}
        onClick={onPick}
        style={{ ["--row-inset" as string]: "56px" }}
        className={`list-row flex w-full items-center gap-3 px-4 py-3 text-left ${picked ? "bg-white/[0.08]" : ""}`}
      >
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${picked ? "bg-fg text-ink" : "border border-line-strong"}`}>
          {picked && <Icon name="check" className="h-3.5 w-3.5" />}
        </span>
        {info}
      </button>
    );
  }
  return (
    <SwipeFavoriteRow favorite={h.isFavorite} onToggle={onToggle} label={h.isFavorite ? t("lobby.unfavorite") : t("lobby.favorite")} style={{ ["--row-inset" as string]: "16px" }}>
      <div className="flex items-center gap-3 px-4 py-3">
        {info}
        <ReviewBadgeButton tournamentId={h.tournamentId} handId={h.handId} accessToken={accessToken} label={t("lobby.reviewRowHint")} onClick={onOpen} />
      </div>
    </SwipeFavoriteRow>
  );
}
