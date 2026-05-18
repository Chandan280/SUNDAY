/**
 * Unit tests for validation utilities
 */

import { validators, ValidationError, sanitizeForDisplay } from '../validation';

describe('validators', () => {
  describe('serverUrl', () => {
    it('should validate valid HTTP URLs', () => {
      expect(validators.serverUrl('http://localhost:3001')).toBe('http://localhost:3001');
      expect(validators.serverUrl('http://192.168.1.100:3001')).toBe('http://192.168.1.100:3001');
      expect(validators.serverUrl('http://100.64.0.10:3001')).toBe('http://100.64.0.10:3001');
    });

    it('should validate valid HTTPS URLs', () => {
      expect(validators.serverUrl('https://example.com')).toBe('https://example.com');
      expect(validators.serverUrl('https://example.com:3001')).toBe('https://example.com:3001');
    });

    it('should remove trailing slashes', () => {
      expect(validators.serverUrl('http://localhost:3001/')).toBe('http://localhost:3001');
      expect(validators.serverUrl('http://localhost:3001///')).toBe('http://localhost:3001');
    });

    it('should throw ValidationError for missing URL', () => {
      expect(() => validators.serverUrl('')).toThrow(ValidationError);
      expect(() => validators.serverUrl(null)).toThrow(ValidationError);
      expect(() => validators.serverUrl(undefined)).toThrow(ValidationError);
    });

    it('should throw ValidationError for invalid protocol', () => {
      expect(() => validators.serverUrl('ftp://example.com')).toThrow(ValidationError);
      expect(() => validators.serverUrl('ws://example.com')).toThrow(ValidationError);
    });

    it('should throw ValidationError for invalid URL format', () => {
      expect(() => validators.serverUrl('not-a-url')).toThrow(ValidationError);
      expect(() => validators.serverUrl('http://')).toThrow(ValidationError);
    });

    it('should throw ValidationError for URLs that are too long', () => {
      const longUrl = 'http://localhost:3001/' + 'a'.repeat(2048);
      expect(() => validators.serverUrl(longUrl)).toThrow(ValidationError);
    });
  });

  describe('pairingCode', () => {
    it('should validate valid pairing codes', () => {
      expect(validators.pairingCode('1234')).toBe('1234');
      expect(validators.pairingCode('123456')).toBe('123456');
      expect(validators.pairingCode(' 1234 ')).toBe('1234');
      expect(validators.pairingCode('abc1234')).toBe('1234'); // Should extract digits
    });

    it('should throw ValidationError for missing code', () => {
      expect(() => validators.pairingCode('')).toThrow(ValidationError);
      expect(() => validators.pairingCode(null)).toThrow(ValidationError);
    });

    it('should throw ValidationError for codes that are too short', () => {
      expect(() => validators.pairingCode('123')).toThrow(ValidationError);
    });

    it('should throw ValidationError for codes that are too long', () => {
      expect(() => validators.pairingCode('12345678901')).toThrow(ValidationError);
    });
  });

  describe('deviceName', () => {
    it('should validate valid device names', () => {
      expect(validators.deviceName('My iPhone')).toBe('My iPhone');
      expect(validators.deviceName('  My iPhone  ')).toBe('My iPhone');
    });

    it('should sanitize dangerous characters', () => {
      expect(validators.deviceName('My<iPhone>')).toBe('MyiPhone');
      expect(validators.deviceName('My"iPhone"')).toBe('MyiPhone');
      expect(validators.deviceName("My'iPhone'")).toBe('MyiPhone');
      expect(validators.deviceName('My&iPhone')).toBe('MyiPhone');
    });

    it('should throw ValidationError for missing name', () => {
      expect(() => validators.deviceName('')).toThrow(ValidationError);
      expect(() => validators.deviceName(null)).toThrow(ValidationError);
    });

    it('should throw ValidationError for names that are too long', () => {
      const longName = 'a'.repeat(101);
      expect(() => validators.deviceName(longName)).toThrow(ValidationError);
    });
  });

  describe('userName', () => {
    it('should validate valid user names', () => {
      expect(validators.userName('John Doe')).toBe('John Doe');
      expect(validators.userName('  John Doe  ')).toBe('John Doe');
    });

    it('should return null for empty or missing names', () => {
      expect(validators.userName('')).toBeNull();
      expect(validators.userName(null)).toBeNull();
      expect(validators.userName(undefined)).toBeNull();
    });

    it('should sanitize dangerous characters', () => {
      expect(validators.userName('John<Doe>')).toBe('JohnDoe');
    });

    it('should throw ValidationError for names that are too long', () => {
      const longName = 'a'.repeat(101);
      expect(() => validators.userName(longName)).toThrow(ValidationError);
    });
  });

  describe('chatMessage', () => {
    it('should validate valid messages', () => {
      expect(validators.chatMessage('Hello SUNDAY')).toBe('Hello SUNDAY');
      expect(validators.chatMessage('  Hello  ')).toBe('Hello');
    });

    it('should throw ValidationError for missing messages', () => {
      expect(() => validators.chatMessage('')).toThrow(ValidationError);
      expect(() => validators.chatMessage(null)).toThrow(ValidationError);
    });

    it('should throw ValidationError for messages that are too long', () => {
      const longMessage = 'a'.repeat(10001);
      expect(() => validators.chatMessage(longMessage)).toThrow(ValidationError);
    });
  });

  describe('chatTitle', () => {
    it('should validate valid titles', () => {
      expect(validators.chatTitle('My Chat')).toBe('My Chat');
    });

    it('should throw ValidationError for missing titles', () => {
      expect(() => validators.chatTitle('')).toThrow(ValidationError);
    });

    it('should throw ValidationError for titles that are too long', () => {
      const longTitle = 'a'.repeat(201);
      expect(() => validators.chatTitle(longTitle)).toThrow(ValidationError);
    });
  });

  describe('id', () => {
    it('should validate valid IDs', () => {
      expect(validators.id('abc123')).toBe('abc123');
      expect(validators.id('  abc123  ')).toBe('abc123');
    });

    it('should throw ValidationError for missing IDs', () => {
      expect(() => validators.id('')).toThrow(ValidationError);
      expect(() => validators.id(null)).toThrow(ValidationError);
    });

    it('should throw ValidationError for IDs that are too long', () => {
      const longId = 'a'.repeat(101);
      expect(() => validators.id(longId)).toThrow(ValidationError);
    });
  });
});

describe('sanitizeForDisplay', () => {
  it('should sanitize HTML characters', () => {
      expect(sanitizeForDisplay('<script>alert("xss")</script>')).toBe('&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;');
      expect(sanitizeForDisplay('<div>Content</div>')).toBe('&lt;div&gt;Content&lt;&#x2F;div&gt;');
  });

  it('should handle special characters', () => {
    expect(sanitizeForDisplay('"quotes"')).toBe('&quot;quotes&quot;');
    expect(sanitizeForDisplay("'apostrophes'")).toBe('&#x27;apostrophes&#x27;');
    expect(sanitizeForDisplay('/slashes/')).toBe('&#x2F;slashes&#x2F;');
  });

  it('should leave non-HTML text unchanged', () => {
    expect(sanitizeForDisplay('Normal text')).toBe('Normal text');
    expect(sanitizeForDisplay('Text with numbers 123')).toBe('Text with numbers 123');
  });

  it('should handle non-string input', () => {
    expect(sanitizeForDisplay(123)).toBe(123);
    expect(sanitizeForDisplay(null)).toBe(null);
    expect(sanitizeForDisplay(undefined)).toBe(undefined);
  });
});
