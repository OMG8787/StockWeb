import type { Metadata } from "next";
import AccountsCompareClient from "./AccountsCompareClient";

export const metadata: Metadata = { title: "合併比較帳號" };

export default function Page() {
  return <AccountsCompareClient />;
}
