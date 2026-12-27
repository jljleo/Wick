import { useState } from 'react';
import { Accessibility, Check, Mic, Monitor } from 'reicon-react';
import type { PrivacyId, PrivacyRow } from '../core/island.ts';
import { Button } from './ui/basic.tsx';

const permissions = {
  accessibility: { title: '辅助功能', Icon: Accessibility },
  screen: { title: '屏幕录制', Icon: Monitor },
  microphone: { title: '麦克风', Icon: Mic },
};

type Props = { rows: readonly PrivacyRow[] | null | undefined; refresh: () => Promise<void> };

export function PrivacyGuide({ rows, refresh }: Props) {
  const [opening, setOpening] = useState<PrivacyId>();
  const [failed, setFailed] = useState<PrivacyId>();

  async function open(id: PrivacyId) {
    if (opening) return;
    setFailed(undefined);
    setOpening(id);
    try {
      await window.island.openSettings(id);
      await refresh();
    } catch {
      setFailed(id);
    } finally {
      setOpening(undefined);
    }
  }

  return <div className="activation" role="region" aria-label="系统权限">
    <h1>开启以下权限以使用 Wick</h1>
    {!rows ? <p role="status">{rows === null ? '无法读取系统权限，正在重试…' : '正在检查系统权限…'}</p> :
      <ul aria-live="polite">
        {rows.map(({ id, status }) => {
          const { title, Icon } = permissions[id];
          const granted = status === 'granted';
          const request = id === 'microphone' && status === 'not-determined';
          const action = opening === id ? '等待中…' : failed === id ? '重试' : status === 'restricted' ? '查看' : '开启';
          const target = request ? '请求麦克风权限' : `打开${title}设置`;
          return <li key={id}>
            <Icon size={21} aria-hidden="true" />{title}
            {!granted && (failed === id ? <span role="alert">无法打开</span> :
              status === 'restricted' ? <span>受限制</span> : status === 'unknown' ? <span>无法读取</span> : null)}
            {granted ? <span className="granted"><Check size={17} aria-hidden="true" />已开启</span> :
              <Button aria-label={`${action}，${target}`}
                aria-disabled={opening !== undefined} onClick={() => open(id)}>
                {action}
              </Button>}
          </li>;
        })}
      </ul>}
  </div>;
}
