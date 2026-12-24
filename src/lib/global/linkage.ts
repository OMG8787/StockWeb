import { direction } from "./calc";
import { formatMacro } from "./calendar";
import type { GlobalItem } from "./markets";
import type { MacroItem } from "./macro";

/**
 * 跨資產連動判斷（純函式，不用 AI）：先看「誰動了」，再逐一核對教科書說的連鎖反應這一週有沒有真的出現。
 * 使用者 12/24：「當某指數開始動，其他資產會有不同反應，藉此判斷資金流向」。
 * 沒出現就照實寫沒出現，不硬套因果。
 */
type Dir = "up" | "down";

interface Rule {
  id: string;
  trigger: string;
  title: Record<Dir, string>;
  chain: Array<{ key: string; same: boolean; why: string }>;
  effect: Record<Dir, { good: string[]; bad: string[] }>;
}

const RULES: Rule[] = [
  {
    id: "oil", trigger: "brent",
    title: { up: "油價上漲 → 通膨壓力升 → 殖利率升 → 成長股受壓", down: "油價下跌 → 通膨壓力降 → 殖利率降 → 成長股有支撐" },
    chain: [{ key: "us10y", same: true, why: "通膨預期帶動殖利率" }, { key: "sox", same: false, why: "殖利率影響成長股評價" }],
    effect: { up: { good: ["油品"], bad: ["航空、運輸", "高本益比成長股"] }, down: { good: ["航空、運輸", "高本益比成長股"], bad: ["油品", "塑化（庫存損失）"] } },
  },
  {
    id: "yield", trigger: "us10y",
    title: { up: "美債殖利率上升 → 美元偏強、科技股與黃金受壓", down: "美債殖利率下降 → 美元偏弱、科技股與黃金有支撐" },
    chain: [{ key: "dxy", same: true, why: "利差吸引資金到美元" }, { key: "ixic", same: false, why: "折現率影響科技股評價" }, { key: "gold", same: false, why: "黃金不孳息，利率高時吸引力下降" }],
    effect: { up: { good: ["銀行、壽險（利差）"], bad: ["高本益比成長股", "黃金"] }, down: { good: ["高本益比成長股", "黃金", "高股息股"], bad: ["銀行利差"] } },
  },
  {
    id: "dollar", trigger: "dxy",
    title: { up: "美元走強 → 台幣貶、外資容易匯出 → 台股受壓", down: "美元走弱 → 台幣升、資金容易流入 → 台股有支撐" },
    chain: [{ key: "usdtwd", same: true, why: "美元強時台幣通常貶值" }, { key: "taiex", same: false, why: "外資匯出影響台股" }],
    effect: { up: { good: ["出口商匯兌收益"], bad: ["台股權值股", "原物料"] }, down: { good: ["台股權值股", "原物料"], bad: ["出口商匯兌"] } },
  },
  {
    id: "fear", trigger: "vix",
    title: { up: "恐慌升高 → 資金離開股市、轉向黃金", down: "恐慌降溫 → 資金回到股市" },
    chain: [{ key: "spx", same: false, why: "恐慌升高時賣股、降溫時回補" }, { key: "taiex", same: false, why: "台股跟隨美股情緒" }, { key: "gold", same: true, why: "避險買盤跟著恐慌進出" }],
    effect: { up: { good: ["現金", "黃金", "公債"], bad: ["股票", "加密貨幣"] }, down: { good: ["股票", "加密貨幣"], bad: ["避險資產"] } },
  },
  {
    id: "semi", trigger: "sox",
    title: { up: "費半上漲 → 台韓半導體股跟進", down: "費半下跌 → 台韓半導體股受壓" },
    chain: [{ key: "taiex", same: true, why: "台股權值以半導體為主" }, { key: "ks11", same: true, why: "韓股權值以記憶體為主" }],
    effect: { up: { good: ["台股半導體、AI 供應鏈"], bad: [] }, down: { good: [], bad: ["台股半導體、AI 供應鏈"] } },
  },
  {
    id: "copper", trigger: "copper",
    title: { up: "銅價上漲 → 製造業需求轉好", down: "銅價下跌 → 製造業需求轉弱" },
    chain: [{ key: "sse", same: true, why: "中國是最大用銅國" }, { key: "aluminum", same: true, why: "工業金屬通常同向" }],
    effect: { up: { good: ["電線電纜、原物料"], bad: ["用銅多的下游"] }, down: { good: ["用銅多的下游"], bad: ["電線電纜、原物料"] } },
  },
  {
    id: "crypto", trigger: "btc",
    title: { up: "比特幣上漲 → 市場願意冒險", down: "比特幣下跌 → 市場避開風險" },
    chain: [{ key: "ixic", same: true, why: "同屬高風險資產" }, { key: "eth", same: true, why: "加密貨幣同向" }],
    effect: { up: { good: ["成長股"], bad: [] }, down: { good: [], bad: ["成長股"] } },
  },
];

export const LINKAGE_WINDOW_DAYS = 5;

export interface LinkageStep {
  name: string;
  change: string;
  expected: "上漲" | "下跌";
  result: "符合" | "相反" | "變動不大";
  why: string;
}
export interface LinkageItem {
  id: string;
  title: string;
  trigger: string;
  steps: LinkageStep[];
  verdict: string;
  /** 每一步都符合＝連動成立 */
  confirmed: boolean;
  good: string[];
  bad: string[];
}
export interface LinkageResult {
  window: string;
  items: LinkageItem[];
  quiet: string[];
  macro: string[];
}

const fmt = (g: GlobalItem) => {
  const v = g.changes.w1!;
  return g.isRate ? `${v > 0 ? "+" : ""}${v.toFixed(2)} 個百分點` : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
};

export function buildLinkage(items: GlobalItem[], typical: Record<string, number | null>, macro: MacroItem[] = []): LinkageResult {
  const by = new Map(items.map((i) => [i.key, i]));
  const dirOf = (key: string) => {
    const g = by.get(key);
    return g ? direction(g.changes.w1, typical[key] ?? null, LINKAGE_WINDOW_DAYS) : null;
  };
  const out: LinkageItem[] = [];
  const quiet: string[] = [];
  for (const r of RULES) {
    const t = by.get(r.trigger);
    const d = dirOf(r.trigger);
    if (!t || d == null) continue;
    if (d === "flat") {
      quiet.push(t.name);
      continue;
    }
    const steps: LinkageStep[] = [];
    for (const c of r.chain) {
      const g = by.get(c.key);
      const got = dirOf(c.key);
      if (!g || got == null) continue;
      const want: Dir = c.same ? d : d === "up" ? "down" : "up";
      steps.push({ name: g.name, change: fmt(g), expected: want === "up" ? "上漲" : "下跌", result: got === "flat" ? "變動不大" : got === want ? "符合" : "相反", why: c.why });
    }
    if (steps.length === 0) continue;
    const ok = steps.filter((s) => s.result === "符合").length;
    const against = steps.filter((s) => s.result === "相反").length;
    out.push({
      id: r.id, title: r.title[d], trigger: `${t.name} 近 1 週 ${fmt(t)}`, steps, confirmed: ok === steps.length,
      verdict:
        ok === steps.length ? "這週連動成立，影響方向可以參考"
        : ok === 0 ? `這週沒有出現這個連鎖反應${against ? "，有別的因素在主導" : ""}，不要套用`
        : `這週只有部分成立（${steps.length} 項中 ${ok} 項符合），影響打折看`,
      ...r.effect[d],
    });
  }
  out.sort((a, b) => Number(b.confirmed) - Number(a.confirmed));
  return { window: "近 1 週", items: out, quiet, macro: macroNotes(macro) };
}

/** 總經數據帶來的判斷（每句都附數字） */
export function macroNotes(macro: MacroItem[]): string[] {
  const by = new Map(macro.map((m) => [m.key, m]));
  const out: string[] = [];
  const say = (key: string) => {
    const m = by.get(key);
    if (m?.change && m.meaning) out.push(`${m.name} ${formatMacro(m.value, m.unit)}（前值 ${formatMacro(m.prev, m.unit)}）：${m.meaning}`);
  };
  ["corePce", "coreCpi", "unemployment", "payrolls"].forEach(say);
  const curve = by.get("curve");
  if (curve) out.push(curve.value < 0 ? `美債 10 年減 2 年利差 ${curve.value.toFixed(2)}%，殖利率倒掛：過去常出現在衰退之前，宜偏保守` : `美債 10 年減 2 年利差 +${curve.value.toFixed(2)}%，沒有倒掛`);
  return out;
}
