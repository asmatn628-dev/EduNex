import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  scope?: 'app' | 'module';
  resetKey?: string;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

function isDynamicChunkFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(
    msg
  );
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return {
      hasError: true,
      isChunkError: isDynamicChunkFailure(error),
    };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (this.state.hasError && this.props.resetKey !== prevProps.resetKey) {
      this.setState({ hasError: false, isChunkError: false });
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Caught rendering error:', error, info.componentStack);
  }

  private handleRetry = () => {
    if (this.state.isChunkError) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, isChunkError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAppScope = this.props.scope === 'app';

    return (
      <div
        className={
          isAppScope
            ? 'min-h-screen bg-[#FAF8F4] flex items-center justify-center p-6'
            : 'bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center'
        }
        role="alert"
      >
        <div
          className={
            isAppScope
              ? 'w-full max-w-md bg-white rounded-2xl border border-[#E5DFD3] p-7 text-center shadow-sm space-y-4'
              : 'max-w-md mx-auto space-y-3'
          }
        >
          <div className="w-11 h-11 rounded-full bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              {this.state.isChunkError
                ? 'A newer version or connection retry is needed'
                : isAppScope
                ? 'Something unexpected interrupted EduNex'
                : 'This module could not be displayed'}
            </h2>
            <p className="text-xs text-[#526071] leading-relaxed">
              {this.state.isChunkError
                ? 'Check your internet connection and reload to load the latest files safely.'
                : 'Your saved campus records are safe. Try reloading this view.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{this.state.isChunkError ? 'Reload App' : 'Try Again'}</span>
            </button>
            {!isAppScope && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B]"
              >
                <span>Reload Page</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
