import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UsagePage } from '../../src/renderer/pages/UsagePage.tsx';
import { useShell } from '../../src/renderer/stores/shell.ts';
import type { UsageSummary } from '../../src/workspace-contract.ts';
import { ids, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function sampleUsage(totalTokens = 135): UsageSummary {
  return {
    entries: 3,
    totals: { input: 100, output: 30, cacheRead: 5, cacheWrite: 0, totalTokens },
    byDay: [{ date: '2026-11-26', totals: { input: 100, output: 30, cacheRead: 5, cacheWrite: 0, totalTokens } }],
    byTask: [{ taskId: ids.task, title: '价格调研', available: true, totals: { input: 100, output: 30, cacheRead: 5, cacheWrite: 0, totalTokens } }],
    byAgent: [{ sessionId: ids.session, name: 'Browser Agent', totals: { input: 100, output: 30, cacheRead: 5, cacheWrite: 0, totalTokens } }],
    byModel: [{ provider: 'fixture', model: 'one', totals: { input: 100, output: 30, cacheRead: 5, cacheWrite: 0, totalTokens } }],
  };
}

function renderUsage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfirmActionProvider>
        <UsagePage workspace={structuredClone(workspace)} />
      </ConfirmActionProvider>
    </QueryClientProvider>,
  );
}

describe('UsagePage validation, stale retention, and slow-query single-flight', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useShell.setState({
      page: 'usage',
      taskSpaceId: ids.task,
      historyOpen: false,
      taskRailOpen: false,
      railCollapsed: false,
    });
  });

  it('blocks reversed dates client-side, marks invalid fields, focuses #usage-from, and keeps previous results', async () => {
    const user = userEvent.setup();
    mockApi.getUsage.mockResolvedValue(sampleUsage(135));
    renderUsage();

    await screen.findByText('共 3 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。');
    expect(mockApi.getUsage).toHaveBeenCalledTimes(1);

    const fromInput = document.querySelector<HTMLInputElement>('#usage-from')!;
    const toInput = document.querySelector<HTMLInputElement>('#usage-to')!;
    fireEvent.change(fromInput, { target: { value: '2026-12-31' } });
    fireEvent.change(toInput, { target: { value: '2026-01-01' } });

    await user.click(screen.getByRole('button', { name: '查询' }));

    expect(mockApi.getUsage).toHaveBeenCalledTimes(1);
    const error = document.querySelector('#usage-error')!;
    expect(error).not.toHaveAttribute('hidden');
    expect(error).toHaveTextContent('起始日期不能晚于截止日期。');
    expect(fromInput).toHaveAttribute('aria-invalid', 'true');
    expect(toInput).toHaveAttribute('aria-invalid', 'true');
    expect(fromInput).toHaveAttribute('aria-describedby', 'usage-error');
    expect(toInput).toHaveAttribute('aria-describedby', 'usage-error');
    expect(fromInput).toHaveFocus();
    expect(document.querySelector('#usage-stale-note')).toHaveTextContent('当前显示上次查询结果。');
    expect(document.querySelector('#usage-content')).toHaveTextContent('135');
  });

  it('retains last successful usage summary with stale marker when a filter query fails', async () => {
    const user = userEvent.setup();
    mockApi.getUsage
      .mockResolvedValueOnce(sampleUsage(240))
      .mockRejectedValueOnce(new Error('用量起始时间不得晚于结束时间。'));
    renderUsage();

    await waitFor(() => expect(document.querySelector('.usage-metrics .metric strong')).toHaveTextContent('240'));
    await user.type(document.querySelector<HTMLInputElement>('#usage-model')!, 'two');
    await user.click(screen.getByRole('button', { name: '查询' }));

    await waitFor(() => expect(document.querySelector('#usage-error')).toHaveTextContent('用量起始时间不得晚于结束时间。'));
    expect(document.querySelector('#usage-stale-note')).toHaveTextContent('当前显示上次查询结果。');
    expect(document.querySelector('#usage-content')).toHaveTextContent('240');
  });

  it('disables repeat submit during slow query with aria-busy and lets changed filters supersede stale results', async () => {
    const user = userEvent.setup();
    let resolveSecond!: (value: UsageSummary) => void;
    let resolveThird!: (value: UsageSummary) => void;
    mockApi.getUsage
      .mockResolvedValueOnce(sampleUsage(100))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveThird = resolve; }));

    renderUsage();
    await waitFor(() => expect(document.querySelector('.usage-metrics .metric strong')).toHaveTextContent('100'));

    const modelInput = document.querySelector<HTMLInputElement>('#usage-model')!;
    await user.type(modelInput, 'slow-model');
    const submit = document.querySelector<HTMLButtonElement>('.usage-filter-submit')!;
    await user.click(submit);

    await waitFor(() => expect(submit).toBeDisabled());
    expect(submit).toHaveTextContent('查询中…');
    expect(submit).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelector('#usage-content')).toHaveAttribute('aria-busy', 'true');

    // Pressing Enter while filters are unchanged and submitDisabled === true must not re-fire IPC.
    modelInput.focus();
    await user.keyboard('{Enter}');
    expect(mockApi.getUsage).toHaveBeenCalledTimes(2);

    await user.clear(modelInput);
    await user.type(modelInput, 'fast-model');
    expect(submit).toBeEnabled();
    expect(submit).toHaveTextContent('重新查询');
    expect(screen.getByText('筛选条件已变更，点击“重新查询”将取代当前请求。')).toBeInTheDocument();

    await user.click(submit);
    await waitFor(() => expect(mockApi.getUsage).toHaveBeenCalledTimes(3));
    expect(mockApi.getUsage.mock.calls[2]![0]).toMatchObject({ model: 'fast-model' });

    // Resolve older slow response first, then newer response; older must not win.
    await act(async () => {
      resolveSecond(sampleUsage(999));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.querySelector('#usage-content')).not.toHaveTextContent('999');

    await act(async () => {
      resolveThird(sampleUsage(456));
    });
    await waitFor(() => {
      expect(document.querySelector('#usage-content')).toHaveTextContent('456');
      expect(document.querySelector('.usage-metrics .metric strong')).toHaveTextContent('456');
    });
    expect(document.querySelector('#usage-content')).toHaveAttribute('aria-busy', 'false');
    expect(document.querySelector('#usage-content')).not.toHaveTextContent('999');
  });

  it('rejects 5-digit year and calendar-invalid dates client-side without RangeError', async () => {
    const user = userEvent.setup();
    mockApi.getUsage.mockResolvedValue(sampleUsage(135));
    renderUsage();

    await screen.findByText('共 3 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。');
    expect(mockApi.getUsage).toHaveBeenCalledTimes(1);

    const fromInput = document.querySelector<HTMLInputElement>('#usage-from')!;
    const toInput = document.querySelector<HTMLInputElement>('#usage-to')!;
    fireEvent.change(fromInput, { target: { value: '10000-01-01' } });
    await user.click(screen.getByRole('button', { name: '查询' }));

    expect(mockApi.getUsage).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#usage-error')).toHaveTextContent('起始日期格式无效，请重新选择。');
    expect(fromInput).toHaveFocus();

    fireEvent.change(fromInput, { target: { value: '2026-11-01' } });
    toInput.type = 'text';
    fireEvent.change(toInput, { target: { value: '2026-02-30' } });
    await user.click(screen.getByRole('button', { name: '查询' }));

    expect(mockApi.getUsage).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#usage-error')).toHaveTextContent('截止日期格式无效，请重新选择。');
    expect(toInput).toHaveFocus();
  });
});
