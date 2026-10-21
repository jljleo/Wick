import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the actual model-picker click callback with a fake, non-networked IPC boundary.
test('WSS-11 / BUG-0009: model selection sends the active Project ID, never the model object',async()=>{
 const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
 const start="$('#model-list').addEventListener('click', async event => {";
 const end="\n});\n$('#thinking-trigger')";
 const i=source.indexOf(start),j=source.indexOf(end,i);
 assert.ok(i>=0 && j>i,'actual model picker handler must exist');
 const body=source.slice(i+start.length,j);
 const id='ce995a0f-d801-41b8-9d22-295dc18e23b9',sid='48fa0d54-a51c-4a06-a350-fca5fc6b96ee';
 let captured:unknown=null,updated=false;
 const errors:string[]=[];
 const context={
   selected:id,selectedSession:sid,project:{session:{model:{provider:'',model:'',thinkingLevel:'medium'}}},
   busy:()=>false,composingNew:()=>false,modelState:{catalog:[{id:'demo',models:[{id:'example',thinkingLevels:['medium']}]}],
     settings:{thinkingLevel:'medium'},locked:false},
   $:()=>({disabled:false}),window:{codelead:{setSessionModel:async(arg:unknown)=>{captured=arg;}}},
   refresh:async()=>{updated=true;},setModelPickerOpen:()=>{},renderProviders:()=>{},
   toast:(msg:string)=>{errors.push(msg);},signature:'',
 };
 const fn=vm.runInNewContext('(async event=>{'+body+'})',context);
 await fn({target:{closest:(selector:string)=>selector==='[data-provider][data-model]'?
   {dataset:{provider:'demo',model:'example'}}:null}});
 assert.deepEqual(JSON.parse(JSON.stringify(captured)),{
   id,sessionId:sid,model:{provider:'demo',model:'example',thinkingLevel:'medium'},
 });
 assert.equal(updated,true);assert.deepEqual(errors,[]);
});
