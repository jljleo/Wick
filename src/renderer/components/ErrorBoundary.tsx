import { Component, type ErrorInfo, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    void window.goallead?.reportRendererEvent({ event: 'renderer.error', errorName: error.name.slice(0, 80) }).catch(() => {});
  }
  render() {
    if (this.state.failed) return <main role="alert"><p>界面暂时无法显示。</p><button type="button" onClick={() => this.setState({ failed: false })}>重试</button></main>;
    return this.props.children;
  }
}
