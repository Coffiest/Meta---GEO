import { bucketTextColor } from "@/components/geo/colors";

/**
 * 行動ごとの頻度と期待値を、1本の帯で見せる。選んだ行動は枠で囲み、下の細い帯の幅で頻度を見せる。
 * 帯とレンジを見れば分かることは、まわりに文字で書かない(オーナー指示 2026-12-26)。
 */
export function ActionBand({ rows }: { rows: { key: string; label: string; color: string; freq: number; ev?: number; mine?: boolean }[] }) {
  const small = rows.length > 3;
  return (
    <div>
      <div className="flex overflow-hidden rounded-[10px]">
        {rows.map((x) => (
          <div
            key={x.key}
            aria-current={x.mine || undefined}
            className="relative min-w-0 flex-1 px-2 py-1.5 tabular-nums"
            style={{ background: x.color, color: bucketTextColor(x.color) }}
          >
            <p className={`truncate font-bold leading-tight ${small ? "text-[10px] tracking-[-0.03em]" : "text-[12px]"}`}>{x.label}</p>
            <p className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-1 leading-tight">
              <span className="text-[17px] font-black tracking-[-0.02em]">{Math.round(x.freq * 100)}%</span>
              {x.ev !== undefined && <span className="whitespace-nowrap text-[10px] font-semibold">EV {x.ev.toFixed(2)}</span>}
            </p>
            {x.mine && <span aria-hidden className="absolute inset-0 rounded-[10px] ring-[3px] ring-inset ring-fg" />}
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-1 flex h-2 overflow-hidden rounded-full bg-surface">
        {rows.map((x) => (
          <span key={x.key} style={{ width: `${x.freq * 100}%`, background: x.color }} />
        ))}
      </div>
    </div>
  );
}
