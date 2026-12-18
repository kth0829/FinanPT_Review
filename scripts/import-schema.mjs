import {createServer} from "vite";
import {writeFileSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const vite=await createServer({root,configFile:false,envDir:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
try {
  const {importGuide}=await vite.ssrLoadModule("/src/lib/finance/import-guide.ts");
  const guide=importGuide();
  const file=new URL("../FinanPT_Import_Schema.md",import.meta.url);
  if(process.argv.includes("--check")){
    if(readFileSync(file,"utf8").replaceAll("\r\n","\n")!==guide)throw new Error("규격 문서를 다시 생성하세요.");
  }else writeFileSync(file,guide);
  console.log("FinanPT_Import_Schema.md · v2");
} finally {await vite.close();}
