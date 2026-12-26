import type { Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drillSessionOf, handleDrillConnection } from "../src/drillWatch.js";
import { friendWatch } from "../src/friendWatch.js";

/** フレンドの「特訓を見る」の中継(drillWatch.ts)。 */
function fakeSocket() {
  const on = new Map<string, ((p?: unknown) => void)[]>();
  const relayed: [string, unknown][] = [];
  const sent: [string, unknown][] = [];
  const socket = {
    connected: true,
    on: (e: string, fn: (p?: unknown) => void) => on.set(e, [...(on.get(e) ?? []), fn]),
    emit: (e: string, p: unknown) => sent.push([e, p]),
    join: () => {},
    leave: () => {},
    to: (room: string) => ({ emit: (_: string, p: unknown) => relayed.push([room, p]) }),
  } as unknown as Socket;
  return { socket, relayed, sent, fire: (e: string, p?: unknown) => on.get(e)?.forEach((f) => f(p)) };
}
const trainee = async (id = "me") => {
  const s = fakeSocket();
  handleDrillConnection(s.socket, async () => id);
  s.fire("drillStart");
  await vi.advanceTimersByTimeAsync(0);
  return s;
};

describe("特訓を見る", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    friendWatch.lookup = drillSessionOf;
  });
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
  });

  it("見ている人がいる間だけ中継し、続けて届いたら最後の1つだけ送る", async () => {
    const me = await trainee();
    const played = vi.fn();
    friendWatch.onPlayStarted = played;
    me.fire("drillView", { n: 0 });
    await vi.advanceTimersByTimeAsync(200);
    expect(me.relayed).toEqual([]);

    const viewer = fakeSocket();
    friendWatch.start({ userId: "v", displayName: "V" }, "me", viewer.socket);
    expect(friendWatch.watcherNames("me")).toEqual(["V"]);
    me.fire("drillView", { n: 1 });
    me.fire("drillView", { n: 2 });
    me.fire("drillView", "x");
    me.fire("drillView", { big: "x".repeat(60_000) });
    await vi.advanceTimersByTimeAsync(200);
    expect(me.relayed).toEqual([["drill:me", { n: 2 }]]);
    expect(played).not.toHaveBeenCalled(); // 「プレイを始めました」の通知は出さない

    me.fire("drillEnd");
    expect(friendWatch.check("v", "me")).toBe("NOT_PLAYING");
    await vi.advanceTimersByTimeAsync(5000);
    expect(viewer.sent.at(-1)).toEqual(["watchEnded", { reason: "ENDED" }]);
  });

  it("本人の電波が切れても、すぐ戻れば続く。戻らなければ終わる", async () => {
    const before = await trainee();
    const viewer = fakeSocket();
    friendWatch.start({ userId: "v", displayName: "V" }, "me", viewer.socket);
    before.fire("disconnect");
    await vi.advanceTimersByTimeAsync(3000);
    const after = await trainee();
    after.fire("drillView", { n: 1 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(after.relayed).toEqual([["drill:me", { n: 1 }]]);
    expect(viewer.sent).toEqual([]);

    after.fire("disconnect");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(drillSessionOf("me")).toBeNull();
    expect(viewer.sent).toEqual([["watchEnded", { reason: "ENDED" }]]);
  });
});
