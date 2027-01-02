export async function runtimeModule(agentEntry: string): Promise<Pick<typeof import('@earendil-works/pi-coding-agent'), 'ModelRuntime'>> {
  return import(new URL('./core/model-runtime.js', agentEntry).href);
}

export function checkSessionApi(ai: Record<string, unknown>, agent: Record<string, unknown>) {
  function requireMethods(target: unknown, methods: string[]) {
    for (const method of methods) {
      if (!target || typeof Reflect.get(Object(target), method) !== 'function') {
        throw new Error('Pi Home 运行接口缺失：' + method);
      }
    }
  }
  requireMethods(ai, ['createProvider', 'createAssistantMessageEventStream', 'calculateCost']);
  requireMethods(agent, ['createAgentSession', 'createExtensionRuntime', 'convertToLlm', 'estimateTokens', 'defineTool']);
  requireMethods(agent.SettingsManager, ['inMemory']);
  requireMethods(agent.SessionManager, ['create', 'open']);
  for (const [key, methods] of Object.entries({
    AgentSession: ['compact', 'setAutoCompactionEnabled', 'prompt', 'steer', 'getSteeringMessages', 'clearQueue', 'waitForIdle', 'abort', 'dispose'],
    SessionManager: ['appendCustomEntry', 'appendCompaction', 'appendModelChange', 'appendThinkingLevelChange',
      'getLeafEntry', 'getEntry', 'appendContextEdit', 'appendCustomMessageEntry', 'appendMessage', 'buildSessionContext',
      'buildSessionProjection'],
    SettingsManager: ['applyOverrides'],
    ModelRuntime: ['registerNativeProvider'],
  })) requireMethods(Object(agent[key]).prototype, methods);
  return true;
}
