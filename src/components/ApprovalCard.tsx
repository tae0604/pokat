import React from 'react';
import { AlertTriangle, Check, ShieldAlert, X } from 'lucide-react';
import type { ApprovalRequest } from '../../shared/types';

interface ApprovalCardProps {
  request: ApprovalRequest;
  onDecision: (decision: 'approve' | 'approve_session' | 'deny') => void;
}

export const ApprovalCard: React.FC<ApprovalCardProps> = ({ request, onDecision }) => {
  const isHigh = request.risk === 'high_risk';

  return (
    <section
      aria-label="작업 실행 승인 요청"
      className={`rounded-xl border p-4 space-y-3 ${
        isHigh
          ? 'border-red-300 dark:border-red-800 bg-red-50/60 dark:bg-red-950/20'
          : 'border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-850/60'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-[13px] font-medium text-base-900 dark:text-base-100">
          {isHigh ? (
            <AlertTriangle size={15} className="text-red-600 dark:text-red-400" aria-hidden="true" />
          ) : (
            <ShieldAlert size={15} className="text-amber-500" aria-hidden="true" />
          )}
          <span>{request.title}</span>
        </span>
        <span
          className={`px-2 py-0.5 rounded-lg text-[11px] font-medium ${
            isHigh
              ? 'bg-red-500/15 text-red-700 dark:text-red-300'
              : 'bg-base-100 dark:bg-base-800 text-base-700 dark:text-base-200'
          }`}
        >
          {isHigh ? '주의 작업 확인' : '실행 전 확인'}
        </span>
      </div>

      <div className="max-h-52 overflow-y-auto whitespace-pre-wrap px-3 py-2 rounded-xl bg-base-0 dark:bg-base-900 border border-base-200/70 dark:border-base-800 font-mono text-xs text-base-800 dark:text-base-200 break-all">
        {request.detail}
      </div>

      {request.previewImage && (
        <div className="relative inline-block rounded-xl overflow-hidden border border-base-200 dark:border-base-800 max-w-full">
          <img
            src={`data:${request.previewMimeType ?? 'image/jpeg'};base64,${request.previewImage}`}
            alt="마우스 조작 목표 미리보기"
            className="block max-w-full max-h-60 w-auto h-auto"
          />
          {request.targetPoint && (
            <span
              className="click-reticle"
              style={{
                left: `${request.targetPoint.x / 10}%`,
                top: `${request.targetPoint.y / 10}%`,
              }}
            />
          )}
        </div>
      )}

      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => onDecision('approve')}
          className={`px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-opacity hover:opacity-90 ${
            isHigh
              ? 'bg-red-600 text-white'
              : 'bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950'
          }`}
        >
          <Check size={13} aria-hidden="true" />
          <span>허용</span>
        </button>
        {!isHigh && !request.threadId.startsWith('project:') && request.toolCall.name !== 'act_on_control' && (
          <button
            type="button"
            onClick={() => onDecision('approve_session')}
            className="px-3.5 py-1.5 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-900 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors"
          >
            이 대화에서 자동 허용
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => onDecision('deny')}
          className="px-3 py-1.5 rounded-lg inline-flex items-center gap-1 text-xs text-base-500 hover:bg-base-200/60 dark:hover:bg-base-800 transition-colors"
        >
          <X size={13} aria-hidden="true" />
          <span>취소</span>
        </button>
      </div>
    </section>
  );
};
