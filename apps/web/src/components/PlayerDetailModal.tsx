"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { usePlayerNote, type NoteStatus } from "@/lib/usePlayerNote";
import { Icon } from "./Icon";
import { Avatar } from "./Avatar";
import {
  PLAYER_NOTE_COLORS,
  PLAYER_NOTE_COLOR_HEX,
  PLAYER_NOTE_COLOR_LABEL,
  fetchPlayerProfile,
  syntheticPlayerProfile,
  type PlayerNoteColor,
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
import { LoaderBlock } from "./ui/Loader";

/** 対戦相手をタップしたときに開くプレイヤー詳細モーダル。
 * 公開スタッツ(KKPoker のプレイヤー情報と同じ項目+収支/ROI/偏差値/全国順位)+ 5色マーキング + 自由メモ。
 * iPhone の「連絡先」と同じ作り: 上に大きいアイコンと名前、下に角丸のまとまりを並べる。
 * ダークテーマ、アイコンは全てSVG(絵文字不使用)。 */
export function PlayerDetailModal({
  target,
  accessToken,
  onClose,
  onSaved,
  onBlockChanged,
}: {
  target: { userId: string; displayName: string; avatarKey: string | null };
  accessToken: string | undefined;
  onClose: () => void;
  /** メモ保存後、テーブル側のマーキング表示を更新するためのコールバック。 */
  onSaved?: (userId: string, color: PlayerNoteColor | null) => void;
  /** ブロック状態が変わったとき、テーブル側のチャット表示フィルタを更新するためのコールバック。 */
  onBlockChanged?: (userId: string, blocked: boolean) => void;
}) {
  const [profile, setProfile] = useState<PublicPlayerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<PlayerReportReason>("harassment");
  const [reportContext, setReportContext] = useState("");
  const [reportSending, setReportSending] = useState(false);
  const [reportSent, setReportSent] = useState(false);

  const hasProfile = Boolean(target.userId);
  const memo = usePlayerNote(hasProfile ? accessToken : undefined, target.userId, onSaved);
  const token = useRef(accessToken);
  token.current = accessToken;
  const signedIn = Boolean(accessToken);

  useEffect(() => {
    let alive = true;
    const accessToken = token.current;
    if (!accessToken || !hasProfile) {
      setLoading(false);
      return;
    }
    setLoading(true);
    // 相手が誰であっても同じ経路で取得する(取得方法の違いから相手の種別が分かってはいけない)。
    // サーバーが返せなかった場合だけ、userIdシードの決定論的な擬似スタッツで埋める。
    void Promise.all([
      fetchPlayerProfile(accessToken, target.userId),
      fetchBlockedUserIds(accessToken),
    ])
      .then(([prof, blockedIds]) => {
        if (!alive) return;
        setProfile(prof ?? syntheticPlayerProfile(target.userId, target.displayName, target.avatarKey));
        setBlocked(blockedIds.includes(target.userId));
        setLoading(false);
      })
      .catch(() => {
        // 取得失敗でもスピナーのまま固まらせない。相手の種別を悟らせないため、通常プレイヤー同様に
        // 決定論的な擬似スタッツで枠を埋めて表示する(挙動を分岐させない)。
        if (!alive) return;
        setProfile(syntheticPlayerProfile(target.userId, target.displayName, target.avatarKey));
        setLoading(false);
      });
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
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const chips = (v: number) => v.toLocaleString("ja-JP");

  const signedOut = !accessToken;
  return (
    <Sheet onClose={onClose} label={`${target.displayName} の詳細`} z="z-[60]">
      <SheetHeader />
      <SheetBody className="-mt-12 px-4 pb-5">
        {/* 名刺: 大きいアイコン・名前・レート・在席の状態。×の横の空きを使って上へ寄せる。 */}
        <div className="flex flex-col items-center px-10 text-center">
          <Avatar avatarKey={target.avatarKey} displayName={target.displayName} size={84} frame={profile?.frame ?? null} />
          <h2 className="mt-2.5 max-w-full truncate text-[22px] font-bold leading-tight tracking-[-0.02em] text-fg">
            {target.displayName}
            {/* chess.com と同じく、名前の横にレート。 */}
            {profile?.rating != null && (
              <span className="ml-1.5 text-[17px] font-semibold tabular-nums text-fg-2">({profile.rating})</span>
            )}
          </h2>
          {hasProfile && (
            <p className="mt-1 text-[13px] leading-snug text-fg-2">
              <span className={profile?.online ? "font-bold text-mint-400" : "font-semibold"}>
                {profile?.online == null ? "--" : profile.online ? "オンライン" : "オフライン"}
              </span>
              <span className="mx-1.5 text-fg-3">|</span>
              最終ログイン <span className="tabular-nums">{formatLastLogin(profile?.lastLoginAt)}</span>
            </p>
          )}
        </div>

        {!hasProfile ? (
          <p className="py-10 text-center text-sm text-fg-2">このプレイヤーの統計は取得できません。</p>
        ) : loading ? (
          <LoaderBlock size="md" label="スタッツを読み込み中" style={{ height: 420 }} />
        ) : !profile || !s || !rr ? (
          <p className="py-10 text-center text-sm text-fg-2">スタッツを取得できませんでした。</p>
        ) : (
          <div className="mt-5 space-y-5">
            {/* スタッツ。どのプレイヤーでも同じ項目・同じ枠を必ず並べる。
                収支・偏差値・全国順位は値が取れない相手があり、その場合も枠は残して「--」にする。 */}
            <div>
              <div className={GROUP}>
                <StatRow
                  cells={[
                    {
                      label: "収支",
                      value: s.profit == null ? "--" : `${s.profit >= 0 ? "+" : ""}${chips(s.profit)}`,
                      tone: s.profit == null ? "flat" : s.profit >= 0 ? "up" : "down",
                    },
                    { label: "ROI", value: pct(s.roi) },
                    { label: "偏差値", value: rr.rrRating == null ? "--" : rr.rrRating.toFixed(1) },
                    { label: "全国順位", value: rr.nationalRank == null ? "--" : `${rr.nationalRank}` },
                  ]}
                />
                <StatRow
                  cells={[
                    { label: "参加数", value: chips(s.tournamentsPlayed) },
                    { label: "ITM", value: pct(s.itmRate) },
                    { label: "優勝", value: chips(s.titles) },
                  ]}
                />
              </div>
              <div className={`${GROUP} mt-2.5`}>
                <StatRow
                  cells={[
                    { label: "ハンド数", value: chips(s.hands) },
                    { label: "VPIP", value: pct(s.vpipRate) },
                    { label: "PFR", value: pct(s.pfrRate) },
                  ]}
                />
                <StatRow
                  cells={[
                    { label: "3-Bet", value: pct(s.threeBetRate) },
                    { label: "Fold to 3-Bet", value: pct(s.foldTo3BetRate) },
                    { label: "C-Bet", value: pct(s.cbetRate) },
                    { label: "Fold to C-Bet", value: pct(s.foldToCbetRate) },
                  ]}
                />
                <StatRow
                  cells={[
                    { label: "Steal", value: pct(s.stealRate) },
                    { label: "Check-Raise", value: pct(s.checkRaiseRate) },
                    { label: "WTSD", value: pct(s.wtsdRate) },
                    { label: "W$SD", value: pct(s.wsdRate) },
                  ]}
                />
              </div>
              <p className="mt-2 px-4 text-[11px] leading-snug text-fg-3">ハンドの数字は直近3,000ハンドまでで集計しています。</p>
            </div>

            {/* マーキングとメモ。入れた瞬間に保存する(保存ボタンは無い)。 */}
            <Section title="マーキング・メモ" trailing={<SaveState status={memo.status} onRetry={memo.retry} signedOut={signedOut} />}>
              <div className={`${GROUP} ${memo.editable ? "" : "opacity-50"}`}>
                <div className="flex items-center justify-between px-3 py-1.5">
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
                        className="pressable flex h-11 w-11 items-center justify-center"
                      >
                        <span
                          className={`flex h-[30px] w-[30px] items-center justify-center rounded-full text-canvas ${
                            active ? "ring-2 ring-fg ring-offset-[3px] ring-offset-surface-2" : ""
                          }`}
                          style={{ backgroundColor: PLAYER_NOTE_COLOR_HEX[c] }}
                        >
                          {active && <Icon name="check" className="h-4 w-4" />}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-pressed={memo.color === null}
                    disabled={!memo.editable}
                    onClick={() => memo.setColor(null)}
                    className={`pressable h-11 px-2 text-[14px] font-semibold ${memo.color === null ? "text-fg" : "text-fg-3"}`}
                  >
                    なし
                  </button>
                </div>
                <textarea
                  aria-label="メモ"
                  value={memo.note}
                  readOnly={!memo.editable}
                  onChange={(e) => memo.setNote(e.target.value)}
                  onBlur={() => void memo.flush()}
                  maxLength={500}
                  rows={3}
                  placeholder="この相手の傾向・読みをメモ(自分だけに表示)"
                  className="block w-full resize-none border-t border-white/[0.08] bg-transparent px-4 py-3 text-[16px] leading-relaxed text-fg outline-none placeholder:text-[14px] placeholder:text-fg-3"
                />
              </div>
              {signedOut && <p className="mt-2 px-4 text-[12px] text-fg-3">メモの保存にはログインが必要です。</p>}
            </Section>

            {/* ブロック・通報。全プレイヤーに同一のUIを出す(相手の種別で分岐させない)。 */}
            <div>
              <div className={GROUP}>
                <button
                  type="button"
                  onClick={handleToggleBlock}
                  disabled={blockBusy || signedOut}
                  className={`${ROW} text-crimson-300`}
                >
                  {blockBusy ? "処理中…" : blocked ? "ブロック解除" : "この相手をブロック"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReporting((v) => !v);
                    setReportSent(false);
                  }}
                  disabled={signedOut}
                  aria-expanded={reporting}
                  className={`${ROW} border-t border-white/[0.08] text-crimson-300`}
                >
                  通報する
                </button>
                {reporting && (
                  <div className="border-t border-white/[0.08] p-4">
                    <p className="mb-3 text-[13px] font-semibold text-fg">通報の理由を選んでください</p>
                    <div className="flex flex-wrap gap-2">
                      {PLAYER_REPORT_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setReportReason(r)}
                          className={`glass-btn px-3.5 py-2 text-[12px] font-semibold ${
                            reportReason === r ? "bg-fg text-canvas" : "bg-white/[0.12] text-fg"
                          }`}
                        >
                          {PLAYER_REPORT_REASON_LABEL[r]}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={reportContext}
                      onChange={(e) => setReportContext(e.target.value)}
                      maxLength={500}
                      rows={2}
                      placeholder="状況の補足(任意)"
                      className="mt-3 w-full resize-none rounded-2xl bg-white/[0.06] px-3.5 py-3 text-[16px] text-fg outline-none placeholder:text-[14px] placeholder:text-fg-3"
                    />
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setReporting(false)}
                        className="glass-btn h-11 bg-white/[0.12] text-[14px] font-bold text-fg"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={handleSendReport}
                        disabled={reportSending}
                        className="glass-btn h-11 bg-crimson-500/20 text-[14px] font-bold text-crimson-300 disabled:opacity-50"
                      >
                        {reportSending ? "送信中…" : "通報を送信"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {blocked && (
                <p className="mt-2 px-4 text-[12px] leading-snug text-fg-3">
                  ブロック中は、このプレイヤーの発言が自分の画面に表示されなくなります。
                </p>
              )}
              {reportSent && (
                <p role="status" className="mt-2 px-4 text-[12px] leading-snug text-fg-2">
                  通報を受け付けました。ご協力ありがとうございます。
                </p>
              )}
            </div>
          </div>
        )}
      </SheetBody>
    </Sheet>
  );
}

const GROUP = "overflow-hidden rounded-[22px] bg-white/[0.06]";
const ROW = "flex h-12 w-full items-center px-4 text-left text-[15px] font-semibold active:bg-white/[0.08] disabled:opacity-50";

function Section({ title, trailing, children }: { title: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex h-5 items-center justify-between px-4">
        <p className="text-[13px] font-semibold text-fg-2">{title}</p>
        {trailing}
      </div>
      {children}
    </div>
  );
}

/** 自動保存の状態。見出しの右に小さく出す。 */
function SaveState({ status, onRetry, signedOut }: { status: NoteStatus; onRetry: () => void; signedOut: boolean }) {
  if (signedOut) return null;
  if (status === "failed" || status === "loadFailed") {
    return (
      <button type="button" onClick={onRetry} className="pressable -my-3 py-3 text-[12px] font-semibold text-crimson-300">
        {status === "failed" ? "保存できませんでした。もう一度" : "読み込めませんでした。もう一度"}
      </button>
    );
  }
  return (
    <p role="status" className="flex items-center gap-1 text-[12px] text-fg-2">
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
      className={`grid border-b border-white/[0.08] px-1.5 py-3 last:border-b-0 ${cells.length === 3 ? "grid-cols-3" : "grid-cols-4"}`}
    >
      {cells.map((c) => (
        <div key={c.label} className="flex min-w-0 flex-col items-center gap-1.5">
          <span
            className={`font-bold leading-none tabular-nums tracking-[-0.03em] ${c.value.length > 7 ? "text-[14px]" : "text-[18px]"} ${
              c.tone === "up" ? "text-mint-400" : c.tone === "down" ? "text-crimson-300" : "text-fg"
            }`}
          >
            {c.value}
          </span>
          <span className="whitespace-nowrap text-[10px] font-medium leading-none text-fg-2">{c.label}</span>
        </div>
      ))}
    </div>
  );
}
