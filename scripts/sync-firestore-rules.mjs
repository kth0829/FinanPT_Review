import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const config = JSON.parse(await readFile(new URL("../firebase.json", import.meta.url), "utf8"));
const port = config.emulators.firestore.port;
const endpoint = `http://127.0.0.1:${port}/emulator/v1/projects/demo-finanpt`;
const rules = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");

// Line endings may differ between the Windows checkout and the Emulator response.
function digest(source) {
  return createHash("sha256").update(source.replaceAll("\r\n", "\n").trimEnd()).digest("hex");
}

async function activeDigest() {
  const res = await fetch(endpoint + ":ruleCoverage", { redirect: "error", signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("실행 중인 Firestore 규칙을 읽을 수 없습니다.");
  const files = (await res.json()).rules?.files;
  if (files?.length !== 1 || typeof files[0].content !== "string") {
    throw new Error("Emulator에서 적용된 단일 규칙 파일을 확인할 수 없습니다.");
  }
  return digest(files[0].content);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) {
    throw new Error("지원 옵션은 --check입니다.");
  }
  const expected = digest(rules);
  if (await activeDigest() !== expected) {
    if (args.includes("--check")) throw new Error("실행 중인 규칙과 firestore.rules가 다릅니다.");
    const res = await fetch(endpoint + ":securityRules", {
      method: "PUT", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rules: { files: [{ name: "security.rules", content: rules }] } }),
    });
    if (!res.ok || (await res.json()).issues?.some(issue => issue.severity === "ERROR")) {
      throw new Error("Firestore Emulator에서 규칙 적용을 거부했습니다.");
    }
    if (await activeDigest() !== expected) throw new Error("규칙 적용 결과가 소스와 다릅니다.");
  }
  console.log("Firestore Emulator 규칙 일치 · SHA-256 " + expected);
}

main().catch(error => {
  console.error("로컬 Firestore Emulator 규칙 확인 실패 · " + error.message);
  process.exitCode = 1;
});
