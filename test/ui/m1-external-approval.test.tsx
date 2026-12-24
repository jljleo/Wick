import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { IslandApprovalCard } from '../../src/renderer/companion/IslandApprovalCard.tsx';
import { PermanentChatView } from '../../src/renderer/workbench/PermanentChatView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: () => void;
afterEach(() => {
  uninstall();
  useAppStore.getState().resetForTest();
});

function mount(external: 'waiting' | 'approval' | 'input', canDecline = false) {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  const card = { kind: 'approval' as const, external, canDecline, taskId: 'external-id', interventionKey: 'key',
    questions: external === 'input' ? [{id:'q',question:'怎么提示？',options:[{label:'气泡',description:'短暂显示'}],isOther:true}] : undefined,
    title: 'Codex · 检查', summary: external === 'waiting' ? 'Codex 正在等待确认' : 'npm test' };
  const state = fake.companionState;
  state.projection.groupedQueue.approvals = [card];
  state.projection.focusCard = card;
  useAppStore.setState({ companionState: structuredClone(state) });
  render(<><IslandApprovalCard /><PermanentChatView draft={{ text: '', target: null, todo: false }}
    operation={{ current: null }} setDraft={vi.fn()} unconfigured={false} onOpenSettings={vi.fn()} onSelectTask={vi.fn()} /></>);
  return { fake, card, state };
}

test('双窗展示同一审批，新到卡不替换焦点，决断绑定原键', async () => {
  const { fake, card, state } = mount('approval');
  const decide = vi.spyOn(fake, 'externalSessionsRespondApproval');
  expect(screen.getAllByText('Codex · 检查')).toHaveLength(2);
  state.projection.groupedQueue.approvals.unshift({ ...card, interventionKey: 'new', summary: 'other' });
  act(() => useAppStore.setState({ companionState: structuredClone(state) }));
  const island = within(screen.getByTestId('island-approval-card'));
  expect(island.getByText('npm test')).toBeTruthy();
  await act(async () => fireEvent.click(island.getByRole('button', { name: '批准本次' })));
  expect(decide).toHaveBeenCalledWith({ interventionKey: 'key', approved: true });
  const brief = within(screen.getByRole('region', { name: '工作简报' }));
  await act(async () => fireEvent.click(brief.getAllByRole('button', { name: '拒绝' })[0]!));
  expect(decide).toHaveBeenCalledWith({ interventionKey: 'new', approved: false });
});

test('等待真实请求时双窗均不允许猜测审批或结束本轮', () => {
  mount('waiting');
  expect(screen.getAllByText('Codex 正在等待确认')).toHaveLength(2);
  expect(screen.queryByRole('button',{name:/打开原会话|结束本轮|批准|拒绝/})).toBeNull();
});

test('缺少授权范围时双窗只能拒绝请求，不跳转或中断', async () => {
  const { fake } = mount('waiting',true);
  const open = vi.spyOn(fake,'externalSessionsOpenNative');
  const decide = vi.spyOn(fake,'externalSessionsRespondApproval');
  expect(screen.queryByRole('button',{name:/打开原会话|结束本轮|批准/})).toBeNull();
  const decline = screen.getAllByRole('button',{name:'拒绝本次请求'});
  expect(decline).toHaveLength(2);
  await act(async()=>fireEvent.click(decline[0]!));
  expect(decide).toHaveBeenCalledWith({interventionKey:'key',approved:false});
  expect(open).not.toHaveBeenCalled();
});

test('原生提问双窗分别输入，选项和自由回答都按原键提交',async()=>{
  const {fake}=mount('input');
  const answer=vi.spyOn(fake,'externalSessionsRespondApproval');
  const island=within(screen.getByTestId('island-approval-card'));
  const main=within(screen.getByRole('region',{name:'工作简报'}));
  expect(screen.queryByRole('button',{name:'批准本次'})).toBeNull();
  fireEvent.click(island.getByRole('radio',{name:/气泡/}));
  expect(main.getByRole('button',{name:'提交回答'})).toBeDisabled();
  await act(async()=>fireEvent.click(island.getByRole('button',{name:'提交回答'})));
  expect(answer).toHaveBeenCalledWith({interventionKey:'key',answers:['气泡']});
  fireEvent.change(main.getByRole('textbox',{name:'怎么提示？'}),{target:{value:'行内提示'}});
  await act(async()=>fireEvent.click(main.getByRole('button',{name:'提交回答'})));
  expect(answer).toHaveBeenCalledWith({interventionKey:'key',answers:['行内提示']});
});

test('回答语音按请求和问题回填，其他卡的转写不误发',async()=>{
  const {fake}=mount('input');
  const answer=vi.spyOn(fake,'externalSessionsRespondApproval');
  const draft=(interventionKey:string)=>({target:{kind:'codex_answer' as const,interventionKey,index:0},
    text:'输入框下方',reason:'review' as const,draftId:interventionKey});
  act(()=>useAppStore.setState({voiceDrafts:[draft('old'),draft('key')]}));
  expect(screen.getAllByDisplayValue('输入框下方')).toHaveLength(1);
  expect(useAppStore.getState().voiceDrafts.map(d=>d.draftId)).toEqual(['old']);
  expect(answer).not.toHaveBeenCalled();
});

test('选中单选项后语音从其他回答回填，不拼接选项文案', async () => {
  const { fake } = mount('input');
  const answer = vi.spyOn(fake, 'externalSessionsRespondApproval');
  for (const radio of screen.getAllByRole('radio', { name: /气泡/ })) fireEvent.click(radio);
  act(() => useAppStore.setState({ voiceDrafts: [{ target: { kind: 'codex_answer', interventionKey: 'key', index: 0 },
    text: '行内提示', reason: 'review', draftId: 'key' }] }));
  expect(screen.queryByDisplayValue('气泡 行内提示')).toBeNull();
  expect(screen.getAllByDisplayValue('行内提示')).toHaveLength(1);
  const panels = [within(screen.getByTestId('island-approval-card')), within(screen.getByRole('region', { name: '工作简报' }))];
  const panel = panels.find(item => item.queryByDisplayValue('行内提示'));
  expect(panel).toBeTruthy();
  await act(async () => fireEvent.click(panel!.getByRole('button', { name: '提交回答' })));
  expect(answer).toHaveBeenCalledWith({ interventionKey: 'key', answers: ['行内提示'] });
});

test('灵动岛切换阻塞问题保留各自回答，首次 Esc 不丢草稿', () => {
  const {card,state,fake}=mount('input');
  const select = vi.spyOn(fake, 'setCompanionSurface').mockImplementation(async () => structuredClone(state));
  const island=within(screen.getByTestId('island-approval-card'));
  const box=()=>island.getByRole('textbox',{name:'怎么提示？'});
  fireEvent.change(box(),{target:{value:'输入框下方'}});
  const second = {...card,interventionKey:'second'};
  state.projection.groupedQueue.approvals.push(second);
  act(()=>useAppStore.setState({companionState:structuredClone(state)}));
  fireEvent.click(island.getByRole('button',{name:'下一条待处理'}));
  expect(select).toHaveBeenLastCalledWith({action:'show_item',kind:'approval',key:'second'});
  expect(box()).toHaveValue('输入框下方');
  state.projection.focusCard = second;
  act(()=>useAppStore.setState({companionState:structuredClone(state)}));
  expect(box()).toHaveValue('');
  fireEvent.change(box(),{target:{value:'单独提示'}});
  fireEvent.click(island.getByRole('button',{name:'上一条待处理'}));
  expect(select).toHaveBeenLastCalledWith({action:'show_item',kind:'approval',key:'key'});
  expect(box()).toHaveValue('单独提示');
  state.projection.focusCard = card;
  act(()=>useAppStore.setState({companionState:structuredClone(state)}));
  expect(box()).toHaveValue('输入框下方');
  fireEvent.keyDown(window,{key:'Escape'});
  expect(island.getByText(/再按一次 Esc/)).toBeTruthy();
});

test('双窗持续授权先显示范围，返回不提交，确认仅传键与期限', async () => {
  const { fake, card, state } = mount('approval');
  const decide = vi.spyOn(fake, 'externalSessionsRespondApproval');
  expect(screen.queryByText('始终允许…')).toBeNull();
  Object.assign(card,{sessionGrant:'会话释放后失效',persistentGrant:'命令前缀 ["npm","test"]'});
  act(() => useAppStore.setState({companionState:structuredClone(state)}));
  const island = within(screen.getByTestId('island-approval-card'));
  const main = within(screen.getByRole('region',{name:'工作简报'}));
  fireEvent.click(island.getByText('始终允许…'));
  expect(island.getByText(/命令前缀/)).toBeTruthy();
  fireEvent.click(island.getByText('返回'));
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(main.getByText('本次会话允许…'));
  expect(main.getByText('会话释放后失效')).toBeTruthy();
  await act(async () => fireEvent.click(main.getByText('确认本次会话允许')));
  expect(decide).toHaveBeenCalledWith({interventionKey:'key',grant:'session'});
});

test('Codex 未启用时不请求外部会话列表，启用后随工作区刷新加载', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  useAppStore.setState({ workspace: structuredClone(fake.workspace) });
  const list = vi.spyOn(fake, 'externalSessionsList');
  render(<PermanentChatView draft={{ text: '', target: null, todo: false }}
    operation={{ current: null }} setDraft={vi.fn()} unconfigured={false} onOpenSettings={vi.fn()} onSelectTask={vi.fn()} />);
  await waitFor(() => expect(fake.recordCalls('externalAgentsGetState')).toHaveLength(1));
  await act(async () => { await Promise.resolve(); });
  expect(list).not.toHaveBeenCalled();

  await fake.externalAgentsUpdateSettings({ codex: { enabled: true, consentAcceptedAt: new Date().toISOString() } });
  act(() => useAppStore.setState({ workspace: structuredClone(fake.workspace) }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
});
