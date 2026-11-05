import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AgentsPage } from '../../src/renderer/pages/AgentsPage.tsx';
import { agentState, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

describe('Agent definition model settings', () => {
  it('clears a saved model and reopens on the default model', async () => {
    const user = userEvent.setup();
    const configured = structuredClone(workspace);
    configured.agents[0]!.model = { provider: 'fixture', model: 'one', thinkingLevel: 'high' };
    mockApi.saveAgentDefinition.mockResolvedValue(structuredClone(configured.agents[0]!));
    const queryClient = new QueryClient();
    const view = render(<QueryClientProvider client={queryClient}><AgentsPage workspace={configured} agentState={agentState} agentLoading={false} agentError={null} /></QueryClientProvider>);

    await user.click(document.querySelector<HTMLButtonElement>(`[data-definition-edit="${configured.agents[0]!.id}"]`)!);
    const model = document.querySelector<HTMLSelectElement>('#definition-model')!;
    expect(model).toHaveValue('fixture/one');
    await user.selectOptions(model, '');
    await user.click(document.querySelector<HTMLButtonElement>('#definition-save')!);

    await waitFor(() => expect(mockApi.saveAgentDefinition).toHaveBeenCalledOnce());
    expect(mockApi.saveAgentDefinition.mock.calls[0]![0].model).toBeNull();

    const cleared = structuredClone(configured);
    cleared.agents[0]!.model = null;
    view.rerender(<QueryClientProvider client={queryClient}><AgentsPage workspace={cleared} agentState={agentState} agentLoading={false} agentError={null} /></QueryClientProvider>);
    await user.click(document.querySelector<HTMLButtonElement>(`[data-definition-edit="${cleared.agents[0]!.id}"]`)!);
    expect(document.querySelector<HTMLSelectElement>('#definition-model')).toHaveValue('');
  });
});
