import { describe, expect, it } from "vitest";
import { NOTICES, noticeEnds, unseenNotices, type Notice } from "@/data/notices";

const n = (id: number, from: string): Notice => ({ id, from, items: [] });
const at = (s: string) => Date.parse(`${s}+09:00`);
const OLD = "2026-01-01T00:00:00Z";

describe("できるようになったことのお知らせ", () => {
  it("番号は重ならず、増えていく", () => {
    const ids = NOTICES.map((x) => x.id);
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
  });
  it("文章は7つの言葉すべてにある", () => {
    for (const x of NOTICES) for (const i of x.items) for (const t of [i.title, i.body]) expect(t.every((s) => s.length > 0) && t.length === 7).toBe(true);
  });
  it("公開から1か月で消える", () => {
    const list = [n(1, "2026-12-26")];
    expect(unseenNotices(0, OLD, at("2026-12-25T23:59:59"), list)).toHaveLength(0);
    expect(unseenNotices(0, OLD, at("2026-12-26T00:00:00"), list)).toHaveLength(1);
    expect(unseenNotices(0, OLD, at("2027-01-25T23:59:59"), list)).toHaveLength(1);
    expect(unseenNotices(0, OLD, at("2027-01-26T00:00:00"), list)).toHaveLength(0);
    expect(noticeEnds(n(1, "2027-01-31"))).toBe(at("2027-02-28T00:00:00"));
  });
  it("見たものは出さず、まだのものだけ古い順に出す。公開の後に始めた人には出さない", () => {
    const list = [n(2, "2026-12-20"), n(1, "2026-12-10"), n(3, "2026-12-26")];
    const now = at("2026-12-27T00:00:00");
    expect(unseenNotices(1, OLD, now, list).map((x) => x.id)).toEqual([2, 3]);
    expect(unseenNotices(3, OLD, now, list)).toEqual([]);
    expect(unseenNotices(0, "2026-12-25T00:00:00Z", now, list).map((x) => x.id)).toEqual([3]);
  });
});
