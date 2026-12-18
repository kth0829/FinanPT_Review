import {projectId as project, authOrigin, firestoreOrigin} from "../firebase/emulator-profile";
import { z } from "zod";
import { balanceSchema } from "../finance/balances";
import { transactionSchema } from "../finance/transactions";
import { bonusSchema } from "../finance/bonuses";
import type { FinanceReader } from "./tools";

export class AgentError extends Error {
  constructor(public status:number, message:string) { super(message); }
}

const root = firestoreOrigin+"/v1/projects/"+project+"/databases/(default)/documents";
export async function authenticatedReader(token:string): Promise<{uid:string;reader:FinanceReader}> {
  if (process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS !== "true") {
    throw new AgentError(503,"Agent는 로컬 Emulator에서 사용할 수 있습니다.");
  }
  const unauthorized = () => new AgentError(401,"다시 로그인하세요.");
  if (!token || token.length>8192) throw unauthorized();
  let claims;
  try { claims=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString()); } catch {throw unauthorized();}
  if (typeof claims?.exp!=="number" || typeof claims.sub!=="string" || claims.aud!==project || claims.iss!=="https://securetoken.google.com/"+project || !(claims.exp>Date.now()/1000)) throw unauthorized();
  const lookup=await fetch(authOrigin+"/identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-key",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:token}),cache:"no-store",signal:AbortSignal.timeout(5000),
  });
  if (lookup.status >= 500) throw new AgentError(503,"인증 서버에 연결할 수 없습니다.");
  if (!lookup.ok) throw unauthorized();
  const account=(await lookup.json()).users?.[0];
  if (!account || account.disabled || account.localId!==claims.sub || !/^[\w-]{1,128}$/.test(account.localId)) throw unauthorized();
  const uid:string=account.localId;
  const prefix="users/"+uid+"/";
  const headers={Authorization:"Bearer "+token};
  async function get(path:string) {
    const r=await fetch(root+"/"+prefix+path,{headers,cache:"no-store",signal:AbortSignal.timeout(8000)});
    if (r.status===401 || r.status===403) throw unauthorized();
    if (r.status===404) return null;
    if (!r.ok) throw new AgentError(503,"금융 기록을 읽을 수 없습니다.");
    return r.json();
  }
  async function list(path:string) {
    const rows:{id:string;data:Record<string,unknown>}[]=[];
    let cursor="";
    do {
      const res=await get(path+"?"+new URLSearchParams({pageSize:"300",pageToken:cursor}));
      for(const d of res?.documents ?? []) {
        const parent=root.split("/v1/")[1]+"/"+prefix+path+"/";
        if (!d.name.startsWith(parent) || d.name.slice(parent.length).includes("/")) throw unauthorized();
        rows.push({id:d.name.slice(parent.length),data:decode(d.fields)});
      }
      cursor=res?.nextPageToken ?? "";
    } while(cursor);
    return rows;
  }
  return {uid,reader:{
    async balances(){return (await list("balances")).filter(r=>!r.data.archivedAt).map(r=>({...balanceSchema.parse(r.data),id:r.id}));},
    async noDebt(){const d=await get("financeSettings/debt");return d ? z.boolean().parse(decode(d.fields).none) : false;},
    async transactions(){return (await list("transactions")).map(r=>({...transactionSchema.parse(r.data), id:r.id}));},
    async bonuses(){return Promise.all((await list("bonuses")).map(async r=>{
      const children=await list("bonuses/"+encodeURIComponent(r.id)+"/payments");
      const byId=new Map(children.map(p=>[p.id,p.data]));
      const ids=z.array(z.uuid()).parse(r.data.paymentIds);
      return bonusSchema.parse({...r.data,payments:ids.map(id=>byId.get(id))});
    }));},
  }};
}
type Field={stringValue?:string;integerValue?:string;booleanValue?:boolean;timestampValue?:string;arrayValue?:{values?:Field[]};nullValue?:null};
function unpack(v:Field):unknown {
  if (v.arrayValue) return (v.arrayValue.values??[]).map(unpack);
  if (v.integerValue!==undefined) return z.number().int().parse(Number(v.integerValue));
  return v.stringValue ?? v.booleanValue ?? v.timestampValue ?? null;
}
function decode(fields:Record<string,Field>) {
  return Object.fromEntries(Object.entries(fields).map(([key,v])=>[key,unpack(v)]));
}
