import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useApp } from '../state/appStore';

export const SaveProgressModal: React.FC = () => {
  const { saveProgress, lastSaveResult, clearLastSaveResult } = useApp();

  if (!saveProgress && !lastSaveResult) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Save Progress">
      <div className="modal-card">
        {saveProgress ? (
          <>
            <h3 style={{ margin: 0 }}>Writing &amp; Verifying Keyboard…</h3>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              {saveProgress.status}
            </p>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${saveProgress.percent}%` }} />
            </div>
            <div className="mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {saveProgress.percent}%
            </div>
          </>
        ) : lastSaveResult ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {lastSaveResult.success ? (
                <CheckCircle2 size={24} style={{ color: 'var(--green)' }} />
              ) : (
                <XCircle size={24} style={{ color: 'var(--danger)' }} />
              )}
              <h3 style={{ margin: 0 }}>
                {lastSaveResult.success ? 'Verified & Saved' : 'Save / Restore Error'}
              </h3>
            </div>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
              {lastSaveResult.message}
            </p>
            <div className="drawer-card" style={{ fontSize: '0.8rem', display: 'flex', gap: 16 }}>
              <span>Written: <strong>{lastSaveResult.keysWritten}</strong></span>
              <span>Unchanged: <strong>{lastSaveResult.keysUnchanged}</strong></span>
              <span>Verified: <strong>{lastSaveResult.verified ? 'Yes' : 'No'}</strong></span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={clearLastSaveResult}>
                Done
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
