import { afterEach,beforeEach,expect,it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { acquireSession,sealExport,verifyExport } from "../../scripts/emulator-data.mjs";

let dir;
const put=(file,data)=>{const target=path.join(dir,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,data);};
beforeEach(()=>{
  dir=fs.mkdtempSync(path.join(os.tmpdir(),"finanpt-persistence-fixture-"));
  put("firebase-export-metadata.json",JSON.stringify({auth:{path:"auth_export"},firestore:{metadata_file:"firestore_export/firestore_export.overall_export_metadata"},storage:{path:"storage_export"}}));
  put("auth_export/accounts.json",JSON.stringify({users:[{localId:"synthetic-fixture"}]}));
  put("auth_export/config.json","{}");put("storage_export/buckets.json","[]");
  put("firestore_export/firestore_export.overall_export_metadata","synthetic metadata");
  put("firestore_export/all_namespaces/all_kinds/test.export_metadata","synthetic shard metadata");
  put("firestore_export/all_namespaces/all_kinds/output-0","synthetic document");
});
afterEach(()=>{if(path.dirname(dir)===os.tmpdir() && path.basename(dir).startsWith("finanpt-persistence-fixture-"))fs.rmSync(dir,{recursive:true});});
it("requires a sealed complete export and checks every component",()=>{
  expect(()=>verifyExport(dir)).toThrow();sealExport(dir);verifyExport(dir);
  put("firestore_export/all_namespaces/all_kinds/output-0","changed");expect(()=>verifyExport(dir)).toThrow();
});
it("rejects empty auth when recovering the personal ledger",()=>{
  put("auth_export/accounts.json",'{"users":[]}');expect(()=>sealExport(dir)).toThrow();
});
it("refuses a missing Firestore shard before promotion",()=>{
  fs.unlinkSync(path.join(dir,"firestore_export/all_namespaces/all_kinds/output-0"));expect(()=>sealExport(dir)).toThrow();
});
it("rejects a removed storage component",()=>{
  sealExport(dir);fs.unlinkSync(path.join(dir,"storage_export/buckets.json"));expect(()=>verifyExport(dir)).toThrow();
});

function recoveryFixture() {
  // Construct the same layout under a unique temp root; never use the personal Hub or files.
  sealExport(dir);
  const local = path.join(dir,"workspace","private");
  const data = path.join(local,"emulator-data");
  fs.mkdirSync(data,{recursive:true});
  for (const entry of fs.readdirSync(dir).filter(name=>name!=="workspace")) {
    fs.cpSync(path.join(dir,entry),path.join(data,entry),{recursive:true});
  }
  const dead = spawnSync(process.execPath,["-e",""],{windowsHide:true});
  expect(dead.status).toBe(0);
  const previous = {pid:dead.pid, id:randomUUID(), version:2};
  const lock = path.join(local,"emulator-session.json");
  fs.writeFileSync(lock,JSON.stringify(previous));
  const locator = path.join(dir,"hub.json");
  fs.writeFileSync(locator,JSON.stringify({pid:dead.pid}));
  const start = (probe=async()=>{}) => acquireSession(local,probe,locator);
  return {local,data,previous,lock,locator,start};
}

it("archives only a dead owner after verifying the export, then blocks a second start",async()=>{
  const f=recoveryFixture();
  const id=await f.start();
  const archived=fs.readdirSync(f.local).filter(name=>name.startsWith("emulator-session-interrupted-"));
  expect(archived).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(path.join(f.local,archived[0]),"utf8"))).toEqual(f.previous);
  verifyExport(f.data);
  await expect(f.start()).rejects.toThrow(/PID/);
  expect(JSON.parse(fs.readFileSync(f.lock,"utf8")).id).toBe(id);
});

it.each(["owner","hub","port","invalid lock","damaged export","pending exit","newer backup"])(
  "preserves all recovery evidence when unsafe: %s",async reason=>{
    const f=recoveryFixture();
    if(reason==="owner")fs.writeFileSync(f.lock,JSON.stringify({...f.previous,pid:process.pid}));
    if(reason==="hub")fs.writeFileSync(f.locator,JSON.stringify({pid:process.pid}));
    if(reason==="invalid lock")fs.writeFileSync(f.lock,"{}");
    if(reason==="damaged export")fs.appendFileSync(path.join(f.data,"auth_export/accounts.json")," ");
    if(reason==="pending exit")fs.mkdirSync(path.join(f.local,".emulator-export-"+f.previous.id));
    if(reason==="newer backup"){
      const copy=path.join(f.local,"backups","online-test","emulator");
      fs.cpSync(f.data,copy,{recursive:true});
      fs.unlinkSync(path.join(copy,".finanpt-integrity.json"));
      fs.writeFileSync(path.join(copy,"auth_export/accounts.json"),'{"users":[{"localId":"other-fixture"}]}');
      sealExport(copy);
      fs.utimesSync(f.lock,new Date(0),new Date(0));
    }
    const before=fs.readFileSync(f.lock);
    const errors={"owner":/PID/, "hub":/PID/, "port":/port occupied/, "invalid lock":/판별/,
      "damaged export":/저장본 검증 실패/, "pending exit":/미완료 내보내기/, "newer backup":/새 백업/};
    let probes=0;
    await expect(f.start(async()=>{if(reason==="port" && ++probes===2)throw Error("port occupied");})).rejects.toThrow(errors[reason]);
    expect(fs.readFileSync(f.lock)).toEqual(before);
    expect(fs.readdirSync(f.local).some(name=>name.startsWith("emulator-session-interrupted-"))).toBe(false);
  });

it("serializes competing starts while a dead session is being examined",async()=>{
  const f=recoveryFixture();
  const gate=Promise.withResolvers();
  const first=f.start(()=>gate.promise);
  try {await expect(f.start()).rejects.toThrow(/시작 검사 잠금/);}
  finally {gate.resolve();}
  expect(JSON.parse(fs.readFileSync(f.lock,"utf8")).pid).toBe(f.previous.pid);
  await first;
  expect(JSON.parse(fs.readFileSync(f.lock,"utf8")).pid).toBe(process.pid);
});

// Simulate two sealed single-shard exports around a terminated session.
// Only the timestamps and physical record order change in the safe case.
function recoveryPair(change = {}) {
  const shard = "firestore_export/all_namespaces/all_kinds/";
  function timestamp(micros) {
    let rest = BigInt(micros);
    const bytes = [];
    while (rest >= 128n) {
      bytes.push(Number(rest & 127n) | 128);
      rest >>= 7n;
    }
    return Buffer.from([...bytes, Number(rest)]);
  }
  function metadata(time) {
    return Buffer.concat([Buffer.from("\x0a\x24\x0a\x10firestore_export\x10"),timestamp(time),
      Buffer.from([0x18]),timestamp(time + 1000),Buffer.from("\x12\x0c\x0a\x00\x12\x08output-0")]);
  }
  function record(text) {
    const header = Buffer.alloc(7);
    header.writeUInt16LE(Buffer.byteLength(text),4);
    header[6] = 1;
    return Buffer.concat([header,Buffer.from(text)]);
  }
  const user = {localId:"synthetic-fixture",disabled:false,passwordHash:"synthetic-hash",salt:"synthetic-salt"};
  const first = record("sample/a=10"), second = record("sample/b=20");
  const meta = JSON.parse(fs.readFileSync(path.join(dir,"firebase-export-metadata.json")));
  meta.firestore.version = "1.22.0";
  put("firebase-export-metadata.json",JSON.stringify(meta));
  put("auth_export/accounts.json",JSON.stringify({users:[{...user,passwordUpdatedAt:1700000000000,validSince:"1700000000"}]}));
  fs.unlinkSync(path.join(dir,shard,"test.export_metadata"));
  const descriptor = shard+"all_namespaces_all_kinds.export_metadata";
  put(descriptor,metadata(1700000000000000));
  put(shard+"output-0",Buffer.concat([first,second]));
  const fixture = recoveryFixture();
  const backup = path.join(fixture.local,"backups","online-test","emulator");
  fs.cpSync(fixture.data,backup,{recursive:true});
  fs.unlinkSync(path.join(backup,".finanpt-integrity.json"));
  const account = {...user,passwordUpdatedAt:1800000000000,validSince:"1800000000",
    lastRefreshAt:"2028-01-15T08:00:00.000Z",...change.user};
  fs.writeFileSync(path.join(backup,"auth_export/accounts.json"),JSON.stringify({users:[account]}));
  fs.writeFileSync(path.join(backup,descriptor),change.badMetadata?"other format":metadata(1800000000000000));
  fs.writeFileSync(path.join(backup,shard+"output-0"),Buffer.concat([second,change.row?record(change.row):first]));
  if(change.storage)fs.writeFileSync(path.join(backup,"storage_export/buckets.json"),'[{"name":"synthetic"}]');
  sealExport(backup);
  fs.utimesSync(fixture.lock,new Date(0),new Date(0));
  return {...fixture,backup};
}

it("recovers a dead session after an equivalent online export with reordered documents and refreshed auth",async()=>{
  const f=recoveryPair();
  const seals=[f.data,f.backup].map(d=>fs.readFileSync(path.join(d,".finanpt-integrity.json")));
  expect(seals[0]).not.toEqual(seals[1]);
  await f.start();
  for(const [i,d] of [f.data,f.backup].entries()){
    verifyExport(d);
    expect(fs.readFileSync(path.join(d,".finanpt-integrity.json"))).toEqual(seals[i]);
  }
});

it.each([
  ["field value",{row:"sample/a=11"},/문서 레코드/],
  ["document path",{row:"sample/c=10"},/문서 레코드/],
  ["repeated record",{row:"sample/b=20"},/문서 레코드/],
  ["password",{user:{passwordHash:"changed"}},/보안 정보/],
  ["revocation",{user:{validSince:"1800000001"}},/보안 정보/],
  ["disabled",{user:{disabled:true}},/보안 정보/],
  ["unrecognized metadata",{badMetadata:true},/내보내기 형식/],
  ["bucket",{storage:true},/Storage/],
  ["broken seal",{corrupt:true},/SHA-256/],
])("keeps the previous lock and stops when a backup differs in %s",async(_,change,message)=>{
  const f=recoveryPair(change);
  if(change.corrupt)fs.appendFileSync(path.join(f.backup,"auth_export/accounts.json")," ");
  const original=fs.readFileSync(f.lock);
  await expect(f.start()).rejects.toThrow(message);
  expect(fs.readFileSync(f.lock)).toEqual(original);
  verifyExport(f.data);
});
