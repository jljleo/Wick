import { useEffect, useRef, useState } from 'react';
import { Bot, Globe2, Image as ImageIcon, RefreshCcw } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { formatTime } from '../../lib/format.ts';

export type RegisteredShot = { eventId: number; path: string; at: string };

/** Load only registered, session-scoped task evidence after explicit user action. */
export function AgentEvidencePreview({ taskId, sessionId, browser, shot }: {
  taskId: string;
  sessionId: string;
  browser: boolean;
  shot: RegisteredShot | undefined;
}) {
  const [image, setImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);

  useEffect(() => {
    revision.current += 1;
    setImage(null);
    setLoading(false);
    setError('');
    return () => { revision.current += 1; };
  }, [taskId, sessionId, shot?.eventId, shot?.path]);

  async function load() {
    if (!shot || loading) return;
    const request = ++revision.current;
    setLoading(true);
    setError('');
    try {
      const source = await api.getTaskScreenshot({
        taskId, sessionId, eventId: shot.eventId, path: shot.path,
      });
      // Never use an arbitrary URL returned from this privileged API in an image.
      if (!source.startsWith('data:image/png;base64,')) throw new Error('截图格式不受支持');
      if (request === revision.current) setImage(source);
    } catch (cause) {
      if (request === revision.current) setError(cause instanceof Error ? cause.message : '截图读取失败');
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }

  if (image) return (
    <div className="task-space__preview task-space__preview--evidence">
      <img className="task-space__evidence-image" src={image} alt="实际浏览器静态截图" />
      <span className="task-space__evidence-caption">已登记静态截图 · 非实时画面 · {formatTime(shot?.at)}</span>
    </div>
  );

  return (
    <div className={`task-space__preview${shot ? '' : ' task-space__preview--unavailable'}`} aria-busy={loading}>
      <span className="task-space__preview-icon">
        {browser ? <Globe2 size={19} aria-hidden="true"/> : <Bot size={19} aria-hidden="true"/>}
      </span>
      <strong>{browser ? '浏览器观察' : 'Pi 会话'}</strong>
      <span>{browser ? shot ? '已登记一张静态截图' : '实时画面尚未接入' : '暂无可视化执行证据'}</span>
      {browser && shot ? (
        <button className="task-space__evidence-load" type="button" disabled={loading} onClick={() => void load()}>
          {loading ? <RefreshCcw size={14} aria-hidden="true" /> : <ImageIcon size={14} aria-hidden="true" />}
          {loading ? '读取截图中…' : '查看静态截图'}
        </button>
      ) : null}
      {error ? <span role="alert" className="task-space__evidence-error">截图读取失败：{error}</span> : null}
    </div>
  );
}
