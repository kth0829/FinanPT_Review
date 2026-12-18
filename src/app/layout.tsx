import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import {projectId} from "@/lib/firebase/emulator-profile";

export const metadata: Metadata = {
  title: "FinanPT",
  description: "개인 자산 관리를 위한 AI 에이전트",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" data-emulator-project={projectId}>
      <body>{children}</body>
    </html>
  );
}
