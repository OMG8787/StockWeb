/**
 * 台股每日漲跌停價與「一價到底（鎖死）」判斷（回測用：漲停鎖死買不到、跌停鎖死賣不掉）。
 *
 * 規則來源（已查證，2026-12-24）：
 *  - 漲跌幅限制：前一日收盤價 ±10%（證交所營業細則第 63 條；2015-06-01 起由 7% 放寬為 10%）。
 *  - 升降單位（營業細則第 62 條）：未滿 10 元 0.01、10～未滿 50 元 0.05、50～未滿 100 元 0.1、100～未滿 500 元 0.5、
 *    500～未滿 1000 元 1、1000 元以上 5。
 *  - 靠檔：漲停價＝前收×1.1 無條件捨去到升降單位、跌停價＝前收×0.9 無條件進位到升降單位（保證不超過 10%）。
 *    證交所公告範例：收盤 40.6 → 漲停 44.65、跌停 36.55。
 *  - ETF（代號 00 開頭）升降單位：未滿 50 元 0.01、50 元以上 0.05（證交所 ETF 交易規則
 *    https://www.twse.com.tw/zh/products/securities/etf/overview/rules.html ，2026-12-24 查證）；漲跌幅同一般股票 10%，
 *    但含海外股票的 ETF 無漲跌幅限制（無法只靠代號分辨，照 10% 算；這類 ETF 幾乎不會一價鎖死）。
 * 簡化：初次上市前五日與興櫃無漲跌幅，這裡照一般股票處理。
 */

/** 台股 ETF 代號（00 開頭，例如 0050、00631L、00878） */
export function isTwEtfCode(symbol: string): boolean {
  return /^00\d{2,4}[A-Z]?$/.test(symbol);
}

/** 升降單位（單位：0.001 元，整數運算避免浮點誤差） */
function tickMil(priceMil: number, etf = false): number {
  if (etf) return priceMil < 50_000 ? 10 : 50;
  if (priceMil < 10_000) return 10;
  if (priceMil < 50_000) return 50;
  if (priceMil < 100_000) return 100;
  if (priceMil < 500_000) return 500;
  if (priceMil < 1_000_000) return 1000;
  return 5000;
}

/** 以前一日收盤價算今天的漲停價與跌停價（已靠檔）；前收不合法回 null。 */
export function twLimitPrices(prevClose: number, etf = false): { up: number; down: number } | null {
  if (!Number.isFinite(prevClose) || prevClose <= 0) return null;
  const p = Math.round(prevClose * 100); // 分
  const upRaw = p * 11; // 前收×1.1，單位 0.001 元
  const downRaw = p * 9; // 前收×0.9
  const up = Math.floor(upRaw / tickMil(upRaw, etf)) * tickMil(upRaw, etf);
  const down = Math.ceil(downRaw / tickMil(downRaw, etf)) * tickMil(downRaw, etf);
  return { up: up / 1000, down: down / 1000 };
}

/** 一價到底：開＝高＝低＝收（鎖死漲停或跌停時整天只有一個價格，掛單排不到） */
export function isOnePrice(c: { open: number; high: number; low: number; close: number }): boolean {
  return c.open === c.high && c.high === c.low && c.low === c.close;
}

/** 今天開盤就鎖在漲停（買單買不到）／跌停（賣單賣不掉）？ */
export function lockedLimit(
  prevClose: number,
  today: { open: number; high: number; low: number; close: number },
  etf = false,
): "up" | "down" | null {
  const lim = twLimitPrices(prevClose, etf);
  if (!lim || !isOnePrice(today)) return null;
  if (today.open >= lim.up - 1e-9) return "up";
  if (today.open <= lim.down + 1e-9) return "down";
  return null;
}
