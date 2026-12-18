"use client";

import { useEffect, useState } from "react";
import { FirebaseError } from "firebase/app";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { useRouter } from "next/navigation";

type Session = "loading" | "signed-in" | "signed-out" | "unavailable";
const key="finanpt.session-status";
export function clearSessionNotice(){
  try{sessionStorage.removeItem(key);}catch{/* Browser storage may be disabled. */}
}
function remember(value:string){
  try{sessionStorage.setItem(key,value);}catch{/* No credentials are stored here. */}
}
function remembered(){
  try{return sessionStorage.getItem(key);}catch{return null;}
}
const expiredCodes=new Set(["auth/invalid-refresh-token","auth/invalid-user-token","auth/user-token-expired","auth/user-disabled","auth/user-not-found"]);

export function useAuthRoute(required: "signed-in" | "signed-out") {
  const [state,setState]=useState<{session:Session;uid:string|null;expired:boolean}>({session:"loading",uid:null,expired:false});
  const router=useRouter();
  useEffect(()=>{
    let active=true;
    let unsubscribe:(()=>void)|undefined;
    let revision=0;
    const unavailable=()=>{if(active)setState({session:"unavailable",uid:null,expired:false});};
    import("./client").then(({getFirebaseClient})=>{
      if(!active)return;
      const {auth}=getFirebaseClient();
      unsubscribe=onAuthStateChanged(auth,async user=>{
        const current=++revision;
        if(!active)return;
        if(!user){
          if(remembered()==="active")remember("expired");
          setState({session:"signed-out",uid:null,expired:remembered()==="expired"});
          if(required==="signed-in")router.replace("/login");
          return;
        }
        try{
          // A cached ID token may still look valid after an Emulator restore.
          await user.getIdToken(true);
          if(!active || revision!==current || auth.currentUser!==user)return;
          remember("active");
          setState({session:"signed-in",uid:user.uid,expired:false});
          if(required==="signed-out")router.replace("/dashboard");
        }catch(e){
          if(!active || revision!==current)return;
          if(e instanceof FirebaseError && expiredCodes.has(e.code)){
            remember("expired");
            if(auth.currentUser===user){
              try{await signOut(auth);}catch{unavailable();}
            }
          }else unavailable();
        }
      },unavailable);
    }).catch(unavailable);
    return ()=>{active=false;unsubscribe?.();};
  },[required,router]);
  return state;
}
