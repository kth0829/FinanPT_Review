"use client";

import { useState } from "react";
import { signOut } from "firebase/auth";
import { getFirebaseClient } from "@/lib/firebase/client";
import { clearSessionNotice, useAuthRoute } from "@/lib/firebase/use-auth-route";
import { SessionStatus } from "@/components/session-status";

import { Overview } from "./overview";

export default function DashboardPage() {
  const { session, uid } = useAuthRoute("signed-in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setBusy(true);
    setError("");
    try {
      clearSessionNotice();
      await signOut(getFirebaseClient().auth);
    } catch {
      setError("로그아웃에 실패했습니다. 다시 시도하세요.");
      setBusy(false);
    }
  }

  if (session !== "signed-in" || !uid) return <SessionStatus unavailable={session === "unavailable"} />;
  return <Overview key={uid} uid={uid} logout={logout} busy={busy} error={error} />;
}
