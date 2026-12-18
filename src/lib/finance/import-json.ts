export const maxImportBytes = 1024*1024;
export function parseImportJson(body:string):unknown {
  let result:unknown;
  try { result=JSON.parse(body); }
  catch { throw new Error("JSON 문법 오류입니다. 따옴표, 쉼표와 닫는 괄호를 확인하세요."); }
  // JSON.parse rounds unsafe numbers and keeps only the last duplicate key.
  const objects:Set<string>[]=[];
  const tokens=body.match(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)??[];
  for(const token of tokens){
    if(token==="{")objects.push(new Set());
    else if(token==="}")objects.pop();
    else if(token.endsWith(":")){
      const key=JSON.parse(token.slice(0,-1)),fields=objects.at(-1);
      if(!fields || fields.has(key))throw new Error("JSON 객체에 중복 필드가 있습니다. 필드마다 값을 하나만 남기세요.");
      fields.add(key);
    }else if(token[0]!=='"' && (!/^-?\d+$/.test(token) || !Number.isSafeInteger(Number(token)))){
      throw new Error("JSON 숫자는 안전한 정수로 입력하세요. 소수와 지수 표기는 지원하지 않습니다.");
    }
  }
  return result;
}
