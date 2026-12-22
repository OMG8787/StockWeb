import type { Metadata } from "next";
import ChangelogClient from "./ChangelogClient";

export const metadata: Metadata = { title: "版本紀錄", robots: { index: false } };

export default function ChangelogPage() {
  return <ChangelogClient />;
}
