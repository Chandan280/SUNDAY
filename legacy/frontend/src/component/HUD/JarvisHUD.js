import React, { useState, useEffect } from 'react';
import './JarvisHUD.css';

const JarvisHUD = () => {
  const [hexStreamLeft, setHexStreamLeft] = useState([]);
  const [hexStreamRight, setHexStreamRight] = useState([]);

  // Generate random Hex codes
  useEffect(() => {
    const generateHex = () => {
      const chars = '0123456789ABCDEF';
      let hex = '0x';
      for (let i = 0; i < 6; i++) {
        hex += chars[Math.floor(Math.random() * 16)];
      }
      return hex;
    };

    const interval = setInterval(() => {
      // Stream 14 random hex coordinates down the edge of the monitor
      setHexStreamLeft(Array.from({ length: 14 }).map(generateHex));
      setHexStreamRight(Array.from({ length: 14 }).map(generateHex));
    }, 150); // Hyper-fast streaming interval

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="jarvis-hud-overlay">
      
      {/* Target Corner Viewfinders */}
      <div className="hud-corner top-left"></div>
      <div className="hud-corner top-right"></div>
      <div className="hud-corner bottom-left"></div>
      <div className="hud-corner bottom-right"></div>

      {/* Hex Data Streams */}
      <div className="data-stream left-stream">
        {hexStreamLeft.map((code, idx) => <div key={idx}>{code}</div>)}
      </div>
      <div className="data-stream right-stream">
        {hexStreamRight.map((code, idx) => <div key={idx}>{code}</div>)}
      </div>

      {/* Rotating Arc Reactors (Placed centrally behind PlasmaOrb) */}
      <div className="arc-reactor">
        <div className="arc-ring ring-1"></div>
        <div className="arc-ring ring-2"></div>
        <div className="arc-ring ring-3"></div>
      </div>

    </div>
  );
};

export default JarvisHUD;
