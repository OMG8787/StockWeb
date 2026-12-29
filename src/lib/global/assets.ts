/**
 * 全球市場清單（純資料）：各國股市、加密貨幣、貴金屬、能源、農產品、工業金屬、債券、匯率、波動率。
 * 2026-12-24 使用者（Muse 轉述）：網站看不到各國股市與比特幣、黃金等資料，要有圖表。
 * 代號都是 2026-12-24 用 Yahoo 日 K 端點實際抓過有資料的（免費、不需金鑰）。
 * 加新項目：在這裡加一筆，頁面、API、疊圖都會自動帶到；key 上線後不要改（疊圖網址與快取用）。
 */
export const ASSET_GROUPS = {
  equity: "各國股市",
  crypto: "加密貨幣",
  metal: "貴金屬",
  energy: "能源",
  agri: "農產品",
  industrial: "工業金屬",
  bond: "債券殖利率",
  fx: "匯率",
  vol: "波動率",
} as const;
export type AssetGroup = keyof typeof ASSET_GROUPS;

export interface AssetDef {
  key: string;
  symbol: string;
  name: string;
  group: AssetGroup;
  /** 顯示單位（指數是「點」） */
  unit: string;
  /** 股市指數成分股的計價幣別 */
  currency?: string;
  /** 數值本身就是百分比（殖利率）：變化用「百分點」，不用漲跌幅 */
  isRate?: boolean;
  /** 上漲／下跌時對台股「通常」的影響（一般關係，不保證每次成立）；不寫＝只當參考 */
  tw?: { up: [Impact, string]; down: [Impact, string] };
}
export type Impact = "利多" | "利空" | "有利有弊";

const follow = (why: string): AssetDef["tw"] => ({ up: ["利多", `${why}走強，通常帶動台股氣氛`], down: ["利空", `${why}走弱，通常拖累台股氣氛`] });

export const ASSETS: AssetDef[] = [
  { key: "taiex", symbol: "^TWII", name: "台灣加權", group: "equity", unit: "點", currency: "新台幣" },
  { key: "dji", symbol: "^DJI", name: "美國道瓊", group: "equity", unit: "點", currency: "美元", tw: follow("美股") },
  { key: "spx", symbol: "^GSPC", name: "美國 S&P 500", group: "equity", unit: "點", currency: "美元", tw: follow("美股") },
  { key: "ixic", symbol: "^IXIC", name: "美國那斯達克", group: "equity", unit: "點", currency: "美元", tw: follow("美國科技股") },
  { key: "sox", symbol: "^SOX", name: "美國費城半導體", group: "equity", unit: "點", currency: "美元", tw: follow("半導體股（台股權值最大的族群）") },
  { key: "hsi", symbol: "^HSI", name: "香港恒生", group: "equity", unit: "點", currency: "港幣" },
  { key: "n225", symbol: "^N225", name: "日本日經 225", group: "equity", unit: "點", currency: "日圓" },
  { key: "ks11", symbol: "^KS11", name: "韓國 KOSPI", group: "equity", unit: "點", currency: "韓元", tw: follow("同樣以半導體為主的韓股") },
  { key: "sse", symbol: "000001.SS", name: "中國上證", group: "equity", unit: "點", currency: "人民幣" },
  { key: "szse", symbol: "399001.SZ", name: "中國深證成指", group: "equity", unit: "點", currency: "人民幣" },
  { key: "sensex", symbol: "^BSESN", name: "印度 Sensex", group: "equity", unit: "點", currency: "印度盧比" },
  { key: "sti", symbol: "^STI", name: "新加坡海峽時報", group: "equity", unit: "點", currency: "新加坡幣" },
  { key: "asx", symbol: "^AXJO", name: "澳洲 ASX 200", group: "equity", unit: "點", currency: "澳幣" },
  { key: "ftse", symbol: "^FTSE", name: "英國 FTSE 100", group: "equity", unit: "點", currency: "英鎊" },
  { key: "dax", symbol: "^GDAXI", name: "德國 DAX", group: "equity", unit: "點", currency: "歐元" },
  { key: "cac", symbol: "^FCHI", name: "法國 CAC 40", group: "equity", unit: "點", currency: "歐元" },
  { key: "stoxx", symbol: "^STOXX50E", name: "歐洲 STOXX 50", group: "equity", unit: "點", currency: "歐元" },
  { key: "tsx", symbol: "^GSPTSE", name: "加拿大 TSX", group: "equity", unit: "點", currency: "加幣" },
  { key: "bvsp", symbol: "^BVSP", name: "巴西 Bovespa", group: "equity", unit: "點", currency: "巴西里拉" },

  { key: "btc", symbol: "BTC-USD", name: "比特幣", group: "crypto", unit: "美元", tw: { up: ["利多", "市場願意冒險，對成長股氣氛偏正面"], down: ["利空", "市場避開風險，對成長股氣氛偏負面"] } },
  { key: "eth", symbol: "ETH-USD", name: "以太坊", group: "crypto", unit: "美元" },
  { key: "sol", symbol: "SOL-USD", name: "Solana", group: "crypto", unit: "美元" },
  { key: "bnb", symbol: "BNB-USD", name: "BNB", group: "crypto", unit: "美元" },

  { key: "gold", symbol: "GC=F", name: "黃金", group: "metal", unit: "美元／盎司", tw: { up: ["有利有弊", "常代表避險需求升高或美元轉弱，要搭配 VIX 與美元一起看"], down: ["有利有弊", "避險需求下降或美元轉強，要搭配 VIX 與美元一起看"] } },
  { key: "silver", symbol: "SI=F", name: "白銀", group: "metal", unit: "美元／盎司" },
  { key: "platinum", symbol: "PL=F", name: "鉑金", group: "metal", unit: "美元／盎司" },

  { key: "brent", symbol: "BZ=F", name: "布蘭特原油", group: "energy", unit: "美元／桶", tw: { up: ["利空", "航空、運輸成本上升，通膨壓力增加；油品股受惠"], down: ["利多", "航空、運輸成本下降，通膨壓力減輕；塑化、油品可能有庫存損失與售價壓力"] } },
  { key: "wti", symbol: "CL=F", name: "WTI 原油", group: "energy", unit: "美元／桶", tw: { up: ["利空", "航空、運輸成本上升，通膨壓力增加；油品股受惠"], down: ["利多", "航空、運輸成本下降，通膨壓力減輕；塑化、油品可能有庫存損失與售價壓力"] } },
  { key: "natgas", symbol: "NG=F", name: "天然氣", group: "energy", unit: "美元／百萬英熱", tw: { up: ["利空", "發電與用電大戶（鋼鐵、玻璃、化工）成本上升"], down: ["利多", "發電與用電大戶（鋼鐵、玻璃、化工）成本下降"] } },

  { key: "soybean", symbol: "ZS=F", name: "黃豆", group: "agri", unit: "美分／英斗", tw: { up: ["利空", "食品、飼料業原料成本上升"], down: ["利多", "食品、飼料業原料成本下降"] } },
  { key: "wheat", symbol: "ZW=F", name: "小麥", group: "agri", unit: "美分／英斗", tw: { up: ["利空", "食品業原料成本上升"], down: ["利多", "食品業原料成本下降"] } },
  { key: "corn", symbol: "ZC=F", name: "玉米", group: "agri", unit: "美分／英斗", tw: { up: ["利空", "飼料、食品業原料成本上升"], down: ["利多", "飼料、食品業原料成本下降"] } },
  { key: "coffee", symbol: "KC=F", name: "咖啡", group: "agri", unit: "美分／磅" },
  { key: "sugar", symbol: "SB=F", name: "糖", group: "agri", unit: "美分／磅" },

  { key: "copper", symbol: "HG=F", name: "銅", group: "industrial", unit: "美元／磅", tw: { up: ["利多", "常代表製造業需求好，電線電纜有庫存利益；用銅多的下游成本上升"], down: ["利空", "常代表製造業需求轉弱，電線電纜有庫存損失"] } },
  { key: "aluminum", symbol: "ALI=F", name: "鋁", group: "industrial", unit: "美元／公噸" },

  { key: "us10y", symbol: "^TNX", name: "美國 10 年期殖利率", group: "bond", unit: "%", isRate: true, tw: { up: ["利空", "資金成本上升，高本益比的成長股評價受壓"], down: ["利多", "資金成本下降，高本益比的成長股評價有支撐"] } },

  { key: "us30y", symbol: "^TYX", name: "美國 30 年期殖利率", group: "bond", unit: "%", isRate: true, tw: { up: ["利空", "長期資金成本上升，高本益比的成長股評價受壓"], down: ["利多", "長期資金成本下降，高本益比的成長股評價有支撐"] } },

  { key: "dxy", symbol: "DX-Y.NYB", name: "美元指數 DXY", group: "fx", unit: "點", tw: { up: ["利空", "美元走強時外資較容易匯出新興市場"], down: ["利多", "美元走弱時資金較容易流入新興市場"] } },
  { key: "usdtwd", symbol: "TWD=X", name: "美元／台幣", group: "fx", unit: "元", tw: { up: ["有利有弊", "台幣貶值：出口商匯兌有利，但常伴隨外資匯出"], down: ["有利有弊", "台幣升值：常伴隨外資匯入，但出口商匯兌不利"] } },
  { key: "usdjpy", symbol: "JPY=X", name: "美元／日圓", group: "fx", unit: "日圓", tw: { up: ["有利有弊", "日圓貶值：日本競爭對手報價有優勢，進口日本設備較便宜"], down: ["有利有弊", "日圓升值：可能引發借日圓投資的資金撤回，波動變大"] } },

  { key: "vix", symbol: "^VIX", name: "VIX 恐慌指數", group: "vol", unit: "點", tw: { up: ["利空", "美股避險情緒升高，台股通常跟著震盪"], down: ["利多", "美股避險情緒降溫，有利風險資產"] } },
];

export const ASSET_BY_KEY = new Map(ASSETS.map((a) => [a.key, a]));
