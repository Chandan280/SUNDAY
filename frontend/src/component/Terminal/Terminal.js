import React from 'react';
import './Terminal.css';

const Terminal = ({
  transcript,
  assistantStatus,
  assistantReply,
  assistantPhase,
  config,
  currentAgent,
  currentModel,
  currentTaskId,
  pendingConfirmation,
  onConfirmationAccept,
  onConfirmationDecline
}) => {
  const themeHue = config && config.hue !== undefined ? config.hue : 180;

  return (
    <div className="advanced-hud-container" style={{ '--theme-hue': themeHue }}>
      {(currentAgent || currentModel || currentTaskId) && (
        <div className="hud-row status-row">
          <div className="hud-prompt status-prompt">$ STATUS &gt;</div>
          <div className="hud-status">
            {currentTaskId && <span className="agent-badge">Task: {currentTaskId}</span>}
            {currentAgent && <span className="agent-badge">Agent: {currentAgent}</span>}
            {currentModel && <span className="model-badge">Model: {currentModel}</span>}
          </div>
        </div>
      )}
      
      <div className="hud-row user-row">
        <div className="hud-prompt user-prompt">$ USER &gt;</div>
        <div className="hud-transcript">
          {transcript || <span className="hud-placeholder">awaiting vocal input...</span>}
        </div>
      </div>

      {(assistantStatus || ['acknowledging', 'processing', 'replying', 'error'].includes(assistantPhase)) && (
        <div className={`hud-row live-row phase-${assistantPhase || 'idle'}`}>
          <div className="hud-prompt live-prompt">$ LIVE &gt;</div>
          <div className="hud-live-status">
            {assistantStatus || <span className="hud-placeholder">standing by...</span>}
          </div>
        </div>
      )}

      {(assistantReply || ['replying', 'complete', 'error'].includes(assistantPhase)) && (
        <div className="hud-row ai-row">
          <div className="hud-prompt ai-prompt">$ S.U.N.D.A.Y. &gt;</div>
          <div className="hud-response">
            {assistantReply || <span className="hud-placeholder">awaiting response...</span>}
          </div>
        </div>
      )}

      {pendingConfirmation && (
        <div className="confirmation-panel">
          <div className="confirmation-header">Confirmation Required</div>
          <div className="confirmation-body">
            <div className="confirmation-copy">{pendingConfirmation.prompt}</div>
            {pendingConfirmation.appName && (
              <div className="confirmation-target">Target: {pendingConfirmation.appName}</div>
            )}
          </div>
          <div className="confirmation-actions">
            <button type="button" className="confirmation-button confirm-yes" onClick={onConfirmationAccept}>
              Yes, Continue
            </button>
            <button type="button" className="confirmation-button confirm-no" onClick={onConfirmationDecline}>
              No, Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Terminal;
