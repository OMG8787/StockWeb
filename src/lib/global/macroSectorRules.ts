/**
 * 數據變化 → 台股產業相對表現的回測結果（2026-12-25 由 scripts/backtest/macroSector/analyze.ts 產生，不要手改）。
 * 方法與全部數字：docs/backtest/2026-12-macro-sector.md。level＝verified（嚴格標準通過）或 reference（兩段期間同方向、統計不夠強）；邏輯在 macroSector.ts。
 */
export const MACRO_SECTOR_META = {"generated":"2026-12-25","signalDays":20,"horizon":20,"train":["2010-01-01","2018-12-31"],"testStart":"2019-01-01","pairs":616,"candidates":1,"verified":0,"reference":7} as const;

export const MACRO_SECTOR_THRESHOLDS: Readonly<Record<string, { low: number; high: number; unit: string }>> = {
  "oil": {
    "low": -6.9961,
    "high": 7.2854,
    "unit": "%"
  },
  "copper": {
    "low": -4.4702,
    "high": 4.86,
    "unit": "%"
  },
  "gold": {
    "low": -3.3344,
    "high": 3.731,
    "unit": "%"
  },
  "dollar": {
    "low": -1.0612,
    "high": 1.4922,
    "unit": "%"
  },
  "us10y": {
    "low": -0.16,
    "high": 0.17,
    "unit": "百分點"
  },
  "curve": {
    "low": -0.13,
    "high": 0.08,
    "unit": "百分點"
  },
  "vix": {
    "low": -2.91,
    "high": 2.39,
    "unit": "點"
  },
  "sox": {
    "low": -3.7915,
    "high": 6.2964,
    "unit": "%"
  },
  "twd": {
    "low": -1.0144,
    "high": 0.8809,
    "unit": "%"
  },
  "cpi": {
    "low": -0.2591,
    "high": 0.2638,
    "unit": "百分點"
  },
  "pce": {
    "low": -0.0783,
    "high": 0.0707,
    "unit": "百分點"
  },
  "unrate": {
    "low": -0.2,
    "high": 0.1,
    "unit": "百分點"
  },
  "retail": {
    "low": -0.8152,
    "high": 0.7711,
    "unit": "百分點"
  },
  "claims": {
    "low": -4.6099,
    "high": 3.6437,
    "unit": "%"
  }
};

export interface MacroSectorRule { driver: string; dir: "up" | "down"; sector: string; level: "verified" | "reference"; train: { n: number; mean: number; t: number; hit: number }; test: { n: number; mean: number; t: number; hit: number } }

export const MACRO_SECTOR_RULES: readonly MacroSectorRule[] = [
  {
    "driver": "twd",
    "dir": "down",
    "sector": "airline",
    "level": "reference",
    "train": {
      "n": 438,
      "mean": -1.76,
      "t": -1.12,
      "hit": 62
    },
    "test": {
      "n": 379,
      "mean": -2.81,
      "t": -1.6,
      "hit": 75
    }
  },
  {
    "driver": "twd",
    "dir": "down",
    "sector": "steel",
    "level": "reference",
    "train": {
      "n": 438,
      "mean": -1.55,
      "t": -1.78,
      "hit": 65
    },
    "test": {
      "n": 379,
      "mean": -2.09,
      "t": -1.36,
      "hit": 62
    }
  },
  {
    "driver": "twd",
    "dir": "down",
    "sector": "cement",
    "level": "reference",
    "train": {
      "n": 438,
      "mean": -1.37,
      "t": -1.45,
      "hit": 65
    },
    "test": {
      "n": 379,
      "mean": -2.07,
      "t": -1.59,
      "hit": 64
    }
  },
  {
    "driver": "twd",
    "dir": "down",
    "sector": "cable",
    "level": "reference",
    "train": {
      "n": 438,
      "mean": -1.48,
      "t": -1.45,
      "hit": 62
    },
    "test": {
      "n": 379,
      "mean": -2.91,
      "t": -2.17,
      "hit": 72
    }
  },
  {
    "driver": "cpi",
    "dir": "up",
    "sector": "cement",
    "level": "reference",
    "train": {
      "n": 446,
      "mean": 1.9,
      "t": 1.65,
      "hit": 59
    },
    "test": {
      "n": 533,
      "mean": 1.16,
      "t": 1.03,
      "hit": 60
    }
  },
  {
    "driver": "cpi",
    "dir": "down",
    "sector": "auto",
    "level": "reference",
    "train": {
      "n": 446,
      "mean": 1.26,
      "t": 1.2,
      "hit": 54
    },
    "test": {
      "n": 352,
      "mean": 3.15,
      "t": 1.86,
      "hit": 65
    }
  },
  {
    "driver": "pce",
    "dir": "down",
    "sector": "tourism",
    "level": "reference",
    "train": {
      "n": 440,
      "mean": 1.83,
      "t": 1.22,
      "hit": 51
    },
    "test": {
      "n": 552,
      "mean": 1.95,
      "t": 1.13,
      "hit": 53
    }
  }
];
