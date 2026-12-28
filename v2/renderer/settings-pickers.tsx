import { useCallback, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight } from 'reicon-react';
import type { Failure, ModelSnapshot, ProviderInfo, Selection } from '../core/model.ts';
import { common, Dialog, Logo, catalogMessages, methodName, type Run } from './settings-common.tsx';
import { Button } from './ui/basic.tsx';
import { NoMatches, Option, Options, SearchList, Select } from './ui/pickers.tsx';

export type Browse = { query: string; expanded: boolean; scroll: number };
type Props = { model: ModelSnapshot; close(): void; error?: Failure };

export function Providers({ model, browse, close, connect }: Props & {
  browse: Browse; connect(p: ProviderInfo, previous: Browse): void;
}) {
  const [query, setQuery] = useState(browse.query);
  const search = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(browse.expanded);
  const box = useRef<HTMLDivElement>(null);
  const restore = useCallback((node: HTMLDivElement | null) => {
    box.current = node;
    if (node) node.scrollTop = browse.scroll;
  }, [browse.scroll]);
  const q = query.trim().toLowerCase();
  const matches = model.providers.filter(p => !p.method && (p.name + ' ' + p.id).toLowerCase().includes(q));
  const list = q || expanded ? matches : matches.toSorted((a, b) => {
    const rank = (id: string) => common.includes(id) ? common.indexOf(id) : common.length;
    return rank(a.id) - rank(b.id);
  }).slice(0, 5);
  return <Dialog title="添加服务商" close={close}>
    <SearchList inputRef={search} label="搜索服务商" query={query} items={list} update={v => { setQuery(v); box.current!.scrollTop = 0; }}
      choose={p => connect(p, { query, expanded, scroll: box.current!.scrollTop })}>
      <div className="results" ref={restore}>
        {list.length > 0 && !q && !expanded && <p className="caption">常用服务商</p>}
        <Options>
          {list.map(p => <Option key={p.id} value={p} className="row provider" data-provider={p.id}>
            <Logo id={p.id} /><span className="grow">{p.name}</span>
            <small>{p.methods.map(methodName).join(' / ')}</small><ChevronRight />
          </Option>)}
        </Options>
        {!list.length && (q ? <NoMatches>没有匹配的未连接服务商。</NoMatches>
          : <p className="note" role="status">暂无可添加的服务商。</p>)}
        {list.length < matches.length && <Button className="link all" onClick={() => { setExpanded(true); search.current?.focus(); }}>
          查看全部 {matches.length} 个服务商 <ChevronDown /></Button>}
      </div>
    </SearchList>
  </Dialog>;
}

export function Picker({ model, error, close, run, filter, add, manage, connect }: Props & {
  run: Run; filter: string; add(): void; manage(id: string): void; connect(provider: ProviderInfo): void;
}) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState(filter);
  const connected = model.providers.filter(p => p.method);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const providers = connected.filter(p => !source || p.id === source);
  const q = query.trim().toLowerCase();
  const rows = providers.filter(p => p.issue !== 'reconnect')
    .flatMap(p => p.models.filter(m => (p.name + ' ' + m.name + ' ' + m.id).toLowerCase().includes(q))
      .map(m => ({ p, m, current: model.selection?.providerId === p.id && model.selection.modelId === m.id })))
    .sort((a, b) => Number(b.current) - Number(a.current));
  async function choose(selection: Selection) {
    if (await run({ type: 'select', selection })) close();
  }
  return <Dialog title={model.selection ? '切换模型' : '选择默认模型'} close={close} error={error}>
    <SearchList inputRef={search} label="搜索模型" query={query} items={rows} update={v => { setQuery(v); box.current!.scrollTop = 0; }}
      choose={({ p, m }) => choose({ providerId: p.id, modelId: m.id })}>
      {connected.length > 1 && <Select label="按服务商筛选" value={source} update={id => { setSource(id); box.current!.scrollTop = 0; }}
        options={[{ value: '', label: '全部已连接服务商' }, ...connected.map(p => ({ value: p.id, label: p.name }))]} />}
      <div className="results" ref={box}>
        <Options>
          {rows.map(row => <Option key={row.p.id + ':' + row.m.id} value={row} className="row" data-model={row.m.id}
            data-provider={row.p.id} aria-current={row.current || undefined} disabled={model.saving}>
            <Logo id={row.p.id} /><span className="grow">{row.m.name}<small>{row.p.name} · {row.m.id}</small></span>
            {row.current && <Check aria-label="已选" />}
          </Option>)}
        </Options>
        {!rows.length && (q ? <NoMatches>没有匹配的模型</NoMatches> : <>
          {providers.map(p => {
            const loading = model.refreshing.includes(p.id);
            const expired = p.issue === 'reconnect';
            return <div className="empty-provider" key={p.id} role="group" aria-label={p.name}>
              <Logo id={p.id} />
              <div className="grow"><strong>{p.name}</strong>
                <small role="status">{loading ? '正在获取可用模型…' : p.disabledModels?.length && !expired
                  ? '模型均已停用' : catalogMessages[p.issue ?? 'empty']}</small>
              </div>
              {!loading && (expired
                ? <Button className="link" disabled={model.saving || !!model.auth} onClick={() => connect(p)}>重新连接</Button>
                : p.disabledModels?.length
                  ? <Button className="link" aria-label={'管理模型 · ' + p.name} onClick={() => manage(p.id)}>管理模型</Button>
                  : <Button className="link" disabled={model.saving} onClick={() => {
                    search.current?.focus();
                    void run({ type: 'refresh', providerId: p.id });
                  }}>重试获取模型</Button>)}
            </div>;
          })}
          {connected.length < model.providers.length && <Button className="link all" onClick={add}>添加服务商</Button>}
        </>)}
      </div>
    </SearchList>
  </Dialog>;
}
