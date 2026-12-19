export const title = 'Codex 原始现场重投';
export function state(v) {
  if (v.sent === 'stale') return '错误重投';
  if (v.sent === 'valid') return '已投递';
  if (!v.unknown) return '已确认送达';
  if (!v.connected || !v.following || !v.retained) return '旧确认失效';
  return { unknown: '投递未确认', reading: '核对原会话', resuming: '恢复原会话' }[v.phase];
}
export function step(action) {
  return { Done: '结束', Confirm: '确认重投', Match: '找到原始回执', Resume: '仍未确认', Expire: '现场过期',
    Stop: '停止跟进', Disconnect: '断开连接', Send: '提交重投' }[action];
}
