/** ハンド履歴の書き出し(PokerStars 形式のテキスト。オーナー指示 2026-12-29)。文章はサーバーが作り、ここは受け取って保存するだけ。 */
const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

export type ExportTarget = "all" | string[];
/** 選べる上限(サーバーの `MAX_SELECTED` と同じ)。 */
export const MAX_EXPORT_PICKS = 1000;

export async function fetchHandExport(accessToken: string, target: ExportTarget, signal: AbortSignal): Promise<{ file: File; count: number }> {
  const res = await fetch(`${SERVER_URL}/api/lobby/history/export`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(target === "all" ? { all: true } : { handIds: target }),
    signal,
  });
  if (!res.ok) throw new Error(String(res.status));
  const text = await res.text();
  const count = text.match(/^PokerStars Hand #/gm)?.length ?? 0;
  // 途中で切れたファイルを、できあがったものとして渡さない。
  if (count === 0 || String(count) !== (res.headers.get("x-hand-count") ?? String(count))) throw new Error("incomplete");
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  // 先頭の印(BOM)が無いと、日本語の名前が文字化けする解析ソフトがある。
  return { file: new File(["\uFEFF", text], `PokerART_${day}_${count}hands.txt`, { type: "text/plain" }), count };
}

/** 指で触る端末は共有シート(「"ファイル"に保存」が選べる)、それ以外はそのままダウンロード。 */
export async function saveFile(file: File): Promise<void> {
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(() => undefined); // 閉じただけのときも失敗として届く
    return;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
