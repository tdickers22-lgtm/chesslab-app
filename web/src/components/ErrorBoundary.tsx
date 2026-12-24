import { Component, type ReactNode } from 'react';
import { Button } from '../ui/Button';

export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('[ui error]', error); }
  render() {
    if (this.state.error) {
      return (
        <div className="err-boundary">
          <h2>Something broke on this page</h2>
          <p className="sub">Reload to try it again.</p>
          <pre>{this.state.error.message}</pre>
          <p className="ui-row">
            <Button onClick={() => location.reload()}>Reload</Button>
            <Button variant="plain" onClick={() => { location.href = '/'; }}>Go to Today</Button>
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
