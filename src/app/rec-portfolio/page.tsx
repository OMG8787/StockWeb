import type { Metadata } from "next";
import RecPortfolioClient from "./RecPortfolioClient";

export const metadata: Metadata = {
  title: "AI模擬優化倉",
  description: "AI 每次推薦的股票都在推薦當下買一張、照推薦的出場規則賣出，長期檢查 AI 推薦對不對；買賣同步貼到總布告欄給其他 AI 查閱。",
  robots: { index: false },
};

export default function RecPortfolioPage() {
  return <RecPortfolioClient />;
}
