#!/usr/bin/env node

const os = require('os');
const { spawnSync, spawn } = require('child_process');

function isTailscaleIpv4(address = '') {
  const parts = String(address || '').split('.').map((part) => Number(part));
  return parts.length === 4
    && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    && parts[0] === 100
    && parts[1] >= 64
    && parts[1] <= 127;
}

function detectTailscaleFromInterfaces(interfaces = os.networkInterfaces()) {
  for (const entries of Object.values(interfaces || {})) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && isTailscaleIpv4(entry.address)) {
        return entry.address;
      }
    }
  }
  return null;
}

function detectTailscaleFromCli() {
  const result = spawnSync('tailscale', ['ip', '-4'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (result.status !== 0) {
    return null;
  }
  return String(result.stdout || '')
    .split(/\s+/)
    .find(isTailscaleIpv4) || null;
}

function detectTailscaleIp() {
  const envIp = process.env.SUNDAY_TAILSCALE_IP || process.env.REACT_NATIVE_PACKAGER_HOSTNAME;
  if (isTailscaleIpv4(envIp)) {
    return envIp;
  }
  return detectTailscaleFromCli() || detectTailscaleFromInterfaces();
}

function runExpoRemote() {
  const tailscaleIp = detectTailscaleIp();
  if (!tailscaleIp) {
    console.error('\n[SUNDAY Remote] No Tailscale 100.x.x.x IP found on this Mac.');
    console.error('[SUNDAY Remote] Connect Tailscale on the Mac, then run this again.');
    console.error('[SUNDAY Remote] You can override manually: SUNDAY_TAILSCALE_IP=100.x.x.x npm run start:remote\n');
    process.exit(1);
  }

  const env = {
    ...process.env,
    REACT_NATIVE_PACKAGER_HOSTNAME: tailscaleIp,
    SUNDAY_REMOTE_MODE: 'tailscale',
    EXPO_NO_TELEMETRY: '1'
  };

  console.log('\n[SUNDAY Remote] Tailscale Expo mode is ON.');
  console.log(`[SUNDAY Remote] Expo QR should show: exp://${tailscaleIp}:8081`);
  console.log(`[SUNDAY Remote] Mobile Desktop URL: http://${tailscaleIp}:3001`);
  console.log('[SUNDAY Remote] Keep Tailscale connected on both Mac and iPhone.\n');

  const child = spawn('npx', ['expo', 'start', '--lan', '--clear'], {
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32'
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code || 0);
  });
}

if (require.main === module) {
  runExpoRemote();
}

module.exports = {
  isTailscaleIpv4,
  detectTailscaleFromInterfaces,
  detectTailscaleIp
};
