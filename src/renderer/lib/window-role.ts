import type { WindowRole } from '../../electron/contract.ts';
export function resolveWindowRole(search: string): WindowRole {
  const params = new URLSearchParams(search);
  return params.get('window') === 'companion' ? 'companion' : 'main';
}
