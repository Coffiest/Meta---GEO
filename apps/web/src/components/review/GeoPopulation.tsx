"use client";

import { HandClassMatrix } from "@/components/geo/HandClassMatrix";
import { bucketColor, bucketTextColor } from "@/components/geo/colors";
import { Icon } from "@/components/Icon";
import { OPEN_RAISE_BUCKET, OPEN_RAISE_SOURCE_BUCKETS, PREFLOP_DISPLAY_BUCKET_LABELS, POSTFLOP_BUCKET_LABELS } from "@/lib/geoApi";
import type { GeoDecisionInfo } from "@/lib/reviewApi";

/** バケットの表示名。プリフロップは表示専用の「Open Raise」統合バケットも引ける表を使う。 */
export function reviewBucketLabel(street: string, bucket: string): string {
  const table = street === "preflop" ? PREFLOP_DISPLAY_BUCKET_LABELS : POSTFLOP_BUCKET_LABELS;
  return (table as Record<string, string>)[bucket] ?? bucket;
}

interface GeoFrequency {
  bucket: string;
  frequency: number;
  /** 統合した「Open Raise」の色を決める、統合前で最も多かったバケット。 */
  representativeBucket?: string;
}

/**
 * geoApi.ts の mergeOpenRaiseOptions は件数(count)を持つ型向けなので、頻度だけの GeoDecisionInfo.options 用に
 * raise2-5 / raise5+ / allIn を頻度の合算で「Open Raise」1つへまとめる。
 */
function mergeOpenRaise(options: { bucket: string; frequency: number }[]): GeoFrequency[] {
  const sources = options.filter((o) => OPEN_RAISE_SOURCE_BUCKETS.includes(o.bucket));
  if (sources.length === 0) return options;
  const rest = options.filter((o) => !OPEN_RAISE_SOURCE_BUCKETS.includes(o.bucket));
  const frequency = sources.reduce((sum, o) => sum + o.frequency, 0);
  const representativeBucket = [...sources].sort((a, b) => b.frequency - a.frequency)[0]?.bucket;
  return [...rest, { bucket: OPEN_RAISE_BUCKET, frequency, ...(representativeBucket ? { representativeBucket } : {}) }];
}

/** 全画面のシートに出す、GEO 母集団解の頻度と 169 ハンドの表。 */
export function GeoRange({ geo, street }: { geo: GeoDecisionInfo; street: string }) {
  const isPreflop = street === "preflop";
  const options: GeoFrequency[] = isPreflop ? mergeOpenRaise(geo.options) : geo.options;
  const shown = options.filter((o) => o.frequency > 0).sort((a, b) => b.frequency - a.frequency);
  return (
    <section>
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-mint-500/15 px-2 py-0.5 text-[12px] font-black text-mint-400">
          <Icon name="graph-up" className="h-3 w-3" />
          GEO解
        </span>
        <span className="text-[12px] font-semibold tabular-nums text-fg-2">母集団 n={geo.sampleSize.toLocaleString()}</span>
      </div>
      <div className="mb-2.5 mt-2 flex flex-wrap gap-1.5">
        {shown.map((o) => {
          const color = bucketColor(o.representativeBucket ?? o.bucket);
          return (
            <span key={o.bucket} className="rounded-full px-2.5 py-1 text-[12px]" style={{ background: color, color: bucketTextColor(color) }}>
              <span className="font-bold">{reviewBucketLabel(street, o.bucket)}</span>
              <span className="ml-1 font-black tabular-nums">{Math.round(o.frequency * 100)}%</span>
            </span>
          );
        })}
      </div>
      <HandClassMatrix
        matrix={geo.matrix}
        bucketLabels={isPreflop ? PREFLOP_DISPLAY_BUCKET_LABELS : POSTFLOP_BUCKET_LABELS}
        mergeOpenRaise={isPreflop}
      />
    </section>
  );
}
