import type { Metadata } from "next";
import SimDetailClient from "./SimDetailClient";

export const metadata: Metadata = { title: "模擬倉" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ account?: string }> }) {
  const { id } = await params;
  const { account } = await searchParams;
  return <SimDetailClient id={id} account={typeof account === "string" ? account : undefined} />;
}
