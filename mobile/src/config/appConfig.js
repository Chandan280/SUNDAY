/**
 * Application configuration
 * Centralized configuration for the SUNDAY mobile companion
 */

const config = {
  // API Configuration
  api: {
    defaultTimeout: 30000, // 30 seconds
    maxRetries: 3,
    retryDelay: 1000, // 1 second
  },

  // WebSocket Configuration
  websocket: {
    maxReconnectAttempts: 10,
    baseReconnectDelay: 2000, // 2 seconds
    maxReconnectDelay: 30000, // 30 seconds
    connectionTimeout: 10000, // 10 seconds
    heartbeatInterval: 30000, // 30 seconds
  },

  // Cache Configuration
  cache: {
    maxChats: 30,
    maxMessagesPerChat: 100,
    maxEvents: 160,
    maxTasks: 20,
    maxApprovals: 20,
    maxOutputs: 20,
    maxSuggestions: 12,
  },

  // UI Configuration
  ui: {
    maxMessageLength: 2400,
    maxChatTitleLength: 200,
    maxDeviceNameLength: 100,
    maxUserNameLength: 100,
    minPairingCodeLength: 4,
    maxPairingCodeLength: 10,
    suggestionCount: 5,
    eventHistoryCount: 60,
    taskHistoryCount: 10,
  },

  // Feature Flags
  features: {
    enableDebugLogging: __DEV__,
    enableErrorReporting: !__DEV__,
    enableAnalytics: false,
    enableCrashReporting: !__DEV__,
  },

  // Default Values
  defaults: {
    chatTitle: 'SUNDAY Command',
    deviceName: `${typeof Platform !== 'undefined' ? Platform.OS : 'mobile'} phone`,
  },
};

export default config;