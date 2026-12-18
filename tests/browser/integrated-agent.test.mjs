import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";

const button = (root, name) => root.getByRole("button", {name, exact:true});
const field = (root, name) => root.getByLabel(name, {exact:true});

async function addBalance(page, day, scope, name, amount) {
  await button(page,"자산·부채 관리").click();
  await button(page,"항목 등록").click();
  await page.getByLabel("평가 구분").selectOption(scope);
  await field(page,"유형").selectOption(scope==="debt"?"대출":"예금");
  await field(page,scope==="debt"?"부채명":"자산명").fill(name);
  await field(page,"금액 (원)").fill(amount);
  await field(page,"평가 기준일").fill(day);
  await button(page,"확인 후 저장").click();
  await page.getByRole("dialog").getByText(name,{exact:true}).waitFor();
  await button(page,"닫기").click();
}

test("one account follows the ledger, two spending policies, local analysis, synthetic Agent and verifiable download", async()=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid", password=randomUUID();
  const response=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(response.status,200);
  const {idToken,localId}=await response.json();
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const year=Number(today.slice(0,4)), end=String(year+1), period=today.slice(0,7);
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try {
    const context=await browser.newContext({viewport:{width:3840,height:2160},locale:"ko-KR"});
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("dialog",d=>d.accept());
    let agentPosts=0;
    page.on("request",r=>{if(r.method()==="POST" && r.url().endsWith("/api/agent"))agentPosts++;});
    await page.goto("http://127.0.0.1:13000/login");
    await field(page,"이메일").fill(email);await field(page,"비밀번호").fill(password);
    await button(page,"로그인").click();
    await addBalance(page,today,"account","가상 통합 계좌","7342");
    await addBalance(page,today,"debt","가상 통합 부채","345");
    await button(page,"거래 관리").click();
    await button(page,"급여 명세").click();await button(page,"명세 등록").click();
    await field(page,"급여 대상 연월").fill(period);await field(page,"급여 지급일").fill(today);
    await field(page,"지급 금액 1").fill("100");await button(page,"명세 저장").click();
    await page.getByText(period+" 급여 · 계산 실수령액 100원",{exact:true}).waitFor();
    await button(page,"닫기").click();await button(page,"닫기").click();

    await button(page,"PS · PI").click();
    for(const [index,kind] of ["PS","PI"].entries()){
      await button(page,"성과급 등록").click();
      await field(page,"성과급 유형").selectOption(kind);
      await field(page,"실적 귀속연도").fill(String(year));
      await field(page,"예상 세전 총액 (원)").fill(String(91+index));
      await button(page,"성과급 저장").click();
      await page.getByRole("dialog").locator("article").filter({hasText:year+"년 "+kind}).waitFor();
    }
    await button(page,"닫기").click();
    await button(page,"재무 목표 관리").click();await button(page,"목표 등록").click();
    await field(page,"목표 이름").fill("가상 통합 주택");
    await page.getByLabel("목표 유형").selectOption("주택 구입 자금");
    await page.getByLabel("목표 금액").fill("5000");await page.getByLabel("목표 날짜").fill(end+"-12-31");
    await page.getByLabel("확인 상태").selectOption("확인");await button(page,"목표 저장").click();
    await page.getByRole("dialog").getByText("가상 통합 주택",{exact:true}).waitFor();
    await button(page,"닫기").click();
    await button(page.getByRole("navigation"),"자산 시뮬레이션").click();
    const sim=page.getByRole("dialog",{name:"자산 시뮬레이션",exact:true});
    for(const [index,preset] of ["기준","보수적"].entries()){
      if(index){await sim.getByLabel("시나리오 선택").selectOption(preset);await button(sim,"가정 입력").click();}
      await field(sim,"종료연도").fill(end);
      for(const [pool,amount] of [["현금성","1300"],["일반 투자","700"],["인출 제약","4000"]]){
        await sim.getByLabel(pool+" 배분").fill(amount);
        await sim.getByLabel(pool+" 연 수익률").fill("0");
      }
      await sim.getByLabel("정기 저축에 성과급 포함 여부").selectOption("separate");
      await sim.getByLabel("지출 목표 자금 부족 시").selectOption(index?"partial":"defer");
      await sim.getByRole("checkbox",{name:/가상 통합 주택/}).check();
      await sim.getByLabel("목표 자금 범위").selectOption("liquid");
      await button(sim,"시나리오 저장 및 계산").click();
      await sim.getByText(/가상 통합 주택 · .*부족 3,000원/).waitFor();
    }
    await sim.getByLabel("시나리오 선택").selectOption("기준");
    await button(sim,"이 시나리오 로컬 분석").click();
    const agent=page.getByRole("dialog",{name:"AI Agent",exact:true});
    const answer=agent.locator(".analysis-answer");
    async function askLocal(topic,expected){
      await button(agent,topic).click();await answer.filter({hasText:expected}).waitFor();
    }
    await askLocal("현재 금융 현황","현재 순자산 6,997원");
    await askLocal("주택 구입 목표 자금","부족액 3,000원");
    await askLocal("시나리오 비교","연말 차이 2,000원");
    const editor=await context.newPage();editor.on("dialog",d=>d.accept());
    await editor.goto("http://127.0.0.1:13000/dashboard");
    await addBalance(editor,today,"account","추가 가상 계좌","1");await editor.close();
    await askLocal("현재 금융 현황","현재 순자산 6,998원");
    assert.equal(agentPosts,0);

    await page.setViewportSize({width:360,height:800});
    await button(agent,"가상 원장 AI 분석").click();
    const live=process.env.FINANPT_LIVE_AGENT_UI==="1";
    if(live)await agent.getByLabel("응답 제공자").selectOption("gemini");
    await field(agent,"질문").fill("기준 시나리오 주택 목표 자금");
    if(live){
      assert.equal(await button(agent,"질문 보내기").isEnabled(),false);
      await agent.getByRole("checkbox").check();
    }
    async function send(label){
      const posted=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/agent"),{timeout:75000});
      await button(agent,label).click();
      return posted;
    }
    let result=await send("질문 보내기"), attempts=1;
    if(live && result.status()===503 && (await result.json()).error.includes("일시적으로 혼잡")){
      // The authenticated route enforces a 15-second per-user cooldown.
      await new Promise(resolve=>setTimeout(resolve,15500));
      result=await send("다시 시도");attempts++;
    }
    if(!result.ok())assert.fail("가상 Agent 응답 "+result.status()+" · "+(await result.json()).error);
    await agent.getByText(/도구 실행 기록/).click({timeout:75000});
    await agent.getByText("get_goal_funding · 성공",{exact:true}).waitFor();
    assert.equal(agentPosts,attempts);
    assert.ok(await agent.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await button(agent,"대화를 선택해 종합 보고서 만들기").click();
    const review=page.getByRole("dialog",{name:"종합 분석 보고서",exact:true});
    await review.getByText(/대화 1 ·/).click();await review.getByLabel("대화 1 포함").check();
    for(const p of ["기준","보수적"])await review.getByLabel(p+" 시나리오 포함").check();
    const pending=page.waitForEvent("download");await button(review,"종합 분석 보고서 다운로드").click();
    const md=await readFile(await (await pending).path(),"utf8");
    const report=JSON.parse(md.split("```json\n")[1].split("\n```")[0]);
    assert.equal(report.snapshot.data.balances.assets,"7343");assert.equal(report.snapshot.data.balances.net,"6998");
    assert.equal(report.snapshot.data.payroll.length,1);
    assert.deepEqual(report.snapshot.data.bonuses.map(b=>b.kind).sort(),["PI","PS"]);
    for(const r of report.simulation.finalResult){
      const g=r.goals[0];
      assert.equal(g.met,false);assert.equal(BigInt(g.shortfall),BigInt(g.amount)-BigInt(g.available));
      assert.equal(g.spent,r.preset==="기준"?"0":"2000");
      assert.equal(BigInt(r.lastYear.assets),7343n-BigInt(g.spent));
    }
    assert.equal(report.localAnalysis.source,"user-ledger-and-saved-assumptions");
    assert.ok(report.localAnalysis.evidence.some(e=>e.facts.some(f=>f.label==="현재 순자산" && f.value==="6998")));
    const [turn]=report.agent.turns;
    assert.equal(turn.provider,live?"gemini":"mock");
    assert.equal(turn.tools[0].name,"get_goal_funding");assert.equal(turn.tools[0].source,"가상 데이터");
    assert.ok(!md.includes(localId) && !md.includes("가상 통합 주택"));
  } finally {
    await browser.close();assert.equal((await auth("delete",{idToken})).status,200);
  }
});
