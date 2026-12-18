"use client";

import { authOrigin, firestorePort, projectId, storagePort, testProfile } from "./emulator-profile";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  getFirestore,
  type Firestore,
} from "firebase/firestore";
import {
  connectStorageEmulator,
  getStorage,
  type FirebaseStorage,
} from "firebase/storage";

type FirebaseClient = { auth: Auth; db: Firestore; storage: FirebaseStorage };

// Fast Refresh 후에도 같은 SDK 인스턴스를 다시 연결하지 않는다.
declare global {
  var finanptEmulatorClient: FirebaseClient | undefined;
}

export function getFirebaseClient(): FirebaseClient {
  if (typeof window === "undefined") {
    throw new Error("Firebase 클라이언트는 브라우저에서 호출하세요.");
  }
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS !== "true"
  ) {
    throw new Error("Firebase 클라이언트는 로컬 Emulator 개발 모드에서만 사용할 수 있습니다.");
  }
  if ((window.location.port==="13000")!==testProfile) throw new Error("앱 포트와 Firebase 프로필이 일치하지 않습니다.");
  if (globalThis.finanptEmulatorClient) return globalThis.finanptEmulatorClient;

  const app = initializeApp(
    {
      projectId,
      apiKey: "demo-key",
      authDomain: "localhost",
      storageBucket: projectId+".appspot.com",
    },
    "finanpt-local",
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, authOrigin);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", firestorePort);
  const storage = getStorage(app);
  connectStorageEmulator(storage, "127.0.0.1", storagePort);

  globalThis.finanptEmulatorClient = { auth, db, storage };
  return globalThis.finanptEmulatorClient;
}
