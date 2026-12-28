import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader } from 'reicon-react';
import type { AuthMethod, AuthState, Failure, ModelSnapshot, ProviderInfo } from '../core/model.ts';
import { Dialog, Logo, canRetryCatalog, catalogMessages, messages, methodName, type Run } from './settings-common.tsx';
import { Button, Input } from './ui/basic.tsx';
import { Segments } from './ui/controls.tsx';

type Props = {
  provider: ProviderInfo; model: ModelSnapshot; method: AuthMethod; error?: Failure;
  run: Run; switchTo(method: AuthMethod): void; back(): void; close(): void; choose(): void;
};

function Challenge({ auth, run }: { auth: AuthState; run: Run }) {
  const [filled, setFilled] = useState(false);
  const { operationId, providerId, step } = auth;
  function answer(value: string) {
    void run({ type: 'answer', providerId, operationId, stepId: step.id, value });
  }
  if (step.kind === 'waiting') return <p role="status">正在连接…</p>;
  if (step.kind === 'device') return <>
    <p>在浏览器中输入设备码</p>
    <strong className="device-code">{step.code}</strong>
    <p className="note">仅在服务商的授权页面输入，不要分享给他人。</p>
  </>;
  if (step.kind === 'select') {
    const names = { browser: '浏览器登录', copy_code: '粘贴授权码', 'device-code': '设备码登录' };
    return <>{step.options.map((id, i) =>
      <Button className="row" key={id} data-focus={i === 0 || undefined} onClick={() => answer(id)}>{names[id]}</Button>)}</>;
  }
  const secret = step.kind === 'secret';
  const manual = step.kind === 'manual_code';
  const label = secret ? 'API Key' : manual ? '授权回调' : step.kind === 'account' ? '账户 ID' : '网关 ID';
  return <form autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input')!;
    if (!input.value) return;
    const value = input.value;
    input.value = '';
    setFilled(false);
    answer(value);
  }}>
    {manual && <>
      <p role="status">等待浏览器授权</p>
      <p className="note">授权后会自动返回。若未跳转，可粘贴浏览器中的完整回调地址{providerId === 'anthropic' ? '或授权码' : ''}。</p>
    </>}
    <label className="field">{label}
      <Input data-focus type={secret || manual ? 'password' : 'text'} maxLength={8192} required spellCheck={false}
        autoComplete="off" onInput={event => setFilled(!!event.currentTarget.value)}
        placeholder={secret ? '粘贴 API Key' : manual ? '粘贴授权回调' : '输入' + label} />
    </label>
    {secret && <p className="note">凭据保存在本机 Wick V2 资料目录。连接后会刷新模型目录。</p>}
    <Button className="primary" type="submit" disabled={!filled}>{secret ? '连接' : '继续'}</Button>
  </form>;
}

export function Connect({ provider, model, method, error, run, switchTo, close, back, choose }: Props) {
  const [operation, setOperation] = useState<string>();
  const [starting, setStarting] = useState(false);
  const mounted = useRef(false);
  const id = provider.id;
  const auth = model.auth?.operationId === operation ? model.auth : undefined;
  const result = model.connection?.operationId === operation ? model.connection : undefined;
  const saved = result?.state === 'saved';
  const failed = result?.state === 'failed';
  const key = method === 'api_key';
  const showMethods = !saved && !failed && (!auth || auth.step.kind === 'secret');
  const pending = useRef<string | undefined>(undefined);
  const cancel = (operationId: string) => {
    void window.settings.run({ type: 'cancel', providerId: id, operationId }).catch(() => {});
  };

  async function start() {
    setStarting(true);
    const res = await run({ type: 'start', providerId: id, method });
    const active = res?.auth?.operationId;
    if (!mounted.current) {
      if (active) cancel(active);
      return;
    }
    pending.current = active;
    setOperation(active);
    setStarting(false);
  }

  useEffect(() => {
    mounted.current = true;
    if (key) void start();
    return () => {
      mounted.current = false;
      if (pending.current) cancel(pending.current);
    };
  }, []);
  useEffect(() => { if (result) pending.current = undefined; }, [result]);

  const refreshing = model.refreshing.includes(id);
  const issue = provider.issue;
  const selectable = provider.models.length > 0 && issue !== 'reconnect';
  const finish = useRef<HTMLButtonElement>(null);
  return <Dialog title={saved ? '连接完成' : '连接服务商'} close={close} back={saved ? undefined : back}
    step={auth?.step.id ?? result?.state ?? method} error={error}>
    <div className="identity"><Logo id={id} /><div>
      <strong>{provider.name}</strong>
      {saved && <small role="status">{issue === 'reconnect' ? '凭据已失效' : '已连接'} · {methodName(method)}</small>}
    </div></div>
    {showMethods && provider.methods.length > 1 && <Segments<AuthMethod> className="segments methods"
      aria-label="连接方式" options={provider.methods} label={methodName} value={method}
      disabled={starting} onValueChange={switchTo} />}
    {saved ? <>
      {refreshing ? <p className="catalog-state" role="status"><Loader aria-hidden="true" />正在获取可用模型…</p>
        : issue ? <div className="catalog-state warning">
          <AlertTriangle aria-hidden="true" />
          <span role="alert">{issue === 'offline' || issue === 'timeout'
            ? selectable ? '暂时无法更新模型列表' : '暂时无法获取模型列表'
            : catalogMessages[issue]}</span>
          {canRetryCatalog(issue) && <Button className="link" onClick={() => {
            finish.current?.focus();
            void run({ type: 'refresh', providerId: id });
          }}>重试获取模型</Button>}
        </div> : <p className="catalog-state" role="status">{provider.models.length} 个可用模型</p>}
      <div className="actions">
        <Button data-focus ref={finish} className="plain" onClick={close}>完成</Button>
        <Button className="primary" disabled={!selectable} onClick={choose}>
          {model.selection ? '查看模型' : '选择默认模型'}</Button>
      </div>
    </> : failed ? <>
      <p className="danger" role="alert">{key ? '密钥未保存' : '授权未完成'}</p>
      <p className="note">{messages[result.error ?? 'auth']}{provider.method && '原有连接未改变。'}</p>
      <Button data-focus disabled={starting} className="primary" onClick={start}>重试</Button>
    </> : auth ? <>
      <Challenge key={auth.step.id} auth={auth} run={run} />
      <Button className="link all" onClick={back}>{key ? '取消连接' : '取消授权'}</Button>
    </> : starting ? <p role="status">正在准备连接…</p> : <>
      {!key && <>
        <p>使用 {id === 'openai' ? 'ChatGPT' : provider.name} 账号登录</p>
        <p className="note">在浏览器中授权，无需向 Wick 提供账号密码。</p>
      </>}
      <Button data-focus className="primary" onClick={start}>{key ? '重新输入密钥' : '继续登录'}</Button>
    </>}
  </Dialog>;
}
