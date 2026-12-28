"use client";

import { useKeptState } from "@/lib/keptState";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Lobby";
import { Loader } from "@/components/ui/Loader";
import { useAuth } from "@/lib/useAuth";
import { useGeoAccess } from "@/lib/useGeoAccess";
import { GeoLockScreen } from "@/components/geo/GeoLockScreen";
import {
  DIMENSION_LABELS,
  METRIC_META,
  RESEARCH_PRESETS,
  bucketLabel,
  fetchResearchCrosstab,
  fetchResearchSummary,
  formatMetric,
  type ResearchCrosstabResult,
  type ResearchDimension,
  type ResearchFilters,
  type ResearchMetric,
  type ResearchScope,
} from "@/lib/researchApi";

/**
 * データベースタブの「その他 → データ研究」。
 *
 * 記録した全アクション(思考時間・状況・その時点の優勝率/インマネ率・直前に大きいポットを取った/落とした …)
 * を、軸 × 指標で集計して見る。プリセットで代表的な問いを1タップで開け、自由集計で軸・指標・絞り込みを選べる。
 *
 * 結果を先に見せ、絞り込みの条件は下に設定アプリと同じ並びで置く。
 */
export default function ResearchPage() {
  const { authAvailable, loading, accessToken } = useAuth();
  const router = useRouter();
  // データ研究はポストフロップ以降と同じ段階(インマネ20回)で解放する。
  const geoAccess = useGeoAccess({ authAvailable, loading, accessToken, need: "research" });

  // 埋め込み表示ではセッションが無くトークンだけがあるので、トークンの有無で判定する。
  useEffect(() => {
    if (authAvailable && !loading && !accessToken) router.replace("/");
  }, [authAvailable, loading, accessToken, router]);

  const [scope, setScope] = useKeptState<ResearchScope>("research.scope", "all");
  const [presetId, setPresetId] = useKeptState<string | null>("research.presetId", RESEARCH_PRESETS[0]!.id);
  const [dimension, setDimension] = useKeptState<ResearchDimension>("research.dimension", RESEARCH_PRESETS[0]!.dimension);
  const [metric, setMetric] = useKeptState<ResearchMetric>("research.metric", RESEARCH_PRESETS[0]!.metric);
  const [filters, setFilters] = useKeptState<ResearchFilters>("research.filters", {});
  const [result, setResult] = useState<ResearchCrosstabResult | null>(null);
  const [summary, setSummary] = useState<{ decisions: number; hands: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = RESEARCH_PRESETS.find((p) => p.id === presetId) ?? null;

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    setBusy(true);
    setError(null);
    fetchResearchCrosstab(accessToken, { dimension, metric, scope, filters })
      .then((r) => !cancelled && setResult(r))
      .catch(() => !cancelled && setError("集計を取得できませんでした。時間をおいて開き直してください。"))
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [accessToken, dimension, metric, scope, filters]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    fetchResearchSummary(accessToken, scope)
      .then((s) => !cancelled && setSummary(s))
      .catch(() => !cancelled && setSummary(null));
    return () => {
      cancelled = true;
    };
  }, [accessToken, scope]);

  function choosePreset(id: string) {
    const p = RESEARCH_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setDimension(p.dimension);
    setMetric(p.metric);
    setFilters(p.filters ?? {});
  }

  if (loading || geoAccess.state.status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader size="lg" />
      </div>
    );
  }
  if (geoAccess.state.status === "locked") {
    return (
      <GeoLockScreen itmCount={geoAccess.state.itmCount} required={geoAccess.state.required} stage={geoAccess.state.stage} />
    );
  }

  return (
    <div className="min-h-screen pb-16">
      <header className="glass-header sticky top-0 z-20 flex items-center gap-2.5 px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+10px)]">
        <Link
          href="/geo"
          aria-label="データベースへ戻る"
          className="glass-btn pressable flex h-8 w-8 items-center justify-center rounded-full bg-surface-2 text-fg"
        >
          <Icon name="chevron-left" className="h-4 w-4" />
        </Link>
        <p className="text-[16px] font-bold tracking-tight text-fg">データ研究</p>
      </header>

      <main className="mx-auto max-w-3xl px-4">
        {/* 対象 */}
        <SegmentedTabs
          className="mt-4"
          ariaLabel="対象"
          items={[
            { key: "all", label: "全プレイヤー" },
            { key: "me", label: "自分" },
          ]}
          value={scope}
          onChange={setScope}
        />

        {/* プリセット(代表的な問い) */}
        <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {RESEARCH_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => choosePreset(p.id)}
              className={`glass-btn pressable shrink-0 rounded-xl border px-3 py-2 text-left ${
                presetId === p.id ? "border-transparent bg-fg text-ink" : "border-transparent bg-surface"
              }`}
            >
              <span className={`block text-[12px] font-black ${presetId === p.id ? "text-ink" : "text-fg"}`}>{p.title}</span>
            </button>
          ))}
        </div>

        {/* 結果。何を・何で分けて見るかは、見出しをそのまま押して変える。 */}
        <section className="glass-panel card-grid mt-4 rounded-[24px] p-5 shadow-e1" aria-live="polite">
          <Menu
            label="見る数字"
            className="text-[17px] font-bold tracking-[-0.02em] text-fg"
            value={metric}
            options={Object.entries(METRIC_META).map(([k, m]) => [k, m.label])}
            onChange={(v) => {
              setPresetId(null);
              setMetric(v as ResearchMetric);
            }}
          />
          {busy && !result ? (
            <div className="flex justify-center py-10">
              <Loader size="md" />
            </div>
          ) : error ? (
            <p className="py-8 text-center text-[13px] text-crimson-300">{error}</p>
          ) : result ? (
            <>
              <p className="mt-1 text-[44px] font-black leading-none tracking-[-0.05em] tabular-nums text-fg">{formatMetric(result.metric, result.overall.value)}</p>
              <p className="mt-2 text-[13px] tabular-nums text-fg-2">
                {result.scope === "all" ? "全プレイヤー" : "自分"}の{result.overall.n.toLocaleString()}
                {METRIC_META[result.metric].unit.replace("単位", "")}
              </p>
              {preset && <p className="mt-5 text-[15px] font-semibold leading-snug text-fg">{preset.question}？</p>}
              <div className="mt-5 border-t border-line pt-3">
                <Menu
                  label="分け方"
                  className="text-[14px] font-semibold text-fg-2"
                  value={dimension}
                  options={Object.entries(DIMENSION_LABELS)}
                  onChange={(v) => {
                    setPresetId(null);
                    setDimension(v as ResearchDimension);
                  }}
                />
                <ResearchBars result={result} />
              </div>
            </>
          ) : null}
        </section>

        <h2 className="mb-2.5 mt-7 px-1 text-[20px] font-bold leading-tight tracking-[-0.02em] text-fg">条件</h2>
        <section className="glass-panel overflow-hidden rounded-[20px] shadow-e1" style={{ ["--row-inset" as string]: "16px" }}>
          <FilterRow
            label="ストリート"
            value={filters.street ?? ""}
            options={[
              ["", "すべて"],
              ["preflop", "プリフロップ"],
              ["flop", "フロップ"],
              ["turn", "ターン"],
              ["river", "リバー"],
            ]}
            onChange={(v) => setFilters((f) => ({ ...f, street: v || undefined }))}
          />
          <FilterRow
            label="ベット"
            value={filters.facingBet === undefined ? "" : filters.facingBet ? "yes" : "no"}
            options={[
              ["", "すべて"],
              ["yes", "ベットに直面"],
              ["no", "直面していない"],
            ]}
            onChange={(v) => setFilters((f) => ({ ...f, facingBet: v === "" ? undefined : v === "yes" }))}
          />
          <FilterRow
            label="大会の種類"
            value={filters.gameType ?? ""}
            options={[
              ["", "すべて"],
              ["sng", "SNG"],
              ["mtt", "MTT"],
            ]}
            onChange={(v) => setFilters((f) => ({ ...f, gameType: v || undefined }))}
          />
          <FilterRow
            label="期間"
            value={String(filters.days ?? "")}
            options={[
              ["", "全期間"],
              ["30", "直近30日"],
              ["7", "直近7日"],
            ]}
            onChange={(v) => setFilters((f) => ({ ...f, days: v ? Number(v) : undefined }))}
          />
        </section>

        {/* いま見ている数字に関係する注意だけを出す。 */}
        <div className="mt-3 space-y-1.5 px-1 text-[12px] leading-relaxed text-fg-3">
          {summary && (
            <p>
              {summary.hands.toLocaleString()}ハンド、{summary.decisions.toLocaleString()}アクションの記録から集計。{result?.minSample ?? 30}件に満たない所は数字を出さない。
            </p>
          )}
          {NOTES.filter((n) => n.on.includes(dimension) || n.on.includes(metric)).map((n) => (
            <p key={n.text}>{n.text}</p>
          ))}
        </div>
      </main>
    </div>
  );
}

const NOTES: { on: (ResearchDimension | ResearchMetric)[]; text: string }[] = [
  { on: ["winProbBucket"], text: "優勝率は、その時点のチップの割合。" },
  { on: ["itmProbBucket"], text: "インマネ率は、ICM(Malmuth-Harville)で計算した値。" },
  { on: ["prevBigPot", "sinceBigPot"], text: "大きいポットは、ハンド開始時のスタックの半分以上か、20bb以上が動いたハンド。" },
  { on: ["thinkBucket", "winProbBucket", "itmProbBucket", "avgThinkSec", "medianThinkSec"], text: "記録を始める前のハンドは「記録なし」「不明」に入る。" },
];

type Options = [value: string, label: string][];

/** 端末の選ぶ画面をそのまま使う。見えない select を上に重ね、見た目は中身に任せる。 */
function NativeSelect({ label, value, options, onChange }: { label: string; value: string; options: Options; onChange: (v: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer appearance-none text-[16px] opacity-0">
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

/** 押すと選べる見出し。 */
function Menu({ className, ...p }: { label: string; value: string; options: Options; onChange: (v: string) => void; className: string }) {
  return (
    <span className={`pressable relative inline-flex min-h-[36px] max-w-full items-center gap-1 rounded-md focus-within:underline ${className}`}>
      <span className="truncate">{p.options.find(([v]) => v === p.value)?.[1]}</span>
      <Icon name="up-down" className="h-4 w-4 shrink-0 text-accent" />
      <NativeSelect {...p} />
    </span>
  );
}

/** 条件の1行(設定アプリと同じ。左に名前、右にいまの値)。 */
function FilterRow(p: { label: string; value: string; options: Options; onChange: (v: string) => void }) {
  return (
    <div className="list-row flex min-h-[48px] items-center gap-3 px-4 focus-within:bg-white/[0.06]">
      <span className="flex-1 text-[15px] text-fg">{p.label}</span>
      <span className="text-[15px] text-fg-2">{p.options.find(([v]) => v === p.value)?.[1]}</span>
      <Icon name="up-down" className="h-4 w-4 shrink-0 text-fg-3" />
      <NativeSelect {...p} />
    </div>
  );
}

/**
 * 横棒グラフ(兼・表)。値の範囲に 0 を含め、負の値(収支)は 0 から左へ伸ばす。
 * 全体の値を縦の線で重ねる。「不明」「記録なし」は比べる相手ではないので、色を付けない。
 */
function ResearchBars({ result }: { result: ResearchCrosstabResult }) {
  const { buckets, overall, metric, dimension } = result;
  const all = [...buckets, overall].map((b) => b.value).filter((v): v is number => v !== null);
  const min = Math.min(0, ...all);
  const span = Math.max(0, ...all, 1e-9) - min;
  const x = (v: number) => ((v - min) / span) * 100;

  if (buckets.length === 0) {
    return <p className="py-8 text-center text-[13px] text-fg-2">まだ集計できるデータがない。</p>;
  }

  return (
    <>
      <ul className="mt-2 space-y-4">
        {buckets.map((b) => {
          const v = b.value;
          return (
            <li key={b.key}>
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 text-[14px] font-semibold leading-snug text-fg">{bucketLabel(dimension, b.key)}</span>
                <span className="shrink-0 text-[12px] tabular-nums text-fg-3">{b.n.toLocaleString()}件</span>
                <span className="min-w-[4em] shrink-0 text-right text-[16px] font-bold tabular-nums text-fg">{formatMetric(metric, v)}</span>
              </div>
              <div className="relative mt-1.5 h-2 rounded-full bg-white/[0.08]">
                {v !== null && (
                  <span
                    className={`absolute inset-y-0 rounded-full ${b.key === "unknown" ? "bg-white/[0.28]" : "bg-accent"}`}
                    style={{ left: `${Math.min(x(0), x(v))}%`, width: `max(${Math.abs(x(v) - x(0))}%, 4px)` }}
                  />
                )}
                {overall.value !== null && <span aria-hidden className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-fg" style={{ left: `${x(overall.value)}%` }} />}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 flex items-center gap-2 text-[12px] text-fg-3">
        <span aria-hidden className="h-3 w-0.5 rounded-full bg-fg" />
        全体
      </p>
    </>
  );
}
