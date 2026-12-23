"use client";

import { AnimatePresence } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { AlertDialog, Sheet } from "@/components/ui/Modal";
import { usePlayerNote, type NoteStatus } from "@/lib/usePlayerNote";
import { Icon, type IconName } from "./Icon";
import { PlayerName } from "./PlayerName";
import { Avatar } from "./Avatar";
import {
  PLAYER_NOTE_COLORS,
  PLAYER_NOTE_COLOR_HEX,
  PLAYER_NOTE_COLOR_LABEL,
  fetchPlayerProfile,
  syntheticPlayerProfile,
  type PublicPlayerProfile,
} from "@/lib/playerNotes";
import {
  PLAYER_REPORT_REASONS,
  PLAYER_REPORT_REASON_LABEL,
  fetchBlockedUserIds,
  reportPlayer,
  setPlayerBlocked,
  type PlayerReportReason,
} from "@/lib/playerModeration";

/** この起動中に開いた人の、最後に見た数字。 */
const lastSeen = new Map<string, PublicPlayerProfile>();

/** 対戦相手をタップしたときに開くプレイヤー詳細モーダル。
 * 公開スタッツ(KKPoker のプレイヤー情報と同じ項目+収支/ROI/偏差値/全国順位)+ 5色マーキング + 自由メモ。
 * **スクロールさせず、1画面ですべて見せる(オーナー指示 2026-12-23)。** 項目を足すときは、小さい画面
 * (高さ 667px)でも全部見えるかを必ず確かめる。ブロックと通報は右上の小さいボタン。
 * ダークテーマ、アイコンは全てSVG(絵文字不使用)。 */
export function PlayerDetailModal({
  target,
  accessToken,
  onClose,
  onBlockChanged,
}: {
  target: { userId: string; displayName: string; avatarKey: string | null };
  accessToken: string | undefined;
  onClose: () => void;
  /** ブロック状態が変わったとき、テーブル側のチャット表示フィルタを更新するためのコールバック。 */
  onBlockChanged?: (userId: string, blocked: boolean) => void;
}) {
  // 前に開いた人は、そのときの数字をすぐ出してから取り直す。
  const [profile, setProfile] = useState<PublicPlayerProfile | null>(() => lastSeen.get(target.userId) ?? null);
  const [blocked, setBlocked] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<PlayerReportReason>("harassment");
  const [reportContext, setReportContext] = useState("");
  const [reportSending, setReportSending] = useState(false);
  const [reportSent, setReportSent] = useState(false);

  const hasProfile = Boolean(target.userId);
  const memo = usePlayerNote(hasProfile ? accessToken : undefined, target.userId);
  const token = useRef(accessToken);
  token.current = accessToken;
  const signedIn = Boolean(accessToken);

  useEffect(() => {
    let alive = true;
    const accessToken = token.current;
    if (!accessToken || !hasProfile) return;
    const show = (p: PublicPlayerProfile) => {
      if (alive) setProfile(p);
    };
    // 相手が誰であっても同じ経路で取得する(取得方法の違いから相手の種別が分かってはいけない)。
    // サーバーが返せなかった場合だけ、userIdシードの決定論的な擬似スタッツで埋める。
    const fallback = () => lastSeen.get(target.userId) ?? syntheticPlayerProfile(target.userId, target.displayName, target.avatarKey);
    fetchPlayerProfile(accessToken, target.userId).then(
      (p) => {
        if (p) lastSeen.set(target.userId, p);
        show(p ?? fallback());
      },
      () => show(fallback()),
    );
    // ブロックの状態は数字を待たせない。
    fetchBlockedUserIds(accessToken).then(
      (ids) => alive && setBlocked(ids.includes(target.userId)),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [signedIn, target.userId, target.displayName, target.avatarKey, hasProfile]);

  async function handleToggleBlock() {
    if (!accessToken || blockBusy) return;
    setBlockBusy(true);
    const next = !blocked;
    const result = await setPlayerBlocked(accessToken, target.userId, next);
    setBlocked(result);
    setBlockBusy(false);
    onBlockChanged?.(target.userId, result);
  }

  async function handleSendReport() {
    if (!accessToken || reportSending) return;
    setReportSending(true);
    await reportPlayer(accessToken, target.userId, reportReason, reportContext);
    setReportSending(false);
    setReportSent(true);
    setReporting(false);
    setReportContext("");
  }

  const s = profile?.stats;
  const rr = profile?.rrRating;
  // 届くまでも枠とラベルは先に出し、数字の所だけ「--」にする(開いた瞬間から読めて、届いても並びが動かない)。
  const pct = (v: number | undefined) => (v == null ? "--" : `${Math.round(v * 100)}%`);
  const chips = (v: number | undefined) => (v == null ? "--" : v.toLocaleString("ja-JP"));

  const signedOut = !accessToken;
  return (
    <Sheet onClose={onClose} label={`${target.displayName} の詳細`} z="z-[60]">
      {/* 画面を横にしたときなど、どうしても入らない高さのときだけスクロールを許す。 */}
      <div className="relative px-4 pb-4 [@media(max-height:560px)]:overflow-y-auto">
        <div className="absolute right-4 top-0 z-10 flex gap-2">
          {hasProfile && (
            <>
              <CornerButton
                icon="block"
                label={blocked ? "ブロックを解除" : "この相手をブロック"}
                active={blocked}
                disabled={blockBusy || signedOut}
                onClick={handleToggleBlock}
              />
              <CornerButton icon="flag" label="通報する" disabled={signedOut} onClick={() => setReporting(true)} />
            </>
          )}
          <CornerButton icon="close" label="閉じる" onClick={onClose} />
        </div>

        <div className="flex items-center gap-3">
          <Avatar avatarKey={target.avatarKey} displayName={target.displayName} size={56} frame={profile?.frame ?? null} userId={target.userId} />
          <div className="min-w-0 flex-1">
            <h2 className={`truncate text-[18px] font-bold leading-[34px] tracking-[-0.02em] text-fg ${hasProfile ? "pr-[120px]" : "pr-10"}`}>
              <PlayerName userId={target.userId} name={target.displayName} />
            </h2>
            {hasProfile && (
              <p className="truncate text-[12px] leading-snug text-fg-2">
                {/* chess.com と同じ単位のレート。 */}
                {profile?.rating != null && <span className="mr-2 font-bold tabular-nums text-fg">({profile.rating})</span>}
                <span className={profile?.online ? "font-bold text-mint-400" : "font-semibold"}>
                  {profile?.online == null ? "--" : profile.online ? "オンライン" : "オフライン"}
                </span>
                <span className="mx-1 text-fg-3">|</span>
                <span className="text-[11px]">
                  最終ログイン <span className="tabular-nums">{formatLastLogin(profile?.lastLoginAt)}</span>
                </span>
              </p>
            )}
          </div>
        </div>
        {(blocked || reportSent) && (
          <p role="status" className="mt-1.5 text-[11px] leading-snug text-fg-2">
            {reportSent ? "通報を受け付けました。ご協力ありがとうございます。" : "ブロック中です。この人の発言は自分の画面に出ません。"}
          </p>
        )}

        {!hasProfile ? (
          <p className="py-8 text-center text-sm text-fg-2">このプレイヤーの統計は取得できません。</p>
        ) : (
          <>
            {/* スタッツ。どのプレイヤーでも同じ項目・同じ枠を必ず並べる。
                収支・偏差値・全国順位は値が取れない相手があり、その場合も枠は残して「--」にする。
                ハンドの数字は直近3,000ハンドまでの集計。 */}
            <div className={`${GROUP} mt-3`}>
              <StatRow
                cells={[
                  {
                    label: "収支",
                    value: s?.profit == null ? "--" : `${s.profit >= 0 ? "+" : ""}${chips(s.profit)}`,
                    tone: s?.profit == null ? "flat" : s.profit >= 0 ? "up" : "down",
                  },
                  { label: "ROI", value: pct(s?.roi) },
                  { label: "偏差値", value: rr?.rrRating == null ? "--" : rr.rrRating.toFixed(1) },
                  { label: "全国順位", value: rr?.nationalRank == null ? "--" : `${rr.nationalRank}` },
                ]}
              />
              <StatRow
                cells={[
                  { label: "参加数", value: chips(s?.tournamentsPlayed) },
                  { label: "ITM", value: pct(s?.itmRate) },
                  { label: "優勝", value: chips(s?.titles) },
                  { label: "ハンド数", value: chips(s?.hands) },
                ]}
              />
              <StatRow
                cells={[
                  { label: "VPIP", value: pct(s?.vpipRate) },
                  { label: "PFR", value: pct(s?.pfrRate) },
                  { label: "3-Bet", value: pct(s?.threeBetRate) },
                  { label: "Steal", value: pct(s?.stealRate) },
                  { label: "C-Bet", value: pct(s?.cbetRate) },
                ]}
              />
              <StatRow
                cells={[
                  { label: "Fold 3-Bet", value: pct(s?.foldTo3BetRate) },
                  { label: "Fold C-Bet", value: pct(s?.foldToCbetRate) },
                  { label: "Check-Raise", value: pct(s?.checkRaiseRate) },
                  { label: "WTSD", value: pct(s?.wtsdRate) },
                  { label: "W$SD", value: pct(s?.wsdRate) },
                ]}
              />
            </div>

            {/* マーキングとメモ。入れた瞬間に保存する(保存ボタンは無い)。色はアプリ全体で、輪と名前に出る。 */}
            <div className={`${GROUP} mt-2.5`}>
              <div className={`flex items-center px-1.5 ${memo.editable ? "" : "opacity-50"}`}>
                {PLAYER_NOTE_COLORS.map((c) => {
                  const active = memo.color === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-label={PLAYER_NOTE_COLOR_LABEL[c]}
                      aria-pressed={active}
                      disabled={!memo.editable}
                      onClick={() => memo.setColor(active ? null : c)}
                      className="pressable flex h-11 flex-1 items-center justify-center"
                    >
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-canvas ${
                          active ? "ring-2 ring-fg ring-offset-2 ring-offset-surface-2" : ""
                        }`}
                        style={{ backgroundColor: PLAYER_NOTE_COLOR_HEX[c] }}
                      >
                        {active && <Icon name="check" className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={memo.color === null}
                  disabled={!memo.editable}
                  onClick={() => memo.setColor(null)}
                  className={`pressable h-11 flex-1 text-[13px] font-semibold ${memo.color === null ? "text-fg" : "text-fg-3"}`}
                >
                  なし
                </button>
              </div>
              <div className="relative border-t border-white/[0.08]">
                <textarea
                  aria-label="メモ"
                  value={memo.note}
                  readOnly={!memo.editable}
                  onChange={(e) => memo.setNote(e.target.value)}
                  onBlur={() => void memo.flush()}
                  maxLength={500}
                  rows={2}
                  placeholder={signedOut ? "メモの保存にはログインが必要です" : "この相手の傾向・読みをメモ(自分だけに表示)"}
                  className="block w-full resize-none bg-transparent px-4 py-2.5 text-[16px] leading-snug text-fg outline-none placeholder:text-[13px] placeholder:text-fg-3"
                />
                <div className="absolute bottom-1 right-3">
                  <SaveState status={memo.status} onRetry={memo.retry} signedOut={signedOut} />
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <AnimatePresence>
        {reporting && (
          <AlertDialog
            label="通報"
            title="通報の理由"
            z="z-[70]"
            onClose={() => setReporting(false)}
            actions={[
              { label: "キャンセル", onClick: () => setReporting(false) },
              { label: reportSending ? "送信中…" : "通報を送信", tone: "danger", onClick: () => void handleSendReport() },
            ]}
          >
            <div className="flex flex-wrap justify-center gap-1.5">
              {PLAYER_REPORT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={reportReason === r}
                  onClick={() => setReportReason(r)}
                  className={`glass-btn px-3 py-2 text-[12px] font-semibold ${reportReason === r ? "bg-fg text-canvas" : "bg-white/[0.12] text-fg"}`}
                >
                  {PLAYER_REPORT_REASON_LABEL[r]}
                </button>
              ))}
            </div>
            <textarea
              aria-label="状況の補足"
              value={reportContext}
              onChange={(e) => setReportContext(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="状況の補足(任意)"
              className="mb-3 mt-3 w-full resize-none rounded-2xl bg-white/[0.06] px-3.5 py-2.5 text-[16px] text-fg outline-none placeholder:text-[13px] placeholder:text-fg-3"
            />
          </AlertDialog>
        )}
      </AnimatePresence>
    </Sheet>
  );
}

const GROUP = "overflow-hidden rounded-[20px] bg-white/[0.06]";

/** 右上の小さいボタン。見た目は小さく、押せる範囲は 44px 分とる。 */
function CornerButton({ icon, label, onClick, active = false, disabled = false }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      {...(icon === "block" ? { "aria-pressed": active } : {})}
      className={`glass-btn flex h-[34px] w-[34px] items-center justify-center before:absolute before:-inset-x-1 before:-inset-y-[5px] before:content-[''] disabled:opacity-50 ${
        active ? "bg-crimson-500/20 text-crimson-300" : "bg-white/[0.12] text-fg"
      }`}
    >
      <Icon name={icon} className="h-4 w-4" />
    </button>
  );
}

/** 自動保存の状態。メモの右下に小さく出す。 */
function SaveState({ status, onRetry, signedOut }: { status: NoteStatus; onRetry: () => void; signedOut: boolean }) {
  if (signedOut) return null;
  if (status === "failed" || status === "loadFailed") {
    return (
      <button type="button" onClick={onRetry} className="pressable -my-2 py-2 text-[11px] font-semibold text-crimson-300">
        {status === "failed" ? "保存できませんでした。もう一度" : "読み込めませんでした。もう一度"}
      </button>
    );
  }
  return (
    <p role="status" className="flex items-center gap-1 text-[11px] text-fg-2">
      {status === "saving" && "保存中…"}
      {status === "saved" && (
        <>
          <Icon name="check" className="h-3 w-3" />
          保存しました
        </>
      )}
    </p>
  );
}

/** 「今日 17:05」「昨日 9:12」「12月3日 21:40」。年が違えば年も付ける。 */
function formatLastLogin(iso: string | null | undefined): string {
  if (!iso) return "--";
  const d = new Date(iso);
  const now = new Date();
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `今日 ${time}`;
  if (diff === 1) return `昨日 ${time}`;
  const date = `${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
  return d.getFullYear() === now.getFullYear() ? date : `${d.getFullYear()}年${date}`;
}

/** スタッツの1行。値を大きく、名前を小さく。行の間だけ細い線で区切る。 */
function StatRow({ cells }: { cells: { label: string; value: string; tone?: "up" | "down" | "flat" }[] }) {
  return (
    <div
      className={`grid border-b border-white/[0.08] px-1 py-2 last:border-b-0 ${cells.length === 5 ? "grid-cols-5" : "grid-cols-4"}`}
    >
      {cells.map((c) => (
        <div key={c.label} className="flex min-w-0 flex-col items-center gap-1">
          <span
            className={`font-bold leading-none tabular-nums tracking-[-0.03em] ${c.value.length > 7 ? "text-[13px]" : "text-[16px]"} ${
              c.tone === "up" ? "text-mint-400" : c.tone === "down" ? "text-crimson-300" : "text-fg"
            }`}
          >
            {c.value}
          </span>
          <span className="whitespace-nowrap text-[9.5px] font-medium leading-none tracking-[-0.03em] text-fg-2">{c.label}</span>
        </div>
      ))}
    </div>
  );
}
