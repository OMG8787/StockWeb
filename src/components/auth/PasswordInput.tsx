"use client";
import { useState, type InputHTMLAttributes } from "react";
import { inputCls } from "./ui";

/**
 * 密碼欄＋「👁 顯示／隱藏」切換（2026-12-23 使用者要求密碼可以顯示）。
 * 登入、註冊、改密碼共用這一個，不各自複製。
 */
export default function PasswordInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={show ? "text" : "password"} className={`${className ?? inputCls} pr-16`} />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "隱藏密碼" : "顯示密碼"}
        aria-pressed={show}
        className="absolute inset-y-0 right-0 px-3 text-xs text-(--text-muted) hover:text-(--accent)"
      >
        {show ? "🙈 隱藏" : "👁 顯示"}
      </button>
    </div>
  );
}
