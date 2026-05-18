import React, { useState, useEffect } from 'react';
import './Navbar.css';

const Navbar = ({
  config,
  setConfig,
  isDragMode,
  setIsDragMode,
  saveConfig,
  micEnabled,
  isListening,
  assistantPhase,
  onMicToggle,
  onV2ControlToggle
}) => {
  const [showSettings, setShowSettings] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [micPermission, setMicPermission] = useState('CHECKING...');

  useEffect(() => {
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'microphone' }).then(res => {
        setMicPermission(res.state === 'granted' ? 'GRANTED' : (res.state === 'denied' ? 'DENIED' : 'PENDING'));
        res.onchange = () => {
          setMicPermission(res.state === 'granted' ? 'GRANTED' : (res.state === 'denied' ? 'DENIED' : 'PENDING'));
        };
      }).catch(() => setMicPermission('UNKNOWN'));
    } else {
      setMicPermission('N/A');
    }
  }, []);

  if (!config) return null;

  const uplinkState = (() => {
    switch (assistantPhase) {
      case 'acknowledging':
        return { label: 'ACKNOWLEDGING', className: 'yellow blink' };
      case 'processing':
        return { label: 'PROCESSING', className: 'yellow blink' };
      case 'replying':
        return { label: 'RESPONDING', className: 'green blink' };
      case 'error':
        return { label: 'ERROR', className: 'red' };
      case 'complete':
        return { label: 'READY', className: 'green' };
      default:
        return { label: 'CONNECTED', className: 'green' };
    }
  })();

  return (
    <div className="liquid-nav-container">
      <nav className="liquid-navbar">
        <div className="nav-brand">
          SUNDAY
        </div>
        
        <ul className="nav-links">
          <li className="nav-item">Home</li>
          <li className="nav-item" onClick={onV2ControlToggle}>V2 Core</li>
          <li className="nav-item" onClick={() => {setShowDiagnostics(!showDiagnostics); setShowSettings(false);}}>Diagnostics ▾</li>
          <li className="nav-item" onClick={() => {setShowSettings(!showSettings); setShowDiagnostics(false);}}>Settings ▾</li>
        </ul>
        
        <div className="nav-actions">
          {isDragMode ? (
            <button className="nav-btn save-btn" onClick={saveConfig}>Save Position</button>
          ) : (
            <button
                className="nav-btn"
              onClick={onMicToggle}
              style={{
                fontWeight: 600,
                color: micEnabled ? '#00ffcc' : '#ffd166',
                borderColor: micEnabled ? 'rgba(0,255,204,0.3)' : 'rgba(255,209,102,0.3)',
                textShadow: micEnabled ? '0 0 10px rgba(0,255,204,0.4)' : '0 0 10px rgba(255,209,102,0.25)',
                background: micEnabled ? 'rgba(0,255,204,0.05)' : 'rgba(255,209,102,0.06)'
              }}
            >
              {micEnabled ? 'MIC_ON' : 'MIC_OFF'}
            </button>
          )}
        </div>
      </nav>

      {showSettings && (
        <div className="settings-panel">
          <h3 className="settings-title">Blob Configuration</h3>
          
          <div className="settings-ctrl">
            <label>Color Hue: {config.hue}°</label>
            <input type="range" min="0" max="360" value={config.hue} 
              onChange={(e) => setConfig({...config, hue: parseInt(e.target.value)})} />
          </div>

          <div className="settings-ctrl">
            <label>Size Multiplier: {config.size}x</label>
            <input type="range" min="0.5" max="3" step="0.1" value={config.size} 
              onChange={(e) => setConfig({...config, size: parseFloat(e.target.value)})} />
          </div>

          <div className="settings-ctrl">
            <label>Mic Sensitivity: {config.sensitivity}x</label>
            <input type="range" min="0" max="5.0" step="0.1" value={config.sensitivity} 
              onChange={(e) => setConfig({...config, sensitivity: parseFloat(e.target.value)})} />
          </div>

          <div className="settings-ctrl">
            <label>Language Preset</label>
            <select 
              value={config.lang || 'en-US'} 
              onChange={(e) => setConfig({...config, lang: e.target.value})}
              style={{
                background: 'rgba(255, 255, 255, 0.1)',
                color: 'white',
                border: 'none',
                padding: '6px 8px',
                borderRadius: '4px',
                fontFamily: 'Outfit, sans-serif',
                outline: 'none',
              }}
            >
              <option value="en-US" style={{color: 'black'}}>English (US)</option>
              <option value="en-IN" style={{color: 'black'}}>English (India)</option>
              <option value="hi-IN" style={{color: 'black'}}>Hindi (India)</option>
            </select>
          </div>

          <button className="reposition-btn" onClick={() => setIsDragMode(true)}>
            Reposition Editor
          </button>
        </div>
      )}

      {showDiagnostics && (
        <div className="diagnostics-panel">
          <h3 className="settings-title">System Diagnostics</h3>
          <ul className="status-list">
            <li className="status-item">
              <span className="status-label">SYS_CORE</span>
              <span className="status-value green">ONLINE</span>
            </li>
            <li className="status-item">
              <span className="status-label">J.A.R.V.I.S</span>
              <span className="status-value green">ACTIVE</span>
            </li>
            <li className="status-item">
              <span className="status-label">MIC_PERM</span>
              <span className={`status-value ${micPermission === 'GRANTED' ? 'green' : 'yellow'}`}>
                {micPermission}
              </span>
            </li>
            <li className="status-item">
              <span className="status-label">MIC_INPUT</span>
              <span className={`status-value ${micEnabled ? 'green blink' : 'dim'}`}>
                {micEnabled ? (isListening ? 'RECORDING' : 'ARMED') : 'STANDBY'}
              </span>
            </li>
            <li className="status-item">
              <span className="status-label">LLM_UPLINK</span>
              <span className={`status-value ${uplinkState.className}`}>
                {uplinkState.label}
              </span>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
};

export default React.memo(Navbar);
