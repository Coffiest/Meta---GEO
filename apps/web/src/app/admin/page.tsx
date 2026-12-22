"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { PasscodeModal } from "@/components/PasscodeModal";
import { ActiveUsersPanel } from "@/components/admin/ActiveUsersPanel";
import { FeedbackInbox } from "@/components/admin/FeedbackInbox";
import { PartnerPanel } from "@/components/admin/PartnerPanel";
import { PromoCouponPanel } from "@/components/admin/PromoCouponPanel";
import { SPRING_SNAPPY } from "@/lib/motion";
import { adminHeaders, checkAdminSession } from "@/lib/adminApi";
import { useAuth } from "@/lib/useAuth";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

interface AdminUser {
  id: string;
  displayName: string;
  email: string | null;
  createdAt: string;
  /** 最後にログインした時刻。一度もログインしていない(作成直後)はnull。 */
  lastLoginAt?: string | null;
  /** 友達招待のコード(本人が招待カードを開くまでは未発行)。 */
  referralCode?: string | null;
  /** 利用停止(BAN)した時刻と理由。null = 利用停止していない。 */
  bannedAt?: string | null;
  bannedReason?: string | null;
  subscription: {
    status: string;
    currentPeriodEnd: string | null;
    active: boolean;
    plan?: string;
    /** Stripe で支払い中の契約か(無料付与ではない)。 */
    viaStripe?: boolean;
    /** Stripe の契約が生きているか(剥奪の対象)。 */
    stripeActive?: boolean;
    /** 管理者が付与したプランと期限。 */
    adminPlan?: string | null;
    adminPlanUntil?: string | null;
  } | null;
  /** GEO戦略DBに入っているこのプレイヤーのハンド数(総数/除外済み)。 */
  geo: { totalHands: number; excludedHands: number };
  /** GEO データベースの利用条件: インマネの回数・管理者の個別設定・実際に使える段階。 */
  geoAccess: { itmCount: number; override: GeoOverride | null; level: "none" | "preflop" | "full" };
}

type GeoOverride = "preflop" | "full";

/** 個別設定の選択肢(回数どおり / プリフロップまで / 全部)。 */
const GEO_OVERRIDE_OPTIONS: { value: GeoOverride | null; label: string }[] = [
  { value: null, label: "回数どおり" },
  { value: "preflop", label: "プリフロップまで" },
  { value: "full", label: "全部" },
];

const GEO_LEVEL_LABEL: Record<AdminUser["geoAccess"]["level"], string> = {
  none: "使えない",
  preflop: "プリフロップまで",
  full: "全部使える",
};

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "ログイン記録なし";
  const d = new Date(iso);
  return `${fmtDate(iso)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

type PlanKey = "silver" | "gold" | "platinum";
const PLAN_NAME: Record<PlanKey, string> = { silver: "シルバー", gold: "ゴールド", platinum: "プラチナ" };
function planName(plan: string | undefined): string {
  return PLAN_NAME[(plan ?? "silver") as PlanKey] ?? "シルバー";
}

/** プランの絞り込み(画面側で読み込んだ一覧に掛ける)。 */
type PlanFilter = "all" | "paid" | "none" | PlanKey | "comp";
const PLAN_FILTERS: { value: PlanFilter; label: string }[] = [
  { value: "all", label: "全員" },
  { value: "paid", label: "有料プラン" },
  { value: "none", label: "無料" },
  { value: "silver", label: "シルバー" },
  { value: "gold", label: "ゴールド" },
  { value: "platinum", label: "プラチナ" },
  { value: "comp", label: "付与中" },
];
function matchesPlan(u: AdminUser, f: PlanFilter): boolean {
  const sub = u.subscription;
  const active = sub?.active ?? false;
  if (f === "all") return true;
  if (f === "none") return !active;
  if (f === "paid") return active;
  if (f === "comp") return active && (sub?.status === "comp" || sub?.adminPlan != null);
  return active && (sub?.plan ?? "silver") === f;
}

function subLabel(sub: AdminUser["subscription"]): { text: string; tone: "active" | "comp" | "none" } {
  if (!sub || !sub.active) return { text: "無料", tone: "none" };
  const name = planName(sub.plan);
  // 管理者の付与が効いている(付与の方が高いプラン、または付与だけで有効)。
  if (sub.adminPlan && sub.plan === sub.adminPlan)
    return { text: `${name}・付与(〜${fmtDate(sub.adminPlanUntil ?? null)})${sub.stripeActive ? "・支払い中" : ""}`, tone: "comp" };
  if (sub.status === "comp") return { text: `${name}・付与(〜${fmtDate(sub.currentPeriodEnd)})`, tone: "comp" };
  if (sub.status === "trialing") return { text: `${name}・無料体験(〜${fmtDate(sub.currentPeriodEnd)})`, tone: "active" };
  if (sub.status === "referral") return { text: `${name}・クーポン(〜${fmtDate(sub.currentPeriodEnd)})`, tone: "active" };
  return { text: `${name}・支払い中(次回 ${fmtDate(sub.currentPeriodEnd)})`, tone: "active" };
}

/**
 * 管理者画面。GEO DATABASE画面最下部のバージョン表記→パスコードから到達する。
 * パスコードに加えて、ログイン中のアカウントが管理者として登録されているかをサーバーで確かめる(答えは画面に持たない)。
 * プレイヤー名/ID/メールで検索し、任意ユーザーへ
 * - 棋譜解析 使い放題プランの無料付与(1週間/1ヶ月プリセット + 任意のN週間/Nヶ月)
 * - GEO戦略DBからのプレイライン削除(全期間 or 期間指定の論理削除)と復元
 * ができる。操作はサーバー側でも同じパスコードを検証する。
 */
import { ReportErrorButton } from "@/components/ReportErrorButton";
import { Icon } from "@/components/Icon";
import { Loader } from "@/components/ui/Loader";

/** GEO集計テーブルの再構築状況(サーバーの /api/admin/geo-backfill の応答)。 */
interface GeoBackfillStatus {
  totalHands: number;
  missingHands: number;
  running: boolean;
  progress: { total: number; processed: number; rows: number } | null;
  error: string | null;
}

/** 研究用テーブルの作り直しの状況(サーバーの /api/admin/research-backfill の応答)。 */
interface ResearchBackfillStatus {
  running: boolean;
  progress: { total: number; processed: number; rows: number } | null;
  error: string | null;
}

/** DB容量(サーバーの /api/admin/storage の応答)。 */
interface StorageReport {
  databaseBytes: number;
  tables: { table: string; bytes: number; rows: number }[];
  bytesPerHand: number | null;
  hands: number;
}

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/**
 * ポジション別の集まり具合(サーバーの /api/admin/geo-position-stats の応答)。
 *
 * 「プリフロップがUTGばかりで後ろのポジションが集まらない」の原因を切り分けるための計測。
 * hands(重複なしのハンド数)が人数ごとに揃っていれば母集団は健全で、見え方の問題だと分かる。
 */
interface GeoPositionStats {
  /** 統合後のポジション(後ろに残る人数で数える。GEO データベースが使う単位)ごとの合計。 */
  merged?: {
    position: string;
    decisions: number;
    hands: number;
    byPlayerCount: { playerCount: number; rawPosition: string; hands: number }[];
  }[];
  preflop: { position: string; playerCount: number; decisions: number; hands: number }[];
  byStreet: { street: string; rows: number }[];
  seats: { total: number; bot: number; human: number; humanAway: number; humanExcluded: number };
  handsWithoutDecisions: number;
  totalHands: number;
}

/** ④⑨ 収集したトレンド1件(サーバーの /api/admin/marketing/trends の応答)。 */
interface TrendRow {
  id: string;
  createdAt: string;
  sourceLabel: string;
  title: string;
  link: string;
  severity: "critical" | "warning" | "info" | null;
  severityTerms: string[];
  reviewedAt: string | null;
}

/** 深刻度ごとの見た目。critical は赤で最優先に見えるようにする。 */
const SEVERITY_STYLE: Record<"critical" | "warning" | "info", { label: string; className: string }> = {
  critical: { label: "重大", className: "bg-crimson-600 text-white" },
  warning: { label: "注意", className: "bg-accent text-on-accent" },
  info: { label: "軽微", className: "bg-n-4 text-n-9" },
};

/** 人数ごとに、その卓で成立しうるポジションを前(早い)から順に並べたもの。 */
const POSITIONS_BY_PLAYER_COUNT: Record<number, string[]> = {
  2: ["BTN(SB)", "BB"],
  3: ["UTG", "BTN", "SB", "BB"],
  4: ["UTG", "BTN", "SB", "BB"],
  5: ["UTG", "CO", "BTN", "SB", "BB"],
  6: ["UTG", "HJ", "CO", "BTN", "SB", "BB"],
};

type AdminTab = "overview" | "players" | "coupons" | "database";
const ADMIN_TABS: { key: AdminTab; label: string; icon: "bar-chart" | "group" | "ticket" | "db" }[] = [
  { key: "overview", label: "概要", icon: "bar-chart" },
  { key: "players", label: "プレイヤー", icon: "group" },
  { key: "coupons", label: "クーポン", icon: "ticket" },
  { key: "database", label: "データベース", icon: "db" },
];

export default function AdminPage() {
  const [passcode, setPasscode] = useState<string | null>(null);
  // 開いているタブ。URL の #players などに残し、再読み込みしても同じタブに戻る。
  const [tab, setTab] = useState<AdminTab>("players");
  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    if (ADMIN_TABS.some((t) => t.key === fromHash)) setTab(fromHash as AdminTab);
  }, []);
  function selectTab(next: AdminTab) {
    setTab(next);
    try {
      window.history.replaceState(null, "", `#${next}`);
    } catch {}
    window.scrollTo({ top: 0 });
  }
  const [gateNeeded, setGateNeeded] = useState(false);
  // 管理者の操作は、パスコードに加えてログイン中のアカウントもサーバーで確かめる(adminApi.ts)。
  const { loading: authLoading, accessToken } = useAuth();
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = accessToken ?? null;
  /** パスコードは正しいが、管理者として登録されていないアカウントのとき(登録の依頼に使う ID を出す)。 */
  const [notAdmin, setNotAdmin] = useState<{ userId: string | null } | null>(null);
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 任意期間入力の対象ユーザーID(開いているカスタム入力行)。 */
  const [customFor, setCustomFor] = useState<string | null>(null);
  const [customAmount, setCustomAmount] = useState("2");
  const [customUnit, setCustomUnit] = useState<"day" | "week" | "month">("week");
  /** プレイヤーごとの、付与するプラン(既定はシルバー)。 */
  const [grantPlans, setGrantPlans] = useState<Record<string, PlanKey>>({});
  /** 一覧の読み込み件数(「さらに表示」で増やす)と、全体の人数。 */
  const [limit, setLimit] = useState(200);
  const [total, setTotal] = useState(0);
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  /** コピーした招待コード(押した行だけ「コピーしました」にする)。 */
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  /** 操作の結果を、そのプレイヤーのカードの中に出す(画面上部だけだと、下の方のカードで押したとき見えず「何も起きない」ように見えた)。 */
  const [cardMsg, setCardMsg] = useState<{ userId: string; text: string; ok: boolean } | null>(null);
  /** 剥奪は1回目のタップで確認の状態にし、2回目で実行する(ホーム画面アプリでは window.confirm が出ないことがあるため)。 */
  const [confirmCancelFor, setConfirmCancelFor] = useState<string | null>(null);
  /** BAN も1回目のタップで確認の状態にし、2回目で実行する。理由はプレイヤーごとに入力できる(任意)。 */
  const [confirmBanFor, setConfirmBanFor] = useState<string | null>(null);
  const [banReasons, setBanReasons] = useState<Record<string, string>>({});
  /** GEOデータの期間指定削除フォームを開いているユーザーID。 */
  // GEO集計テーブル(GeoDecision)の再構築。全履歴を舐める重い処理なので、進捗をポーリングで見る。
  const [geoBackfill, setGeoBackfill] = useState<GeoBackfillStatus | null>(null);
  const [geoBackfillBusy, setGeoBackfillBusy] = useState(false);
  // 研究用テーブル(DecisionFact)の作り直し。データベースタブの「データ研究」の過去分を埋める。
  const [researchBackfill, setResearchBackfill] = useState<ResearchBackfillStatus | null>(null);
  const [storage, setStorage] = useState<StorageReport | null>(null);
  // ポジション別の集まり具合。重い集計ではないが、開いたときだけ取りに行く。
  const [posStats, setPosStats] = useState<GeoPositionStats | null>(null);
  const [posStatsOpen, setPosStatsOpen] = useState(false);
  // ④⑨ 収集したトレンドと、ネガティブ検知の結果。
  const [trends, setTrends] = useState<TrendRow[] | null>(null);
  const [trendsOpen, setTrendsOpen] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(true);

  const [geoRangeFor, setGeoRangeFor] = useState<string | null>(null);
  const [geoFrom, setGeoFrom] = useState("");
  const [geoTo, setGeoTo] = useState("");

  useEffect(() => {
    if (authLoading) return;
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem("adminPasscode");
    } catch {
      stored = null;
    }
    if (!stored) {
      setGateNeeded(true);
      return;
    }
    const code = stored;
    void checkAdminSession(code, accessToken).then((r) => {
      if (r.status === "ok") setPasscode(code);
      else if (r.status === "notAdmin") setNotAdmin({ userId: r.userId });
      else setGateNeeded(true);
    });
  }, [authLoading, accessToken]);

  const search = useCallback(
    async (q: string, code: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${SERVER_URL}/api/admin/users?q=${encodeURIComponent(q)}&limit=${limit}`, {
          headers: adminHeaders(code, tokenRef.current),
        });
        if (res.status === 401) {
          try {
            sessionStorage.removeItem("adminPasscode");
          } catch {}
          setPasscode(null);
          setGateNeeded(true);
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { users: AdminUser[]; total?: number };
        setUsers(data.users);
        setTotal(data.total ?? data.users.length);
      } catch {
        setError("サーバーに接続できませんでした。時間をおいて再度お試しください。");
      } finally {
        setLoading(false);
      }
    },
    [limit],
  );

  /** 再構築の状況を取得する(実行中は定期的に呼び直す)。 */
  const loadGeoBackfill = useCallback(
    async (code: string) => {
      try {
        const res = await fetch(`${SERVER_URL}/api/admin/geo-backfill`, { headers: adminHeaders(code, tokenRef.current) });
        if (!res.ok) return;
        setGeoBackfill((await res.json()) as GeoBackfillStatus);
      } catch {
        /* 一時的な通信断。次のポーリングで取り直す。 */
      }
    },
    [],
  );

  /** ポジション別の集まり具合を取得する。 */
  const loadPosStats = useCallback(async (code: string) => {
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/geo-position-stats`, {
        headers: adminHeaders(code, tokenRef.current),
      });
      if (!res.ok) return;
      setPosStats((await res.json()) as GeoPositionStats);
    } catch {
      /* 一時的な通信断。開き直せば取り直す。 */
    }
  }, []);

  /** 収集したトレンドを取得する。既定はネガティブ検知に当たったものだけ。 */
  const loadTrends = useCallback(async (code: string, flaggedOnly: boolean) => {
    try {
      const qs = flaggedOnly ? "?severity=warning&limit=50" : "?severity=info&limit=50";
      const res = await fetch(`${SERVER_URL}/api/admin/marketing/trends${qs}`, {
        headers: adminHeaders(code, tokenRef.current),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { items: TrendRow[] };
      setTrends(data.items);
    } catch {
      /* 一時的な通信断。開き直せば取り直す。 */
    }
  }, []);

  useEffect(() => {
    if (!passcode) return;
    const timer = setTimeout(() => void search(query, passcode), 300);
    return () => clearTimeout(timer);
  }, [query, passcode, search]);

  useEffect(() => {
    if (!passcode || !trendsOpen) return;
    void loadTrends(passcode, onlyFlagged);
  }, [passcode, trendsOpen, onlyFlagged, loadTrends]);

  // ポジション別の内訳は、パネルを開いたときにだけ取りに行く。
  useEffect(() => {
    if (!passcode || !posStatsOpen || posStats) return;
    void loadPosStats(passcode);
  }, [passcode, posStatsOpen, posStats, loadPosStats]);

  // GEO集計テーブルの状況。実行中だけ3秒ごとに追いかけ、終わったらポーリングを止める。
  useEffect(() => {
    if (!passcode) return;
    void loadGeoBackfill(passcode);
    if (!geoBackfill?.running) return;
    const timer = setInterval(() => void loadGeoBackfill(passcode), 3000);
    return () => clearInterval(timer);
  }, [passcode, geoBackfill?.running, loadGeoBackfill]);

  async function grant(userId: string, unit: "day" | "week" | "month", amount: number) {
    if (!passcode) return;
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/grant`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId, unit, amount, plan: grantPlans[userId] ?? "silver" }),
      });
      if (res.status === 409) {
        setError("この人は Stripe で支払い中です。付与する前に、契約を解約してもらってください。");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { currentPeriodEnd: string };
      setNotice(`${planName(grantPlans[userId])}を付与しました(〜${fmtDate(data.currentPeriodEnd)})`);
      setCardMsg({ userId, text: `${planName(grantPlans[userId])}を付与しました(〜${fmtDate(data.currentPeriodEnd)})`, ok: true });
      setCustomFor(null);
      await search(query, passcode);
    } catch {
      setError("付与に失敗しました。");
      setCardMsg({ userId, text: "付与に失敗しました。", ok: false });
    } finally {
      setBusyUserId(null);
    }
  }

  /** GEOプレイラインの除外(論理削除)。from/to未指定なら全期間。 */
  async function startGeoBackfill(onlyMissing = true) {
    if (!passcode || geoBackfillBusy) return;
    setGeoBackfillBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/geo-backfill`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ onlyMissing }),
      });
      const data = (await res.json()) as GeoBackfillStatus & { alreadyRunning?: boolean };
      setGeoBackfill(data);
      setNotice(data.alreadyRunning ? "再構築は既に実行中です。" : "GEO集計テーブルの再構築を開始しました。");
    } catch {
      setError("再構築の開始に失敗しました。");
    } finally {
      setGeoBackfillBusy(false);
    }
  }

  /** 研究用テーブルの作り直しを開始する(POST)/ 状況を取り直す(GET)。 */
  async function researchBackfillRequest(method: "GET" | "POST") {
    if (!passcode) return;
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/research-backfill`, {
        method,
        headers: adminHeaders(passcode, tokenRef.current),
      });
      const data = (await res.json()) as ResearchBackfillStatus & { alreadyRunning?: boolean };
      setResearchBackfill(data);
      if (method === "POST") {
        setNotice(data.alreadyRunning ? "作り直しは既に実行中です。" : "研究用データの作り直しを開始しました。");
      }
    } catch {
      setError("研究用データの作り直しの状況を取得できませんでした。");
    }
  }

  /** DB容量を取得する。 */
  async function loadStorage() {
    if (!passcode) return;
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/storage`, { headers: adminHeaders(passcode, tokenRef.current) });
      if (!res.ok) throw new Error(String(res.status));
      setStorage((await res.json()) as StorageReport);
    } catch {
      setError("DB容量を取得できませんでした。");
    }
  }

  async function geoDelete(userId: string, from?: string, to?: string) {
    if (!passcode) return;
    const rangeText = from || to ? `期間 ${from || "最初"} 〜 ${to || "現在"} の` : "全期間の";
    if (!window.confirm(`このプレイヤーの${rangeText}プレイラインをGEOデータベースから削除(除外)します。よろしいですか？`)) return;
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/geo-delete`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({
          userId,
          ...(from ? { from: new Date(from).toISOString() } : {}),
          ...(to ? { to: new Date(`${to}T23:59:59`).toISOString() } : {}),
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { count: number };
      setNotice(`${data.count}ハンド分のプレイラインをGEO集計から削除(除外)しました`);
      setGeoRangeFor(null);
      await search(query, passcode);
    } catch {
      setError("GEOデータの削除に失敗しました。");
    } finally {
      setBusyUserId(null);
    }
  }

  /** GEOプレイラインの除外を全解除(復元)。 */
  async function geoRestore(userId: string) {
    if (!passcode) return;
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/geo-restore`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { count: number };
      setNotice(`${data.count}ハンド分の除外を解除(復元)しました`);
      await search(query, passcode);
    } catch {
      setError("復元に失敗しました。");
    } finally {
      setBusyUserId(null);
    }
  }

  async function setGeoOverride(userId: string, override: GeoOverride | null) {
    if (!passcode) return;
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/geo-override`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId, override }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setNotice(override ? "GEO の利用条件を個別に設定しました" : "GEO の利用条件をインマネの回数どおりに戻しました");
      await search(query, passcode);
    } catch {
      setError("GEO の利用条件の設定に失敗しました。");
    } finally {
      setBusyUserId(null);
    }
  }

  async function revoke(userId: string) {
    if (!passcode) return;
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/revoke`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setNotice("付与したプランを取り消しました");
      setCardMsg({ userId, text: "付与したプランを取り消しました。", ok: true });
      await search(query, passcode);
    } catch {
      setError("取り消しに失敗しました。");
      setCardMsg({ userId, text: "取り消しに失敗しました。", ok: false });
    } finally {
      setBusyUserId(null);
    }
  }

  /** プランの剥奪: Stripe の契約をその場で解約する(取り消せない)。 */
  /** 利用停止(BAN)/ 解除。BAN は2回押しで確定する。 */
  async function setBan(userId: string, banned: boolean) {
    if (!passcode) return;
    if (banned && confirmBanFor !== userId) {
      setConfirmBanFor(userId);
      setCardMsg({ userId, text: "もう一度押すと、このプレイヤーを利用停止(BAN)します。卓に参加できなくなります。", ok: false });
      return;
    }
    setConfirmBanFor(null);
    setBusyUserId(userId);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/ban`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId, banned, reason: banReasons[userId] ?? null }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setCardMsg({ userId, text: banned ? "利用停止(BAN)しました。" : "利用停止を解除しました。", ok: true });
      await search(query, passcode);
    } catch (e) {
      setCardMsg({ userId, text: `失敗しました(${e instanceof Error ? e.message : "不明"})。`, ok: false });
    } finally {
      setBusyUserId(null);
    }
  }

  async function cancelStripe(userId: string) {
    if (!passcode) return;
    if (confirmCancelFor !== userId) {
      setConfirmCancelFor(userId);
      setCardMsg({ userId, text: "もう一度押すと、Stripe の契約を今すぐ解約します(日割り返金なし)。", ok: false });
      return;
    }
    setConfirmCancelFor(null);
    setBusyUserId(userId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/cancel-stripe`, {
        method: "POST",
        headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
        body: JSON.stringify({ userId }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(`${res.status} ${body.error ?? ""}`.trim());
      }
      setCardMsg({ userId, text: "Stripe の契約を解約しました。", ok: true });
      await search(query, passcode);
    } catch (e) {
      setCardMsg({ userId, text: `解約に失敗しました(${e instanceof Error ? e.message : "不明"})。`, ok: false });
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="min-h-screen">
      {/* PC(lg)では幅を広げ、プレイヤーカードを2カラムに並べる(モバイルは従来の1カラム)。 */}
      <div className="mx-auto max-w-md px-4 pb-24 lg:max-w-5xl lg:px-8">
        <header className="flex items-center justify-between pt-[calc(env(safe-area-inset-top)+16px)] pb-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.08em] text-accent">Admin</p>
            <h1 className="text-[28px] font-black leading-tight tracking-[-0.02em] text-fg">{ADMIN_TABS.find((t) => t.key === tab)?.label}</h1>
          </div>
          <Link href="/" className="text-[12px] font-bold text-n-9 underline underline-offset-2">
            アプリへ戻る
          </Link>
        </header>

        {/* タブ(オーナー指示 2026-10-15: 種類ごとに分けて使いやすく)。上に貼り付くガラスのバーで、選んだ塗りは滑って移る。 */}
        {passcode && (
          <nav className="glass-header sticky top-0 z-20 -mx-4 mb-5 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+8px)] lg:-mx-8 lg:px-8">
            <div className="flex rounded-[12px] bg-surface-2/80 p-1">
              {ADMIN_TABS.map((t) => {
                const active = t.key === tab;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => selectTab(t.key)}
                    aria-pressed={active}
                    className={`pressable relative flex flex-1 flex-col items-center gap-0.5 rounded-[9px] py-1.5 text-[11px] font-bold ${
                      active ? "text-fg" : "text-fg-3"
                    }`}
                  >
                    {active && <motion.span layoutId="admin-tab" transition={SPRING_SNAPPY} className="absolute inset-0 rounded-[9px] bg-n-4 shadow-e1" />}
                    <Icon name={t.icon} className="relative h-4 w-4" />
                    <span className="relative">{t.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {notAdmin && !passcode && (
          <div className="mb-4 rounded-xl border border-line p-4 text-[12px] leading-relaxed text-fg-2">
            <p className="text-[13px] font-black text-fg">このアカウントは管理者として登録されていません</p>
            <p className="mt-1">
              管理者の操作は、管理者として登録したアカウントでログインしているときだけ使えます。別のアカウントでログインし直すか、
              次の ID を管理者に登録してください。
            </p>
            <p className="mt-2 break-all font-mono text-[11px] text-fg">{notAdmin.userId ?? "(ログインしていません)"}</p>
          </div>
        )}

        {passcode && (
          <>
            {/* ホームのご意見フォームから届いたもの(要望・不具合・その他)。 */}
            {/* 概要: いま遊んでいる人・ご意見・(下の方に)SNS のトレンド。 */}
            {tab === "overview" && (
              <>
                <ActiveUsersPanel passcode={passcode} accessToken={accessToken ?? null} />
                <FeedbackInbox passcode={passcode} accessToken={accessToken ?? null} />
              </>
            )}
            {/* クーポン: 管理者が発行するクーポンと、インフルエンサーのコード。 */}
            {tab === "coupons" && (
              <div className="space-y-8">
                <PromoCouponPanel passcode={passcode} accessToken={accessToken ?? null} />
                <PartnerPanel passcode={passcode} accessToken={accessToken ?? null} />
              </div>
            )}

            {tab === "database" && (
            <>
            {/* GEO集計テーブル(GeoDecision)の再構築。既存ハンドを展開し終えるまでGEOは旧経路のまま。 */}
            <div className="mb-4 rounded-[20px] bg-surface p-4 shadow-e1">
              <div className="flex items-start gap-2.5">
                <Icon name="db" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black text-fg">GEO集計テーブルの再構築</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-n-9">
                    過去のハンドをGEOの高速集計用に展開します。未展開が0件になるまでGEOは従来の集計経路で動きます。
                  </p>
                  {geoBackfill && (
                    <p className="mt-1.5 text-[11px] font-bold tabular-nums text-n-10">
                      対象 {geoBackfill.totalHands.toLocaleString()} ハンド / 未展開{" "}
                      <span className={geoBackfill.missingHands === 0 ? "text-mint-400" : "text-crimson-300"}>
                        {geoBackfill.missingHands.toLocaleString()}
                      </span>{" "}
                      ハンド
                      {geoBackfill.running && geoBackfill.progress && (
                        <>
                          {" — 実行中 "}
                          {geoBackfill.progress.processed.toLocaleString()}/
                          {geoBackfill.progress.total.toLocaleString()}
                        </>
                      )}
                    </p>
                  )}
                  {geoBackfill?.error && (
                    <p className="mt-1 text-[11px] font-bold text-crimson-300">前回の実行が失敗しました: {geoBackfill.error}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void startGeoBackfill()}
                  disabled={geoBackfillBusy || geoBackfill?.running}
                  className="shrink-0 rounded-lg bg-n-4 px-3 py-2 text-[12px] font-black text-white pressable disabled:opacity-40"
                >
                  {geoBackfill?.running ? "実行中…" : "再構築"}
                </button>
                {/* 集計の対象を変えたとき(自動の席を含める等)は、展開済みのハンドも作り直す必要がある。 */}
                <button
                  type="button"
                  onClick={() => void startGeoBackfill(false)}
                  disabled={geoBackfillBusy || geoBackfill?.running}
                  className="shrink-0 rounded-lg border border-line px-3 py-2 text-[12px] font-black text-fg-2 pressable disabled:opacity-40"
                >
                  全件
                </button>
              </div>
            </div>

            {/* 研究用テーブル(DecisionFact)の作り直し。過去のハンドは思考時間・ICMが無いので、その列は空になる。 */}
            <div className="mb-4 rounded-[20px] bg-surface p-4 shadow-e1">
              <div className="flex items-start gap-2.5">
                <Icon name="bar-chart" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black text-fg">研究用データの作り直し</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-n-9">
                    過去のハンドを、データベースタブの「データ研究」用に1アクション1行へ展開します。過去分は思考時間と
                    優勝率・インマネ率が記録されていないため、その項目は「不明」になります。
                  </p>
                  {researchBackfill?.progress && (
                    <p className="mt-1.5 text-[11px] font-bold tabular-nums text-n-10">
                      {researchBackfill.running ? "実行中 " : "完了 "}
                      {researchBackfill.progress.processed.toLocaleString()}/{researchBackfill.progress.total.toLocaleString()} ハンド ・{" "}
                      {researchBackfill.progress.rows.toLocaleString()} 行
                    </p>
                  )}
                  {researchBackfill?.error && (
                    <p className="mt-1 text-[11px] font-bold text-crimson-300">前回の実行が失敗しました: {researchBackfill.error}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() => void researchBackfillRequest("POST")}
                    disabled={researchBackfill?.running}
                    className="rounded-lg bg-n-4 px-3 py-2 text-[12px] font-black text-white pressable disabled:opacity-40"
                  >
                    {researchBackfill?.running ? "実行中…" : "作り直す"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void researchBackfillRequest("GET")}
                    className="rounded-lg px-3 py-1.5 text-[11px] font-bold text-n-9 pressable"
                  >
                    状況を更新
                  </button>
                </div>
              </div>
            </div>

            {/* DB容量。どのテーブルがどれだけ増えているかを見て、容量プランの上限に近づく前に手を打つ。 */}
            <div className="mb-4 rounded-[20px] bg-surface p-4 shadow-e1">
              <div className="flex items-start gap-2.5">
                <Icon name="layers" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black text-fg">DB容量</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-n-9">
                    テーブルごとの大きさ(索引込み)と推定行数。1ハンドあたりは、ハンドを記録するたびに増えるテーブルの合計 ÷ ハンド数です。
                  </p>
                  {storage && (
                    <div className="mt-2">
                      <p className="text-[12px] font-black tabular-nums text-fg">
                        合計 {formatBytes(storage.databaseBytes)} ・ {storage.hands.toLocaleString()} ハンド
                        {storage.bytesPerHand !== null && ` ・ 1ハンドあたり ${formatBytes(storage.bytesPerHand)}`}
                      </p>
                      <table className="mt-1.5 w-full text-[11px] tabular-nums">
                        <tbody>
                          {storage.tables.slice(0, 12).map((t) => (
                            <tr key={t.table} className="border-t border-line">
                              <td className="py-1 font-bold text-n-10">{t.table}</td>
                              <td className="py-1 text-right text-fg">{formatBytes(t.bytes)}</td>
                              <td className="py-1 text-right text-n-9">{t.rows >= 0 ? `${t.rows.toLocaleString()} 行` : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void loadStorage()}
                  className="shrink-0 rounded-lg bg-n-4 px-3 py-2 text-[12px] font-black text-white pressable"
                >
                  {storage ? "更新" : "表示"}
                </button>
              </div>
            </div>

            {/* ポジション別の集まり具合。「UTGばかり集まる」の原因切り分け用。 */}
            <div className="mb-4 rounded-[20px] bg-surface p-4 shadow-e1">
              <div className="flex items-start gap-2.5">
                <Icon name="bar-chart" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black text-fg">ポジション別の集まり具合</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-n-9">
                    プリフロップで行動したハンドの数。上の表は GEO データベースが実際に使う単位で、後ろに残る人数が
                    同じポジションを1つにまとめています(6人卓の CO・5人卓の CO・4人卓の UTG はどれも後ろが BTN・SB・BB
                    なので「CO」)。下は卓の人数ごとの元の数です。特定のポジションだけ極端に少なければ、
                    席の割り当てかボタン回転を疑います。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPosStatsOpen((v) => !v);
                    if (posStatsOpen && passcode) setPosStats(null);
                  }}
                  className="shrink-0 rounded-lg bg-n-4 px-3 py-2 text-[12px] font-black text-white pressable"
                >
                  {posStatsOpen ? "閉じる" : "内訳を見る"}
                </button>
              </div>

              {posStatsOpen && !posStats && (
                <div className="mt-2.5 flex justify-center">
                  <Loader size="sm" />
                </div>
              )}

              {posStatsOpen && posStats && (
                <div className="mt-3 space-y-3">
                  {posStats.merged && posStats.merged.length > 0 && (
                    <div>
                      <p className="mb-1 text-[11px] font-black text-accent">統合後(GEO データベースで使う単位)</p>
                      <div>
                        {posStats.merged.map((m) => (
                          <div key={m.position} className="flex items-baseline gap-2 border-b border-n-3 py-1.5 tabular-nums">
                            <span className="w-16 shrink-0 text-[12px] font-black text-fg">{m.position}</span>
                            <span className="w-16 shrink-0 text-right text-[13px] font-black text-fg">{m.hands.toLocaleString()}</span>
                            <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-n-9">
                              {m.byPlayerCount
                                .map((b) => `${b.playerCount}人卓${b.rawPosition !== m.position ? `の${b.rawPosition}` : ""} ${b.hands.toLocaleString()}`)
                                .join(" / ")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="text-[11px] font-black text-n-10">卓の人数ごとの元の数</p>
                  {[6, 5, 4, 3, 2].map((pc) => {
                    const order = POSITIONS_BY_PLAYER_COUNT[pc] ?? [];
                    const rows = posStats.preflop.filter((r) => r.playerCount === pc);
                    if (rows.length === 0) return null;
                    // 表に載らないポジション名(想定外の値)も落とさず末尾に出す。
                    const extra = rows.map((r) => r.position).filter((p) => !order.includes(p));
                    const columns = [...order, ...new Set(extra)];
                    const max = Math.max(...rows.map((r) => r.hands), 1);
                    return (
                      <div key={pc}>
                        <p className="mb-1 text-[11px] font-black text-n-10">{pc}人卓</p>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[380px] border-collapse text-[11px] tabular-nums">
                            <thead>
                              <tr className="text-fg-2">
                                {columns.map((p) => (
                                  <th key={p} className="border-b border-line px-1.5 py-1 text-left font-bold">
                                    {p}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                {columns.map((p) => {
                                  const row = rows.find((r) => r.position === p);
                                  const hands = row?.hands ?? 0;
                                  // 最大の1/4を下回るポジションは、偏りの候補として色を変える。
                                  const weak = hands < max / 4;
                                  return (
                                    <td
                                      key={p}
                                      className={`border-b border-n-3 px-1.5 py-1 font-bold ${
                                        weak ? "text-crimson-300" : "text-fg"
                                      }`}
                                    >
                                      {hands.toLocaleString()}
                                    </td>
                                  );
                                })}
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}

                  <div className="rounded-lg bg-n-2 p-2.5 text-[11px] leading-relaxed text-n-9">
                    <p className="font-bold text-fg">母数の内訳</p>
                    <p className="mt-0.5">
                      席 {posStats.seats.total.toLocaleString()}（うち自動 {posStats.seats.bot.toLocaleString()} /
                      実プレイヤー {posStats.seats.human.toLocaleString()}）
                    </p>
                    <p>
                      集計から外れた実プレイヤー席: 離席 {posStats.seats.humanAway.toLocaleString()} / 除外{" "}
                      {posStats.seats.humanExcluded.toLocaleString()}
                    </p>
                    <p>
                      ハンド {posStats.totalHands.toLocaleString()}（うち意思決定が1件も無い{" "}
                      {posStats.handsWithoutDecisions.toLocaleString()}）
                    </p>
                    <p className="mt-0.5">
                      ストリート別:{" "}
                      {posStats.byStreet.map((s) => `${s.street} ${s.rows.toLocaleString()}`).join(" / ")}
                    </p>
                  </div>
                </div>
              )}
            </div>

            </>
            )}
            {tab === "overview" && (
            <>
            {/* ④⑨ SNSのトレンド収集とネガティブ検知。日次のGitHub Actionsが集めたものを見る。 */}
            <div className="mb-4 rounded-[20px] bg-surface p-4 shadow-e1">
              <div className="flex items-start gap-2.5">
                <Icon name="bell" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black text-fg">SNS・話題の監視</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-n-9">
                    ポーカー関連のニュース・トレンドを毎日集め、ネガティブな言及を検知します。
                    重大なものは赤で出ます。確認したら「確認済み」で一覧から外せます。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTrendsOpen((v) => !v)}
                  className="shrink-0 rounded-lg bg-n-4 px-3 py-2 text-[12px] font-black text-white pressable"
                >
                  {trendsOpen ? "閉じる" : "開く"}
                </button>
              </div>

              {trendsOpen && (
                <div className="mt-3">
                  <div className="mb-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOnlyFlagged(true)}
                      className={`pressable rounded-full px-3 py-1 text-[11px] font-bold ${onlyFlagged ? "bg-n-4 text-white" : "bg-n-2 text-n-9"}`}
                    >
                      要対応のみ
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnlyFlagged(false)}
                      className={`pressable rounded-full px-3 py-1 text-[11px] font-bold ${!onlyFlagged ? "bg-n-4 text-white" : "bg-n-2 text-n-9"}`}
                    >
                      軽微も含む
                    </button>
                  </div>

                  {trends === null && (
                    <div className="flex justify-center">
                      <Loader size="sm" />
                    </div>
                  )}
                  {trends !== null && trends.length === 0 && (
                    <p className="text-[11px] text-n-9">
                      該当なし。まだ一度も収集していない場合は、日次の収集(毎朝9時)を待つか
                      Actions から Marketing を手動実行してください。
                    </p>
                  )}

                  <ul className="space-y-2">
                    {(trends ?? []).map((t) => (
                      <li key={t.id} className="rounded-lg border border-line p-2.5">
                        <div className="flex items-start gap-2">
                          {t.severity && (
                            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black ${SEVERITY_STYLE[t.severity].className}`}>
                              {SEVERITY_STYLE[t.severity].label}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <a
                              href={t.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block text-[12px] font-bold leading-snug text-fg underline decoration-dotted underline-offset-2"
                            >
                              {t.title}
                            </a>
                            <p className="mt-0.5 text-[10px] text-fg-2">
                              {t.sourceLabel} · {fmtDate(t.createdAt)}
                              {t.severityTerms.length > 0 && ` · 検知語: ${t.severityTerms.join(", ")}`}
                            </p>
                          </div>
                          {t.reviewedAt === null && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!passcode) return;
                                void fetch(`${SERVER_URL}/api/admin/marketing/trend-reviewed`, {
                                  method: "POST",
                                  headers: { "content-type": "application/json", ...adminHeaders(passcode, tokenRef.current) },
                                  body: JSON.stringify({ id: t.id }),
                                })
                                  .then(() => loadTrends(passcode, onlyFlagged))
                                  .catch(() => setError("確認済みにできませんでした。"));
                              }}
                              className="pressable shrink-0 rounded border border-line px-2 py-1 text-[10px] font-bold text-n-9"
                            >
                              確認済み
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            </>
            )}
            {tab === "players" && (
            <>
            {/* 検索 */}
            <div className="relative">
              <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="プレイヤー名・ID・メール・招待コードで検索"
                className="w-full rounded-xl border border-line py-3 pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-3 focus:border-line-strong focus:outline-none"
              />
            </div>

            {notice && (
              <div className="mt-3 rounded-xl bg-mint-500/10 px-3.5 py-2.5 text-[12px] font-bold text-mint-400 ring-1 ring-mint-500/30">
                {notice}
              </div>
            )}
            {error && (
              <div className="mt-3 rounded-xl bg-crimson-500/10 px-3.5 py-2.5 ring-1 ring-crimson-500/30">
                <p className="text-[12px] font-bold text-crimson-300">{error}</p>
                <ReportErrorButton scope="admin" message={error} className="mt-2" />
              </div>
            )}

            {/* プランで絞り込む(読み込んだ一覧に掛ける) */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {PLAN_FILTERS.map((f) => {
                const n = users.filter((u) => matchesPlan(u, f.value)).length;
                const on = planFilter === f.value;
                return (
                  <button
                    key={f.value}
                    onClick={() => setPlanFilter(f.value)}
                    aria-pressed={on}
                    className={`pressable rounded-full px-3 py-1.5 text-[11px] font-black tabular-nums ${
                      on ? "bg-n-4 text-white" : "border border-line text-fg-2"
                    }`}
                  >
                    {f.label} {n}
                  </button>
                );
              })}
              <span className="ml-auto text-[11px] text-fg-3 tabular-nums">
                {users.length} / {total}人を表示
              </span>
            </div>

            {/* 結果リスト */}
            <div className="mt-4 space-y-3 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">
              {loading && users.length === 0 ? (
                <div className="flex items-center justify-center rounded-2xl border border-line bg-canvas p-8">
                  <Loader size="sm" />
                </div>
              ) : users.length === 0 ? (
                <p className="rounded-2xl border border-line bg-canvas p-8 text-center text-sm text-fg-2">
                  該当するプレイヤーがいません。
                </p>
              ) : (
                users.filter((u) => matchesPlan(u, planFilter)).map((u) => {
                  const label = subLabel(u.subscription);
                  const busy = busyUserId === u.id;
                  return (
                    <div key={u.id} className="rounded-2xl glass-panel p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[15px] font-black tracking-tight text-fg">
                            {u.displayName}
                            {u.bannedAt && (
                              <span className="ml-2 rounded-full bg-crimson-500/15 px-2 py-0.5 align-middle text-[10px] font-black text-crimson-300">
                                BAN中
                              </span>
                            )}
                          </p>
                          {u.bannedAt && (
                            <p className="mt-0.5 text-[10px] text-crimson-300">
                              {fmtDate(u.bannedAt)} に利用停止{u.bannedReason ? `(${u.bannedReason})` : ""}
                            </p>
                          )}
                          <p className="truncate text-[11px] text-fg-2">{u.email ?? "メール未登録"}</p>
                          <p className="mt-0.5 truncate text-[9px] text-fg-3">ID: {u.id}</p>
                          {u.referralCode ? (
                            <button
                              type="button"
                              onClick={() =>
                                void navigator.clipboard?.writeText(u.referralCode!).then(() => {
                                  setCopiedCode(u.referralCode!);
                                  setTimeout(() => setCopiedCode((c) => (c === u.referralCode ? null : c)), 1500);
                                })
                              }
                              aria-label={`招待コード ${u.referralCode} をコピー`}
                              className="pressable mt-1 inline-flex items-center gap-1.5 rounded-lg bg-surface-2 px-2 py-1"
                            >
                              <span className="text-[9.5px] font-bold text-fg-2">招待コード</span>
                              <span className="font-mono text-[12px] font-black tracking-[0.12em] text-fg">{u.referralCode}</span>
                              <Icon
                                name={copiedCode === u.referralCode ? "check" : "copy"}
                                className={`h-3.5 w-3.5 ${copiedCode === u.referralCode ? "text-accent" : "text-fg-3"}`}
                              />
                            </button>
                          ) : (
                            <p className="mt-0.5 text-[9.5px] text-fg-3">招待コード: 未発行(本人がメニューの招待カードを開くと発行)</p>
                          )}
                          <p className="mt-0.5 text-[10px] text-fg-3">登録日 {fmtDate(u.createdAt)}</p>
                          <p className="mt-0.5 text-[10px] text-fg-3">最終ログイン {fmtDateTime(u.lastLoginAt)}</p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black ${
                            label.tone === "active"
                              ? "bg-n-4 text-accent"
                              : label.tone === "comp"
                              ? "bg-accent text-on-accent"
                              : "bg-n-2 text-fg-2"
                          }`}
                        >
                          {label.text}
                        </span>
                      </div>

                      {/* 付与アクション */}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <select
                          value={grantPlans[u.id] ?? "silver"}
                          onChange={(e) => setGrantPlans((prev) => ({ ...prev, [u.id]: e.target.value as PlanKey }))}
                          disabled={busy}
                          aria-label="付与するプラン"
                          className="rounded-full border border-line-strong bg-canvas px-3 py-1.5 text-[11px] font-black text-fg disabled:opacity-40"
                        >
                          <option value="silver">シルバー</option>
                          <option value="gold">ゴールド</option>
                          <option value="platinum">プラチナ</option>
                        </select>
                        <button
                          onClick={() => void grant(u.id, "week", 1)}
                          disabled={busy}
                          className="pressable rounded-full border border-line-strong px-3.5 py-1.5 text-[11px] font-black text-fg transition-colors active:bg-canvas disabled:opacity-40"
                        >
                          1週間 無料
                        </button>
                        <button
                          onClick={() => void grant(u.id, "month", 1)}
                          disabled={busy}
                          className="pressable rounded-full border border-line-strong px-3.5 py-1.5 text-[11px] font-black text-fg transition-colors active:bg-canvas disabled:opacity-40"
                        >
                          1ヶ月 無料
                        </button>
                        <button
                          onClick={() => setCustomFor(customFor === u.id ? null : u.id)}
                          disabled={busy}
                          className={`pressable rounded-full px-3.5 py-1.5 text-[11px] font-black transition-colors disabled:opacity-40 ${
                            customFor === u.id ? "bg-n-4 text-white" : "border border-line text-n-9 active:bg-canvas"
                          }`}
                        >
                          期間を指定
                        </button>
                        {(u.subscription?.adminPlan || (u.subscription?.status === "comp" && u.subscription.active)) && (
                          <button
                            onClick={() => void revoke(u.id)}
                            disabled={busy}
                            className="pressable rounded-full border border-crimson-500/40 px-3.5 py-1.5 text-[11px] font-black text-crimson-300 transition-colors active:bg-crimson-500/5 disabled:opacity-40"
                          >
                            付与を取り消す
                          </button>
                        )}
                        {u.subscription?.stripeActive && (
                          <button
                            onClick={() => void cancelStripe(u.id)}
                            disabled={busy}
                            className="pressable rounded-full border border-crimson-500/40 px-3.5 py-1.5 text-[11px] font-black text-crimson-300 transition-colors active:bg-crimson-500/5 disabled:opacity-40"
                          >
                            {confirmCancelFor === u.id ? "本当に解約する" : "Stripe契約を解約(剥奪)"}
                          </button>
                        )}
                        {busy && <Loader size="sm" />}
                      </div>
                      {/* 利用停止(BAN)。BAN は2回押しで確定。理由は管理用のメモ(本人には見せない)。 */}
                      <div className="mt-2 flex items-center gap-2">
                        {u.bannedAt ? (
                          <button
                            onClick={() => void setBan(u.id, false)}
                            disabled={busy}
                            className="pressable rounded-full border border-line-strong px-3.5 py-1.5 text-[11px] font-black text-fg-2 disabled:opacity-40"
                          >
                            BANを解除
                          </button>
                        ) : (
                          <>
                            <input
                              value={banReasons[u.id] ?? ""}
                              onChange={(e) => setBanReasons((prev) => ({ ...prev, [u.id]: e.target.value }))}
                              placeholder="BANの理由(任意・管理用)"
                              className="min-w-0 flex-1 rounded-full border border-line bg-canvas px-3 py-1.5 text-[11px] text-fg placeholder:text-fg-3 focus:border-line-strong focus:outline-none"
                            />
                            <button
                              onClick={() => void setBan(u.id, true)}
                              disabled={busy}
                              className="pressable shrink-0 rounded-full border border-crimson-500/40 px-3.5 py-1.5 text-[11px] font-black text-crimson-300 disabled:opacity-40"
                            >
                              {confirmBanFor === u.id ? "本当にBANする" : "BAN"}
                            </button>
                          </>
                        )}
                      </div>
                      {cardMsg?.userId === u.id && (
                        <p className={`mt-2 text-[12px] font-bold ${cardMsg.ok ? "text-accent" : "text-crimson-300"}`}>{cardMsg.text}</p>
                      )}

                      {/* 任意期間の入力(N週間/Nヶ月) */}
                      <AnimatePresence>
                        {customFor === u.id && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-3 flex items-center gap-2 rounded-xl bg-canvas p-2.5">
                              <input
                                value={customAmount}
                                onChange={(e) => setCustomAmount(e.target.value.replace(/[^0-9]/g, ""))}
                                inputMode="numeric"
                                className="w-16 rounded-lg border border-line px-2.5 py-2 text-center text-sm font-bold text-fg focus:border-line-strong focus:outline-none"
                              />
                              <div className="flex overflow-hidden rounded-lg border border-line text-[11px] font-black">
                                {(["day", "week", "month"] as const).map((unitKey) => (
                                  <button
                                    key={unitKey}
                                    onClick={() => setCustomUnit(unitKey)}
                                    className={`pressable px-3 py-2 ${customUnit === unitKey ? "bg-n-4 text-white" : "bg-surface text-fg-2"}`}
                                  >
                                    {unitKey === "day" ? "日" : unitKey === "week" ? "週間" : "ヶ月"}
                                  </button>
                                ))}
                              </div>
                              <button
                                onClick={() => {
                                  const n = Number(customAmount);
                                  if (n > 0) void grant(u.id, customUnit, n);
                                }}
                                disabled={busy || !customAmount || Number(customAmount) <= 0}
                                className="ml-auto rounded-full bg-accent px-4 py-2 text-[11px] font-black text-on-accent pressable disabled:opacity-40"
                              >
                                無料付与
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* GEO データベースの利用条件(インマネ10回でプリフロップ / 20回で全部)。足りなくても個別に緩められる。 */}
                      <div className="mt-3 border-t border-n-3 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-fg-3">GEOの利用</p>
                          <p className="text-[11px] font-bold text-n-9 tabular-nums">
                            インマネ {u.geoAccess.itmCount}回 ・{" "}
                            <span className={u.geoAccess.level === "none" ? "text-fg-2" : "text-accent"}>
                              {GEO_LEVEL_LABEL[u.geoAccess.level]}
                            </span>
                          </p>
                        </div>
                        <div className="mt-2 flex overflow-hidden rounded-full border border-line text-[11px] font-black">
                          {GEO_OVERRIDE_OPTIONS.map((opt) => {
                            const selected = u.geoAccess.override === opt.value;
                            return (
                              <button
                                key={opt.label}
                                onClick={() => {
                                  if (!selected) void setGeoOverride(u.id, opt.value);
                                }}
                                disabled={busy}
                                aria-pressed={selected}
                                className={`pressable flex-1 px-2 py-1.5 transition-colors disabled:opacity-40 ${
                                  selected ? "bg-accent/15 text-accent" : "text-fg-2"
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* GEOプレイラインデータの管理(論理削除/復元) */}
                      <div className="mt-3 border-t border-n-3 pt-3">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-fg-3">GEOデータ</p>
                          <p className="text-[11px] font-bold text-n-9 tabular-nums">
                            {u.geo.totalHands}ハンド
                            {u.geo.excludedHands > 0 && (
                              <span className="ml-1 text-crimson-300">(除外 {u.geo.excludedHands})</span>
                            )}
                          </p>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => void geoDelete(u.id)}
                            disabled={busy || u.geo.totalHands === u.geo.excludedHands}
                            className="pressable rounded-full border border-crimson-500/40 px-3.5 py-1.5 text-[11px] font-black text-crimson-300 transition-colors active:bg-crimson-500/5 disabled:opacity-40"
                          >
                            全部削除
                          </button>
                          <button
                            onClick={() => setGeoRangeFor(geoRangeFor === u.id ? null : u.id)}
                            disabled={busy}
                            className={`pressable rounded-full px-3.5 py-1.5 text-[11px] font-black transition-colors disabled:opacity-40 ${
                              geoRangeFor === u.id ? "bg-n-4 text-white" : "border border-line text-n-9 active:bg-canvas"
                            }`}
                          >
                            期間を指定して削除
                          </button>
                          {u.geo.excludedHands > 0 && (
                            <button
                              onClick={() => void geoRestore(u.id)}
                              disabled={busy}
                              className="pressable rounded-full border border-line-strong px-3.5 py-1.5 text-[11px] font-black text-fg transition-colors active:bg-canvas disabled:opacity-40"
                            >
                              除外を全解除
                            </button>
                          )}
                        </div>

                        <AnimatePresence>
                          {geoRangeFor === u.id && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-3 space-y-2 rounded-xl bg-canvas p-2.5">
                                <div className="flex items-center gap-2">
                                  <label className="w-8 text-[10px] font-bold text-fg-2">から</label>
                                  <input
                                    type="date"
                                    value={geoFrom}
                                    onChange={(e) => setGeoFrom(e.target.value)}
                                    className="flex-1 rounded-lg border border-line px-2.5 py-2 text-[12px] font-bold text-fg focus:border-line-strong focus:outline-none"
                                  />
                                </div>
                                <div className="flex items-center gap-2">
                                  <label className="w-8 text-[10px] font-bold text-fg-2">まで</label>
                                  <input
                                    type="date"
                                    value={geoTo}
                                    onChange={(e) => setGeoTo(e.target.value)}
                                    className="flex-1 rounded-lg border border-line px-2.5 py-2 text-[12px] font-bold text-fg focus:border-line-strong focus:outline-none"
                                  />
                                </div>
                                <p className="text-[10px] leading-relaxed text-fg-3">
                                  片方だけの指定も可能(「から」のみ=それ以降すべて、「まで」のみ=それ以前すべて)。
                                </p>
                                <button
                                  onClick={() => void geoDelete(u.id, geoFrom || undefined, geoTo || undefined)}
                                  disabled={busy || (!geoFrom && !geoTo)}
                                  className="w-full rounded-full bg-crimson-600 px-4 py-2 text-[11px] font-black text-white pressable disabled:opacity-40"
                                >
                                  この期間のプレイラインを削除
                                </button>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {users.length < total && (
              <button
                onClick={() => setLimit((n) => n + 200)}
                disabled={loading}
                className="pressable mt-3 w-full rounded-full border border-line py-2.5 text-[12px] font-bold text-fg-2 disabled:opacity-40"
              >
                さらに表示(残り {total - users.length}人)
              </button>
            )}
            </>
            )}
          </>
        )}
      </div>

      <AnimatePresence>
        {gateNeeded && (
          <PasscodeModal
            title="管理者パスコード"
            verify={async (code) => {
              const r = await checkAdminSession(code, tokenRef.current);
              if (r.status === "notAdmin") {
                setGateNeeded(false);
                setNotAdmin({ userId: r.userId });
                return false;
              }
              return r.status === "ok";
            }}
            onSuccess={(code) => {
              try {
                sessionStorage.setItem("adminPasscode", code);
              } catch {}
              setPasscode(code);
              setGateNeeded(false);
            }}
            onClose={() => {
              window.location.href = "/";
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
