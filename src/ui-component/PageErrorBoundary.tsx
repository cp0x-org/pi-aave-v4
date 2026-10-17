import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Button } from '@mui/material';

interface State {
  error?: Error;
}

/** Catches render errors of a page so one broken view never takes the whole app down. */
export default class PageErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error:', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: undefined });
  }

  render() {
    if (this.state.error) {
      return (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => this.setState({ error: undefined })}>
              Retry
            </Button>
          }
        >
          Something went wrong rendering this page: {this.state.error.message.slice(0, 200)}
        </Alert>
      );
    }
    return this.props.children;
  }
}
