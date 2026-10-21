import {mkdir,readFile,writeFile,rename,unlink,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {hash,localDirectory,localFiles,safeFile} from './repository.ts';
import {UserError} from './domain.ts';

const limit=32*1024*1024;
const manifestSchema=z.object({root:z.string(),files:z.array(z.object({path:z.string(),mode:z.number().int().min(0).max(0o777),content:z.string().max(6*1024*1024)}).strict()).max(3000)}).strict();
type Manifest=z.infer<typeof manifestSchema>;
function manifestPath(directory:string,root:string,snapshot:string){return join(directory,'file-baselines',hash(root+'\0'+snapshot)+'.json');}
async function capture(path:string):Promise<Manifest>{
 const root=await localDirectory(path),files:Manifest['files']=[];let bytes=0;
 for(const name of await localFiles(root)){
  const file=await safeFile(root,name),content=await readFile(file.path);bytes+=content.length;
  if(bytes>limit)throw new UserError('本地工作区文件基线超过 32 MiB，请缩小项目范围。');
  files.push({path:name,mode:(await stat(file.path)).mode&0o777,content:content.toString('base64')});
 }
 return {root,files};
}
export async function localState(path:string,directory:string,persist=false){
 const manifest=await capture(path),text=JSON.stringify(manifest),snapshot=hash(text);
 if(persist){
  const target=manifestPath(directory,manifest.root,snapshot),temp=target+'.'+randomUUID()+'.tmp';
  await mkdir(join(directory,'file-baselines'),{recursive:true,mode:0o700});
  try{await writeFile(temp,text,{flag:'wx',mode:0o600});await rename(temp,target);}finally{await unlink(temp).catch(()=>{});}
 }
 return {path:manifest.root,commonDir:null,branch:null,head:'local',snapshot};
}
export async function readLocalBaseline(path:string,snapshot:string,directory:string){
 try{
  const root=await localDirectory(path),file=manifestPath(directory,root,snapshot);
  if((await stat(file)).size>48*1024*1024)throw Error('oversized baseline');
  const text=await readFile(file,'utf8'),manifest=manifestSchema.parse(JSON.parse(text));
  if(manifest.root!==root||hash(text)!==snapshot)throw Error('baseline identity mismatch');
  return manifest;
 }catch{throw new UserError('本地文件基线缺失或损坏，请重新分析并批准计划。',409);}
}
function textContent(content:string){
 const bytes=Buffer.from(content,'base64');
 if(bytes.includes(0))return null;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return null;}
}
function lines(text:string,prefix:string){
 if(!text)return [];
 const result=text.split('\n'),newline=result.at(-1)==='';if(newline)result.pop();
 const output=result.map(line=>prefix+line);if(!newline)output.push('\\ No newline at end of file');return output;
}
export async function localDiff(path:string,snapshot:string,directory:string){
 const before=await readLocalBaseline(path,snapshot,directory),after=await capture(path);
 const oldFiles=new Map(before.files.map(f=>[f.path,f])),newFiles=new Map(after.files.map(f=>[f.path,f]));const parts:string[]=[];
 for(const name of [...new Set([...oldFiles.keys(),...newFiles.keys()])].sort()){
  const old=oldFiles.get(name),next=newFiles.get(name);if(old?.content===next?.content&&old?.mode===next?.mode)continue;
  parts.push(`diff --local ${JSON.stringify('a/'+name)} ${JSON.stringify('b/'+name)}`);
  if(old?.mode!==next?.mode){if(old)parts.push('old mode '+old.mode.toString(8));if(next)parts.push('new mode '+next.mode.toString(8));}
  if(old?.content===next?.content)continue;
  const a=old?textContent(old.content):'',b=next?textContent(next.content):'';
  if(a===null||b===null){parts.push(`Binary file changed: ${name}; before=${old?hash(Buffer.from(old.content,'base64')):'absent'} after=${next?hash(Buffer.from(next.content,'base64')):'absent'}`);continue;}
  parts.push('--- '+(old?JSON.stringify('a/'+name):'/dev/null'),'+++ '+(next?JSON.stringify('b/'+name):'/dev/null'));
  const oldLines=a?(a.endsWith('\n')?a.split('\n').length-1:a.split('\n').length):0,newLines=b?(b.endsWith('\n')?b.split('\n').length-1:b.split('\n').length):0;
  const aLines=a.split('\n'),bLines=b.split('\n');if(a.endsWith('\n'))aLines.pop();if(b.endsWith('\n'))bLines.pop();
  let prefix=0,suffix=0;
  if(a.endsWith('\n')===b.endsWith('\n')){
    while(prefix<Math.min(oldLines,newLines)&&aLines[prefix]===bLines[prefix])prefix++;
    while(suffix<Math.min(oldLines,newLines)-prefix&&aLines[oldLines-1-suffix]===bLines[newLines-1-suffix])suffix++;
  }
  const start=Math.max(0,prefix-3),oldEnd=Math.min(oldLines,oldLines-suffix+3),newEnd=Math.min(newLines,newLines-suffix+3);
  parts.push(`@@ -${oldLines?start+1:0},${oldEnd-start} +${newLines?start+1:0},${newEnd-start} @@`);
  for(let i=start;i<prefix;i++)parts.push(' '+aLines[i]);
  const oldText=aLines.slice(prefix,oldLines-suffix).join('\n'),newText=bLines.slice(prefix,newLines-suffix).join('\n');
  if(oldLines-suffix>prefix)parts.push(...lines(oldText+(suffix||a.endsWith('\n')?'\n':''),'-'));
  if(newLines-suffix>prefix)parts.push(...lines(newText+(suffix||b.endsWith('\n')?'\n':''),'+'));
  for(let i=oldLines-suffix;i<oldEnd;i++)parts.push(' '+aLines[i]);
 }
 const diff=parts.join('\n');
 if(Buffer.byteLength(diff)>250000)throw new UserError('本地改动超过审查容量，请缩小改动后重新审查。');
 return diff;
}
