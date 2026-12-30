import { afterEach, describe, expect, it, vi } from "vitest";

// FB8ae9fd 需求 3：手動 run 9 秒內沒做完先回 runId，背景跑完後 GET ?runId= 查得到結果
const runSimManual = vi.fn();
const afterFns: Array<() => unknown> = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => afterFns.push(fn) }));
vi.mock("@/lib/strategy/http", () => ({
  handle: async (_req: unknown, fn: (o: { userId: string }) => Promise<unknown>) => ({ body: await fn({ userId: "u1" }) }),
}));
vi.mock("@/lib/strategy/runner", () => ({ newRunId: () => "RUNabcdef123456", runSimManual: (...a: unknown[]) => runSimManual(...a) }));
vi.mock("@/lib/strategy/store", () => ({
  StrategyError: class extends Error {},
  getSim: async () => ({ checkLog: [], lastRunNote: "" }),
}));

import { GET, POST } from "@/app/api/strategy/sims/[id]/run/route";

const params = Promise.resolve({ id: "SM1" });
const req = (q = "") => ({ nextUrl: new URL(`https://x.test/api/strategy/sims/SM1/run${q}`) }) as never;

afterEach(() => vi.useRealTimers());

describe("手動 run 回應時間上限", () => {
  it("很快做完：直接回結果", async () => {
    runSimManual.mockResolvedValueOnce({ simId: "SM1", ran: true, note: "ok" });
    const r = (await POST(req(), { params })) as unknown as { body: { note: string } };
    expect(r.body.note).toBe("ok");
    expect(runSimManual.mock.calls[0][2]).toMatchObject({ runId: "RUNabcdef123456" });
  });

  it("超過 9 秒：先回 pending＋runId，做完後 GET 查得到", async () => {
    vi.useFakeTimers();
    let finish: (v: unknown) => void = () => {};
    runSimManual.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const pending = POST(req(), { params });
    await vi.advanceTimersByTimeAsync(9_100);
    const r = (await pending) as unknown as { body: { pending: boolean; runId: string; statusUrl: string } };
    expect(r.body).toMatchObject({ pending: true, runId: "RUNabcdef123456", statusUrl: "/api/strategy/sims/SM1/run?runId=RUNabcdef123456" });
    expect(afterFns).toHaveLength(1);
    const before = (await GET(req("?runId=RUNabcdef123456"), { params })) as unknown as { body: { done: boolean } };
    expect(before.body.done).toBe(false);
    finish({ simId: "SM1", ran: true, note: "late" });
    await vi.advanceTimersByTimeAsync(0);
    const got = (await GET(req("?runId=RUNabcdef123456"), { params })) as unknown as { body: { done: boolean; result: { note: string } } };
    expect(got.body).toMatchObject({ done: true, result: { note: "late" } });
  });
});
