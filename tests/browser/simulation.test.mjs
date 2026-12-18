import metadata from "../../package.json" with { type: "json" };
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {chromium} from "playwright";
import {initializeApp,deleteApp} from "firebase/app";
import {connectAuthEmulator,getAuth,createUserWithEmailAndPassword,deleteUser} from "firebase/auth";
import {getFirestore,connectFirestoreEmulator,collection,doc,getDocsFromServer,setDoc,serverTimestamp,terminate} from "firebase/firestore";

test("4K and mobile scenario input, persisted comparison, goal shortfall and selected Markdown download",async t=>{
  const app=initializeApp({projectId:"demo-finanpt-test",apiKey:"demo-key"},randomUUID());
  const auth=getAuth(app);connectAuthEmulator(auth,"http://127.0.0.1:19099",{disableWarnings:true});
  const db=getFirestore(app);connectFirestoreEmulator(db,"127.0.0.1", 18080);
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const {user}=await createUserWithEmailAndPassword(auth,email,password);
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try{
    const goal=doc(collection(db,"users",user.uid,"goals"));
    await setDoc(goal,{type:"주택 구입 자금",name:"검증 목표",amount:503,targetOn:"2031-12-31",treatment:"expense",priority:"보통",status:"확인",memo:"",
      source:"manual",createdAt:serverTimestamp(),updatedAt:serverTimestamp(),previousUpdatedAt:null,archived:false,archivedAt:null});
    const page=await browser.newPage({viewport:{width:3840,height:2160}});
    page.on("dialog",d=>d.accept());
    await page.goto("http://127.0.0.1:13000/login");await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);await page.getByRole("button",{name:"로그인",exact:true}).click();
    await page.getByRole("navigation").getByRole("button",{name:"자산 시뮬레이션"}).click();
    const dialog=page.getByRole("dialog",{name:"자산 시뮬레이션",exact:true});
    for(const [index,p] of ["기준","보수적","낙관적"].entries()){
      if(index){await dialog.getByLabel("시나리오 선택").selectOption(p);await dialog.getByRole("button",{name:"가정 입력"}).click();}
      await dialog.getByLabel("시작 금액 출처").selectOption("manual");
      await dialog.getByLabel("시작 기준일").fill("2031-12-30");await dialog.getByLabel("종료연도").fill("2031");
      await dialog.getByLabel("가정 시작 자산").fill("1000");await dialog.getByLabel("가정 부채").fill("0");
      await dialog.getByLabel("현금성 배분").fill(String(100+index));
      for(const label of ["현금성","일반 투자","인출 제약"]) await dialog.getByLabel(label+" 연 수익률").fill("0");
      await dialog.getByLabel("정기 저축에 성과급 포함 여부").selectOption("separate");
      await dialog.getByRole("checkbox",{name:/검증 목표/}).check();
      await dialog.getByRole("button",{name:"시나리오 저장 및 계산"}).click();
      await dialog.getByText(new RegExp("검증 목표 · 2031-12-31 · 부족 "+(403-index)+"원")).waitFor();
      assert.ok(await dialog.locator(".recharts-surface").count()>0);
      if(index===0){await dialog.getByRole("button",{name:"닫기",exact:true}).click();await page.setViewportSize({width:360,height:800});
        await page.getByRole("button",{name:"자산 시뮬레이션 열기"}).click();}
    }
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await dialog.getByRole("button",{name:"종합 보고서로 내보내기"}).click();
    const review=page.getByRole("dialog",{name:"종합 분석 보고서",exact:true});
    await review.getByLabel("기준 시나리오 포함").check();await review.getByLabel("낙관적 시나리오 포함").check();
    async function savedInputs(){
      return Promise.all(["goals","scenarios","balances","payslips","transactions","bonuses"].map(async key=>{
        const rows=await getDocsFromServer(collection(db,"users",user.uid,key));
        return rows.docs.map(row=>[row.id,row.data()]);
      }));
    }
    const before=await savedInputs();
    const pending=page.waitForEvent("download");await review.getByRole("button",{name:"종합 분석 보고서 다운로드"}).click();
    const md=await readFile(await (await pending).path(),"utf8");
    const report=JSON.parse(md.split("```json\n")[1].split("\n```")[0]);
    assert.deepEqual(report.simulation.assumptions.map(a=>a.preset),["기준","낙관적"]);
    assert.equal(report.simulation.finalResult[0].goals[0].shortfall,"403");
    assert.equal(report.snapshot.data.balances.assets,null);
    assert.ok(!md.includes(goal.id) && !md.includes(user.uid) && !md.includes("검증 목표"));
    await t.test("download a brief with every saved scenario and leave ledger inputs unchanged",async()=>{
      await review.getByRole("button",{name:"닫기",exact:true}).click();
      await dialog.getByRole("button",{name:"닫기",exact:true}).click();
      await page.getByRole("button",{name:"금융 현황 내보내기"}).click();
      await page.getByRole("button",{name:"AI 분석용 요약 보고서",exact:true}).click();
      const brief=page.getByRole("dialog",{name:"AI 분석용 요약 보고서",exact:true});
      await brief.getByLabel("보고서의 자료 출처").selectOption("synthetic");
      const download=page.waitForEvent("download");
      await brief.getByRole("button",{name:"AI 분석용 요약 보고서 다운로드"}).click();
      const file=await download;
      assert.match(file.suggestedFilename(),/^FinanPT_AI_Brief_\d{4}-\d{2}-\d{2}\.md$/);
      const text=await readFile(await file.path(),"utf8");
      const data=JSON.parse(text.split("```json\n")[1].split("\n```")[0]);
      assert.equal(data.source,"synthetic");
      assert.ok(text.includes("FinanPT "+metadata.version));
      assert.deepEqual(data.finals.map(f=>f.scenario),["보수적","기준","낙관적"]);
      for(const run of report.simulation.finalResult){
        assert.equal(data.finals.find(f=>f.scenario===run.preset).assets,run.lastYear.assets);
      }
      assert.ok(!text.includes(goal.id) && !text.includes(user.uid) && !text.includes("검증 목표"));
      assert.deepEqual(await savedInputs(),before);
    });
  }finally{await browser.close();await terminate(db);await deleteUser(user);await deleteApp(app);}
});
