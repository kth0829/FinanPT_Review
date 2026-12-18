import type { NextConfig } from "next";

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

function gitHeadAtStartup() {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (resolve(git("rev-parse", "--show-toplevel")) !== resolve(".")) return "";
    const head = git("rev-parse", "HEAD");
    return /^[0-9a-f]{40}$/.test(head) ? head : "";
  } catch { return ""; }
}

const config: NextConfig = {
  typescript:{tsconfigPath:process.env.NEXT_PUBLIC_FINANPT_PROFILE==="test"?"tsconfig.test-app.json":"tsconfig.json"},
  distDir: process.env.NEXT_PUBLIC_FINANPT_PROFILE==="test"?".tools/next-test":".next",
  env: { NEXT_PUBLIC_FINANPT_BASE_COMMIT: gitHeadAtStartup() },
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default config;
