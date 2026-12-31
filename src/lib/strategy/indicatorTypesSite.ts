import type { IndicatorType } from "./indicatorCatalog";
import { HOLDING_TEXT, MARKET_GAUGE_OPTIONS, NO_DATA, OP_OPTIONS, RATING_FACETS, STOCK_GAUGE_OPTIONS, evalGauge, facetLabel, fmt, gaugeLabel, n, opText, verdictLabel } from "./indicatorHelpers";

/** 參考指標定義：本站評等、五檔、大盤與個股儀表（2026-12-31 從 indicatorCatalog.ts 拆出；INDICATOR_TYPES 依 技術面→籌碼基本面→本站 的順序合併，順序即畫面順序）。 */
export const SITE_INDICATOR_TYPES: IndicatorType[] = [
  {
    id: "site_rating",
    label: "本站綜合評等",
    group: "本站",
    description: "本站綜合評等（技術、籌碼、基本、財報、消息五面向，程式計算、與個股頁相同）的結論。",
    params: [
      {
        key: "code",
        label: "結論",
        type: "select",
        default: "buy",
        options: [
          { value: "buy", label: "建議買進" },
          { value: "avoid", label: "建議先不要買" },
        ],
      },
    ],
    needs: ["rating"],
    describe: (p) => `本站評等為「${p.code === "avoid" ? "建議先不要買" : "建議買進"}」`,
    evaluate(ctx, p) {
      if (!ctx.ratingCode) return NO_DATA;
      // 「等回檔」已併入建議買進（siteRating.ts 二分結論）
      const isBuy = ctx.ratingCode === "buy" || ctx.ratingCode === "buy-on-pullback";
      return { pass: p.code === "avoid" ? !isBuy : isBuy, detail: `本站評等：${isBuy ? "建議買進" : "建議先不要買"}` };
    },
  },
  {
    id: "rating_facet",
    label: "本站評等・單一面向",
    group: "本站",
    description:
      "本站綜合評等五個計分面向（技術、籌碼、持股結構、估值、財報）其中一個的結論：支持／中性／不支持（程式依當天資料判斷，跟個股頁的評等同一份）。「AI 策略」買進門檻就是用這些面向組成的，可以單獨拿來加減。",
    params: [
      {
        key: "facet",
        label: "面向",
        type: "select",
        default: "tech",
        options: RATING_FACETS.map((f) => ({ value: f.value, label: f.label })),
      },
      {
        key: "verdict",
        label: "條件",
        type: "select",
        default: "support",
        options: [
          { value: "support", label: "支持" },
          { value: "notAgainst", label: "不是「不支持」（支持、中性或無資料都算）" },
          { value: "against", label: "不支持" },
        ],
      },
    ],
    needs: ["rating"],
    describe: (p) => `本站${facetLabel(p.facet)}${verdictLabel(p.verdict)}`,
    evaluate(ctx, p) {
      const d = ctx.ratingDetail;
      if (!d) return NO_DATA;
      const prefix = RATING_FACETS.find((f) => f.value === p.facet)?.prefix ?? "技術面";
      const f = d.facets.find((x) => x.name.startsWith(prefix));
      const v = f?.verdict ?? "無資料";
      const pass = p.verdict === "against" ? v === "不支持" : p.verdict === "notAgainst" ? v !== "不支持" : v === "支持";
      return { pass, detail: `${facetLabel(p.facet)}：${v}` };
    },
  },
  {
    id: "rating_facet_count",
    label: "本站評等・支持／不支持面向數",
    group: "本站",
    description:
      "五個計分面向（技術、籌碼、持股結構、估值、財報）裡「支持」或「不支持」的個數。本站「建議買進」的體質門檻是支持至少 2 個、不支持最多 1 個；持有中不支持達 2 個以上會建議減碼。",
    params: [
      {
        key: "kind",
        label: "數哪一種",
        type: "select",
        default: "support",
        options: [
          { value: "support", label: "支持的面向數" },
          { value: "against", label: "不支持的面向數" },
        ],
      },
      {
        key: "op",
        label: "條件",
        type: "select",
        default: "gte",
        options: [
          { value: "gte", label: "至少" },
          { value: "lte", label: "最多" },
        ],
      },
      { key: "n", label: "個數", type: "number", default: 2, min: 0, max: 5 },
    ],
    needs: ["rating"],
    describe: (p) => `本站評等${p.kind === "against" ? "不支持" : "支持"}的面向${p.op === "lte" ? "最多" : "至少"} ${n(p.n, 2)} 個（共 5 個）`,
    evaluate(ctx, p) {
      const d = ctx.ratingDetail;
      if (!d) return NO_DATA;
      const v = p.kind === "against" ? d.againstCount : d.supportCount;
      const pass = p.op === "lte" ? v <= n(p.n, 2) : v >= n(p.n, 2);
      return { pass, detail: `支持 ${d.supportCount} 個、不支持 ${d.againstCount} 個（共 5 個面向）` };
    },
  },
  {
    id: "rating_price_frame",
    label: "本站價位框架（支撐／破底）",
    group: "本站",
    description:
      "本站用均線與近期高低點算出的支撐區（買點區間）。「破底」＝現價已跌破所有均線與近期低點、下方沒有支撐，本站這時一律不建議買進、持有中建議出場；「貼近支撐區」＝現價不高於支撐區上緣 N%（不追高）。",
    params: [
      {
        key: "cond",
        label: "條件",
        type: "select",
        default: "notBroken",
        options: [
          { value: "notBroken", label: "未破底（現價下方還有支撐）" },
          { value: "broken", label: "已破底（跌破所有均線與近期低點）" },
          { value: "nearZone", label: "現價貼近支撐區（不高於支撐區上緣 N%）" },
        ],
      },
      { key: "pct", label: "貼近的範圍（只對「貼近支撐區」有效）", type: "number", default: 3, min: 0, max: 30, step: 0.5, unit: "%" },
    ],
    needs: ["rating"],
    describe: (p) =>
      p.cond === "broken" ? "本站價位框架：已破底" : p.cond === "nearZone" ? `現價不高於本站支撐區上緣 ${n(p.pct, 3)}%` : "本站價位框架：未破底（下方還有支撐）",
    evaluate(ctx, p) {
      const d = ctx.ratingDetail;
      if (!d) return NO_DATA;
      const zone = d.zoneLow != null && d.zoneHigh != null ? `支撐區 ${fmt(d.zoneLow)}～${fmt(d.zoneHigh)}` : d.brokeDown ? "已破底、沒有支撐區" : "日K不足、沒有算出支撐區";
      if (p.cond === "broken") return { pass: d.brokeDown, detail: `現價 ${fmt(d.price)}，${zone}` };
      if (p.cond === "nearZone") {
        if (d.zoneHigh == null) return { pass: false, detail: `現價 ${fmt(d.price)}，${zone}` };
        const above = ((d.price - d.zoneHigh) / d.zoneHigh) * 100;
        return { pass: above <= n(p.pct, 3), detail: `現價 ${fmt(d.price)}，${zone}（高於上緣 ${fmt(above, 1)}%）` };
      }
      return { pass: !d.brokeDown, detail: `現價 ${fmt(d.price)}，${zone}` };
    },
  },
  {
    id: "rating_holding",
    label: "本站持有中建議",
    group: "本站",
    description:
      "本站對「已經持有」的人的建議：可分批加碼、續抱、建議減碼（不支持面向 ≥ 2）、建議出場（破底）。適合當賣出條件。",
    params: [
      {
        key: "code",
        label: "建議",
        type: "select",
        default: "exitOrReduce",
        options: [
          { value: "exitOrReduce", label: "建議出場或減碼" },
          { value: "exit", label: "建議出場" },
          { value: "reduce", label: "建議減碼" },
          { value: "hold", label: "續抱" },
          { value: "add", label: "可分批加碼" },
        ],
      },
    ],
    needs: ["rating"],
    describe: (p) => `本站持有中建議為「${HOLDING_TEXT[String(p.code)] ?? "建議出場或減碼"}」`,
    evaluate(ctx, p) {
      const d = ctx.ratingDetail;
      if (!d) return NO_DATA;
      const pass = p.code === "exitOrReduce" ? d.holdingCode === "exit" || d.holdingCode === "reduce" : d.holdingCode === p.code;
      return { pass, detail: `持有中建議：${HOLDING_TEXT[d.holdingCode]}` };
    },
  },
  {
    id: "rating_confidence",
    label: "本站把握程度",
    group: "本站",
    description:
      "本站對「建議買進」的把握程度：高＝大盤不偏弱且已連續 3 個交易日以上建議買進；低＝大盤偏弱且剛轉為建議買進（2 天內）；其餘為中。今日建議名單就是依這個排序（高的排前面）。不是建議買進的股票沒有把握程度（條件不成立）。",
    params: [
      {
        key: "min",
        label: "至少",
        type: "select",
        default: "mid",
        options: [
          { value: "high", label: "高" },
          { value: "mid", label: "中以上" },
          { value: "low", label: "低以上（只要是建議買進）" },
        ],
      },
    ],
    needs: ["rating"],
    describe: (p) => `本站把握程度${p.min === "high" ? "為高" : p.min === "low" ? "低以上（建議買進）" : "中以上"}`,
    evaluate(ctx, p) {
      const d = ctx.ratingDetail;
      if (!d) return NO_DATA;
      if (!d.confidence) return { pass: false, detail: "不是建議買進，沒有把握程度" };
      const rank = { 高: 0, 中: 1, 低: 2 }[d.confidence];
      const need = p.min === "high" ? 0 : p.min === "low" ? 2 : 1;
      return { pass: rank <= need, detail: `本站把握程度：${d.confidence}` };
    },
  },
  {
    id: "order_book",
    label: "即時五檔（委買委賣力道）",
    group: "即時盤",
    description:
      "盤中最佳五檔的委買量合計與委賣量合計相比，看買盤或賣壓哪邊強（當沖參考）。只有盤中即時判斷才有資料：即時提醒（可每 5 秒檢查）與策略疊圖的最新一天；模擬倉收盤後判斷與歷史日子沒有五檔，這個條件會視為資料不足。",
    params: [
      {
        key: "side",
        label: "條件",
        type: "select",
        default: "bid",
        options: [
          { value: "bid", label: "買盤強：委買量 ÷ 委賣量 ≥ 倍數" },
          { value: "ask", label: "賣壓重：委賣量 ÷ 委買量 ≥ 倍數" },
        ],
      },
      { key: "ratio", label: "倍數", type: "number", default: 1.5, min: 1, max: 10, step: 0.1, unit: "倍" },
    ],
    needs: ["orderbook"],
    twOnly: true,
    describe: (p) => `五檔${p.side === "ask" ? "委賣量是委買量" : "委買量是委賣量"}的 ${fmt(n(p.ratio, 1.5), 1)} 倍以上`,
    evaluate(ctx, p) {
      const b = ctx.orderBook;
      if (!b || (b.bidTotal === 0 && b.askTotal === 0)) return { pass: null, detail: "沒有即時五檔（只在盤中即時判斷時有）" };
      const ratio = n(p.ratio, 1.5);
      const detail = `五檔委買 ${b.bidTotal} 張／委賣 ${b.askTotal} 張`;
      // 一邊是 0（漲停鎖住沒人賣、跌停鎖住沒人買）：該邊視為無限強
      const v = p.side === "ask" ? (b.bidTotal ? b.askTotal / b.bidTotal : Infinity) : b.askTotal ? b.bidTotal / b.askTotal : Infinity;
      return { pass: v >= ratio, detail };
    },
  },
  {
    id: "market_gauge",
    label: "市場儀表分數（恐懼、散戶、主力、融資券）",
    group: "本站",
    description:
      "首頁市場儀表的 0～100 分數（程式計算、與首頁儀表相同）：恐懼指數（0 極恐懼、100 極貪婪）、散戶指數、主力動向、融資使用率、融券使用率。全市場同一個分數，所有股票共用。只有目前的分數、沒有逐日歷史：模擬倉、提醒、智能清單可用，回測時列為「不能回測的指標」；分數暫缺時條件視為不成立。",
    params: [
      { key: "gauge", label: "儀表", type: "select", default: "fear", options: MARKET_GAUGE_OPTIONS },
      { key: "op", label: "比較", type: "select", default: "lt", options: OP_OPTIONS },
      { key: "value", label: "門檻（0～100）", type: "number", default: 30, min: 0, max: 100, step: 1, unit: "分" },
    ],
    needs: ["marketGauge"],
    describe: (p) => `${gaugeLabel(MARKET_GAUGE_OPTIONS, p.gauge)}${opText(p.op)} ${fmt(n(p.value, 30), 0)} 分`,
    evaluate: (ctx, p) => evalGauge(ctx.marketGauges, MARKET_GAUGE_OPTIONS, p),
  },
  {
    id: "stock_gauge",
    label: "個股儀表分數（散戶、主力、融資券、比較指數、推薦度）",
    group: "本站",
    description:
      "個股頁儀表的 0～100 分數（程式計算、與個股頁相同）：散戶指數、主力動向、融資使用率、融券使用率、比較指數（相對大盤強弱，50＝跟大盤一樣）、推薦度（本站評等換算）。只有目前的分數、沒有逐日歷史：模擬倉、提醒、智能清單可用，回測時列為「不能回測的指標」；分數暫缺（例如美股沒有融資券）時條件視為不成立。",
    params: [
      { key: "gauge", label: "儀表", type: "select", default: "recommend", options: STOCK_GAUGE_OPTIONS },
      { key: "op", label: "比較", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "value", label: "門檻（0～100）", type: "number", default: 60, min: 0, max: 100, step: 1, unit: "分" },
    ],
    needs: ["stockGauge"],
    describe: (p) => `${gaugeLabel(STOCK_GAUGE_OPTIONS, p.gauge)}${opText(p.op)} ${fmt(n(p.value, 60), 0)} 分`,
    evaluate: (ctx, p) => evalGauge(ctx.stockGauges, STOCK_GAUGE_OPTIONS, p),
  },
];
