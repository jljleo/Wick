import { randomUUID } from 'node:crypto';
import { residentInputSchema } from '../core/agent-protocol.ts';
import type { ResidentOutput } from '../core/agent-protocol.ts';
import type { PeerAction, PeerResult } from '../core/agent-contract.ts';
import { openPiSession } from './pi-session.ts';
import { UserError } from '../storage/domain.ts';
import { classifyModelFailure, modelFailureMessage } from './model-failure.ts';
import type { ModelFailure } from './model-failure.ts';

type OpenSession = typeof openPiSession;

function failureForTurnError(error: unknown, aborted: boolean): ModelFailure | null {
  if (error instanceof UserError && error.failure) return error.failure;
  if (aborted) return classifyModelFailure('aborted', error instanceof Error ? error.message : null);
  if (error instanceof UserError) return null;
  return classifyModelFailure('error', error instanceof Error ? error.message : null);
}

export function residentWorker(post: (message: ResidentOutput) => void, exit: () => void,
  open: OpenSession = openPiSession) {
  let session: Awaited<ReturnType<typeof openPiSession>> | null = null;
  let opening = false; let openPromise: Promise<void> | null = null; let closing = false;
  let active: { id:string; controller:AbortController; done:Promise<void> } | null = null;
  const replies = new Map<string, {runId:string;resolve:(value:PeerResult)=>void;reject:(error:Error)=>void}>();
  let exited = false;
  const exitOnce = () => { if (!exited) { exited = true; exit(); } };
  const close = async () => {
    closing = true; active?.controller.abort(); await active?.done;
    await openPromise?.catch(() => {});
    await session?.close(); exitOnce();
  };
  const requestPeer = (action:PeerAction) => {
    const turn = active;
    if(!turn || turn.controller.signal.aborted) return Promise.reject(new UserError('协作请求已停止。'));
    const requestId = randomUUID();
    return new Promise<PeerResult>((resolve,reject)=> {
      const abort = () => { replies.delete(requestId); reject(new UserError('协作请求已停止。')); };
      replies.set(requestId,{runId:turn.id,
        resolve:value=>{turn.controller.signal.removeEventListener('abort',abort);replies.delete(requestId);resolve(value);},
        reject:error=>{turn.controller.signal.removeEventListener('abort',abort);replies.delete(requestId);reject(error);}});
      turn.controller.signal.addEventListener('abort',abort,{once:true});
      post({kind:'peer_request',runId:turn.id,requestId,action});
    });
  };
  return {
    disconnect: () => { void close(); },
    async receive(raw:unknown):Promise<void> {
      const parsed=residentInputSchema.safeParse(raw);
      if(!parsed.success) { post({kind:'agent_error',runId:null,error:'Agent 请求格式无效。'});await close();return; }
      const message=parsed.data;
      if(message.kind==='agent_close'){await close();return;}
      if(message.kind==='agent_cancel'){if(active?.id===message.runId)active.controller.abort();return;}
      if(message.kind==='peer_result'){
        const reply=replies.get(message.requestId);
        if(reply?.runId===message.runId){message.result.ok?reply.resolve(message.result.value):reply.reject(new UserError(message.result.error));}return;
      }
      if(message.kind==='agent_open'){
        if(opening || session || closing){post({kind:'agent_error',runId:null,error:'Agent 已绑定。'});return;}
        opening=true;
        const promise = (async () => {
          try {
            session = await open(message.input, requestPeer);
            if (closing) return;
            post({kind:'agent_ready',sessionFile:session.sessionFile});
          } catch(error){
            if (!closing) {
              post({
                kind:'agent_error',
                runId:null,
                error:(error instanceof UserError?error.message:'Agent 会话无法打开，请检查配置或会话文件。').slice(0,1000),
              });
              exitOnce();
            }
          }
        })();
        openPromise = promise;
        await promise;
        return;
      }
      if(!session || active || closing){post({kind:'agent_error',runId:message.runId,error:'Agent 尚未就绪或正在处理消息。'});return;}
      const controller=new AbortController();
      const signal=controller.signal;
      // Defer execution until active is installed: tools always bind to this exact turn.
      const done=Promise.resolve().then(async()=>{
        try { const result=await session!.run({text:message.text,contextPrompt:message.contextPrompt,runtimeContext:message.runtimeContext,images:message.images,ephemeralImages:message.ephemeralImages,
          maxTurns:message.maxTurns,signal,onEvent:event=>post({kind:'agent_event',runId:message.runId,event})});
          post({kind:'agent_result',runId:message.runId,text:result.text});
        } catch(error){
          const failure = failureForTurnError(error, signal.aborted);
          const errorMessage = signal.aborted
            ? '请求已停止或超时。'
            : error instanceof UserError
              ? error.message
              : failure
                ? modelFailureMessage(failure)
                : 'Agent 请求未完成。';
          post({
            kind:'agent_error',
            runId:message.runId,
            error:errorMessage.slice(0,1000),
            ...(failure ? {failure} : {}),
            ...(!signal.aborted && error instanceof UserError && error.partialText ? {partialText:error.partialText.slice(0,100000)} : {}),
          });
        }
        finally { for(const [id,reply]of replies)if(reply.runId===message.runId){reply.reject(new UserError('本次请求已结束。'));replies.delete(id);}active=null; }
      });
      active={id:message.runId,controller,done};
    },
  };
}
