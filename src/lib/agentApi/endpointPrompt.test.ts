import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "./catalog";
import { buildEndpointPrompt } from "./prompts";

describe("buildEndpointPrompt（/help/api 每支 API 的複製提示詞，2026-12-30）", () => {
  const u = "https://example.com";
  it("GET：帶網址、金鑰、範例網址與回傳", () => {
    const e = API_ENDPOINTS.find((x) => x.method === "GET" && x.path === "/api/agent/daily-board")!;
    const t = buildEndpointPrompt({ ...e, need: "API 串接" }, u, "KEY");
    expect(t).toContain("Authorization: Bearer KEY");
    expect(t).toContain("GET https://example.com/api/agent/daily-board（需要權限：API 串接）");
    expect(t).toContain("呼叫 GET https://example.com/api/agent/daily-board?format=text");
    expect(t).toContain("回傳：");
  });
  it("POST：先讀再改、帶 Content-Type；範例是 JSON 時網址用路徑", () => {
    const e = API_ENDPOINTS.find((x) => x.method === "POST" && x.path === "/api/agent/research")!;
    const t = buildEndpointPrompt(e, u, "KEY");
    expect(t).toContain("Content-Type: application/json");
    expect(t).toContain("POST https://example.com/api/agent/research");
  });
  it("目錄裡每一支 API 都產得出提示詞", () => {
    for (const e of API_ENDPOINTS) expect(buildEndpointPrompt(e, u, "KEY").length).toBeGreaterThan(100);
  });
});
