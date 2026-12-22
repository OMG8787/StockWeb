/**
 * 長期總經／跨資產訊號 vs 台股「風波」研究。
 * 用法：npx tsx scripts/backtest/macro/analyze.ts   （需先 fetch.ts）
 * 輸出：stdout＋docs/backtest/2026-12-macro-regime-tables.md（所有報告數字的來源）
 *
 * 時間紀律：台股第 t 日收盤決策，美國／亞洲資料只用「日期 ≤ t−lag」的值
 *（Yahoo 市場價 lag=1 天；FRED 日資料 lag=2 天；週資料 lag=7 天；月資料 lag=45 天）。
 * walk-forward：參數、標準化、閾值全只用 ≤2015 的資料決定，2016 起只套用不重估。
 */
import fs from "node:fs";
import path from "node:path";
import { loadSeries, SERIES } from "./fetch";

type S = [string, number][];
const TRAIN_END = "2015-12-31";
const TEST_START = "2016-01-01";
const COST_PER_SIDE = 0.0015; // 單邊 0.15%（含證交稅與手續費的 ETF 保守估計）

const ld = (id: string): S => {
  const s = loadSeries(id);
  if (!s) throw new Error(`缺資料 ${id}，請先跑 fetch.ts`);
  return s;
};

// ---------- 衍生序列 ----------
const ret = (s: S, n: number): S => s.slice(n).map(([d, v], i) => [d, v / s[i][1] - 1]);
const chg = (s: S, n: number): S => s.slice(n).map(([d, v], i) => [d, v - s[i][1]]);
const ma = (s: S, n: number): S => {
  const out: S = [];
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    sum += s[i][1];
    if (i >= n) sum -= s[i - n][1];
    if (i >= n - 1) out.push([s[i][0], sum / n]);
  }
  return out;
};
const maGap = (s: S, n: number): S => {
  const m = ma(s, n);
  const off = s.length - m.length;
  return m.map(([d, v], i) => [d, s[i + off][1] / v - 1]);
};
const dd = (s: S, n: number): S => {
  const out: S = [];
  for (let i = n - 1; i < s.length; i++) {
    let mx = -Infinity;
    for (let j = i - n + 1; j <= i; j++) mx = Math.max(mx, s[j][1]);
    out.push([s[i][0], s[i][1] / mx - 1]);
  }
  return out;
};
const vol = (s: S, n: number): S => {
  const r = ret(s, 1);
  const out: S = [];
  for (let i = n - 1; i < r.length; i++) {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += r[j][1];
    m /= n;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (r[j][1] - m) ** 2;
    out.push([r[i][0], Math.sqrt(v / (n - 1)) * Math.sqrt(252)]);
  }
  return out;
};
const ratio = (a: S, b: S): S => {
  const mb = new Map(b);
  return a.filter(([d]) => mb.has(d)).map(([d, v]) => [d, v / mb.get(d)!]);
};

// ---------- 對齊 ----------
const twii = ld("TWII");
const dates = twii.map((r) => r[0]);
const close = twii.map((r) => r[1]);
const N = dates.length;
const shiftDate = (d: string, days: number) => new Date(Date.parse(d) - days * 864e5).toISOString().slice(0, 10);
function asof(s: S, lag: number): number[] {
  const out = new Array(N).fill(NaN);
  let j = -1;
  for (let i = 0; i < N; i++) {
    const lim = shiftDate(dates[i], lag);
    while (j + 1 < s.length && s[j + 1][0] <= lim) j++;
    if (j >= 0) out[i] = s[j][1];
  }
  return out;
}

type Feat = { name: string; group: "own" | "cross"; lag: number; s: S; desc: string; inLogit: boolean; dir?: 1 | -1 };
const L_Y = 1, L_F = 2, L_W = 7, L_M = 45;
const feats: Feat[] = [];
const add = (name: string, group: "own" | "cross", lag: number, s: S, desc: string, inLogit = true) =>
  feats.push({ name, group, lag, s, desc, inLogit });

// 台股自身（lag 0：當日收盤即知）
add("tw_ma200_gap", "own", 0, maGap(twii, 200), "加權收盤相對 200 日均線乖離");
add("tw_ma60_gap", "own", 0, maGap(twii, 60), "加權收盤相對季線(60日)乖離");
add("tw_dd250", "own", 0, dd(twii, 250), "加權距 250 日高點回檔");
add("tw_ret20", "own", 0, ret(twii, 20), "加權 20 日報酬");
add("tw_ret60", "own", 0, ret(twii, 60), "加權 60 日報酬");
add("tw_vol20", "own", 0, vol(twii, 20), "加權 20 日實現波動(年化)");
// 跨資產
const spx = ld("SPX"), nas = ld("NASDAQ"), sox = ld("SOX"), n225 = ld("N225"), kospi = ld("KOSPI"), hsi = ld("HSI");
const vix = ld("VIX");
add("vix", "cross", L_F, vix, "VIX 水準");
add("vix_chg5", "cross", L_F, ret(vix, 5), "VIX 5 日變化率");
add("vix_ma60_gap", "cross", L_F, maGap(vix, 60), "VIX 相對 60 日均乖離");
add("curve_10y2y", "cross", L_F, ld("T10Y2Y"), "美債殖利率曲線 10Y-2Y(%)");
add("curve_10y3m", "cross", L_F, ld("T10Y3M"), "美債殖利率曲線 10Y-3M(%)");
add("dgs10_chg60", "cross", L_F, chg(ld("DGS10"), 60), "美10年債殖利率 60 日變動(百分點)");
add("spx_ma200_gap", "cross", L_Y, maGap(spx, 200), "S&P500 相對 200 日均線乖離");
add("spx_dd252", "cross", L_Y, dd(spx, 252), "S&P500 距 252 日高點回檔");
add("spx_ret20", "cross", L_Y, ret(spx, 20), "S&P500 20 日報酬");
add("nas_ret20", "cross", L_F, ret(nas, 20), "那斯達克 20 日報酬");
add("nas_dd252", "cross", L_F, dd(nas, 252), "那斯達克距 252 日高點回檔");
add("sox_ret20", "cross", L_Y, ret(sox, 20), "費半 20 日報酬");
add("sox_dd252", "cross", L_Y, dd(sox, 252), "費半距 252 日高點回檔");
add("n225_ret20", "cross", L_Y, ret(n225, 20), "日經 20 日報酬");
add("kospi_ret20", "cross", L_Y, ret(kospi, 20), "韓國綜合 20 日報酬");
add("hsi_ret20", "cross", L_Y, ret(hsi, 20), "恆生 20 日報酬");
const twd = ld("USDTWD");
add("usdtwd_chg20", "cross", L_F, ret(twd, 20), "台幣貶值幅度(USDTWD 20 日變化率)");
add("usdtwd_chg60", "cross", L_F, ret(twd, 60), "台幣貶值幅度(USDTWD 60 日變化率)");
add("wti_chg60", "cross", L_F, ret(ld("WTI").filter((r) => r[1] > 0), 60), "WTI 60 日變化率");
add("stlfsi", "cross", L_W, ld("STLFSI"), "聖路易金融壓力指數(週)");
add("nfci", "cross", L_W, ld("NFCI"), "芝加哥金融狀況指數 NFCI(週)");
// 資料起點較晚，只做單因子，不進 logistic
const gold = ld("GOLD"), cu = ld("COPPER");
add("gold_chg60", "cross", L_Y, ret(gold, 60), "黃金 60 日變化率(2000-08 起)", false);
add("copper_chg60", "cross", L_Y, ret(cu, 60), "銅 60 日變化率(2000-08 起)", false);
add("copper_gold_chg60", "cross", L_Y, ret(ratio(cu, gold), 60), "銅金比 60 日變化率(景氣敏感度, 2000-08 起)", false);
add("usd_broad_chg60", "cross", L_F, ret(ld("USD_BROAD"), 60), "美元廣義指數 60 日變化率(2006 起)", false);
add("btc_ret30", "cross", L_F, ret(ld("BTC"), 30), "比特幣 30 日報酬(2014-12 起)", false);
add("bund10_chg6m", "cross", L_M, chg(ld("BUND10"), 6), "德10年債 6 個月變動(月資料)", false);
add("jgb10_chg6m", "cross", L_M, chg(ld("JGB10"), 6), "日10年債 6 個月變動(月資料)", false);
add("gilt10_chg6m", "cross", L_M, chg(ld("GILT10"), 6), "英10年債 6 個月變動(月資料)", false);
add("kr10_chg6m", "cross", L_M, chg(ld("KR10"), 6), "韓10年債 6 個月變動(月資料)", false);

const X: Record<string, number[]> = {};
for (const f of feats) X[f.name] = asof(f.s, f.lag);

// ---------- 標籤 ----------
const H20 = 20, H60 = 60;
const fwd20 = close.map((c, i) => (i + H20 < N ? close[i + H20] / c - 1 : NaN));
const minDD60 = close.map((c, i) => {
  if (i + H60 >= N) return NaN;
  let m = Infinity;
  for (let k = 1; k <= H60; k++) m = Math.min(m, close[i + k]);
  return m / c - 1;
});
const iTrainEnd = dates.filter((d) => d <= TRAIN_END).length - 1; // 最後一個訓練日
const iTestStart = iTrainEnd + 1;
if (dates[iTestStart] < TEST_START) throw new Error("切分錯誤");
// 訓練樣本：標籤窗口必須全在訓練期內
const isTrain = (i: number) => i + H60 <= iTrainEnd;
const isTest = (i: number) => i >= iTestStart && !Number.isNaN(minDD60[i]);
const YDD = minDD60.map((v) => (Number.isNaN(v) ? NaN : v <= -0.1 ? 1 : 0)); // 主要目標：未來 60 日內最大回檔 ≥10%
const trainF20 = fwd20.filter((v, i) => isTrain(i) && !Number.isNaN(v)).sort((a, b) => a - b);
const q10 = trainF20[Math.floor(trainF20.length * 0.1)];
const YF20 = fwd20.map((v) => (Number.isNaN(v) ? NaN : v <= q10 ? 1 : 0)); // 次要目標：未來 20 日報酬落在訓練期最差 10%

// ---------- 工具 ----------
function auc(score: number[], y: number[], idx: number[]): number {
  const pts = idx.filter((i) => !Number.isNaN(score[i]) && !Number.isNaN(y[i])).map((i) => ({ s: score[i], y: y[i] }));
  pts.sort((a, b) => a.s - b.s);
  let rankSumPos = 0, nPos = 0, nNeg = 0;
  for (let i = 0; i < pts.length; ) {
    let j = i;
    while (j < pts.length && pts[j].s === pts[i].s) j++;
    const r = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (pts[k].y === 1) { rankSumPos += r; nPos++; } else nNeg++;
    i = j;
  }
  if (!nPos || !nNeg) return NaN;
  return (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, k) => a + k);
const trainIdx = range(0, iTrainEnd).filter(isTrain);
const testIdx = range(iTestStart, N - 1).filter(isTest);
const pct = (v: number, d = 1) => (Number.isFinite(v) ? (v * 100).toFixed(d) + "%" : "-");
const f2 = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "-");

const out: string[] = [];
const P = (s = "") => { out.push(s); console.log(s); };

// ---------- 0. 風波清單 ----------
type Ep = { peak: number; cross: number; trough: number; depth: number; end: number };
function episodes(th: number): Ep[] {
  const eps: Ep[] = [];
  let peak = 0, i = 1;
  while (i < N) {
    if (close[i] > close[peak]) { peak = i; i++; continue; }
    if (close[i] / close[peak] - 1 <= th) {
      const cross = i;
      let trough = i, j = i;
      while (j < N) {
        if (close[j] < close[trough]) trough = j;
        if (close[j] >= close[peak] || close[j] / close[trough] - 1 >= 0.1) break; // 新高或自谷底反彈 ≥10% 視為結束
        j++;
      }
      eps.push({ peak, cross, trough, depth: close[trough] / close[peak] - 1, end: Math.min(j, N - 1) });
      peak = j < N ? (close[j] >= close[peak] ? j : trough) : N - 1;
      // 反彈後重新計算峰值：取谷底後的最高點
      let mx = j; for (let k = trough; k <= Math.min(j, N - 1); k++) if (close[k] > close[mx]) mx = k;
      peak = Math.max(mx, trough);
      i = Math.max(j, peak) + 1;
      continue;
    }
    i++;
  }
  return eps;
}
const ep10 = episodes(-0.1);
P("# 長期總經回測表（analyze.ts 自動產生）");
P();
P(`加權指數 ${dates[0]} ～ ${dates[N - 1]}（${N} 日）。訓練 ≤${TRAIN_END}（標籤窗口全在訓練期內的樣本 ${trainIdx.length} 日），測試 ${TEST_START} 起（${testIdx.length} 日）。`);
P(`主要目標 YDD＝未來 60 個交易日內，加權自當日收盤最大回檔 ≥10%（「風波前夕」）。訓練期基準率 ${pct(trainIdx.reduce((a, i) => a + YDD[i], 0) / trainIdx.length)}、測試期基準率 ${pct(testIdx.reduce((a, i) => a + YDD[i], 0) / testIdx.length)}。`);
P(`次要目標 YF20＝未來 20 日報酬 ≤ ${pct(q10, 2)}（訓練期最差 10% 分位）。測試期基準率 ${pct(testIdx.reduce((a, i) => a + YF20[i], 0) / testIdx.length)}。`);
P();
P("## 風波清單（加權自前高回落 ≥10%，反彈 ≥10% 或創新高視為結束）");
P("| 前高日 | 跌破-10%日 | 谷底日 | 最大回檔 | 區間 |");
P("|---|---|---|---|---|");
for (const e of ep10) P(`| ${dates[e.peak]} | ${dates[e.cross]} | ${dates[e.trough]} | ${pct(e.depth)}${e.depth <= -0.2 ? " (≥20%)" : ""} | ${e.depth <= -0.2 ? "空頭" : "修正"} |`);
P();

// ---------- 1. 單因子 AUC ----------
P("## 單因子預測力（AUC；0.5＝無預測力。方向由訓練期決定後固定，測試期不重選）");
P("| 因子 | 說明 | 訓練 AUC(YDD) | 測試 AUC(YDD) | 測試 AUC(YF20) | 訓練有效日數 |");
P("|---|---|---|---|---|---|");
const dirOf: Record<string, 1 | -1> = {};
const rows: { n: string; text: string; sortKey: number }[] = [];
for (const f of feats) {
  const sc = X[f.name];
  const nTrain = trainIdx.filter((i) => !Number.isNaN(sc[i])).length;
  let a = auc(sc, YDD, trainIdx);
  let dir: 1 | -1 = 1;
  if (!Number.isFinite(a) || nTrain < 500) {
    // 訓練資料不足（<500 日）：以測試期可得的資料說明，方向以經濟直覺固定，不從測試期挑
    dir = f.name.match(/ma200_gap|ma60_gap|dd250|dd252|ret20|ret60|curve|chg60$/) && !/vix|usdtwd|wti|dgs10|usd_broad|bund|jgb|gilt|kr10/.test(f.name) ? -1 : 1;
  } else if (a < 0.5) { dir = -1; a = 1 - a; }
  dirOf[f.name] = dir;
  const sg = dir === 1 ? sc : sc.map((v) => -v);
  const aTr = auc(sg, YDD, trainIdx), aTe = auc(sg, YDD, testIdx), aTe2 = auc(sg, YF20, testIdx.filter((i) => !Number.isNaN(YF20[i])));
  rows.push({ n: f.name, sortKey: Number.isFinite(aTe) ? aTe : 0, text: `| ${f.name}${f.group === "own" ? " (台股自身)" : ""} | ${f.desc}（${dir === 1 ? "越高越危險" : "越低越危險"}） | ${f2(aTr, 3)}${nTrain < 500 ? "*" : ""} | ${f2(aTe, 3)} | ${f2(aTe2, 3)} | ${nTrain} |` });
}
rows.sort((a, b) => b.sortKey - a.sortKey);
for (const r of rows) P(r.text);
P("（* 訓練期有效資料 <500 日，訓練 AUC 僅供參考，方向依經濟直覺固定。）");
P();

// ---------- 2. logistic ----------
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
type Model = { names: string[]; mu: number[]; sd: number[]; w: number[]; b: number };
function fit(names: string[], target: number[], lam = 5): Model {
  const idx = trainIdx.filter((i) => names.every((n) => !Number.isNaN(X[n][i])) && !Number.isNaN(target[i]));
  const k = names.length;
  const mu = names.map((n) => idx.reduce((a, i) => a + X[n][i], 0) / idx.length);
  const sd = names.map((n, j) => Math.sqrt(idx.reduce((a, i) => a + (X[n][i] - mu[j]) ** 2, 0) / idx.length) || 1);
  const Z = idx.map((i) => names.map((n, j) => Math.max(-4, Math.min(4, (X[n][i] - mu[j]) / sd[j]))));
  const y = idx.map((i) => target[i]);
  let w = new Array(k + 1).fill(0); // 最後一個是截距
  for (let it = 0; it < 30; it++) {
    const g = new Array(k + 1).fill(0);
    const H = Array.from({ length: k + 1 }, () => new Array(k + 1).fill(0));
    for (let r = 0; r < Z.length; r++) {
      const z = [...Z[r], 1];
      let s = 0;
      for (let j = 0; j <= k; j++) s += w[j] * z[j];
      const p = 1 / (1 + Math.exp(-s));
      for (let j = 0; j <= k; j++) {
        g[j] += (p - y[r]) * z[j];
        for (let m = 0; m <= k; m++) H[j][m] += p * (1 - p) * z[j] * z[m];
      }
    }
    for (let j = 0; j < k; j++) { g[j] += lam * w[j]; H[j][j] += lam; }
    H[k][k] += 1e-6;
    const dw = solve(H, g);
    w = w.map((v, j) => v - dw[j]);
    if (Math.max(...dw.map(Math.abs)) < 1e-6) break;
  }
  return { names, mu, sd, w: w.slice(0, k), b: w[k] };
}
function predict(m: Model): number[] {
  return Array.from({ length: N }, (_, i) => {
    let s = m.b;
    for (let j = 0; j < m.names.length; j++) {
      const v = X[m.names[j]][i];
      if (Number.isNaN(v)) return NaN;
      s += m.w[j] * Math.max(-4, Math.min(4, (v - m.mu[j]) / m.sd[j]));
    }
    return 1 / (1 + Math.exp(-s));
  });
}
const smooth = (p: number[], n: number) => p.map((_, i) => {
  if (i < n - 1) return NaN;
  let s = 0; for (let k = 0; k < n; k++) { if (Number.isNaN(p[i - k])) return NaN; s += p[i - k]; }
  return s / n;
});
// 精簡版：只選「訓練期單因子 AUC 最高的 6 個」特徵 + 較強 L2（避免 27 特徵過擬合）
const trAuc = (n: string) => { const sg = dirOf[n] === 1 ? X[n] : X[n].map((v) => -v); return auc(sg, YDD, trainIdx); };
const eligible = feats.filter((f) => f.inLogit);
const top6 = (g: (f: Feat) => boolean) => eligible.filter(g).sort((a, b) => trAuc(b.name) - trAuc(a.name)).slice(0, 6).map((f) => f.name);
// 危險因子計數：每個因子以「訓練期 80 分位危險端」為門檻，計算同時亮燈的個數
const flagThr: Record<string, number> = {};
for (const f of eligible) { const sg = dirOf[f.name] === 1 ? 1 : -1; const v = trainIdx.map((i) => X[f.name][i] * sg).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b); flagThr[f.name] = v[Math.floor(v.length * 0.8)]; }
const countFlags = (g: (f: Feat) => boolean) => {
  const fs_ = eligible.filter(g);
  return Array.from({ length: N }, (_, i) => { let c = 0, ok = true; for (const f of fs_) { const v = X[f.name][i]; if (Number.isNaN(v)) { ok = false; break; } if (v * (dirOf[f.name] === 1 ? 1 : -1) >= flagThr[f.name]) c++; } return ok ? c / fs_.length : NaN; });
};
const logitNames = feats.filter((f) => f.inLogit);
const ownN = logitNames.filter((f) => f.group === "own").map((f) => f.name);
const crossN = logitNames.filter((f) => f.group === "cross").map((f) => f.name);
const mAll = fit([...ownN, ...crossN], YDD);
const mOwn = fit(ownN, YDD);
const mCross = fit(crossN, YDD);
const pAll = smooth(predict(mAll), 5), pOwn = smooth(predict(mOwn), 5), pCross = smooth(predict(mCross), 5);

P("## Logistic 迴歸（目標 YDD，L2 λ=5，只用 ≤2015 訓練，特徵經訓練期標準化並截尾 ±4σ；機率取 5 日平均）");
P("| 模型 | 特徵數 | 訓練 AUC | 測試 AUC(YDD) | 測試 AUC(YF20) |");
P("|---|---|---|---|---|");
const models: [string, Model, number[]][] = [["台股自身(own)", mOwn, pOwn], ["跨資產(cross，不含台股自身)", mCross, pCross], ["全部(own+cross)", mAll, pAll]];
const top6Cross = top6((f) => f.group === "cross"), top6All = top6(() => true);
const mC6 = fit(top6Cross, YDD, 20), mA6 = fit(top6All, YDD, 20);
const pC6 = smooth(predict(mC6), 5), pA6 = smooth(predict(mA6), 5);
const cntCross = smooth(countFlags((f) => f.group === "cross"), 5), cntAll = smooth(countFlags(() => true), 5);
models.push(["精簡跨資產(訓練期單因子 AUC 前 6：" + top6Cross.join(",") + ")", mC6, pC6], ["精簡全部(前 6：" + top6All.join(",") + ")", mA6, pA6]);

for (const [n, m, p] of models) P(`| ${n} | ${m.names.length} | ${f2(auc(p, YDD, trainIdx), 3)} | ${f2(auc(p, YDD, testIdx), 3)} | ${f2(auc(p, YF20, testIdx.filter((i) => !Number.isNaN(YF20[i]))), 3)} |`);
P();
P("全部模型係數（標準化後，正＝增加風波機率）：");
P("| 特徵 | 係數 |");
P("|---|---|");
[...mAll.names.map((n, j) => [n, mAll.w[j]] as [string, number])].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).forEach(([n, w]) => P(`| ${n} | ${f2(w, 3)} |`));
P();

// ---------- 3. 策略 ----------
const tw50 = ld("TW0050");
const m50 = new Map(tw50);
const r50 = dates.map((d, i) => (i + 1 < N && m50.has(d) && m50.has(dates[i + 1]) ? m50.get(dates[i + 1])! / m50.get(d)! - 1 : NaN)); // 第 i 日收盤持有到 i+1 的報酬
const rTw = close.map((c, i) => (i + 1 < N ? close[i + 1] / c - 1 : NaN));
function runStrategy(pos: number[], rr: number[], from: number, to: number) {
  let eq = 1, peak = 1, mdd = 0, prev = pos[from - 1] ?? 1, expo = 0, cnt = 0, turn = 0;
  const daily: number[] = [];
  for (let i = from; i <= to; i++) {
    if (Number.isNaN(rr[i])) continue;
    const p = Number.isNaN(pos[i]) ? 1 : pos[i];
    const cost = COST_PER_SIDE * Math.abs(p - prev);
    turn += Math.abs(p - prev);
    prev = p;
    const r = p * rr[i] - cost;
    eq *= 1 + r;
    daily.push(r);
    peak = Math.max(peak, eq);
    mdd = Math.min(mdd, eq / peak - 1);
    expo += p; cnt++;
  }
  const yrs = cnt / 252;
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const sd = Math.sqrt(daily.reduce((a, b) => a + (b - mean) ** 2, 0) / (daily.length - 1));
  return { cagr: Math.pow(eq, 1 / yrs) - 1, mdd, sharpe: (mean / sd) * Math.sqrt(252), expo: expo / cnt, total: eq - 1, turn: turn / yrs };
}
function posFrom(sig: boolean[], def: number): number[] { return sig.map((s) => (s ? def : 1)); }
// 在訓練期挑閾值：對訓練期的加權價格報酬，找夏普最高的「訊號開啟日占比」分位
function pickThr(p: number[], def: number): number {
  const vals = trainIdx.map((i) => p[i]).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  let best = { sharpe: -Infinity, thr: vals[Math.floor(vals.length * 0.8)] };
  for (const q of [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]) {
    const thr = vals[Math.floor(vals.length * q)];
    const pos = posFrom(p.map((v) => !Number.isNaN(v) && v >= thr), def);
    const r = runStrategy(pos, rTw, trainIdx[0] + 5, iTrainEnd);
    if (r.sharpe > best.sharpe) best = { sharpe: r.sharpe, thr };
  }
  return best.thr;
}
const firstTest = iTestStart;
const lastTest = N - 2;
type Strat = { name: string; sig: boolean[]; note: string };
const strats: Strat[] = [];
const ownMa200 = X["tw_ma200_gap"].map((v) => !Number.isNaN(v) && v < 0);
const ownMa60 = X["tw_ma60_gap"].map((v) => !Number.isNaN(v) && v < 0);
const vixHi = X["vix"].map((v) => !Number.isNaN(v) && v >= 25);
strats.push({ name: "台股自身：跌破 200 日線", sig: ownMa200, note: "規則固定，無參數" });
strats.push({ name: "台股自身：跌破季線(60日)", sig: ownMa60, note: "規則固定，無參數" });
strats.push({ name: "VIX ≥ 25", sig: vixHi, note: "規則固定(業界常用門檻)，未用測試期調整" });
const thrCache: Record<string, number> = {};
const mk = (name: string, p: number[], def: number) => {
  const thr = pickThr(p, def);
  thrCache[name] = thr;
  return { name, sig: p.map((v) => !Number.isNaN(v) && v >= thr), note: `訓練期挑的閾值 P≥${f2(thr, 3)}` };
};
strats.push(mk("Logistic(台股自身)", pOwn, 0.5));
strats.push(mk("Logistic(跨資產)", pCross, 0.5));
strats.push(mk("Logistic(全部)", pAll, 0.5));
strats.push(mk("精簡 Logistic(跨資產 前6)", pC6, 0.5));
strats.push(mk("精簡 Logistic(全部 前6)", pA6, 0.5));
strats.push(mk("危險因子計數(跨資產)", cntCross, 0.5));
strats.push(mk("危險因子計數(全部)", cntAll, 0.5));
const sigCross = strats[4].sig;
strats.push({ name: "跨資產 Logistic 且 跌破季線", sig: sigCross.map((s, i) => s && ownMa60[i]), note: "兩者同時成立才減碼" });
strats.push({ name: "跨資產 Logistic 或 跌破200日線", sig: sigCross.map((s, i) => s || ownMa200[i]), note: "任一成立就減碼" });

const results: { name: string; def: number; r: ReturnType<typeof runStrategy>; rt: ReturnType<typeof runStrategy>; on: number }[] = [];
const bh = runStrategy(new Array(N).fill(1), r50, firstTest, lastTest);
const bhTw = runStrategy(new Array(N).fill(1), rTw, firstTest, lastTest);
P(`## 策略比較（${dates[firstTest]} ～ ${dates[lastTest]}；減碼＝訊號開啟日改持 0% 或 50%，次一日生效；單邊成本 ${pct(COST_PER_SIDE, 2)}；標的 0050 還原價，括號為加權價格指數（無股息）`);
P("| 策略 | 減碼到 | 年化報酬 | 最大回撤 | 夏普 | 平均持股 | 年換手 | 訊號開啟占比 |");
P("|---|---|---|---|---|---|---|---|");
P(`| 買進持有 0050 | - | ${pct(bh.cagr)}（${pct(bhTw.cagr)}） | ${pct(bh.mdd)}（${pct(bhTw.mdd)}） | ${f2(bh.sharpe)}（${f2(bhTw.sharpe)}） | 100% | 0 | - |`);
for (const s of strats) {
  for (const def of [0.5, 0]) {
    const pos = posFrom(s.sig, def);
    const r = runStrategy(pos, r50, firstTest, lastTest);
    const rt = runStrategy(pos, rTw, firstTest, lastTest);
    const on = s.sig.slice(firstTest, lastTest + 1).filter(Boolean).length / (lastTest - firstTest + 1);
    results.push({ name: s.name, def, r, rt, on });
    P(`| ${s.name} | ${def * 100}% | ${pct(r.cagr)}（${pct(rt.cagr)}） | ${pct(r.mdd)}（${pct(rt.mdd)}） | ${f2(r.sharpe)}（${f2(rt.sharpe)}） | ${pct(r.expo, 0)} | ${f2(r.turn, 1)} | ${pct(on, 0)} |`);
  }
}
P();
P("閾值／規則說明：" + strats.map((s) => `${s.name}＝${s.note}`).join("；"));
P();
// 同期訓練期（只供過擬合對照）
const trStart = trainIdx[0] + 5;
const bhTr = runStrategy(new Array(N).fill(1), rTw, trStart, iTrainEnd);
P(`對照：訓練期(${dates[trStart]}～${dates[iTrainEnd]})加權買進持有 年化 ${pct(bhTr.cagr)}、最大回撤 ${pct(bhTr.mdd)}、夏普 ${f2(bhTr.sharpe)}；各策略訓練期表現（減碼 50%）：`);
P("| 策略 | 年化 | 最大回撤 | 夏普 |");
P("|---|---|---|---|");
for (const s of strats) { const r = runStrategy(posFrom(s.sig, 0.5), rTw, trStart, iTrainEnd); P(`| ${s.name} | ${pct(r.cagr)} | ${pct(r.mdd)} | ${f2(r.sharpe)} |`); }
P();

// ---------- 4. 風波命中 / 誤報 ----------
P("## 訊號對風波的命中率與領先時間（測試期）");
P("跌破-10%日之前最多 20 個交易日、至前高日止開始計，訊號最早開啟日到「跌破-10%日」的領先交易日數；負值表示訊號在跌破之後才開（太慢）；「-」＝跌破前未開。");
const testEps = ep10.filter((e) => dates[e.cross] >= TEST_START);
P("| 風波(前高→谷底，深度) | " + strats.map((s) => s.name).join(" | ") + " |");
P("|---|" + strats.map(() => "---").join("|") + "|");
for (const e of testEps) {
  const cells = strats.map((s) => {
    for (let i = Math.max(0, e.peak - 20); i <= e.cross; i++) if (s.sig[i]) return `${e.cross - i}`;
    for (let i = e.cross; i <= e.trough; i++) if (s.sig[i]) return `${e.cross - i}`;
    return "-";
  });
  P(`| ${dates[e.peak]}→${dates[e.trough]} (${pct(e.depth)}) | ${cells.join(" | ")} |`);
}
P();
P("誤報分析（訊號連續開啟段，間隔 <5 日合併；若該段開始後 60 個交易日內加權回檔 ≥10% 視為命中，否則誤報）：");
P("| 訊號 | 開啟段數 | 命中段 | 誤報段 | 誤報率 | 日度精確率 P(風波前夕|訊號) | 召回 P(訊號|風波前夕) | 基準率 | Lift |");
P("|---|---|---|---|---|---|---|---|---|");
for (const s of strats) {
  const runs: number[] = [];
  let last = -99, inRun = false;
  for (let i = firstTest; i <= lastTest; i++) {
    if (s.sig[i]) { if (!inRun && i - last >= 5) runs.push(i); inRun = true; last = i; } else inRun = false;
  }
  const hit = runs.filter((i) => !Number.isNaN(minDD60[i]) && minDD60[i] <= -0.1).length;
  const valid = runs.filter((i) => !Number.isNaN(minDD60[i])).length;
  const onDays = testIdx.filter((i) => s.sig[i]);
  const prec = onDays.length ? onDays.reduce((a, i) => a + YDD[i], 0) / onDays.length : NaN;
  const evDays = testIdx.filter((i) => YDD[i] === 1);
  const rec = evDays.length ? evDays.filter((i) => s.sig[i]).length / evDays.length : NaN;
  const base = testIdx.reduce((a, i) => a + YDD[i], 0) / testIdx.length;
  P(`| ${s.name} | ${runs.length} | ${hit} | ${valid - hit} | ${pct(valid ? (valid - hit) / valid : NaN, 0)} | ${pct(prec)} | ${pct(rec)} | ${pct(base)} | ${f2(prec / base)} |`);
}
P();

// ---------- 5. 目前讀數 ----------
const iNow = N - 1;
P(`## 目前讀數（台股最新日 ${dates[iNow]}；跨資產採已套用延遲的最新值）`);
P("| 因子 | 現值 | 資料日 | 歷史分位(1998 起) | 危險方向 | 目前是否在危險區(≥訓練期 80 分位危險端) |");
P("|---|---|---|---|---|---|");
for (const f of feats) {
  const v = X[f.name][iNow];
  if (Number.isNaN(v)) continue;
  const lim = shiftDate(dates[iNow], f.lag);
  const lastObs = [...f.s].reverse().find((r) => r[0] <= lim);
  const sg = dirOf[f.name] === 1 ? 1 : -1;
  const hist = X[f.name].slice(0, iNow + 1).filter((x) => !Number.isNaN(x)).map((x) => x * sg).sort((a, b) => a - b);
  const rank = hist.filter((x) => x <= v * sg).length / hist.length;
  const trainv = trainIdx.map((i) => X[f.name][i] * sg).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  const thr80 = trainv.length ? trainv[Math.floor(trainv.length * 0.8)] : NaN;
  P(`| ${f.name} | ${f2(v, 3)} | ${lastObs?.[0] ?? "-"} | ${pct(sg === 1 ? rank : 1 - rank, 0)} | ${dirOf[f.name] === 1 ? "高" : "低"} | ${Number.isFinite(thr80) ? (v * sg >= thr80 ? "是" : "否") : "-"} |`);
}
const hy = ld("HYOAS");
P(`\n高收益債信用利差 HYOAS（免費歷史僅 ${hy[0][0]} 起 ${hy.length} 筆，不進模型）最新 ${hy[hy.length - 1][0]}：${f2(hy[hy.length - 1][1])}%。`);
P("\n模型訊號最新狀態：");
P("| 訊號 | 現在是否減碼 | 最近連續開啟日數 |");
P("|---|---|---|");
for (const s of strats) { let c = 0; for (let i = iNow; i >= 0 && s.sig[i]; i--) c++; P(`| ${s.name} | ${s.sig[iNow] ? "是" : "否"} | ${c} |`); }
P(`\n全部模型風險機率(5日平均)：${f2(pAll[iNow], 3)}（訓練期 P≥${f2(thrCache["Logistic(全部)"], 3)} 即減碼）；跨資產模型 ${f2(pCross[iNow], 3)}（閾值 ${f2(thrCache["Logistic(跨資產)"], 3)}）；台股自身模型 ${f2(pOwn[iNow], 3)}（閾值 ${f2(thrCache["Logistic(台股自身)"], 3)}）。`);
P();
// 近 90 日狀態
P("近 8 週(每週最後一個交易日)訊號歷程：");
P("| 日期 | 加權 | 距250日高 | " + strats.map((s) => s.name).join(" | ") + " |");
P("|---|---|---|" + strats.map(() => "---").join("|") + "|");
for (let k = 8; k >= 0; k--) {
  const i = iNow - k * 5;
  P(`| ${dates[i]} | ${f2(close[i], 0)} | ${pct(X["tw_dd250"][i])} | ${strats.map((s) => (s.sig[i] ? "●" : "○")).join(" | ")} |`);
}
P();
// 資料來源表
P("## 資料來源與期間");
P("| 序列 | 說明 | 起 | 迄 | 筆數 | 來源 |");
P("|---|---|---|---|---|---|");
for (const s of SERIES) {
  const d = loadSeries(s.id);
  if (!d?.length) { P(`| ${s.id} | ${s.desc} | - | - | 0 | 抓取失敗 |`); continue; }
  P(`| ${s.id} | ${s.desc} | ${d[0][0]} | ${d[d.length - 1][0]} | ${d.length} | ${s.kind === "fred" ? `FRED ${s.code}（https://fred.stlouisfed.org/series/${s.code}）` : `Yahoo Finance ${s.code}（chart API）`} |`);
}

fs.writeFileSync(path.join(process.cwd(), "docs", "backtest", "2026-12-macro-regime-tables.md"), out.join("\n") + "\n");
