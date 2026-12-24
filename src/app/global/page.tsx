import type { Metadata } from "next";
import GlobalClient from "@/components/global/GlobalClient";

export const metadata: Metadata = { title: "全球市場" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return <GlobalClient initialTab={typeof tab === "string" ? tab : undefined} />;
}
