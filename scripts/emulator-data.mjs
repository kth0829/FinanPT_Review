import { compareVerifiedExports } from "./emulator-comparison.mjs";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createConnection } from "node:net";
import { spawnSync } from "node:child_process";

const root=fileURLToPath(new URL("../",import.meta.url));
const local=path.join(root,"private");
export const dataDir=path.join(local,"emulator-data");
const lock=path.join(local,"emulator-session.json");
const seal=".finanpt-integrity.json";
const json=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const unique=()=>new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID();
const backupDir=kind=>path.join(local,"backups",kind+"-"+unique(),"emulator");

function inventory(dir){
  const result={};
  function walk(relative){
    const entries=fs.readdirSync(path.join(dir,relative),{withFileTypes:true});
    for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      const name=relative?relative+"/"+e.name:e.name;
      if(e.isSymbolicLink())throw new Error("심볼릭 링크는 데이터에 포함할 수 없습니다.");
      if(e.isDirectory()){walk(name);continue;}
      if(name===seal)continue;
      if(!e.isFile())throw new Error("지원하지 않는 백업 파일입니다.");
      const hash=createHash("sha256"),buffer=Buffer.alloc(65536);
      const fd=fs.openSync(path.join(dir,name),"r");
      try{let count;while((count=fs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,count));}
      finally{fs.closeSync(fd);}
      result[name]=hash.digest("hex");
    }
  }
  walk("");return result;
}
function inspect(dir){
  if(fs.lstatSync(dir).isSymbolicLink())throw new Error("데이터 폴더의 심볼릭 링크를 확인하세요.");
  const files=inventory(dir);
  const meta=json(path.join(dir,"firebase-export-metadata.json"));
  if(meta.auth?.path!=="auth_export" || meta.firestore?.metadata_file!=="firestore_export/firestore_export.overall_export_metadata" ||
    meta.storage?.path!=="storage_export" || !files[meta.firestore.metadata_file])throw new Error("Auth·Firestore·Storage 내보내기 구성이 불완전합니다.");
  for(const name of Object.keys(files).filter(k=>k.endsWith(".export_metadata"))){
    if(!Object.keys(files).some(k=>path.posix.dirname(k)===path.posix.dirname(name) && /^output-\d+$/.test(path.posix.basename(k))))
      throw new Error("Firestore 데이터 조각이 누락되었습니다.");
  }
  const auth=json(path.join(dir,"auth_export/accounts.json"));
  if(!Array.isArray(auth.users) || !auth.users.length || auth.users.some(u=>!u.localId))throw new Error("복원할 인증 계정을 찾을 수 없습니다.");
  json(path.join(dir,"auth_export/config.json"));json(path.join(dir,"storage_export/buckets.json"));
  return files;
}
export function sealExport(dir,generation=randomUUID()){
  const files=inspect(dir);
  fs.writeFileSync(path.join(dir,seal),JSON.stringify({version:1,generation,files}),{flag:"wx",mode:0o600});
}
export function verifyExport(dir){
  const files=inspect(dir),manifest=json(path.join(dir,seal));
  if(manifest.version!==1 || !manifest.files || Object.keys(manifest.files).length!==Object.keys(files).length || Object.keys(files).some(k=>files[k]!==manifest.files[k]))throw new Error("파일 목록 또는 SHA-256이 저장 시점과 다릅니다.");
}
function pidAlive(pid){
  try{process.kill(pid,0);return true;}catch(e){if(e.code==="ESRCH")return false;throw e;}
}
function stopFile(id){
  if(!/^[a-f0-9-]{36}$/.test(id))throw new Error("세션 식별자가 잘못되었습니다.");
  return path.join(local,".stop-"+id);
}
export async function requireOffline(){
  await Promise.all([4000,4400,4500,8080,9099,9150,9199].map(port=>new Promise((resolve,reject)=>{
    const socket=createConnection({host:"127.0.0.1",port});
    socket.once("connect",()=>{socket.destroy();reject(new Error("실사용 포트가 사용 중입니다. 해당 프로세스를 확인하세요 · "+port));});
    socket.once("error",err=>err.code==="ECONNREFUSED"?resolve():reject(err));
    socket.setTimeout(2000,()=>socket.destroy(new Error("실사용 포트 상태를 확인할 수 없습니다.")));
  })));
}
const sessionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const recoveryHelp = "실행 중인 프로세스와 저장본을 보존하고 README의 비정상 종료 복구 절차를 확인하세요.";

function requireDeadPid(file, session = false) {
  let record;
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error();
    record = json(file);
    if (!Number.isSafeInteger(record?.pid) || record.pid <= 0 ||
        (session && (record.version !== 2 || !sessionId.test(record.id)))) throw new Error();
  } catch {
    throw new Error(path.basename(file) + "의 소유 프로세스를 판별할 수 없습니다. " + recoveryHelp);
  }
  if (pidAlive(record.pid)) throw new Error("PID " + record.pid + "가 실행 중입니다. " + recoveryHelp);
}

function verifyRecoveryBackups(directory, since) {
  const backups = path.join(directory, "backups");
  if (!fs.existsSync(backups)) return;
  const live = path.join(directory, "emulator-data");
  const liveFiles = json(path.join(live, seal)).files;
  for (const entry of fs.readdirSync(backups, {withFileTypes:true})) {
    if (!entry.isDirectory() || entry.name.startsWith("before-stop-")) continue;
    const parent = path.join(backups, entry.name);
    const exported = path.join(parent, "emulator");
    if (fs.statSync(parent).mtimeMs < since &&
        (!fs.existsSync(exported) || fs.statSync(exported).mtimeMs < since)) continue;
    try {
      verifyExport(exported);
      compareVerifiedExports(live, exported, liveFiles, json(path.join(exported, seal)).files);
    } catch (error) {
      const reason = error.code || error instanceof SyntaxError ? "백업 파일 구성 또는 JSON을 확인하세요." : error.message;
      throw new Error("새 백업 " + entry.name + "과 실사용 저장본의 일치를 확인할 수 없습니다. " + reason +
        " 두 원본과 잠금을 유지하고 README의 격리 복원 절차로 대조하세요.");
    }
  }
}

// Serialize inspecting, archiving and replacing a dead session across simultaneous starts.
// Never infer that a PID is dead from its age or from an unresponsive Hub.
export async function acquireSession(directory = local, checkPorts = requireOffline,
  locator = path.join(tmpdir(), "hub-demo-finanpt.json")) {
  const gate = path.join(directory, ".emulator-start.lock");
  try {
    fs.writeFileSync(gate, JSON.stringify({pid:process.pid}), {flag:"wx", mode:0o600});
  } catch (err) {
    if (err.code === "EEXIST") throw new Error("시작 검사 잠금(.emulator-start.lock)이 존재합니다. 다른 시작 명령이 끝날 때까지 기다리세요. 계속되면 " + recoveryHelp);
    throw err;
  }
  try {
    await checkPorts();
    if (fs.existsSync(locator)) requireDeadPid(locator);
    const session = path.join(directory, "emulator-session.json");
    const stale = fs.existsSync(session);
    if (stale) requireDeadPid(session, true);
    for (const folder of [directory, path.dirname(directory)]) {
      const pending = fs.readdirSync(folder).find(name => /^(?:\.emulator-export-|firebase-export-|\.restore-)/.test(name));
      if (pending) throw new Error("미완료 내보내기 또는 복원본 " + pending + "을 발견했습니다. 격리 환경에서 최신 원장과 대조하세요. " + recoveryHelp);
    }
    try {
      verifyExport(path.join(directory, "emulator-data"));
    } catch (err) {
      throw new Error("실사용 저장본 검증 실패 · " + err.message + ". " + recoveryHelp);
    }
    if (stale) {
      await checkPorts();
      if (fs.existsSync(locator)) requireDeadPid(locator);
      verifyExport(path.join(directory, "emulator-data"));
      verifyRecoveryBackups(directory, fs.statSync(session).mtimeMs);
      requireDeadPid(session, true);
      const archived = path.join(directory, "emulator-session-interrupted-" + unique() + ".json");
      fs.renameSync(session, archived);
      console.info("종료된 이전 세션 잠금을 보존했습니다 · " + path.basename(archived));
    }
    const id = randomUUID();
    fs.writeFileSync(session, JSON.stringify({pid:process.pid,id,version:2}), {flag:"wx",mode:0o600});
    return id;
  } finally {
    fs.unlinkSync(gate);
  }
}

export async function preparePersistent(){
  const id=await acquireSession(),stage=path.join(local,".emulator-export-"+id);
  let stopping=false;
  const timer=setInterval(()=>{
    if(!stopping && fs.existsSync(stopFile(id)) && process.listenerCount("SIGINT")>0){
      stopping=true;process.emit("SIGINT","SIGINT");
    }
  },300);
  timer.unref();
  process.on("exit",code=>{
    let saved = false;
    try{
      if(code!==0 || !fs.existsSync(stage)){console.error("완료된 종료 내보내기가 없습니다. 직전 저장본을 유지합니다.");process.exitCode=1;return;}
      sealExport(stage,id);
      const previous=backupDir("before-stop");
      fs.mkdirSync(path.dirname(previous),{recursive:true});
      fs.renameSync(dataDir,previous);
      try{fs.renameSync(stage,dataDir);}catch(e){fs.renameSync(previous,dataDir);throw e;}
      saved = true;
      console.info("정상 저장 완료 · private/emulator-data");
    }catch{console.error("종료 내보내기를 반영하지 못했습니다. private의 내보내기와 backups를 확인하세요.");process.exitCode=1;}
    finally{
      fs.rmSync(stopFile(id),{force:true});
      if (saved) fs.unlinkSync(lock);
    }
  });
  return ["emulators:start","--config",path.join(root,"firebase.json"),"--project","demo-finanpt","--only","auth,firestore,storage","--import",dataDir,"--export-on-exit",stage];
}
export async function requestStop(){
  const {pid,id,version}=json(lock);
  if(!Number.isSafeInteger(pid)||pid<=0||!pidAlive(pid))throw new Error("실행 중인 관리 세션이 없습니다. 비정상 종료 복원 절차를 확인하세요.");
  fs.closeSync(fs.openSync(stopFile(id),"a"));
  for(let i=0;i<600;i++){
    await new Promise(r=>setTimeout(r,200));
    if(!fs.existsSync(lock)){
      verifyExport(dataDir);
      if(!fs.existsSync(path.join(local,".emulator-export-"+id)) && fs.existsSync(path.join(dataDir,seal)) &&
        (version===2?json(path.join(dataDir,seal)).generation===id:fs.statSync(path.join(dataDir,seal)).mtimeMs>=startedAt-1000)){console.info("실사용 데이터 저장 및 종료 확인");return;}
      throw new Error("새 저장본을 확인할 수 없습니다. 시작 터미널의 결과를 확인하세요.");
    }
  }
  throw new Error("종료 대기 시간이 지났습니다. 실행 중인 내보내기를 확인하세요.");
}
const startedAt=Date.now();
export async function backupLive(){
  const base="http://127.0.0.1:4400";
  const hub=await (await fetch(base,{redirect:"error"})).json();
  const instances=await (await fetch(base+"/emulators",{redirect:"error"})).json();
  if(instances.auth?.port!==9099||instances.firestore?.port!==8080||instances.storage?.port!==9199)throw new Error("실사용 Emulator 포트가 일치하지 않습니다.");
  // CLI export discovers its Hub by project locator. Verify it is this server.
  const locator=json(path.join(tmpdir(),"hub-demo-finanpt.json"));
  if(!hub.pid || locator.pid!==hub.pid)throw new Error("실사용 프로젝트 Hub가 일치하지 않습니다.");
  const destination=backupDir("online");
  const result=spawnSync(process.execPath,[path.join(root,"scripts/firebase-local.mjs"),"emulators:export",destination,"--project","demo-finanpt"],{cwd:root,stdio:"inherit"});
  if(result.status!==0)throw new Error("온라인 백업을 완료하지 못했습니다.");
  sealExport(destination);verifyExport(destination);console.info(destination);
}

export function restoreExport(source){
  if(!source || fs.existsSync(dataDir) || fs.existsSync(lock))throw new Error("복원은 실사용 경로와 세션 잠금이 없을 때만 가능합니다. 기존 데이터를 별도 경로에 보존하세요.");
  const dir=fs.realpathSync(source);
  const files=inspect(dir);
  if(fs.existsSync(path.join(dir,seal)))verifyExport(dir);
  else{
    const manifest=fs.readFileSync(path.join(path.dirname(dir),"SHA256SUMS.txt"),"utf8");
    const expected=new Map(manifest.split(/\r?\n/).flatMap(line=>{
      const m=/^([0-9a-fA-F]{64})  emulator\/(.+)$/.exec(line);return m?[[m[2],m[1].toLowerCase()]]:[];
    }));
    if(expected.size!==Object.keys(files).length || Object.entries(files).some(([k,v])=>expected.get(k)!==v))throw new Error("백업 원본 체크섬이 일치하지 않습니다.");
  }
  const stage=path.join(local,".restore-"+randomUUID());
  fs.cpSync(dir,stage,{recursive:true,force:false,errorOnExist:true});
  if(!fs.existsSync(path.join(stage,seal)))sealExport(stage);
  verifyExport(stage);
  const copied=inventory(stage);
  if(Object.keys(files).length!==Object.keys(copied).length || Object.keys(files).some(k=>files[k]!==copied[k]))throw new Error("복사본 검증에 실패했습니다.");
  fs.renameSync(stage,dataDir);
}
