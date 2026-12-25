"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { canSeePath } from "@/lib/auth/permissions";
import { useProfile } from "@/lib/auth/useProfile";

/**
 * 連到其他功能的文字連結：帳號沒有那個功能的權限時只顯示文字、不給連結
 * （2026-12-25 使用者：「有權限的人才能看到自己可以使用的功能」——點下去才跳「沒有權限」不如一開始就不給）。
 */
export default function PermLink({ href, className, children, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const p = useProfile();
  if (p && !canSeePath(p.perms, href.split(/[?#]/)[0])) return <span>{children}</span>;
  return (
    <Link href={href} className={className} {...rest}>
      {children}
    </Link>
  );
}
