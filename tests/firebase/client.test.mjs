import { deleteApp } from "firebase/app";
import { signInAnonymously } from "firebase/auth";
import { doc, getDocFromServer, serverTimestamp, setDoc } from "firebase/firestore";
import { ref, uploadString } from "firebase/storage";
import { afterEach, expect, it, vi } from "vitest";
import { getFirebaseClient } from "../../src/lib/firebase/client";

afterEach(async () => {
  if (globalThis.finanptEmulatorClient) {
    await deleteApp(globalThis.finanptEmulatorClient.auth.app);
    delete globalThis.finanptEmulatorClient;
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([["production", "true"], ["development", "false"]])(
  "blocks initialization in %s with flag %s", (mode, flag) => {
    vi.stubGlobal("window", {location:{port:"13000"}});
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS", flag);
    expect(getFirebaseClient).toThrow(/Emulator/);
  },
);

it("uses an Auth emulator identity with both data services", async () => {
  vi.stubGlobal("window", {location:{port:"13000"}});
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS", "true");
  const client = getFirebaseClient();
  expect(getFirebaseClient()).toBe(client);
  const { user } = await signInAnonymously(client.auth);
  const setting = doc(client.db, "users", user.uid, "financeSettings", "debt");
  await setDoc(setting, { none: true, updatedAt: serverTimestamp() });
  expect((await getDocFromServer(setting)).data().none).toBe(true);
  const file = ref(client.storage, `users/${user.uid}/fixture.txt`);
  await expect(uploadString(file, "fixture")).rejects.toMatchObject({ code: "storage/unauthorized" });
});

it("refuses to bind a test SDK to the personal app port",()=>{
  vi.stubGlobal("window",{location:{port:"3000"}});
  vi.stubEnv("NODE_ENV","development");vi.stubEnv("NEXT_PUBLIC_USE_FIREBASE_EMULATORS","true");
  expect(getFirebaseClient).toThrow("프로필");
});
