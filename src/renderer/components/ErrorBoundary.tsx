import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'reicon-react';
import { Button } from './ui/button.tsx';

export class ErrorBoundary extends Component<{ children: ReactNode; variant?: 'app' | 'island' }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    void window.goallead?.reportRendererEvent({ event: 'renderer.error', errorName: error.name.slice(0, 80) }).catch(() => {});
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const island = this.props.variant === 'island';
    return (
      <main
        role="alert"
        data-island-hit={island ? 'true' : undefined}
        className={island
          ? 'companion-root island-root items-center'
          : 'flex h-full w-full flex-col items-center justify-center gap-4 bg-[var(--bg-app)] p-6 text-center text-[var(--text-primary)]'}
      >
        {/* 岛窗崩溃时也必须保留透明画布与命中层，否则整块窗口会变成不透明的黑条。 */}
        <section className={island ? 'island-shell island-form-pill island-bootstrap' : 'flex h-full w-full flex-col items-center justify-center gap-4'}>
          <div className="companion-card island-bootstrap-card">
            <span aria-hidden="true"><AlertCircle size={20} /></span>
            <p className="m-0 text-[14px] text-[var(--text-secondary)]">界面暂时无法显示。</p>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => this.setState({ failed: false })}>
                重试
              </Button>
              <Button type="button" variant="ghost" onClick={() => window.location.reload()}>
                重新加载
              </Button>
            </div>
          </div>
        </section>
      </main>
    );
  }
}
