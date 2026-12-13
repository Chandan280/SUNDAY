/**
 * Logger utility for mobile app with different log levels
 * In production, logs can be disabled or sent to a remote service
 */

export const LOG_LEVELS = {
  ERROR: 'ERROR',
  WARN: 'WARN',
  INFO: 'INFO',
  DEBUG: 'DEBUG'
};

class Logger {
  constructor() {
    this.isDevelopment = __DEV__;
    this.minLevel = this.isDevelopment ? LOG_LEVELS.DEBUG : LOG_LEVELS.WARN;
  }

  shouldLog(level) {
    const levels = [LOG_LEVELS.DEBUG, LOG_LEVELS.INFO, LOG_LEVELS.WARN, LOG_LEVELS.ERROR];
    return levels.indexOf(level) >= levels.indexOf(this.minLevel);
  }

  formatMessage(level, message, context = {}) {
    const timestamp = new Date().toISOString();
    const contextStr = Object.keys(context).length > 0 ? ` | Context: ${JSON.stringify(context)}` : '';
    return `[${timestamp}] [${level}] ${message}${contextStr}`;
  }

  error(message, error = null, context = {}) {
    if (!this.shouldLog(LOG_LEVELS.ERROR)) return;

    const errorMessage = this.formatMessage(LOG_LEVELS.ERROR, message, context);
    console.error(errorMessage, error || '');

    // In production, you might want to send errors to a service like Sentry
    if (!this.isDevelopment && error) {
      this.sendToErrorReporting(message, error, context);
    }
  }

  warn(message, context = {}) {
    if (!this.shouldLog(LOG_LEVELS.WARN)) return;
    console.warn(this.formatMessage(LOG_LEVELS.WARN, message, context));
  }

  info(message, context = {}) {
    if (!this.shouldLog(LOG_LEVELS.INFO)) return;
    console.log(this.formatMessage(LOG_LEVELS.INFO, message, context));
  }

  debug(message, context = {}) {
    if (!this.shouldLog(LOG_LEVELS.DEBUG)) return;
    console.log(this.formatMessage(LOG_LEVELS.DEBUG, message, context));
  }

  sendToErrorReporting(message, error, context) {
    // Placeholder for error reporting service integration
    // This could be Sentry, Crashlytics, or a custom endpoint
    try {
      // Example: Sentry.captureException(error, { tags: context });
    } catch (e) {
      // Don't let error reporting break the app
    }
  }
}

export const logger = new Logger();
