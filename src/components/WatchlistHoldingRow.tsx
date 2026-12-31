"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { formatAmount, formatAmountChange, formatPercent, formatPrice, formatVolume, priceDirectionClass } from "@/lib/format";
import { hasHolding, updateBuyDate, updateHolding } from "@/lib/watchlist";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { isValidSaleDate } from "@/lib/soldRecords";
import { breakEvenPrice, computeHoldingPnl, investedAmount } from "@/lib/portfolio";
import { fineIndustryOf } from "@/lib/fineIndustry";
import { useChipsRatioRow } from "@/lib/useChipsRatios";
import { ChipsRatioCells } from "./ChipsRatioCells";
import IndustryCell from "./IndustryCell";
import WatchlistButton from "./WatchlistButton";
import { AiTagBadges } from "./AiListsContext";
import { AdviceBadge } from "./WatchAdviceContext";

/**
 * 關注清單自己的列型別。跟 `SearchItem` 最大的差別是**報價欄位允許 null**：
 * 關注清單是逐檔打 `/api/quote/<代號>` 的（不是批次清單），某一檔的請求失敗
 * （上游逾時等）時，以前的做法是讓那一檔整列從畫面上消失，使用者會以為自己
 * 的關注清單資料掉了。現在改成照樣渲染那一列、只把數字欄位顯示成「資料暫缺／
 * —」（2026-09-21 根治，取代原本只在 WatchlistSection 重試一次的緩解措施）。
 *
 * 刻意只放寬**這個**型別而不是全站共用的 `SearchItem`：排行榜/搜尋/篩選頁走的
 * 是批次清單，抓不到的股票本來就不會進到清單裡（沒有「該在但不見了」的問題），
 * 讓它們的 price 一起變成 null 只會讓幾十處計算多出無意義的 null 判斷。
 */

import type { HoldingItem } from "./WatchlistTable";

const NO_QUOTE_LABEL = "資料暫缺";
export const NO_QUOTE_HINT = "這一檔的即時報價暫時抓不到（資料來源逾時等），股票仍在你的關注清單裡，下一輪自動重抓就會恢復";

/** 關注清單／持股表的單列元件（2026-12-31 從 WatchlistTable.tsx 拆出：表格本體與排序拖曳在 WatchlistTable，這裡只畫一列）。 */

/**
 * 持有中那一列的「買進日期」欄（原生日期選擇器，手機會跳系統選日期、電腦可打字或點選）。
 * 用本地草稿＋離開欄位／選好完整日期時才存：電腦上逐位打年份會經過 0002、0020…這些「格式合法」的中間值，不能每個都存。
 * 自動記的日期（buyDateSrc="auto"，填股數與成本時帶入當天）畫面上直接當一般日期顯示，不再標「估」（2026-10-07 使用者要求）；
 * 來源標記只留在資料層（CSV 匯出入與邏輯用）。沒有日期時提示「未填」（AI 不判斷停利）。
 */
function BuyDateCell({ item }: { item: HoldingItem }) {
  const [draft, setDraft] = useState(item.buyDate ?? "");
  const today = taipeiDayKey();
  function commit(v: string) {
    if (v === "") {
      updateBuyDate(item.symbol, item.market, null);
    } else if (isValidSaleDate(v) && v <= today && v >= "2000-01-01") {
      updateBuyDate(item.symbol, item.market, v);
    } else {
      setDraft(item.buyDate ?? ""); // 不合格（未來日期等）：還原
    }
  }
  return (
    <div className="flex flex-col items-end gap-0.5">
      <input
        type="date"
        value={draft}
        max={today}
        aria-label={`${item.name} 買進日期`}
        onChange={(e) => {
          setDraft(e.target.value);
          // 選擇器選好一個完整、合理的日期就存；打字中的中間值等離開欄位再存。
          if (e.target.value >= "2000-01-01" && isValidSaleDate(e.target.value)) commit(e.target.value);
        }}
        onBlur={() => draft !== (item.buyDate ?? "") && commit(draft)}
        title="買進日期（AI 停利判斷只看這天之後的走勢）；加碼不改這個日期"
        className="w-[8.5rem] rounded border border-(--gridline) bg-(--surface-2) px-1.5 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-(--accent)"
      />
      {!item.buyDate ? (
        <span className="text-[11px] text-(--text-muted)" title="沒有買進日期時，AI 不會判斷「買進後曾獲利再跌回成本」的停利">
          未填・AI 不判停利
        </span>
      ) : null}
    </div>
  );
}

export function HoldingRow({
  rowNumber,
  item,
  showHoldingColumns,
  showChips,
  rowRef,
  onHandlePointerDown,
}: {
  /** 這一列在目前排序/篩選結果裡的順位（從1開始）——單純反映畫面上「目前看到
   *  第幾個」，不是股票的固定ID，改排序或拖曳後會跟著重新算過，不會維持原本
   *  的數字跟著股票走。 */
  rowNumber: number;
  item: HoldingItem;
  showHoldingColumns: boolean;
  showChips: boolean;
  rowRef: (el: HTMLTableRowElement | null) => void;
  onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const [shares, setShares] = useState(item.shares?.toString() ?? "");
  const [costBasis, setCostBasis] = useState(item.costBasis?.toString() ?? "");
  const currency = item.market === "TW" ? "TWD" : "USD";

  // 籌碼比例：關注清單是短清單，大戶上一週沒有週快照時允許補查集保官網（見 useChipsRatios）。
  const { rowRef: chipsRowRef, entry: chipsEntry } = useChipsRatioRow(item.symbol, showChips ? item.market : "US", {
    webFallback: true,
  });
  // 拖曳用的 rowRef 是上層每次 render 新建的 inline callback；這裡合併成一個穩定的
  // ref，避免每次重繪都對 <tr> 反覆解除/重掛 IntersectionObserver。
  const dragRowRef = useRef(rowRef);
  useEffect(() => {
    dragRowRef.current = rowRef;
  });
  const combinedRowRef = useCallback(
    (el: HTMLTableRowElement | null) => {
      dragRowRef.current(el);
      chipsRowRef(el);
    },
    [chipsRowRef]
  );

  function commit(fromBlur = false) {
    const sharesNum = shares.trim() === "" ? undefined : Number(shares);
    const costNum = costBasis.trim() === "" ? undefined : Number(costBasis);
    const sharesOk = sharesNum != null && Number.isFinite(sharesNum) && sharesNum >= 0 ? sharesNum : undefined;
    // 持有中的股數欄被清成空白、但購買價格還在：多半是「全選刪掉要重打新股數」的中間狀態，先不動
    // （不然會整檔被清空、連賣出紀錄的來源股數都丟了）；離開欄位時把畫面還原成目前的股數。
    // 整檔要清掉請把兩欄都清空。
    if (sharesOk === undefined && costNum !== undefined && hasHolding(item)) {
      if (fromBlur) setShares(item.shares?.toString() ?? "");
      return;
    }
    updateHolding(
      item.symbol,
      item.market,
      {
        shares: sharesOk,
        costBasis: costNum != null && Number.isFinite(costNum) && costNum >= 0 ? costNum : undefined,
      },
      // 股數減少時，這個價格就是自動記下的賣出價（當下現價；抓不到＝null，由使用者補填）
      { price: item.price }
    );
  }

  // 2026-09-21 Opus 規則二實測抓到的真實bug：填好持有股數/購買價格後，如果在
  // 欄位還focus著的狀態下就按F5重新整理（沒有先點別的地方讓欄位blur），輸入的
  // 購買價格會完全不見——因為原本唯一的寫入時機是 onBlur，使用者打完字但還沒
  // blur 就離開頁面，這次輸入就從沒真正寫進 localStorage 過。這跟這個元件自己
  // 註解宣稱的「編輯直接寫進localStorage、沒有另外的儲存步驟」設計本身矛盾——
  // 打完字之後應該很快就自動存檔，不該要靠使用者剛好做了「跳到下一格」這個
  // 動作才存到。改成打完字停下來一小段時間後自動存檔（debounce，不是每個按鍵
  // 都存，避免每敲一下就寫一次localStorage並觸發全清單重繪），onBlur 繼續保留
  // 當作「立刻跳到下一格」時的即時儲存，兩者互不衝突。
  useEffect(() => {
    const timer = setTimeout(commit, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commit 是純粹讀 shares/costBasis 算出結果再呼叫 updateHolding，這兩個已經是效果真正的依賴
  }, [shares, costBasis]);

  const sharesNum = Number(shares);
  const costNum = Number(costBasis);
  const hasHoldingInput = shares.trim() !== "" && costBasis.trim() !== "" && Number.isFinite(sharesNum) && Number.isFinite(costNum);
  // Zero (or blank) 購買價格 makes a *percentage* undefined (dividing by
  // zero) even though the absolute 損益 can still be a perfectly real
  // number — rendering used to force this through a non-null assertion
  // assuming "pnl exists" implied "pnlPercent exists too", which crashed
  // formatPercent(null) the moment someone actually typed 0 as a cost basis
  // (a user hit this live: the page broke and stayed broken on reload,
  // since the bad value was already persisted to localStorage). Now shown
  // as "—" instead of asserted away. computeHoldingPnl() itself already
  // returns { pnl: null, pnlPercent: null } for a non-positive cost basis.
  // 現價抓不到（item.price === null）時損益同樣無法計算，一律顯示「—」——
  // 持股數字還是照樣留在輸入框裡可以編輯，不會因為報價暫缺就不能改持股。
  const { pnl, pnlPercent } = hasHoldingInput && item.price != null
    ? computeHoldingPnl(item.price, costNum, sharesNum, item.market)
    : { pnl: null, pnlPercent: null };
  const breakEven = hasHoldingInput ? breakEvenPrice(costNum, sharesNum, item.market) : null;
  const invested = hasHoldingInput ? investedAmount(costNum, sharesNum, item.market) : null;

  return (
    <tr ref={combinedRowRef} className="whitespace-nowrap border-b border-(--gridline) last:border-0 hover:bg-(--page-plane)">
      <td className="py-2 pr-1 text-right tabular-nums text-(--text-muted)">{rowNumber}</td>
      <td className="py-2 pl-1">
        <button
          type="button"
          aria-label={`拖曳調整 ${item.name} 的順序`}
          title="拖曳調整順序"
          onPointerDown={onHandlePointerDown}
          style={{ touchAction: "none" }}
          className="flex h-6 w-6 cursor-grab select-none items-center justify-center rounded text-(--text-muted) hover:bg-(--surface-2) hover:text-(--text-secondary) active:cursor-grabbing"
        >
          ⠿
        </button>
      </td>
      <td className="py-2 pl-1">
        <WatchlistButton symbol={item.symbol} market={item.market} name={item.name} />
      </td>
      <td className="sticky-name py-2 pr-1.5">
        {/* 名稱一行、代碼＋市場小字在下一行：比原本「名稱 代碼 [台股]」同一行省約 80px，桌機才塞得下不橫向捲動。 */}
        <Link
          href={`/stock/${item.symbol}?market=${item.market}`}
          prefetch={false}
          className="block whitespace-nowrap font-medium hover:text-(--accent)"
          title={`${item.name} ${item.symbol}（${item.market === "TW" ? "台股" : "美股"}）`}
        >
          {item.name}
          <span className="block text-xs font-normal text-(--text-muted) tabular-nums">
            {item.symbol}
            <span className="ml-1.5 rounded bg-(--page-plane) px-1 py-px text-[11px]">{item.market === "TW" ? "台股" : "美股"}</span>
            {/* 這檔 AI 也持有／建議時在後面標出來（2026-10-12 使用者要求） */}
            <AiTagBadges symbol={item.symbol} market={item.market} />
          </span>
        </Link>
        {/* 手機（2026-12-31 RWD）：股價與漲跌幅在籌碼欄之後，窄螢幕要滑很遠才看得到，名稱下方先放一份（桌機欄位順序不變） */}
        {item.price != null && (
          <div className="mt-0.5 flex items-baseline gap-2 text-[12px] tabular-nums sm:hidden">
            <span>{formatPrice(item.price, currency)}</span>
            {item.changePercent != null && <span className={`font-medium ${priceDirectionClass(item.changePercent)}`}>{formatPercent(item.changePercent)}</span>}
          </div>
        )}
      </td>
      <td className="py-2 pr-1.5 whitespace-nowrap">
        <AdviceBadge market={item.market} symbol={item.symbol} />
      </td>
      {/* 產業文字可能很長（例如「塑化中游（可塑劑／塑膠原料）」）：桌機限寬單行截斷、完整文字放 title；
          手機最多 2 行完整顯示，點一下展開全文（IndustryCell）。 */}
      <td className="py-2 pr-1.5 text-(--text-secondary)">
        <IndustryCell text={fineIndustryOf(item)} desktopClassName="xl:max-w-[7.5rem] xl:truncate 2xl:max-w-[12rem]" />
      </td>
      {showChips && <ChipsRatioCells entry={chipsEntry} isTw={item.market === "TW"} compact />}
      <td className="py-2 pr-1.5 text-right tabular-nums text-(--text-secondary)">
        {item.volume != null ? formatVolume(item.volume, item.market) : "—"}
      </td>
      <td className="py-2 pr-1.5 text-right tabular-nums">
        {item.price != null ? (
          formatPrice(item.price, currency)
        ) : (
          <span className="text-xs whitespace-nowrap text-(--text-muted)" title={NO_QUOTE_HINT}>
            {NO_QUOTE_LABEL}
          </span>
        )}
      </td>
      <td
        className={`py-2 pr-1.5 text-right font-medium tabular-nums ${
          item.changePercent != null ? priceDirectionClass(item.changePercent) : "text-(--text-muted)"
        }`}
      >
        {item.changePercent != null ? formatPercent(item.changePercent) : "—"}
      </td>
      <td className="py-2 pr-1.5 text-right">
        <input
          type="number"
          min="0"
          value={shares}
          onChange={(e) => setShares(e.target.value)}
          onBlur={() => commit(true)}
          placeholder="—"
          className="w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none rounded border border-(--gridline) bg-(--surface-2) px-1.5 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-(--accent)"
        />
      </td>
      <td className="py-2 pr-1.5 text-right">
        <input
          type="number"
          min="0"
          step="0.01"
          value={costBasis}
          onChange={(e) => setCostBasis(e.target.value)}
          onBlur={() => commit(true)}
          placeholder="—"
          className="w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none rounded border border-(--gridline) bg-(--surface-2) px-1.5 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-(--accent)"
        />
      </td>
      {showHoldingColumns && (
        <td className="py-2 pr-1.5 text-right">
          {hasHolding(item) ? <BuyDateCell key={`${item.buyDate ?? ""}-${item.buyDateSrc ?? ""}`} item={item} /> : <span className="text-(--text-muted)">—</span>}
        </td>
      )}
      {showHoldingColumns && (
        <td className="py-2 pr-1.5 text-right tabular-nums text-(--text-secondary)">
          {breakEven != null ? formatPrice(breakEven, currency) : "—"}
        </td>
      )}
      {showHoldingColumns && (
        <td className="py-2 pr-1.5 text-right tabular-nums text-(--text-secondary)">
          {invested != null ? formatAmount(invested, currency) : "—"}
        </td>
      )}
      <td className={`py-2 pr-1.5 text-right tabular-nums ${pnl != null ? priceDirectionClass(pnl) : "text-(--text-muted)"}`}>
        {pnl != null ? (
          <>
            {formatAmountChange(pnl, currency)}
            {pnlPercent != null && <span className="block text-xs">({formatPercent(pnlPercent)})</span>}
          </>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
}
