export function ImportSteps({stage}:{stage:number}){
  return <ol className="draft-steps" aria-label="가져오기 진행 단계">
    {["자료 입력","자료 검토 및 수정","변경 내역 확인 및 승인","저장 완료"].map((label,i)=>
      <li key={label} aria-current={i+1===stage?"step":undefined}><span>{i+1}</span>{label}</li>)}
  </ol>;
}
