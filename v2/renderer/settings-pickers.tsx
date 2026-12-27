import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight } from 'reicon-react';
import type { Failure, ModelSnapshot, ProviderInfo, Selection } from '../core/model.ts';
import { common, Dialog, Logo, catalogMessages, methodName, SearchField, type Run } from './settings-common.tsx';

export type Browse = { query: string; expanded: boolean; scroll: number };
type Props = { model: ModelSnapshot; close(): void; error?: Failure };

export function Providers({ model, browse, close, connect }: Props & {
  browse: Browse; connect(p: ProviderInfo, previous: Browse): void;
}) {
  const [query, setQuery] = useState(browse.query);
  const [expanded, setExpanded] = useState(browse.expanded);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current!.scrollTop = browse.scroll; }, []);
  const q = query.trim().toLowerCase();
  const matches = model.providers.filter(p => !p.method && (p.name + ' ' + p.id).toLowerCase().includes(q));
  const list = q || expanded ? matches : matches.toSorted((a, b) => {
    const rank = (id: string) => common.includes(id) ? common.indexOf(id) : common.length;
    return rank(a.id) - rank(b.id);
  }).slice(0, 5);
  return <Dialog title="添加服务商" close={close}>
    <SearchField label="搜索服务商" value={query} update={v => { setQuery(v); box.current!.scrollTop = 0; }} />
    <div className="results" ref={box}>
      {!q && !expanded && <p className="caption">常用服务商</p>}
      {list.map(p => <button key={p.id} className="row provider" data-provider={p.id}
        onClick={() => connect(p, { query, expanded, scroll: box.current!.scrollTop })}>
        <Logo id={p.id} /><span className="grow">{p.name}</span>
        <small>{p.methods.map(methodName).join(' / ')}</small><ChevronRight />
      </button>)}
      {!list.length && <p className="note">没有匹配的未连接服务商。</p>}
      {list.length < matches.length && <button className="link all" onClick={() => setExpanded(true)}>
        查看全部 {matches.length} 个服务商 <ChevronDown /></button>}
    </div>
  </Dialog>;
}

export function Picker({ model, error, close, run, filter, add }: Props & { run: Run; filter: string; add(): void }) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState(filter);
  const connected = model.providers.filter(p => p.method);
  const box = useRef<HTMLDivElement>(null);
  const provider = !source && connected.length === 1 ? connected[0] : connected.find(p => p.id === source);
  const loading = source ? model.refreshing.includes(source) : model.refreshing.length > 0;
  const q = query.trim().toLowerCase();
  const rows = connected.filter(p => (!source || p.id === source) && p.issue !== 'reconnect')
    .flatMap(p => p.models.filter(m => (p.name + ' ' + m.name + ' ' + m.id).toLowerCase().includes(q))
      .map(m => ({ p, m, current: model.selection?.providerId === p.id && model.selection.modelId === m.id })))
    .sort((a, b) => Number(b.current) - Number(a.current));
  async function choose(selection: Selection) {
    if (await run({ type: 'select', selection })) close();
  }
  return <Dialog title={model.selection ? '切换模型' : '选择默认模型'} close={close} error={error}>
    <SearchField value={query} label="搜索模型" update={v => { setQuery(v); box.current!.scrollTop = 0; }} />
    <select aria-label="按服务商筛选" value={source} onChange={e => { setSource(e.target.value); box.current!.scrollTop = 0; }}>
      <option value="">全部已连接服务商</option>
      {connected.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    <div className="results" ref={box}>
      {rows.map(({ p, m, current }) => <button key={p.id + ':' + m.id} className="row" data-model={m.id}
        data-provider={p.id} aria-current={current || undefined} disabled={model.saving}
        onClick={() => choose({ providerId: p.id, modelId: m.id })}>
        <Logo id={p.id} /><span className="grow">{m.name}<small>{p.name} · {m.id}</small></span>
        {current && <Check aria-label="已选" />}
      </button>)}
      {!rows.length && <>
        <p className="note">{q ? '没有匹配的模型' : loading ? '正在获取可用模型…' :
          !provider?.issue && (provider ? provider.disabledModels?.length : connected.some(p => p.disabledModels?.length))
            ? '请在服务商详情中启用模型。' : catalogMessages[provider?.issue ?? 'empty']}</p>
        {!q && <div className="actions">
          {provider && <button className="link" disabled={loading}
            onClick={() => run({ type: 'refresh', providerId: provider.id })}>刷新模型目录</button>}
          <button className="link" onClick={add}>添加服务商</button>
        </div>}
      </>}
    </div>
  </Dialog>;
}
