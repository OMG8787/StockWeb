import { describe, expect, it } from "vitest";
import { API_CORS_HEADERS, hasApiKeyHeader, isApiPreflight, withApiCors } from "@/lib/auth/apiCors";
import { AGENT_PROMPTS } from "@/lib/agentApi/prompts";

/** 2026-12-23：Muse 的小工具在別的網域的瀏覽器裡直接呼叫 API，需要 CORS（只限 /api/*、不帶 cookie）。 */
describe("API 跨網域（CORS）", () => {
  it("只有 /api/* 的 OPTIONS 算預檢", () => {
    expect(isApiPreflight("OPTIONS", "/api/agent")).toBe(true);
    expect(isApiPreflight("GET", "/api/agent")).toBe(false);
    expect(isApiPreflight("OPTIONS", "/stock/2330")).toBe(false);
  });

  it("允許帶 Authorization 標頭、不允許跨網域帶 cookie", () => {
    expect(API_CORS_HEADERS["Access-Control-Allow-Headers"]).toMatch(/Authorization/);
    expect(API_CORS_HEADERS["Access-Control-Allow-Methods"]).toMatch(/PATCH/);
    expect(Object.keys(API_CORS_HEADERS).map((k) => k.toLowerCase())).not.toContain("access-control-allow-credentials");
  });

  it("有帶金鑰標頭（不論格式）才算", () => {
    expect(hasApiKeyHeader(new Headers({ Authorization: "Bearer abc" }))).toBe(true);
    expect(hasApiKeyHeader(new Headers({ "X-Api-Key": "abc" }))).toBe(true);
    expect(hasApiKeyHeader(new Headers())).toBe(false);
  });

  it("withApiCors 把標頭加到回應上", () => {
    const res = withApiCors(new Response("{}"));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

describe("建立小工具提示詞", () => {
  it("系統會填入網址與金鑰，且列出主要按鈕", () => {
    const w = AGENT_PROMPTS.find((p) => p.id === "widget");
    expect(w).toBeDefined();
    const text = w!.build("https://example.test", "swk_TEST");
    expect(text).toContain("Authorization: Bearer swk_TEST");
    for (const path of ["/api/agent", "/api/action-brief", "/api/strategy/sims/{id}/trade", "/api/agent/issues"]) expect(text).toContain(path);
  });
});
