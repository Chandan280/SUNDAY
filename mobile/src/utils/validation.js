/**
 * Input validation and sanitization utilities
 */

import { logger } from './logger';

export class ValidationError extends Error {
  constructor(message, field = null) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export const validators = {
  /**
   * Validate and sanitize server URL
   */
  serverUrl: (value) => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError('Server URL is required', 'serverUrl');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError('Server URL cannot be empty', 'serverUrl');
    }

    if (trimmed.length > 2048) {
      throw new ValidationError('Server URL is too long', 'serverUrl');
    }

    // Basic URL format validation
    try {
      const url = new URL(trimmed);
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new ValidationError('Server URL must use HTTP or HTTPS protocol', 'serverUrl');
      }
      return trimmed.replace(/\/+$/, '');
    } catch (e) {
      if (e instanceof ValidationError) throw e;
      throw new ValidationError('Invalid server URL format', 'serverUrl');
    }
  },

  /**
   * Validate pairing code
   */
  pairingCode: (value) => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError('Pairing code is required', 'code');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError('Pairing code cannot be empty', 'code');
    }

    // Remove any non-digit characters
    const digitsOnly = trimmed.replace(/\D/g, '');

    if (digitsOnly.length < 4) {
      throw new ValidationError('Pairing code must be at least 4 digits', 'code');
    }

    if (digitsOnly.length > 10) {
      throw new ValidationError('Pairing code is too long', 'code');
    }

    return digitsOnly;
  },

  /**
   * Validate device name
   */
  deviceName: (value) => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError('Device name is required', 'deviceName');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError('Device name cannot be empty', 'deviceName');
    }

    if (trimmed.length > 100) {
      throw new ValidationError('Device name is too long (max 100 characters)', 'deviceName');
    }

    // Remove any potentially dangerous characters
    const sanitized = trimmed.replace(/[<>\"'&]/g, '');
    return sanitized;
  },

  /**
   * Validate user name
   */
  userName: (value) => {
    if (!value) {
      return null; // User name is optional
    }

    if (typeof value !== 'string') {
      throw new ValidationError('User name must be a string', 'userName');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null; // Empty is acceptable
    }

    if (trimmed.length > 100) {
      throw new ValidationError('User name is too long (max 100 characters)', 'userName');
    }

    // Remove any potentially dangerous characters
    const sanitized = trimmed.replace(/[<>\"'&]/g, '');
    return sanitized;
  },

  /**
   * Validate chat message
   */
  chatMessage: (value) => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError('Message is required', 'message');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError('Message cannot be empty', 'message');
    }

    if (trimmed.length > 10000) {
      throw new ValidationError('Message is too long (max 10000 characters)', 'message');
    }

    return trimmed;
  },

  /**
   * Validate chat title
   */
  chatTitle: (value) => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError('Title is required', 'title');
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError('Title cannot be empty', 'title');
    }

    if (trimmed.length > 200) {
      throw new ValidationError('Title is too long (max 200 characters)', 'title');
    }

    return trimmed;
  },

  /**
   * Validate ID fields (chatId, taskId, etc.)
   */
  id: (value, fieldName = 'id') => {
    if (!value || typeof value !== 'string') {
      throw new ValidationError(`${fieldName} is required`, fieldName);
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new ValidationError(`${fieldName} cannot be empty`, fieldName);
    }

    if (trimmed.length > 100) {
      throw new ValidationError(`${fieldName} is too long`, fieldName);
    }

    return trimmed;
  }
};

/**
 * Validate pairing payload
 */
export function validatePairingPayload(payload) {
  const errors = [];

  try {
    payload.code = validators.pairingCode(payload.code);
  } catch (e) {
    errors.push(e.message);
  }

  try {
    payload.name = validators.deviceName(payload.name);
  } catch (e) {
    errors.push(e.message);
  }

  try {
    payload.userName = validators.userName(payload.userName);
  } catch (e) {
    errors.push(e.message);
  }

  if (errors.length > 0) {
    throw new ValidationError('Validation failed: ' + errors.join(', '));
  }

  return payload;
}

/**
 * Validate message payload
 */
export function validateMessagePayload(payload) {
  try {
    payload.input = validators.chatMessage(payload.input);
  } catch (e) {
    throw new ValidationError('Invalid message: ' + e.message, 'input');
  }

  return payload;
}

/**
 * Sanitize user input for display
 */
export function sanitizeForDisplay(input) {
  if (typeof input !== 'string') return input;
  return input
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}
