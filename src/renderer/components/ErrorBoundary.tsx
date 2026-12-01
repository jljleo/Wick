import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'reicon-react';
import { Button } from './ui/button.tsx';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    void window.goallead?.reportRendererEvent({ event: 'renderer.error', errorName: error.name.slice(0, 80) }).catch(() => {});
  }
  render() {
    if (this.state.failed) {
      return (
        <main role="alert" className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[var(--bg-app)] p-6 text-center text-[var(--text-primary)]">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[rgba(240,110,123,0.14)] text-[var(--status-red)]">
            <AlertCircle size={20} aria-hidden="true" />
          </span>
          <p className="m-0 text-[14px] text-[var(--text-secondary)]">界面暂时无法显示。</p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => this.setState({ failed: false })}>
              重试
            </Button>
            <Button type="button" variant="ghost" onClick={() => window.location.reload()}>
              重新加载
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
