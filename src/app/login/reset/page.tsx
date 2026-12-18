"use client";

import {authOrigin,authPort} from "@/lib/firebase/emulator-profile";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { FirebaseError } from "firebase/app";
import { confirmPasswordReset } from "firebase/auth";
import { getFirebaseClient } from "@/lib/firebase/client";

const local = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === "true";
const field = "mt-2 block w-full rounded-lg border border-stone-300 px-3 py-3";
const button = "mt-4 w-full rounded-lg bg-emerald-800 p-3 font-semibold text-white disabled:opacity-60";

function LocalConfirmation() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const password = String(values.get("password"));
    if (password !== values.get("repeat")) { setError("새 비밀번호가 서로 다릅니다."); return; }
    setError("");
    setBusy(true);
    try {
      const link = new URL(String(values.get("link")).trim());
      const code = link.searchParams.get("oobCode");
      if (![authOrigin,"http://localhost:"+authPort].includes(link.origin) || link.pathname !== "/emulator/action" ||
          link.searchParams.get("mode") !== "resetPassword" || !code) throw new Error();
      await confirmPasswordReset(getFirebaseClient().auth, code, password);
      form.reset();
      setDone(true);
    } catch (e) {
      const code = e instanceof FirebaseError ? e.code : "";
      setError(code === "auth/network-request-failed" ? "Emulator 연결을 확인하세요." :
        code === "auth/weak-password" || code === "auth/password-does-not-meet-requirements" ? "비밀번호 정책을 만족하는 새 비밀번호를 입력하세요." :
        "재설정 링크가 올바르지 않거나 만료되었습니다. 새 링크를 요청하세요.");
    } finally { setBusy(false); }
  }
  return <section className="mt-6 border-t border-stone-200 pt-4"><h2 className="font-semibold">로컬 Emulator에서 새 비밀번호 설정</h2>
    {done ? <p role="status">비밀번호를 변경했습니다. 새 비밀번호로 로그인하세요.</p> : <>
      <p className="mt-2 text-sm">Emulator 실행 터미널에 표시된 재설정 링크를 복사하세요. 아래에 링크와 새 비밀번호를 각각 입력하세요.</p>
      <form onSubmit={confirm} method="post" className="mt-4 space-y-3">
        <label className="block">Emulator 재설정 링크<input className={field} type="url" name="link" required autoComplete="off" /></label>
        <label className="block">새 비밀번호<input className={field} type="password" name="password" autoComplete="new-password" minLength={6} required /></label>
        <label className="block">새 비밀번호 확인<input className={field} type="password" name="repeat" autoComplete="new-password" minLength={6} required /></label>
        {error && <p role="alert">{error}</p>}
        <button className={button} disabled={busy}>{busy ? "변경 중…" : "비밀번호 변경"}</button>
      </form></>}
  </section>;
}

export default function ResetPage() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(false), 60_000);
    return () => clearTimeout(timer);
  }, [wait]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || wait) return;
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    setBusy(true); setError(""); setSent(false);
    try {
      const res = await fetch("/api/auth/password-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({email}) });
      if (res.status === 202) { setSent(true); setWait(true); }
      else if (res.status === 429) { setError("요청이 많습니다. 1분 후 다시 시도하세요."); setWait(true); }
      else if (res.status === 400) setError("이메일 주소 형식을 확인하세요.");
      else setError("현재 재설정 요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.");
    } catch { setError("서버에 연결할 수 없습니다. 연결을 확인하세요."); }
    finally { setBusy(false); }
  }
  return <main className="grid min-h-dvh place-items-center bg-stone-100 p-5 text-stone-900">
    <section className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
      <p className="font-semibold text-emerald-800">FinanPT</p><h1 className="mt-5 text-3xl font-semibold">비밀번호 재설정</h1>
      <form className="mt-5" method="post" onSubmit={submit}>
        <label>이메일<input className={field} name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        <button className={button} disabled={busy || wait}>{busy ? "요청 중…" : wait ? "1분 후 다시 요청할 수 있습니다" : "재설정 링크 요청"}</button>
      </form>
      {sent && <p role="status" className="mt-3">{local ? "재설정 가능한 계정이면 Emulator 터미널에 링크가 표시됩니다." : "재설정 가능한 계정이면 이메일로 링크가 전송됩니다. 스팸함도 확인하세요."}</p>}
      {error && <p role="alert" className="mt-3 text-red-800">{error}</p>}
      {local && <LocalConfirmation />}
      <Link href="/login" className="mt-5 block text-sm font-semibold text-emerald-800 underline">로그인으로 돌아가기</Link>
    </section>
  </main>;
}
