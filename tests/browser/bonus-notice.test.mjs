import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

test("PS·PI partial notice at desktop and 4K needs approval, persists actual DC and safely replays",async()=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const result=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(result.status,200);
  const {idToken}=await result.json();
  let browser;
  try {
    browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
    const page=await browser.newPage({viewport:{width:1920,height:1080}});
    page.setDefaultTimeout(12000);
    const btn=name=>page.getByRole("button",{name,exact:true});
    await page.goto("http://127.0.0.1:13000/login");
    await page.getByLabel("이메일").fill(email);await page.getByLabel("비밀번호").fill(password);
    await btn("로그인").click();
    const external=[];
    page.on("request",request=>{
      if(request.url().includes("/api/agent") || request.url().includes("generativelanguage.googleapis.com"))external.push(request.method());
    });
    const payload={kind:"PI",performanceYear:2034,status:"지급 완료",payments:[{form:"DC",state:"지급",paidOn:"2035-03-01",dcContribution:23}]};
    const source=JSON.stringify({schemaVersion:2,documentType:"Financial_Data_Import",financialType:"bonus",source:"bonus_notice",currency:"KRW",unit:"원",payload});
    const open=async(file=false)=>{
      await btn("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");await page.getByLabel("금융자료 유형").selectOption("bonus");
      await btn("성과급 추출 지침 복사").click();
      assert.match(await page.getByLabel("성과급 추출 지침",{exact:true}).inputValue(),/dcContribution/);
      if(file){
        await page.getByLabel("Markdown 또는 JSON 파일").setInputFiles({
          name:"notice.md",mimeType:"text/markdown",buffer:Buffer.from("# 가상 자료\n```json\n"+source+"\n```")
        });
      }else await page.getByLabel("외부 AI 추출 결과").fill(source);
      await btn("검토 초안 열기").click();
      assert.equal(await page.getByLabel("실제 현금 수령액 (원)",{exact:true}).count(),0);
      assert.equal(await page.getByLabel("실제 DC 납입액 (원)",{exact:true}).inputValue(),"23");
      const table=page.locator(".notice-table");
      assert.ok(await table.evaluate(el=>el.scrollWidth<=el.parentElement.clientWidth+2));
      await btn("기존 성과급과 비교").click();
    };
    await open();
    const save=btn("성과급 최종 승인 및 저장");
    await save.waitFor();assert.equal(await save.isDisabled(),true);
    await btn("가져오기 취소").click();
    await page.setViewportSize({width:3840,height:2160});
    await open(true);await save.waitFor();assert.equal(await page.getByLabel("반영 대상").count(),0);
    await page.getByLabel("변경 내역을 확인하고 승인합니다").check();
    await save.click();await page.getByText("성과급을 저장했습니다.").waitFor();
    await page.getByRole("region",{name:"성과급 자료 가져오기"}).getByRole("button",{name:"확인"}).click();
    await open();await page.getByLabel("반영 대상").selectOption({index:1});await btn("선택한 내용 비교").click();
    await page.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();assert.equal(await save.count(),0);
    await btn("검토 및 수정으로 돌아가기").click();
    await page.getByLabel("실제 DC 납입액 (원)").fill("0");
    await btn("기존 성과급과 비교").click();
    await page.getByLabel("반영 대상").selectOption({index:1});
    await page.getByLabel(/안내 1회차/).selectOption({index:1});
    await btn("선택한 내용 비교").click();
    await page.getByText("-23원",{exact:true}).waitFor();
    assert.equal(await save.isDisabled(),true);
    await btn("가져오기 취소").click();await btn("PS · PI").click();
    const record=page.getByRole("dialog").locator("article").filter({hasText:"2034년 PI"});
    await record.locator("summary").click();assert.match(await record.innerText(),/DC 납입.*23원/);
    assert.deepEqual(external,[]);
    page.on("dialog",d=>d.accept());await record.getByRole("button",{name:"삭제"}).click();
    await record.waitFor({state:"detached"});
  }finally{
    await browser?.close();assert.equal((await auth("delete",{idToken})).status,200);
  }
});

const plan = {
  kind:"PS",performanceYear:2031,status:"확정",confirmed:120000000,
  payments:[
    {form:"현금",state:"예정",plannedOn:"2032-02-25",planned:72000000,ratioBps:6000},
    {form:"DC",state:"예정",plannedOn:"2032-03-15",planned:24000000,ratioBps:2000},
    {form:"이연 현금",state:"예정",plannedOn:"2033-02-25",planned:12000000,ratioBps:1000},
    {form:"이연 현금",state:"예정",plannedOn:"2034-02-25",planned:12000000,ratioBps:1000},
  ]
};

test("compact bonus review keeps the full plan visible, edits percentages and protects partial records",async t=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const signup=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(signup.status,200);
  const {idToken}=await signup.json();
  let browser;
  try {
    browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
    const page=await browser.newPage();
    page.setDefaultTimeout(10000);
    const button=name=>page.getByRole("button",{name,exact:true});
    const field=name=>page.getByLabel(name,{exact:true});
    const totals=page.locator(".notice-check dd");
    const save=button("성과급 최종 승인 및 저장");
    await page.goto("http://127.0.0.1:13000/login");
    await field("이메일").fill(email);
    await field("비밀번호").fill(password);
    await button("로그인").click();
    async function open(payload) {
      await button("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");
      await page.getByLabel("금융자료 유형").selectOption("bonus");
      assert.ok(await page.locator(".import-dialog > fieldset > label").evaluateAll(labels=>
        labels.every(l=>l.offsetHeight <= l.querySelector("select").offsetHeight+2)));
      await field("외부 AI 추출 결과").fill(JSON.stringify({
        schemaVersion:2,documentType:"Financial_Data_Import",financialType:"bonus",source:"bonus_notice",
        currency:"KRW",unit:"원",payload
      }));
      await button("검토 초안 열기").click();
    }
    async function measure(stage,width){
      const metrics=await page.locator(".bonus-workspace .draft-scroll").evaluate(el=>{
        const table=el.querySelector("table");
        const rows=Array.from(table.querySelectorAll(".notice-line"));
        return {overflow:el.scrollHeight-el.clientHeight,horizontal:table.scrollWidth-table.parentElement.clientWidth,
          height:el.clientHeight,rows:rows.length,largest:Math.max(...rows.map(r=>r.offsetHeight)),
          visible:el.querySelector(".notice-check").getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1};
      });
      t.diagnostic(width+" "+stage+" "+JSON.stringify(metrics));
      assert.equal(metrics.rows,4);
      assert.ok(metrics.visible && metrics.overflow<=2 && metrics.horizontal<=2 && metrics.largest<75);
      assert.deepEqual(await totals.allTextContents(),["120,000,000원","120,000,000원","100%","0원"]);
    }
    for(const width of [1920,3840]){
      await t.test(width+"px four installments, totals and approval without scrolling",async()=>{
        await page.setViewportSize({width,height:width*9/16});
        await open(plan);
        await measure("review",width);
        assert.equal(await field("대표 지급 형태").isVisible(),false);
        assert.equal(await field("확정 세전 총액 (원)").inputValue(),"120,000,000");
        const amount=field("1회차 예정 지급·납입액 (원)");
        assert.equal(await amount.inputValue(),"72,000,000");
        const ratio=field("1회차 배분 비율 (%)");
        assert.equal(await ratio.inputValue(),"60");
        await ratio.fill("59.99");
        assert.equal(await totals.nth(2).textContent(),"99.99%");
        await ratio.fill("60.001");
        assert.ok(await button("기존 성과급과 비교").isDisabled());
        await ratio.fill("60");
        await amount.fill("");
        assert.equal(await totals.nth(1).textContent(),"미확인");
        await amount.fill("0");
        assert.equal(await totals.nth(1).textContent(),"48,000,000원");
        await amount.fill("72,000,000");
        await amount.blur();
        assert.equal(await amount.inputValue(),"72,000,000");
        await button("기존 성과급과 비교").click();
        await save.waitFor();
        await measure("approval",width);
        assert.equal(await page.locator(".ledger-comparison").count(),0);
        assert.equal(await page.getByText("신규 추가",{exact:true}).count(),0);
        if(width===1920)await button("가져오기 취소").click();
      });
    }
    await field("변경 내역을 확인하고 승인합니다").check();
    await save.click();
    await button("확인").click();
    const partial={...plan,payments:[{...plan.payments[1],planned:23000000}]};
    await open(partial);
    assert.equal(await totals.last().textContent(),"97,000,000원");
    await button("기존 성과급과 비교").click();
    await page.getByLabel("반영 대상").selectOption({index:1});
    await page.getByLabel(/안내 1회차/).selectOption({index:2});
    await button("선택한 내용 비교").click();
    await page.getByText("-1,000,000원",{exact:true}).waitFor();
    assert.equal(await page.locator(".ledger-comparison tbody tr:visible").count(),1);
    await page.getByText(/변경 없는 항목 및 기존 확인값 유지/).click();
    await page.getByText("72,000,000원",{exact:true}).first().waitFor();
    await button("가져오기 취소").click();
    await open({...plan,payments:plan.payments.toReversed()});
    await button("기존 성과급과 비교").click();
    await page.getByLabel("반영 대상").selectOption({index:1});
    await button("선택한 내용 비교").click();
    await page.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
    assert.equal(await save.count(),0);
    await button("가져오기 취소").click();
    await open({kind:"PS",performanceYear:2031,status:"부분 지급",payments:[
      {form:"주식",state:"지급",paidOn:"2032-01-02",security:"가상 종목",quantity:"2",receiptValue:28000,gross:30000}
    ]});
    assert.equal(await field("교부 시점 평가액 (원)").inputValue(),"28,000");
    assert.equal(await field("실제 현금 수령액 (원)").count(),0);
    await button("기존 성과급과 비교").click();
    await page.getByLabel("반영 대상").selectOption({index:1});
    await page.getByLabel(/안내 1회차/).selectOption("new");
    await button("선택한 내용 비교").click();
    await save.waitFor();
    const added=page.locator(".ledger-comparison tr").filter({hasText:"신규 추가"});
    assert.equal(await added.count(),1);
    assert.match(await added.innerText(),/교부 시점 평가액 28,000원/);
    await button("가져오기 취소").click();
    await button("PS · PI").click();
    const record=page.getByRole("dialog").locator("article").filter({hasText:"2031년 PS"});
    page.on("dialog",d=>d.accept());
    await record.getByRole("button",{name:"삭제"}).click();
    await record.waitFor({state:"detached"});
  }finally{
    await browser?.close();
    assert.equal((await auth("delete",{idToken})).status,200);
  }
});
