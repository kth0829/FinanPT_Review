import {strict as assert} from "node:assert";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {chromium} from "playwright";
import {readFileSync} from "node:fs";

const sample=JSON.parse(readFileSync("FinanPT_Import_Schema.md","utf8").split("```json")[2].split("```")[0]);
test("financial assets through review, back, cancel, approval and repeat",async t=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const created=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(created.status,200);
  const {localId,idToken}=await created.json();
  const base="http://127.0.0.1:18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/"+localId+"/";
  const list=async name=>{
    const res=await fetch(base+name,{headers:{Authorization:"Bearer "+idToken}});
    assert.equal(res.status,200);return (await res.json()).documents??[];
  };
  let browser;
  try {
    browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",()=>errors.push("browser error"));
    page.on("request",r=>{if(r.url().includes("/api/agent")||r.url().includes("generativelanguage"))errors.push("AI call");});
    page.setDefaultTimeout(7500);
    const button=name=>page.getByRole("button",{name,exact:true}),field=name=>page.getByLabel(name,{exact:true});
    const compare=button("기존 자산과 비교"),save=button("금융자산 최종 승인 및 저장");
    const approved=field("대응 관계와 변경 내역을 확인하고 승인합니다");
    await page.goto("http://127.0.0.1:13000/login");
    await field("이메일").fill(email);await field("비밀번호").fill(password);await button("로그인").click();
    async function open(d,upload=false){
      // Keep a failed subtest from leaving an open modal over the next fixture.
      if(await button("가져오기 취소").isVisible())await button("가져오기 취소").click();
      await button("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");
      await page.getByLabel("금융자료 유형").selectOption("assets");
      if(upload)await page.getByLabel("Markdown 또는 JSON 파일").setInputFiles({name:"example.md",mimeType:"text/markdown",
        buffer:Buffer.from("# 가상\n```json\n"+JSON.stringify(d)+"\n```")});
      else await page.getByLabel("외부 AI 추출 결과").fill(JSON.stringify(d));
      await button("검토 초안 열기").click();
      await compare.waitFor();
    }
    async function layout(width,stage){
      const metrics=await page.locator(".asset-workspace .draft-scroll").evaluate(el=>({
        overflow:el.scrollHeight-el.clientHeight,
        horizontal:Math.max(...Array.from(el.querySelectorAll("table"),tbl=>tbl.scrollWidth-tbl.parentElement.clientWidth)),
        buttons:el.nextElementSibling.getBoundingClientRect().bottom<=innerHeight,
        fields:[...el.querySelectorAll("input:not([type=checkbox]),select")].every(e=>e.clientWidth>58)
      }));
      t.diagnostic(width+" "+stage+" "+JSON.stringify(metrics));
      assert.ok(metrics.horizontal<=2&&metrics.overflow===0&&metrics.buttons&&metrics.fields);
    }
    for(const width of [1920,3840])await t.test(width+"px asset table and approval",async()=>{
      await page.setViewportSize({width,height:width*9/16});
      await open({...sample,asOf:null},width===1920);
      await page.getByLabel("공통 평가 기준일").fill(sample.asOf);
      await layout(width,"edit");
      assert.equal(await field("1행 평가액").inputValue(),"1,000");
      await field("1행 평가액").fill("2000");
      await page.getByText("전체 목록 합계 불일치").waitFor();
      await field("1행 평가액").fill("1,000");
      await field("3행 반영 대상").selectOption("new");
      await field("4행 반영 대상").selectOption("new");
      await field("5행 반영 대상").selectOption("new");
      await compare.click();
      await approved.waitFor();
      await layout(width,"approve");
      await approved.check();
      await button("검토 및 수정으로 돌아가기").click();
      await field("4행 평가손익").fill("-10");
      await compare.click();
      await approved.waitFor();
      assert.ok(!await approved.isChecked() && await save.isDisabled());
      assert.equal((await list("balances")).length,0);
      if(width===1920){
        await button("가져오기 취소").click();
        assert.equal((await list("valuations")).length,0);
      }
    });
    await approved.check();await save.click();await button("확인").click();
    assert.equal((await list("balances")).length,5);
    assert.equal((await list("valuations")).length,5);
    const single={...sample,payload:{items:[sample.payload.items[0]]}};
    await open(single);await compare.click();await page.getByRole("heading",{name:"변경 없음"}).waitFor();
    assert.equal(await save.count(),0);
    await button("가져오기 취소").click();
    await open(single);await field("1행 평가액").fill("4000");await compare.click();
    await page.getByText("3,000원",{exact:true}).waitFor();
    await approved.check();await save.click();await button("확인").click();
    assert.equal((await list("valuations")).length,5);
    for(const width of [1920,3840])await t.test(width+"px long mixed list keeps the last row and approval reachable",async()=>{
      await page.setViewportSize({width,height:width*9/16});
      const items=Array.from({length:24},(_,i)=>({
        ...sample.payload.items[i%2?3:0],ref:"x"+i,name:"가상 항목 "+i,institution:"가상 금융",
        includedIn:i%2?"bundle":undefined
      }));
      items.push({...sample.payload.items[1],name:"가상 계좌 전체",ref:"bundle",amount:3600});
      // Keep a failed subtest from leaving an open modal over the next fixture.
      if(await button("가져오기 취소").isVisible())await button("가져오기 취소").click();
      await button("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");
      await page.getByLabel("금융자료 유형").selectOption("assets");
      await page.getByLabel("Markdown 또는 JSON 파일").setInputFiles({
        name:"example.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({...sample,payload:{items}}))
      });
      await button("검토 초안 열기").click();
      await compare.waitFor();
      await field("24행 상세").click();
      assert.ok(await page.getByLabel("수익률 (%)").isVisible());
      await field("24행 상세").click();
      const fit=()=>page.locator(".asset-workspace .draft-scroll").evaluate(el=>
        [...el.querySelectorAll("table")].every(t=>t.scrollWidth<=t.parentElement.clientWidth+1)&&
        el.nextElementSibling.getBoundingClientRect().bottom<=innerHeight);
      assert.ok(await fit());
      await compare.click();
      await approved.waitFor();
      assert.ok(await fit());
      await approved.check();
      await button("가져오기 취소").click();
      assert.equal((await list("balances")).length,5);
    });
    // A visible footer is insufficient: the grid can paint over it while a
    // fieldset reports scrollHeight but never consumes wheel input.
    const pane=page.locator(".asset-workspace .draft-scroll");
    const bar=page.locator(".asset-workspace .draft-actions");
    const metrics=()=>pane.evaluate(el=>{
      const bounds=e=>e.getBoundingClientRect();
      const hit=e=>{
        const r=bounds(e);
        return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      };
      const rows=el.querySelectorAll("tbody tr"),first=rows[0],last=rows[rows.length-1];
      const footer=el.nextElementSibling;
      return {
        client:el.clientHeight,scroll:el.scrollHeight,y:el.scrollTop,
        first:bounds(first).top>=bounds(el).top&&hit(first),
        last:bounds(last).bottom<=bounds(el).bottom+1&&hit(last),
        gap:Math.round(bounds(footer).top-bounds(last).bottom),
        separate:bounds(el).bottom<=bounds(footer).top+1&&bounds(footer).bottom<=innerHeight,
        fits:el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll("table")].every(e=>e.scrollWidth<=e.parentElement.clientWidth+1),
        actions:[...footer.querySelectorAll("button")].every(hit),
        controls:[...el.querySelectorAll("select")].filter(e=>/금액 구분|자산 유형/.test(e.ariaLabel)).every(e=>{
          const ctx=document.createElement("canvas").getContext("2d");
          const style=getComputedStyle(e);
          ctx.font=style.font;
          return ctx.measureText(e.selectedOptions[0].text).width+parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+20<=e.clientWidth;
        })
      };
    });
    async function inspect(width,count,stage){
      const notes=pane.locator(".asset-notes"), summary=notes.locator("summary");
      const start=await metrics();
      assert.ok(start.first&&start.fits&&start.actions&&start.separate&&start.controls,JSON.stringify(start));
      assert.equal(start.y,0);
      const original=await bar.boundingBox();
      assert.equal(await notes.evaluate(e=>e.open),false);
      await summary.click();
      const messages=await notes.innerText();
      assert.match(messages,/평가 기준일이 확인되지 않았습니다/);
      assert.match(messages,/가상 장기/);
      assert.doesNotMatch(messages,/asOf|a07|a09/);
      assert.deepEqual(await bar.boundingBox(),original);
      assert.ok((await metrics()).actions);
      const openState=await metrics();
      assert.ok(openState.fits&&openState.separate&&openState.scroll>openState.client);
      await summary.click();
      const rect=await pane.boundingBox();
      await page.mouse.move(rect.x+35,rect.y+rect.height*.65);
      await page.mouse.wheel(0,15000);
      await page.waitForFunction(()=>{
        const el=document.querySelector(".asset-workspace .draft-scroll");
        return el.scrollTop+el.clientHeight>=el.scrollHeight-1;
      });
      const end=await metrics();
      t.diagnostic([width,count,stage,JSON.stringify(end)].join(" "));
      if(count>=37||width===1920)assert.ok(end.scroll>end.client&&end.y>0);
      assert.ok(end.last&&end.gap>=0&&end.actions&&end.separate&&end.fits);
      assert.deepEqual(await bar.boundingBox(),original);
      await page.mouse.wheel(0,-15000);
      await page.waitForFunction(()=>document.querySelector(".asset-workspace .draft-scroll").scrollTop===0);
      assert.ok((await metrics()).first);
    }
    for(const width of [1920,3840])for(const count of [25,37,100])await t.test(width+"px mixed "+count+" rows scroll and clear footer",async()=>{
      await page.setViewportSize({width,height:width*9/16});
      const items=Array.from({length:count},(_,i)=>({
        ...sample.payload.items[i%2?3:0],ref:"a"+String(i).padStart(2,"0"),
        name:"가상 장기 우대형 금융자산 종합 상품 계좌 시험용 긴 명칭 "+i,
        institution:"가상 금융자산 시험 전용 기관 "+i,
        includedIn:i%2?"a00":undefined
      }));
      items[0].kind="total";
      items[0].amount=count*300;
      delete items[1].includedIn;
      const reviewItems=["asOf를 생략했습니다. a07 및 a09의 포함 관계를 확인하세요.",
        ...items.slice(0,12).map(r=>r.ref+"의 금융기관을 확인하세요.")];
      await open({...sample,reviewItems,asOf:null,payload:{items,checks:[{view:"accounts",amount:1,coverage:"partial"}]}});
      await page.getByText("평가 기준일을 지정하세요.").waitFor();
      await page.getByLabel("공통 평가 기준일").fill(sample.asOf);
      assert.equal(await field("2행 포함 관계").inputValue(),"");
      assert.equal(await compare.isDisabled(),true);
      await button("포함 관계 미설정 1건").click();
      assert.ok(await field("2행 포함 관계").evaluate(e=>document.activeElement===e));
      await field("2행 포함 관계").selectOption("row:a00");
      assert.equal(await compare.isEnabled(),true);
      await pane.evaluate(e=>e.scrollTop=0);
      await field("1행 상세").click();
      assert.ok((await pane.locator(".asset-full-name").innerText()).includes(items[0].name));
      await field("1행 상세").click();
      await inspect(width,count,"review");
      await compare.click();
      await approved.waitFor();
      await inspect(width,count,"approval");
      await approved.check();
      assert.ok(await save.isEnabled());
      await button("가져오기 취소").click();
      assert.equal((await list("balances")).length,5);
    });
    await t.test("live error links, safe money edits, exclusions, date shortcut and statement checks",async()=>{
      await page.setViewportSize({width:1920,height:1080});
      const items=Array.from({length:37},(_,i)=>({...sample.payload.items[0],ref:"n"+i,name:"가상 은행계좌 "+i}));
      items[0].group="예금";
      items[0].amount=0;
      items[1].group="일부";
      items[2].group="보류";
      items[2].amount=null;
      items[36]={...items[36],view:"investments",kind:"holding",category:"ETF",asOf:"2025-03-10"};
      const checks=["예금","일부","보류","미제공","입출금"].map((group,i)=>({
        view:"accounts",group,coverage:i===1?"partial":"full",amount:[0,123,10,321,33000][i]
      }));
      await open({...sample,asOf:null,payload:{items,checks}});
      assert.ok(await compare.isDisabled());
      const table=pane.locator(".asset-checks");
      for(const state of ["반영 제외 (0원)","일부 자료","실제 금액 미확인","상세 자료 미제공","일치"])
        assert.ok(await table.getByText(state,{exact:true}).count());
      await button("오늘").click();
      assert.ok(await field("공통 평가 기준일").inputValue());
      await field("공통 평가 기준일").fill("2999-01-01");
      await button("유효한 기준일 필요 1건").click();
      await field("공통 평가 기준일").fill(sample.asOf);
      await button("평가액 미확인 1건").click();
      await field("3행 평가액").fill("10");
      await button("포함 관계 미설정 1건").click();
      assert.ok((await pane.evaluate(e=>e.scrollTop))>0);
      await field("37행 포함 관계").selectOption("independent");
      assert.ok(await compare.isEnabled());
      for(const raw of ["-1","2.5","1e6","NaN","Infinity","9007199254740992","5,00","text"]){
        await field("37행 평가액").fill(raw);
        assert.equal(await field("37행 평가액").getAttribute("aria-invalid"),"true");
        assert.ok(await compare.isDisabled());
      }
      await field("37행 반영").uncheck();
      assert.ok(await compare.isEnabled());
      await field("37행 반영").check();
      assert.ok(await compare.isDisabled());
      await field("37행 평가액").fill("1,234");
      await field("37행 평가손익").fill("-1,001");
      await field("37행 평가액").focus();
      assert.equal(await field("37행 평가손익").inputValue(),"-1,001");
      await field("37행 평가손익").fill("+222");
      await field("37행 상세").click();
      await field("37행 확인된 매입금액").fill("-4");
      await field("37행 상세").click();
      await button("금액 입력 오류 1건").click();
      assert.equal(await field("37행 확인된 매입금액").inputValue(),"-4");
      await field("37행 확인된 매입금액").fill("0");
      await field("4행 평가액").fill("4");
      assert.ok(await compare.isDisabled());
      await button("전체 목록 검산 오류 1건").click();
      assert.ok(await table.getByText("전체 목록 합계 불일치").isVisible());
      await field("5번 검산 범위").selectOption("partial");
      await compare.click();
      await approved.waitFor();
      assert.ok((await pane.locator(".asset-summary").innerText()).includes("반영 제외 1"));
      assert.ok((await pane.innerText()).includes("2025-03-10"));
      await button("가져오기 취소").click();
    });
    for(const [width,height] of [[1266,800],[1920,1080],[3840,2160]])await t.test(width+"px mouse bulk editing before and after setting the common date",async()=>{
      await page.setViewportSize({width,height});
      const items=Array.from({length:37},(_,i)=>({
        ...sample.payload.items[i<19?0:3],includedIn:undefined,ref:"z"+i,
        institution:i<2?undefined:"가상 시험증권",name:"가상 "+(i<19?"계좌 ":"투자상품 ")+(i+1),amount:i>=12&&i<19?0:1000
      }));
      items[2].kind="total";items[2].amount=18000;
      await open({...sample,asOf:null,payload:{items}});
      const dialog=page.locator("dialog.import-dialog");
      await dialog.evaluate(el=>el.style.width="1190px");
      const toggle=button("일괄 설정"),panel=dialog.locator(".asset-batch");
      const issues=dialog.locator(".asset-issues");
      const pending=async(target,relation)=>{
        const text=await issues.innerText();
        assert.equal(text.includes("기존 기록 대응 미완료"),!!target);
        assert.equal(text.includes("포함 관계 미설정"),!!relation);
        if(target)assert.ok(text.includes("기존 기록 대응 미완료 "+target+"건"));
        if(relation)assert.ok(text.includes("포함 관계 미설정 "+relation+"건"));
      };
      // Hit-test the visible center without Playwright's automatic scrolling.
      async function mouse(control){
        assert.ok(await control.isEnabled());
        const point=await control.evaluate(el=>{
          const {x,y,width,height}=el.getBoundingClientRect();
          const pos=[x+width/2,y+height/2];
          return el.contains(document.elementFromPoint(...pos))?pos:null;
        });
        assert.ok(point);
        await page.mouse.click(...point);
      }
      async function visible(){
        assert.equal(await toggle.getAttribute("aria-expanded"),"true");
        assert.ok(await panel.isVisible());
        assert.equal(await dialog.locator('[aria-label$="행 일괄 선택"]').count(),37);
        assert.ok(await panel.evaluate(el=>{
          const rect=el.getBoundingClientRect(), list=el.closest(".asset-workspace").querySelector(".draft-scroll");
          return rect.top>=0&&rect.bottom<=list.getBoundingClientRect().top+1&&list.clientHeight>100&&
            el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll("button,select")].every(e=>{
              const b=e.getBoundingClientRect();
              return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
            });
        }));
      }
      assert.equal(Math.round((await dialog.boundingBox()).width),1190);
      assert.equal(await dialog.locator(".asset-skip").count(),7);
      assert.equal(await field("공통 평가 기준일").inputValue(),"");
      assert.equal(await toggle.evaluate(e=>!!e.form),false);
      await pending(2,18);
      await mouse(toggle);
      await visible();
      await mouse(button("오늘"));
      await mouse(toggle);
      await visible();
      await pending(2,18);
      await field("공통 평가 기준일").fill("");
      await mouse(button("미확정 선택"));
      assert.ok(await panel.getByText("일괄 대상 20건",{exact:true}).isVisible());
      await mouse(toggle);
      assert.ok(await field("1행 일괄 선택").isChecked());
      await mouse(button("신규 등록 지정 2건"));
      await pending(0,18);
      assert.equal(await field("1행 반영 대상").inputValue(),"new");
      await mouse(button("독립 합산 18건"));
      await pending(0,0);
      assert.ok(await compare.isDisabled()); // Only the date is missing.
      assert.equal(await field("37행 포함 관계").inputValue(),"independent");
      await mouse(button("관계 초기화 18건"));
      await pending(0,18);
      await mouse(button("선택 해제"));
      assert.equal(await field("20행 일괄 선택").isChecked(),false);
      await mouse(button("일괄 설정 닫기"));
      assert.equal(await panel.count(),0);
      await field("공통 평가 기준일").fill(sample.asOf);
      await mouse(toggle);
      await visible();
      await field("일괄 선택 범위").selectOption("org:가상 시험증권");
      await mouse(button("미확정 선택"));
      await field("일괄 포함 관계").selectOption("row:z2");
      await mouse(button("계좌 전체액에 포함 18건"));
      await pending(0,0);
      assert.equal(await field("20행 포함 관계").inputValue(),"row:z2");
      assert.equal(await field("37행 포함 관계").inputValue(),"row:z2");
      assert.ok(await compare.isEnabled());
      await mouse(button("가져오기 취소"));
      assert.equal((await list("balances")).length,5);
    });
    for(const width of [1920,3840])await t.test(width+" constrained modal and bulk matching with protected rows",async()=>{
      await page.setViewportSize({width,height:width*9/16});
      const items=Array.from({length:37},(_,i)=>({
        ...sample.payload.items[i%2?3:0],includedIn:undefined,ref:"p"+i,
        institution:i===0||i===2?undefined:i===3?"가상 다른기관":"가상 시험증권",
        name:"가상 장기 우대형 증권 종합 계좌와 긴 투자상품 "+i
      }));
      items[4].kind="total";items[5].amount=0;
      await open({...sample,payload:{items}});
      await page.locator("dialog.import-dialog").evaluate(el=>el.style.width="1190px");
      await button("일괄 설정").click();
      await field("일괄 선택 범위").selectOption("org:");
      await button("미확정 선택").click();
      await button("신규 등록 지정 2건").click();
      await field("일괄 선택 범위").selectOption("org:가상 시험증권");
      await button("미확정 선택").click();
      assert.ok(await field("6행 일괄 선택").isDisabled());
      await field("일괄 포함 관계").selectOption("row:p4");
      await button("계좌 전체액에 포함 16건").click();
      assert.equal(await field("2행 포함 관계").inputValue(),"row:p4");
      assert.equal(await field("4행 포함 관계").inputValue(),"");
      assert.equal(await field("6행 포함 관계").inputValue(),"");
      await button("관계 초기화 16건").click();
      assert.equal(await field("2행 포함 관계").inputValue(),"");
      await button("계좌 전체액에 포함 16건").click();
      await field("일괄 선택 범위").selectOption("");
      await button("미확정 선택").click();
      await button("독립 합산 1건").click();
      const sizes=async()=>page.locator(".import-dialog").evaluate(dialog=>{
        const list=dialog.querySelector(".draft-scroll");
        return [dialog,list,...list.querySelectorAll(".ledger-table-wrap")].map(e=>[e.clientWidth,e.scrollWidth]);
      });
      for(const stage of ["review","approval"]){
        const dimensions=await sizes();
        t.diagnostic(width+" limited "+stage+" "+JSON.stringify(dimensions));
        assert.ok(dimensions.every(([client,scroll])=>client>0&&client+1>=scroll));
        assert.ok((await metrics()).controls);
        if(stage==="review"){await compare.click();await approved.waitFor();}
      }
      assert.ok((await pane.locator(".asset-summary").innerText()).includes("계좌 전체에 포함 16"));
      await button("가져오기 취소").click();
      assert.equal((await list("balances")).length,5);
    });
    await t.test("repeat imports retain accepted parents in a bulk selection; projections exclude components",async()=>{
      const items=[{...sample.payload.items[1],ref:"total1"},{...sample.payload.items[3],ref:"child",includedIn:"total1",amount:310},
        {...sample.payload.items[3],ref:"new1",name:"가상 신규 상품",includedIn:undefined,institution:"가상증권"}];
      await open({...sample,payload:{items,checks:[{view:"investments",coverage:"partial",amount:900,profit:-30,returnPct:"-0.3"}]}});
      assert.notEqual(await field("2행 반영 대상").inputValue(),"");
      await button("일괄 설정").click();
      await field("2행 일괄 선택").check();
      await field("3행 일괄 선택").check();
      await button("독립 합산 1건").click();
      assert.equal(await field("2행 포함 관계").inputValue(),"row:total1");
      assert.equal(await field("3행 포함 관계").inputValue(),"independent");
      await button("손익·수익률 보기").click();
      assert.ok((await pane.locator(".asset-checks").innerText()).includes("-0.3%"));
      await compare.click();
      await approved.waitFor();
      assert.ok((await pane.locator(".asset-summary").innerText()).includes("변화 300원"));
      await button("가져오기 취소").click();
      assert.equal((await list("balances")).length,5);
    });
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    assert.equal((await auth("delete",{idToken})).status,200);
  }
});
