import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../",import.meta.url)));
const project="demo-finanpt-test";
const hub="http://127.0.0.1:14400";
const request=async url=>{
  const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(5000)});
  if(!res.ok)throw new Error("격리 테스트 서비스에 연결할 수 없습니다.");
  return res;
};
const info=await (await request(hub)).json();
const locator=JSON.parse(readFileSync(path.resolve(".tools","test-emulators","tmp","hub-"+project+".json"),"utf8"));
const services=await (await request(hub+"/emulators")).json();
if(!info.pid || info.pid!==locator.pid || ![["auth",19099],["firestore",18080],["storage",19199]].every(
  ([key,port])=>services[key]?.host==="127.0.0.1" && services[key].port===port)){
  throw new Error("격리 Hub 및 Auth·Firestore·Storage 포트를 확인할 수 없습니다. 테스트를 중단합니다.");
}
const mode=process.argv[2];
const env={...process.env,NEXT_PUBLIC_FINANPT_PROFILE:"test",GCLOUD_PROJECT:project,
  FIREBASE_AUTH_EMULATOR_HOST:"127.0.0.1:19099",FIRESTORE_EMULATOR_HOST:"127.0.0.1:18080",
  FIREBASE_STORAGE_EMULATOR_HOST:"127.0.0.1:19199",FINANPT_LIVE_GEMINI:"0",FINANPT_LIVE_AGENT_UI:"0",GEMINI_API_KEY:"",GOOGLE_API_KEY:""};
let args;
if(mode==="firebase"){
  args=["node_modules/vitest/vitest.mjs","run","tests/firebase","--maxWorkers=1","--testTimeout=15000"];
}else if(mode==="browser"){
  const page=await (await request("http://127.0.0.1:13000/login")).text();
  if(!page.includes('data-emulator-project="'+project+'"'))throw new Error("테스트 웹 앱의 Firebase 프로젝트가 일치하지 않습니다.");
  const files=readdirSync("tests/browser").filter(f=>f.endsWith(".test.mjs") && (!process.argv[3] || f===process.argv[3]+".test.mjs"));
  if(!files.length)throw new Error("지원하지 않는 테스트입니다.");
  args=["--test","--test-concurrency=1",...files.map(f=>path.join("tests/browser",f))];
}else throw new Error("지원하지 않는 테스트 모드입니다.");
console.info("격리 테스트 검증 완료 · "+project+" · 19099 / 18080 / 19199");
const result=spawnSync(process.execPath,args,{env,stdio:"inherit"});
process.exitCode=result.status??1;
