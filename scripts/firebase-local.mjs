import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const toolsDir = path.join(root, ".tools");
const bundled = existsSync(toolsDir) ? readdirSync(toolsDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^(jdk|jre)-21(?:[.+-]|$)/i.test(entry.name))
  .map(entry => path.join(toolsDir, entry.name)) : [];
const java = process.platform === "win32" ? "java.exe" : "java";
let found = false;
for (const home of [...bundled, process.env.JAVA_HOME, null]) {
  if (home === undefined) continue;
  const bin = home ? path.join(home, "bin") : null;
  const result = spawnSync(bin ? path.join(bin, java) : java, ["-version"], { encoding: "utf8", windowsHide: true });
  const version = /version "(\d+)/.exec(result.stderr ?? "") ?? /version "(\d+)/.exec(result.stdout ?? "");
  if (result.status !== 0 || !version || Number(version[1]) < 21) continue;
  if (bin) {
    process.env.JAVA_HOME = home;
    process.env.PATH = bin + path.delimiter + (process.env.PATH ?? "");
  }
  console.log("Firebase Emulator · Java " + version[1] + (home ? " (" + home + ")" : " (PATH)"));
  found = true;
  break;
}
if (!found) {
  console.error("Java 21 이상이 필요합니다. 프로젝트 .tools의 JRE 또는 JAVA_HOME을 확인하세요.");
  process.exit(1);
}

// Run the local CLI in this process so it handles Ctrl+C and --export-on-exit itself.
const action=process.argv[2];
if(action==="emulators:start" || action==="emulators:exec"){
  throw new Error("실사용은 npm run emulators, 가상 테스트는 npm run emulators:test 또는 npm run test:rules를 사용하세요.");
}
if(action==="test-start" || action==="test-exec"){
  if(process.argv.length!==3)throw new Error("격리 테스트에 import/export 또는 사용자 경로를 지정할 수 없습니다.");
  const work=path.join(toolsDir,"test-emulators");
  // Storage deletes its process-wide temp blob directory on shutdown, even across project IDs.
  const temp=path.join(work,"tmp");
  mkdirSync(temp,{recursive:true});
  Object.assign(process.env,{TMPDIR:temp,TMP:temp,TEMP:temp});
  process.chdir(work);
  process.argv.splice(2,process.argv.length-2,action==="test-start"?"emulators:start":"emulators:exec",
    "--project","demo-finanpt-test","--config",path.join(root,"firebase.test.json"),"--only","auth,firestore,storage");
  if(action==="test-exec")process.argv.push("node ../../scripts/test-suite.mjs firebase");
}
if(["persistent","stop","backup","restore"].includes(action)){
  const manager=await import("./emulator-data.mjs");
  if(action!=="restore" && process.argv.length!==3)throw new Error("관리 명령에는 추가 경로나 프로젝트를 지정할 수 없습니다.");
  if(action==="restore")await manager.requireOffline();
  if(action==="persistent")process.argv.splice(2,process.argv.length-2,...await manager.preparePersistent());
  else {
    if(action==="stop")await manager.requestStop();
    else if(action==="backup")await manager.backupLive();
    else manager.restoreExport(process.argv[3]);
    process.exit(0);
  }
}
const require = createRequire(import.meta.url);
const cli = require.resolve("firebase-tools/lib/bin/firebase.js");
process.argv[1] = cli;
require(cli);
