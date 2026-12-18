"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { FirebaseError } from "firebase/app";
import { signInWithEmailAndPassword } from "firebase/auth";
import { getFirebaseClient } from "@/lib/firebase/client";
import { useAuthRoute } from "@/lib/firebase/use-auth-route";
import { SessionStatus } from "@/components/session-status";

const inputStyle = "mt-2 block w-full rounded-lg border border-stone-300 bg-white px-3 py-3 focus:outline-2 focus:outline-emerald-700";

export default function LoginPage() {
  const { session, expired } = useAuthRoute("signed-out");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await signInWithEmailAndPassword(getFirebaseClient().auth, String(data.get("email")).trim(), String(data.get("password")));
    } catch (cause) {
      const code = cause instanceof FirebaseError ? cause.code : "";
      if (code === "auth/network-request-failed") {
        setError("인증 서버에 연결할 수 없습니다. Emulator 실행 상태를 확인하세요.");
      } else if (code === "auth/too-many-requests") {
        setError("요청이 많습니다. 잠시 후 다시 시도하세요.");
      } else {
        setError("로그인에 실패했습니다. 이메일과 비밀번호를 확인하세요.");
      }
      setBusy(false);
    }
  }

  if (session === "loading" || session === "signed-in") return <SessionStatus unavailable={false} />;
  return (
    <main className="grid min-h-dvh place-items-center bg-stone-100 p-5 text-stone-900">
      <section className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-8 shadow-sm sm:p-10">
        <p className="font-semibold tracking-tight text-emerald-800">FinanPT</p>
        <h1 className="mt-7 text-3xl font-semibold">로그인</h1>
        {expired && <p role="status" className="mt-4">저장된 로그인 세션이 만료되었습니다. 기존 계정으로 다시 로그인하세요.</p>}
        {session === "unavailable" ? <p className="mt-4" role="alert">현재 이 환경에서는 로그인을 사용할 수 없습니다.</p> :
        <form className="mt-8 space-y-5" method="post" onSubmit={login}>
          <label className="block text-sm font-medium">이메일
            <input className={inputStyle} name="email" type="email" autoComplete="username" required />
          </label>
          <label className="block text-sm font-medium">비밀번호
            <input className={inputStyle} name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          <button disabled={busy} className="w-full cursor-pointer rounded-lg bg-emerald-800 p-3 font-semibold text-white hover:bg-emerald-900 disabled:opacity-60">
            {busy ? "로그인 중…" : "로그인"}
          </button>
        </form>}
        <Link href="/login/reset" className="mt-5 block text-sm font-medium text-emerald-800 underline">비밀번호를 잊으셨나요?</Link>
      </section>
    </main>
  );
}
