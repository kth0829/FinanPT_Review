import {authOrigin} from "../../../../lib/firebase/emulator-profile";
import { createHash } from "node:crypto";
import { z } from "zod";

const cooldownMs = 60_000;
const recent = new Map<string, number>();
const emailSchema = z.string().trim().max(254).email();
const accepted = () => new Response(null, { status: 202 });

function endpoint() {
  if (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === "true") {
    return authOrigin+"/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=demo-key";
  }
  const key = process.env.FIREBASE_AUTH_WEB_API_KEY?.trim();
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS !== "true" && key) {
    return "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=" + encodeURIComponent(key);
  }
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null);
  const email = emailSchema.safeParse(body?.email);
  if (!email.success) return new Response(null, { status: 400 });
  const target = endpoint();
  if (!target) return new Response(null, { status: 503 });

  const now = performance.now();
  let oldestExpiry = now;
  for (const [key, until] of recent) {
    if (until > now) {
      oldestExpiry = until;
      break;
    }
    recent.delete(key);
  }
  const key = createHash("sha256").update(email.data.toLowerCase()).digest("hex");
  if (recent.has(key)) return accepted();
  if (recent.size >= 100) {
    const seconds = Math.ceil((oldestExpiry - now) / 1000);
    return new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } });
  }
  recent.set(key, now + cooldownMs);

  try {
    const res = await fetch(target, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Firebase-Locale": "ko" },
      body: JSON.stringify({ requestType: "PASSWORD_RESET", email: email.data }), cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return accepted();
    const reason = (await res.json()).error?.message?.split(/[: ]/)[0];
    // Account-specific responses must look identical, including provider throttling.
    if (["EMAIL_NOT_FOUND", "USER_DISABLED", "RESET_PASSWORD_EXCEED_LIMIT", "TOO_MANY_ATTEMPTS_TRY_LATER"].includes(reason) || res.status === 429) return accepted();
  } catch { /* The client can retry transient service failures. */ }
  recent.delete(key);
  return new Response(null, { status: 503 });
}
