import React from 'react';
import { Check, Copy, RotateCw } from 'lucide-react';
import { PokatMascot } from './PokatMascot';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    copied: false,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.stack || error?.message || String(error),
      copied: false,
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Pokat UI crashed:', error);
  }

  private handleCopy = () => {
    void navigator.clipboard?.writeText(this.state.message).then(() => {
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 1600);
    });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-base-0 dark:bg-base-900 text-base-900 dark:text-base-100 px-6">
        <div className="max-w-md w-full flex flex-col items-center text-center gap-4">
          <PokatMascot size={52} state="error" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold tracking-tight">
              예기치 않은 오류가 발생했습니다
            </h1>
            <p className="text-sm text-base-500 dark:text-base-400">
              화면을 다시 불러오면 대부분 바로 복구됩니다. 대화 기록과 설정은 안전하게 보존되어 있습니다.
            </p>
          </div>

          <details className="w-full text-left rounded-xl border border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-950">
            <summary className="px-3.5 py-2 text-xs font-medium text-base-600 dark:text-base-400 cursor-pointer select-none">
              오류 상세 정보 보기
            </summary>
            <pre className="px-3.5 pb-3 pt-1 max-h-40 overflow-auto text-[11px] font-mono text-base-600 dark:text-base-300 whitespace-pre-wrap break-words">
              {this.state.message}
            </pre>
          </details>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleCopy}
              className="h-9 px-4 rounded-full border border-base-200 dark:border-base-700 inline-flex items-center gap-1.5 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 transition-colors"
            >
              {this.state.copied ? (
                <Check size={13} className="text-emerald-500" aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
              <span>{this.state.copied ? '복사됨' : '오류 복사'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-9 px-5 rounded-full bg-brand text-white inline-flex items-center gap-1.5 text-xs font-medium hover:opacity-90 transition-opacity"
            >
              <RotateCw size={13} aria-hidden="true" />
              <span>다시 불러오기</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
