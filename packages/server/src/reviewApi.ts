import type { IncomingMessage, ServerResponse } from "node:http";
import {
  answerRedo,
  getRedoHand,
  getRedoList,
  type RedoMode,
  analyzeHand,
  analyzeTournamentForHero,
  getTournamentBadges,
  revealAllHoleCards,
  getReviewGeo,
  getSubscriptionStatusForUser,
  applySavedSolverResults,
  createOrRefreshReview,
  enrichAndSaveReview,
  prewarmTournamentReview,
  summarizeReviewedDecisions,
  getHandTimeline,
  getOrCreateUserByAuthId,
  checkAndConsumeReviewQuota,
} from "@meta-geo/db";
import { verifyAccessToken, type VerifiedUser } from "./auth.js";
import { readJsonBodyLimited } from "./httpBody.js";

/** 進行中のソルバー解析(hand|user または tournament|user)。多重起動を防ぐ。 */
const enrichInFlight = new Set<string>();

/**
 * 局後検討(GTO棋譜解析)のREST API。`/api/review/*` 配下を処理する。
 *
 * 課金方針(確定): 最初は完全無料。ただし将来の有料化のためにシーム(1日の解析回数カウント)を
 * 入れておく。現状はカウント/ゲートを有効化しない。有料化時は下記 checkQuota() を実装し、
 * 無料枠(1日1トナメ)超過を 402 で弾き、Webに予告バナー→課金導線を出す。
 */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
  });
  res.end(payload);
}

function extractBearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers["authorization"];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value?.startsWith("Bearer ")) return undefined;
  return value.slice("Bearer ".length);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBodyLimited(req);
}

async function resolveDbUser(verified: VerifiedUser) {
  const fallbackName = verified.email?.split("@")[0] ?? "Player";
  return getOrCreateUserByAuthId({ authId: verified.authId, email: verified.email, displayName: fallbackName });
}

/**
 * 本人以外の手札を伏せたタイムライン。棋譜解析・ハンド履歴の応答は必ずこれを通す。
 * 席の構成・アクション・増減は卓上で見えていた情報なのでそのまま返す。
 */
function heroOnlyTimeline<T extends { seats: { userId: string; holeCards: string[] }[] }>(timeline: T, userId: string): T {
  return { ...timeline, seats: timeline.seats.map((s) => (s.userId === userId ? s : { ...s, holeCards: [] })) };
}

export async function handleReviewApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/api/review/")) return false;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    });
    res.end();
    return true;
  }

  try {
    const verified = await verifyAccessToken(extractBearerToken(req));
    if (!verified) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const user = await resolveDbUser(verified);

    // 無料の要約(広告つき画面用)。「最善が何個」等の分類件数のみを返し、課金ゲートは掛けない。
    // ハンドごとの詳細(hands)は含めない(=詳細を見るには下の /api/review/tournament が必要)。
    // 呼ぶたびに全ハンドを解析する。詳細を開く画面からは同時に呼ばない(同じ計算が2回走る)。
    if (url.pathname === "/api/review/tournament/summary" && req.method === "POST") {
      const body = await readJsonBody(req);
      const tournamentId = body["tournamentId"];
      if (typeof tournamentId !== "string") {
        sendJson(res, 400, { error: "tournamentId required" });
        return true;
      }
      const review = await analyzeTournamentForHero(tournamentId, user.id, { skipGeo: true });
      if (review.solving) {
        const key = `tourney:${tournamentId}|${user.id}`;
        if (!enrichInFlight.has(key)) {
          enrichInFlight.add(key);
          void prewarmTournamentReview(tournamentId, user.id)
            .catch((err) => console.error("[reviewApi] tournament prewarm failed:", err))
            .finally(() => enrichInFlight.delete(key));
        }
      }
      const { hands: _hands, ...summary } = review;
      sendJson(res, 200, summary);
      return true;
    }

    // 履歴の一覧に出すバッジ(ハンドごと・トーナメントの平均)。無料の要約と同じく課金ゲートは掛けない。
    if (url.pathname === "/api/review/badges" && req.method === "POST") {
      const ids = (await readJsonBody(req))["tournamentIds"];
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 8 || !ids.every((v): v is string => typeof v === "string")) {
        sendJson(res, 400, { error: "tournamentIds required" });
        return true;
      }
      sendJson(res, 200, await getTournamentBadges(user.id, [...new Set(ids)], 3000));
      return true;
    }

    // 実戦の解き直し(packages/db/src/redo.ts)。対象のハンド一覧 → 1ハンドの中身 → 答えの採点。
    if (url.pathname.startsWith("/api/review/redo/") && req.method === "POST") {
      const body = await readJsonBody(req);
      const mode: RedoMode = body["mode"] === "favorite" ? "favorite" : "blunder";
      const step = url.pathname.slice("/api/review/redo/".length);
      if (step === "list") {
        sendJson(res, 200, await getRedoList(user.id, mode));
        return true;
      }
      const handId = body["handId"];
      if (typeof handId !== "string") {
        sendJson(res, 400, { error: "handId required" });
        return true;
      }
      if (step === "hand") {
        const got = await getRedoHand(user.id, handId, mode);
        sendJson(res, got ? 200 : 404, got ?? { error: "not found" });
        return true;
      }
      const { sequenceNumber, kind, toAmount } = body;
      const kinds = ["fold", "check", "call", "bet", "raise"] as const;
      const known = kinds.find((k) => k === kind);
      if (step !== "answer" || typeof sequenceNumber !== "number" || !known) {
        sendJson(res, 400, { error: "bad answer" });
        return true;
      }
      const answer = { kind: known, toAmount: typeof toAmount === "number" ? toAmount : undefined };
      const result = await answerRedo(user.id, handId, sequenceNumber, answer, body["retry"] !== true);
      sendJson(res, result ? 200 : 400, result ?? { error: "bad answer" });
      return true;
    }

    // 1トーナメントの一括解析(局後検討=詳細画面)。hero=ログイン中ユーザー。
    if (url.pathname === "/api/review/tournament" && req.method === "POST") {
      const body = await readJsonBody(req);
      const tournamentId = body["tournamentId"];
      if (typeof tournamentId !== "string") {
        sendJson(res, 400, { error: "tournamentId required" });
        return true;
      }
      // 課金ゲート: 無料枠は24時間ローリングで1回まで。超過かつサブスク未加入なら402(ペイウォール)。
      // 同一トナメの再解析は消費しない(冪等)ため、ポーリング再POSTでも二重消費しない。
      // iOSアプリからでもウェブと同じに扱う(オーナー確定。加入者はアプリ内でも使い放題)。
      const quota = await checkAndConsumeReviewQuota(user.id, tournamentId);
      if (!quota.allowed) {
        sendJson(res, 402, {
          error: "quota_exceeded",
          remaining: quota.remaining,
          limit: quota.limit,
          nextFreeAt: quota.nextFreeAt,
        });
        return true;
      }
      // プラチナ(管理者の付与を含む)は、相手の手札(マックした手も)と相手の解説が見られる(オーナー確定)。
      // それ以外には相手の決定の位置だけを返す(解析もしない。画面はぼかしてプラチナへ誘導する)。
      const { plan } = await getSubscriptionStatusForUser(user.id);
      const platinum = plan === "platinum";
      const handId = typeof body["handId"] === "string" ? body["handId"] : undefined;
      // stream: 1行に1つの JSON で、全ハンドの札 → 終わったハンドのバッジ → 解析の結果、の順に送る(待っている間に見せる)。
      const stream = body["stream"] === true;
      const line = (v: unknown) => void res.write(`${JSON.stringify(v)}\n`);
      const analyzed = await analyzeTournamentForHero(tournamentId, user.id, {
        ...(stream
          ? {
              onHands: (hands) => {
                res.writeHead(200, {
                  "content-type": "application/x-ndjson; charset=utf-8",
                  "cache-control": "no-store, no-transform",
                  "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
                });
                line({ hands });
              },
              onHandDone: (index, badge, grades) => line({ done: index, badge, grades }),
            }
          : {}),
        opponents: platinum ? "full" : "locked",
        includeHandId: handId,
        onlyHandId: body["only"] === true ? handId : undefined,
        // light: GEO の集計は画面があとから取る(/api/review/geo)。付けない古い画面には今までどおり載せる。
        skipGeo: body["light"] === true,
      });
      const review = platinum ? await revealAllHoleCards(analyzed) : analyzed;
      // ソルバー未完了が残っていればバックグラウンドで事前計算を起動(クライアントはポーリング)。
      if (review.solving) {
        const key = `tourney:${tournamentId}|${user.id}`;
        if (!enrichInFlight.has(key)) {
          enrichInFlight.add(key);
          void prewarmTournamentReview(tournamentId, user.id)
            .catch((err) => console.error("[reviewApi] tournament prewarm failed:", err))
            .finally(() => enrichInFlight.delete(key));
        }
      }
      if (stream) {
        line({ review });
        res.end();
      } else sendJson(res, 200, review);
      return true;
    }

    // 1ハンドの GEO の集計(「レンジを見る」)。上の light で省いた分を、見ているハンドだけあとから取る。
    if (url.pathname === "/api/review/geo" && req.method === "POST") {
      const { tournamentId, handId } = await readJsonBody(req);
      if (typeof tournamentId !== "string" || typeof handId !== "string") {
        sendJson(res, 400, { error: "tournamentId and handId required" });
        return true;
      }
      // 上の一括解析と同じ関門(同じトーナメントなら無料枠は減らない)。
      const quota = await checkAndConsumeReviewQuota(user.id, tournamentId);
      sendJson(res, quota.allowed ? 200 : 402, quota.allowed ? await getReviewGeo(tournamentId, handId, user.id) : { error: "quota_exceeded" });
      return true;
    }

    // 事前計算: トナメ終了直後(リザルト画面表示時)に呼ばれ、全ハンドのソルバー解析を
    // バックグラウンドで開始する。応答は即時(202相当)。
    if (url.pathname === "/api/review/prewarm" && req.method === "POST") {
      const body = await readJsonBody(req);
      const tournamentId = body["tournamentId"];
      if (typeof tournamentId !== "string") {
        sendJson(res, 400, { error: "tournamentId required" });
        return true;
      }
      const key = `tourney:${tournamentId}|${user.id}`;
      if (!enrichInFlight.has(key)) {
        enrichInFlight.add(key);
        void prewarmTournamentReview(tournamentId, user.id)
          .catch((err) => console.error("[reviewApi] prewarm failed:", err))
          .finally(() => enrichInFlight.delete(key));
      }
      sendJson(res, 200, { started: true });
      return true;
    }

    // 1ハンドのタイムラインのみ(GTO解析なし)。プレイ中のハンド履歴詳細(全アクション経過+
    // 公開ハンド)用の軽量エンドポイント。解析・ソルバー起動・無料枠の消費を一切行わないため
    // 無料でプレイ中に何度でも叩ける。露出する情報は下の /api/review/hand/:id と同範囲。
    // 注意: 下の startsWith("/api/review/hand/") 判定に前方一致で吸われるため、必ずこの位置
    // (より手前)で判定すること。
    if (url.pathname.startsWith("/api/review/hand/") && url.pathname.endsWith("/timeline")) {
      const handId = decodeURIComponent(
        url.pathname.slice("/api/review/hand/".length, -"/timeline".length),
      );
      if (!handId) {
        sendJson(res, 400, { error: "handId required" });
        return true;
      }
      const timeline = await getHandTimeline(handId);
      if (!timeline) {
        sendJson(res, 404, { error: "hand not found" });
        return true;
      }
      // リクエスタがそのハンドの参加者であることを確認(/api/review/hand/:id と同一の認可)。
      if (!timeline.seats.some((s) => s.userId === user.id)) {
        sendJson(res, 403, { error: "forbidden" });
        return true;
      }
      // 棋譜解析・ハンド履歴で見られるのは自分の手札だけ(オーナー確定)。ショウダウンで
      // 公開された手も含めて、本人以外の手札は必ず伏せて返す。クライアント側で隠すだけでは
      // 応答にカードが載ったままになり、通信を覗けば読めてしまう。
      const maskedTimeline = heroOnlyTimeline(timeline, user.id);
      sendJson(res, 200, { timeline: maskedTimeline });
      return true;
    }

    // 1ハンドのレビュー(分類結果)+再生用タイムライン。
    if (url.pathname.startsWith("/api/review/hand/")) {
      const handId = decodeURIComponent(url.pathname.slice("/api/review/hand/".length));
      if (!handId) {
        sendJson(res, 400, { error: "handId required" });
        return true;
      }
      const [review, timeline] = await Promise.all([analyzeHand(handId, user.id), getHandTimeline(handId)]);
      if (!review || !timeline) {
        sendJson(res, 404, { error: "hand not found or hero not seated" });
        return true;
      }
      // リクエスタがそのハンドの参加者であることを確認。
      if (!timeline.seats.some((s) => s.userId === user.id)) {
        sendJson(res, 403, { error: "forbidden" });
        return true;
      }

      // HUポストフロップの"solving"決定: 保存済み(ソルバー解析済み)の結果があればマージ、
      // 無ければバックグラウンドでソルバー解析を起動し、クライアントにポーリングさせる。
      let solving = await applySavedSolverResults(handId, user.id, review.decisions);
      if (!solving && review.decisions.some((d) => d.gtoActions !== null)) {
        const summary = summarizeReviewedDecisions(review.decisions);
        review.gtoAccuracy = summary.gtoAccuracy;
        review.totalEvLossBb = summary.totalEvLossBb;
        review.mistakeCount = summary.mistakeCount;
        review.artisticCount = summary.artisticCount;
      }
      if (solving) {
        const key = `${handId}|${user.id}`;
        if (!enrichInFlight.has(key)) {
          enrichInFlight.add(key);
          void enrichAndSaveReview(handId, user.id)
            .catch((err) => console.error("[reviewApi] enrich failed:", err))
            .finally(() => enrichInFlight.delete(key));
        }
      } else {
        // ソルバー不要のハンドは同期保存(従来どおり)。
        await createOrRefreshReview(handId, user.id).catch(() => {});
      }
      sendJson(res, 200, { review, timeline: heroOnlyTimeline(timeline, user.id), solving });
      return true;
    }

    sendJson(res, 404, { error: "not found" });
    return true;
  } catch (err) {
    console.error("[reviewApi] request failed:", err);
    if (res.headersSent) {
      // 途中まで送ってしまった応答。結果の行が無いまま閉じると、画面は失敗として扱う。
      res.end();
      return true;
    }
    sendJson(res, 500, { error: "internal error" });
    return true;
  }
}
