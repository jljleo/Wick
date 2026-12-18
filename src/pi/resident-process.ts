import { UserError } from '../storage/domain.ts';
import { residentOutputSchema } from '../core/agent-protocol.ts';
import type { AgentOpen, AgentProcess } from '../core/agent-contract.ts';
import type { PiChannel } from './pi-host.ts';

/** One channel, one bound Agent. Completion of a turn never implies process exit. */
export function residentProcess(channel: PiChannel, input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid:number)=>void): AgentProcess {
  let pid: number | null = null; let sessionFile: string | null = null; let closed = false; let closing = false;
  let readySettled = false;
  let resolveReady!: (value: {pid:number;sessionFile:string}) => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<{pid:number;sessionFile:string}>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // The consumer still receives the rejection, including when a worker fails before run() is attached.
  void ready.catch(() => {});
  let resolveExit!: () => void;
  const exited = new Promise<void>(resolve => { resolveExit = resolve; });
  let active: { id: string; input: Parameters<AgentProcess['run']>[0]; resolve: (result:{text:string})=>void;
    reject:(error:Error)=>void; cleanup:()=>void } | null = null;
  let forceTimer: ReturnType<typeof setTimeout> | null = null;
  const startTimer = setTimeout(() => { rejectReady(new UserError('Agent 启动超时。')); channel.kill(); }, 30000); startTimer.unref();
  const maybeReady = () => { if (pid && sessionFile && !readySettled) { readySettled = true; clearTimeout(startTimer); resolveReady({pid, sessionFile}); } };
  const finishTurn = (error: Error | null, text = '') => {
    const pending = active; if (!pending) return; active = null; pending.cleanup();
    if (error) pending.reject(error); else pending.resolve({ text });
  };
  const safeSend = (message: Parameters<PiChannel['send']>[0]) => { if (!closed) { try { channel.send(message); } catch { channel.kill(); } } };
  channel.onSpawn(value => { pid = value; onSpawn?.(value); maybeReady(); });
  channel.onExit(code => {
    if (closed) return; closed = true; clearTimeout(startTimer); if (forceTimer) clearTimeout(forceTimer);
    const detail = closing && code === 0 ? null : 'Agent 进程已退出。';
    rejectReady(new UserError(detail ?? 'Agent 已退出。'));
    finishTurn(new UserError(detail ?? 'Agent 已退出。')); resolveExit(); onExit(detail);
  });
  channel.onMessage(raw => {
    const parsed = residentOutputSchema.safeParse(raw);
    if (!parsed.success) {
      const error = new UserError('Agent 进程返回无效协议。');
      closing = true;
      rejectReady(error);
      finishTurn(error);
      channel.kill();
      return;
    }
    const message = parsed.data;
    if (message.kind === 'agent_ready') { sessionFile = message.sessionFile; maybeReady(); return; }
    if (message.kind === 'agent_error' && message.runId === null) {
      rejectReady(new UserError(message.error, 400, message.failure ?? null, message.partialText === undefined ? {} : { partialText: message.partialText })); channel.kill(); return;
    }
    const pending = active;
    if (!pending || !('runId' in message) || message.runId !== pending.id) return;
    if (message.kind === 'agent_event') pending.input.onEvent(message.event);
    if (message.kind === 'agent_result') finishTurn(pending.input.signal.aborted ? new UserError('请求已停止或超时。') : null, message.text);
    if (message.kind === 'agent_error') finishTurn(new UserError(message.error, 400, message.failure ?? null, message.partialText === undefined ? {} : { partialText: message.partialText }));
    if (message.kind === 'peer_request') {
      void Promise.resolve().then(() => { pending.input.signal.throwIfAborted(); return pending.input.onPeerAction(message.action); }).then(value => {
        if (active !== pending || pending.input.signal.aborted) return;
        safeSend({ kind:'peer_result', runId:pending.id, requestId:message.requestId, result:{ok:true,value} });
      }).catch(error => {
        if (active !== pending) return;
        safeSend({ kind:'peer_result', runId:pending.id, requestId:message.requestId,
          result:{ok:false,error:error instanceof UserError ? error.message.slice(0,1000) : '协作请求未完成。'} });
      });
    }
  });
  try { channel.send({kind:'agent_open',input:{...input,role:input.role ?? 'task'}}); } catch { channel.kill(); rejectReady(new UserError('Agent 无法启动。')); }
  return {
    ready,
    async run(turn) {
      await ready;
      if (closed || closing) throw new UserError('Agent 已退出。',409);
      if (active) throw new UserError('Agent 正在处理上一条消息。',409);
      turn.signal.throwIfAborted();
      return new Promise<{text:string}>((resolve,reject) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const abort = () => { safeSend({kind:'agent_cancel',runId:turn.id}); timer = setTimeout(() => channel.kill(),5000); timer.unref(); };
        active = {id:turn.id,input:turn,resolve,reject,cleanup:()=> { turn.signal.removeEventListener('abort',abort); if(timer)clearTimeout(timer); }};
        turn.signal.addEventListener('abort',abort,{once:true});
        safeSend({kind:'agent_turn',runId:turn.id,text:turn.text,
          ...(turn.contextPrompt ? {contextPrompt:turn.contextPrompt} : {}),
          ...(turn.runtimeContext ? {runtimeContext:turn.runtimeContext} : {}),
          ...(turn.images?.length ? {images:turn.images} : {}),
          ...(turn.ephemeralImages ? {ephemeralImages:true} : {}),
          maxTurns:turn.maxTurns??input.settings.maxTurns});
        if(turn.signal.aborted)abort();
      });
    },
    async close() {
      if (!closed) {
        closing = true; if(forceTimer)clearTimeout(forceTimer); safeSend({kind:'agent_close'});
        // Worker cleanup allows 10s for daemons and 3s for launchers before its own SIGKILL fallback.
        forceTimer = setTimeout(()=>channel.kill(),15000); forceTimer.unref();
      }
      // Never claim an exit until the OS channel confirms it. A failed kill leaves identity intact.
      await Promise.race([exited, new Promise<never>((_,reject)=> {
        const timer = setTimeout(()=>{channel.kill();reject(new UserError('Agent 进程退出尚未确认，请重试。',409));},20000); timer.unref();
        void exited.then(()=>clearTimeout(timer));
      })]);
    },
  };
}
