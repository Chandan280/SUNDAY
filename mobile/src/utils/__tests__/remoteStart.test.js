/**
 * Unit tests for Tailscale Expo remote launcher helpers
 */

const remoteStart = require('../../../scripts/start-remote');

describe('remote Expo launcher', () => {
  describe('isTailscaleIpv4', () => {
    it('should detect valid Tailscale CGNAT addresses', () => {
      expect(remoteStart.isTailscaleIpv4('100.64.0.1')).toBe(true);
      expect(remoteStart.isTailscaleIpv4('100.90.17.70')).toBe(true);
      expect(remoteStart.isTailscaleIpv4('100.127.255.254')).toBe(true);
    });

    it('should reject LAN and non-Tailscale addresses', () => {
      expect(remoteStart.isTailscaleIpv4('192.168.0.109')).toBe(false);
      expect(remoteStart.isTailscaleIpv4('10.0.0.5')).toBe(false);
      expect(remoteStart.isTailscaleIpv4('100.128.0.1')).toBe(false);
      expect(remoteStart.isTailscaleIpv4('not-an-ip')).toBe(false);
    });
  });

  describe('detectTailscaleFromInterfaces', () => {
    it('should pick the Tailscale interface over Wi-Fi LAN addresses', () => {
      const ip = remoteStart.detectTailscaleFromInterfaces({
        en0: [{ family: 'IPv4', internal: false, address: '192.168.0.109' }],
        utun5: [{ family: 'IPv4', internal: false, address: '100.90.17.70' }]
      });
      expect(ip).toBe('100.90.17.70');
    });
  });
});
