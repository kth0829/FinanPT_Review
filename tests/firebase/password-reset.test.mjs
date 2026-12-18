import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../../src/app/api/auth/password-reset/route";

const request = (email, handler = POST) => handler(new Request("http://localhost/api/auth/password-reset",{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email}),
}));
afterEach(()=>{vi.unstubAllEnvs(); vi.unstubAllGlobals();});
it("uses the hosted Firebase email flow only in configured production, and deduplicates requests",async()=>{
  vi.stubEnv("NODE_ENV","production");
  vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS","false");
  vi.stubEnv("FIREBASE_AUTH_WEB_API_KEY","fixture");
  const send = vi.fn(async()=>new Response("{}",{status:200}));
  vi.stubGlobal("fetch",send);
  expect((await request("prod@example.invalid")).status).toBe(202);
  const [url,opts]=send.mock.calls[0];
  expect(url).toBe("https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=fixture");
  expect(JSON.parse(opts.body)).toEqual({requestType:"PASSWORD_RESET",email:"prod@example.invalid"});
  expect((await request("PROD@example.invalid")).status).toBe(202);
  expect(send).toHaveBeenCalledTimes(1);
  vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS","true");
  expect((await request("blocked@example.invalid")).status).toBe(503);
  expect(send).toHaveBeenCalledTimes(1);
});
it("masks account-specific errors, validates input and permits retry on connectivity failure",async()=>{
  vi.stubEnv("NODE_ENV","development");
  vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS","true");
  const send = vi.fn().mockResolvedValueOnce(Response.json({error:{message:"EMAIL_NOT_FOUND"}},{status:400}))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch",send);
  expect((await request("invalid")).status).toBe(400);
  const unknown = await request("unknown@example.invalid");
  expect([unknown.status,await unknown.text()]).toEqual([202,""]);
  expect((await request("retry@example.invalid")).status).toBe(503);
  expect((await request("retry@example.invalid")).status).toBe(202);
});

it("deduplicates for 60 seconds and releases only expired slots at the instance limit", async () => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    const { POST: fresh } = await import("../../src/app/api/auth/password-reset/route");
    const submit = email => request(email, fresh);
    vi.setSystemTime(new Date("2040-01-01T00:00:00Z"));
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS", "true");
    const send = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", send);
    expect((await submit("first@example.invalid")).status).toBe(202);
    vi.advanceTimersByTime(1000);
    for (let i = 1; i < 100; i++) {
      expect((await submit(`slot-${i}@example.invalid`)).status).toBe(202);
    }
    vi.advanceTimersByTime(58_999);
    expect((await submit("FIRST@example.invalid")).status).toBe(202);
    const limited = await submit("next@example.invalid");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBe(1);
    expect(send).toHaveBeenCalledTimes(100);
    vi.setSystemTime(new Date("2039-12-31T00:00:00Z"));
    vi.advanceTimersByTime(1);
    expect((await submit("next@example.invalid")).status).toBe(202);
    expect((await submit("first@example.invalid")).status).toBe(429);
    vi.advanceTimersByTime(1000);
    expect((await submit("first@example.invalid")).status).toBe(202);
    expect(send).toHaveBeenCalledTimes(102);
  } finally {
    vi.useRealTimers();
  }
});

it("measures cooldown by elapsed time when the wall clock moves backwards", async () => {
  vi.useFakeTimers();
  try {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS", "true");
    vi.resetModules();
    const { POST: handler } = await import("../../src/app/api/auth/password-reset/route");
    const send = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", send);
    vi.setSystemTime(new Date("2040-01-02T00:00:00Z"));
    await request("clock@example.invalid", handler);
    vi.setSystemTime(new Date("2040-01-01T00:00:00Z"));
    vi.advanceTimersByTime(60_000);
    await request("clock@example.invalid", handler);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
