import { Component } from 'preact';
import type { ComponentChildren } from 'preact';
import { getBrowserObservability } from '@postinger/observability/browser';

interface Props {
  children: ComponentChildren;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    getBrowserObservability().captureException(error, {
      service: 'postinger-admin',
      operation: 'ui.render',
      route: typeof window !== 'undefined' ? window.location.pathname : undefined,
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
          <h1 style={{ fontSize: '18px', marginBottom: '8px' }}>Terjadi kesalahan</h1>
          <p style={{ marginBottom: '16px' }}>Silakan muat ulang halaman.</p>
          <button onClick={() => window.location.reload()}>Muat ulang</button>
        </div>
      );
    }
    return this.props.children;
  }
}
