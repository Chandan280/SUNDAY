/**
 * Unit tests for logger utility
 */

import { logger, LOG_LEVELS } from '../logger';

// Mock console methods
const originalConsole = { ...console };
const mockConsole = {
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

describe('Logger', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(console, mockConsole);
  });

  afterEach(() => {
    Object.assign(console, originalConsole);
  });

  describe('log levels', () => {
    it('should log error messages', () => {
      logger.error('Test error');
      expect(console.error).toHaveBeenCalled();
    });

    it('should log warning messages', () => {
      logger.warn('Test warning');
      expect(console.warn).toHaveBeenCalled();
    });

    it('should log info messages', () => {
      logger.info('Test info');
      expect(console.log).toHaveBeenCalled();
    });

    it('should log debug messages in development', () => {
      logger.debug('Test debug');
      expect(console.log).toHaveBeenCalled();
    });
  });

  describe('message formatting', () => {
    it('should include timestamp in logs', () => {
      logger.info('Test message');
      const logCall = mockConsole.log.mock.calls[0][0];
      expect(logCall).toMatch(/\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\]/);
    });

    it('should include log level in logs', () => {
      logger.info('Test message');
      const logCall = mockConsole.log.mock.calls[0][0];
      expect(logCall).toContain('[INFO]');
    });

    it('should include context in logs when provided', () => {
      logger.info('Test message', { key: 'value' });
      const logCall = mockConsole.log.mock.calls[0][0];
      expect(logCall).toContain('Context:');
      expect(logCall).toContain('key');
      expect(logCall).toContain('value');
    });
  });

  describe('error logging', () => {
    it('should log error with error object', () => {
      const error = new Error('Test error');
      logger.error('Something went wrong', error);
      expect(console.error).toHaveBeenCalled();
    });

    it('should log error with context', () => {
      const error = new Error('Test error');
      logger.error('Something went wrong', error, { userId: '123' });
      const logCall = mockConsole.error.mock.calls[0];
      expect(logCall[0]).toContain('userId');
      expect(logCall[0]).toContain('123');
    });
  });

  describe('LOG_LEVELS constant', () => {
    it('should export all log levels', () => {
      expect(LOG_LEVELS.ERROR).toBe('ERROR');
      expect(LOG_LEVELS.WARN).toBe('WARN');
      expect(LOG_LEVELS.INFO).toBe('INFO');
      expect(LOG_LEVELS.DEBUG).toBe('DEBUG');
    });
  });
});