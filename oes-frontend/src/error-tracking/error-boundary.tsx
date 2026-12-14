import { Component, type ErrorInfo, Fragment, type ReactNode } from 'react';

import { correlation, currentCorrelationId } from '@/services/logger/correlation-scope';

import { captureError } from './capture';
import { type BoundaryScope, ErrorFallback } from './ErrorFallback';

export interface AppErrorBoundaryProps {
  children: ReactNode;
  /** Where the boundary sits: the whole app, the exam screen, or a route's outlet. */
  scope?: BoundaryScope;
  /** Replaces the default fallback (it must not show the error). */
  fallback?: (props: { reset: () => void; reference: string | null }) => ReactNode;
  /** Runs when the user retries (clear state that caused the crash). */
  onReset?: () => void;
}

interface State {
  error: Error | null;
  reference: string | null;
  /** Remount key: a retry builds a fresh subtree. */
  attempt: number;
}

/**
 * Catches errors thrown while rendering. Reports each distinct error once (the tracker
 * de-duplicates, so re-renders of the fallback do not report again), shows a friendly fallback
 * with a reference and a retry, and never shows the stack.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, State> {
  override state: State = { error: null, reference: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    let reference: string | null = null;
    try {
      reference = correlation.lastKnown() ?? currentCorrelationId();
    } catch {
      reference = null;
    }
    return { error, reference };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const scope = this.props.scope ?? 'route';
    captureError(error, {
      component: 'react-render',
      operation: scope === 'exam' ? 'exam.render' : undefined,
      level: 'error',
      correlationId: this.state.reference ?? undefined,
      componentStack: info.componentStack ?? undefined,
      extra: { boundary: scope },
    });
  }

  private readonly reset = (): void => {
    this.props.onReset?.();
    this.setState((previous) => ({ error: null, reference: null, attempt: previous.attempt + 1 }));
  };

  override render(): ReactNode {
    if (this.state.error === null) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }
    if (this.props.fallback) {
      return this.props.fallback({ reset: this.reset, reference: this.state.reference });
    }
    return (
      <ErrorFallback
        scope={this.props.scope ?? 'route'}
        reference={this.state.reference}
        onRetry={this.reset}
      />
    );
  }
}
