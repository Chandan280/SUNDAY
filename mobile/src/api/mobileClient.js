import { logger } from '../utils/logger';
import { validators, ValidationError } from '../utils/validation';
import config from '../config/appConfig';

const JSON_HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/json'
};

const DEFAULT_TIMEOUT = config.api.defaultTimeout;

/**
 * @typedef {Object} Session
 * @property {string} deviceId - Device identifier
 * @property {string} token - Authentication token
 * @property {string} [name] - Device name
 * @property {string} [userName] - User name
 * @property {string} [platform] - Platform (ios/android/web)
 * @property {string} [pairedAt] - Pairing timestamp
 */

/**
 * @typedef {Object} Chat
 * @property {string} chatId - Chat identifier
 * @property {string} title - Chat title
 * @property {boolean} [pinned] - Whether chat is pinned
 * @property {string} [lastMessageAt] - Last message timestamp
 * @property {string} [createdAt] - Creation timestamp
 * @property {string} [status] - Chat status
 */

/**
 * @typedef {Object} Message
 * @property {string} messageId - Message identifier
 * @property {string} role - Message role (user/assistant)
 * @property {string} content - Message content
 * @property {string} [status] - Message status
 * @property {Object} [metadata] - Additional metadata
 */

/**
 * @typedef {Object} Task
 * @property {string} taskId - Task identifier
 * @property {string} taskDescription - Task description
 * @property {string} status - Task status
 */

/**
 * @typedef {Object} Approval
 * @property {string} approvalId - Approval identifier
 * @property {string} action - Action description
 * @property {string} [target] - Target of approval
 * @property {string} [riskLevel] - Risk level
 */

/**
 * @typedef {Object} Output
 * @property {string} outputId - Output identifier
 * @property {string} [title] - Output title
 * @property {string} [content] - Output content
 */

/**
 * @typedef {Object} Suggestion
 * @property {string} label - Suggestion label
 * @property {string} command - Command to execute
 */

/**
 * @typedef {Object} LiveEvent
 * @property {number} sequence - Event sequence number
 * @property {string} type - Event type
 * @property {string} [content] - Event content
 * @property {string} [agent] - Agent name
 * @property {string} [workflow] - Workflow name
 * @property {string} [phase] - Phase name
 * @property {string} [status] - Status
 * @property {Object} [payload] - Event payload
 */

/**
 * @typedef {Object} LiveSnapshot
 * @property {number} latestSequence - Latest sequence number
 * @property {LiveEvent[]} [events] - Array of events
 * @property {Task[]} [activeTasks] - Active tasks
 * @property {Task[]} [recentTasks] - Recent tasks
 * @property {Approval[]} [pendingApprovals] - Pending approvals
 * @property {Output[]} [recentOutputs] - Recent outputs
 */

/**
 * Normalize server URL by removing trailing slashes and validating format
 * @param {string} serverUrl - The server URL to normalize
 * @returns {string} Normalized URL
 */
export function normalizeServerUrl(serverUrl) {
  try {
    return validators.serverUrl(serverUrl);
  } catch (e) {
    logger.warn('Invalid server URL provided, using fallback', { serverUrl, error: e.message });
    return String(serverUrl || '').replace(/\/+$/, '');
  }
}

/**
 * Convert HTTP URL to WebSocket URL
 * @param {string} serverUrl - The HTTP server URL
 * @returns {string} WebSocket URL
 */
export function liveSocketUrl(serverUrl) {
  const normalized = normalizeServerUrl(serverUrl);
  if (normalized.startsWith('https://')) {
    return normalized.replace(/^https:\/\//, 'wss://') + '/api/mobile/live';
  }
  return normalized.replace(/^http:\/\//, 'ws://') + '/api/mobile/live';
}

/**
 * Generate authentication headers for API requests
 * @param {Session} session - Session object containing deviceId and token
 * @returns {Object} Headers object with Authorization
 */
function authHeaders(session) {
  if (!session?.deviceId || !session?.token) {
    return {};
  }
  return {
    Authorization: `Bearer ${session.deviceId}:${session.token}`
  };
}

/**
 * Make an HTTP request with timeout
 * @param {string} url - The URL to request
 * @param {Object} options - Fetch options
 * @param {number} timeout - Timeout in milliseconds
 * @returns {Promise<Response>} Fetch response
 */
async function requestWithTimeout(url, options, timeout = DEFAULT_TIMEOUT) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new Error('Request timeout - server did not respond in time');
    }
    throw error;
  }
}

function buildNetworkError(error, serverUrl) {
  const rawMessage = error?.message || String(error || 'Network request failed');
  if (/network request failed|failed to fetch|load failed/i.test(rawMessage)) {
    return new Error(
      `Cannot reach SUNDAY backend at ${serverUrl}. For same Wi-Fi use your Mac Wi-Fi IP, for example http://192.168.0.100:3001. For anywhere access, connect Tailscale on Mac and iPhone and use your Mac Tailscale URL, for example http://100.x.x.x:3001.`
    );
  }
  return error;
}

/**
 * Make an authenticated API request
 * @param {string} serverUrl - The base server URL
 * @param {Session|null} session - Session object for authentication
 * @param {string} path - API endpoint path
 * @param {Object} options - Request options (method, body, headers, timeout)
 * @returns {Promise<Object>} Response data
 */
async function request(serverUrl, session, path, options = {}) {
  const normalizedUrl = normalizeServerUrl(serverUrl);
  const fullUrl = `${normalizedUrl}${path}`;

  logger.debug('API Request', { method: options.method || 'GET', path, hasSession: !!session });

  try {
    const response = await requestWithTimeout(fullUrl, {
      method: options.method || 'GET',
      headers: {
        ...JSON_HEADERS,
        ...authHeaders(session),
        ...(options.headers || {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    }, options.timeout || DEFAULT_TIMEOUT);

    const data = await response.json().catch(() => ({
      success: false,
      error: `HTTP ${response.status} - Invalid JSON response`
    }));

    if (!response.ok) {
      const errorMessage = data.error || `Request failed with HTTP ${response.status}`;
      logger.error('API Request failed', new Error(errorMessage), { 
        path, 
        status: response.status,
        responseData: data 
      });
      throw new Error(errorMessage);
    }

    logger.debug('API Request success', { path });
    return data;
  } catch (error) {
    const friendlyError = buildNetworkError(error, normalizedUrl);
    if (error instanceof Error) {
      logger.warn('API Request error', { path, serverUrl: normalizedUrl, error: friendlyError.message });
    }
    throw friendlyError;
  }
}

/**
 * Parse a Sunday pairing URL (sunday://)
 * @param {string} value - The URL to parse
 * @returns {{serverUrl: string, code: string}|null} Parsed server URL and code, or null if invalid
 */
export function parsePairingUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'sunday:') {
      return null;
    }
    return {
      serverUrl: parsed.searchParams.get('server'),
      code: parsed.searchParams.get('code')
    };
  } catch {
    return null;
  }
}

/**
 * Mobile API client for communicating with SUNDAY backend
 * @type {Object}
 */
export const mobileApi = {
  status: (serverUrl) => request(serverUrl, null, '/api/mobile/status'),
  pair: (serverUrl, payload) => {
    try {
      const validated = {
        code: validators.pairingCode(payload.code),
        name: validators.deviceName(payload.name),
        userName: validators.userName(payload.userName),
        platform: payload.platform
      };
      return request(serverUrl, null, '/api/mobile/pair', {
        method: 'POST',
        body: validated
      });
    } catch (error) {
      if (error instanceof ValidationError) {
        logger.warn('Pairing validation failed', { error: error.message });
        throw error;
      }
      throw error;
    }
  },
  chats: (serverUrl, session, options = {}) => {
    const params = new URLSearchParams();
    if (options.includeArchived) params.set('includeArchived', 'true');
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return request(serverUrl, session, `/api/mobile/chats${query ? `?${query}` : ''}`);
  },
  createChat: (serverUrl, session, payload = {}) => request(serverUrl, session, '/api/mobile/chats', {
    method: 'POST',
    body: payload
  }),
  updateChat: (serverUrl, session, chatId, payload = {}) => request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}`, {
    method: 'PATCH',
    body: payload
  }),
  deleteChat: (serverUrl, session, chatId) => request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}`, {
    method: 'DELETE'
  }),
  archiveChat: (serverUrl, session, chatId) => request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}/archive`, {
    method: 'POST'
  }),
  pinChat: (serverUrl, session, chatId, pinned = true) => request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}/pin`, {
    method: 'POST',
    body: { pinned }
  }),
  messages: (serverUrl, session, chatId) => request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}/messages`),
  sendMessage: (serverUrl, session, chatId, input) => {
    try {
      const validatedInput = validators.chatMessage(input);
      return request(serverUrl, session, `/api/mobile/chats/${encodeURIComponent(chatId)}/messages`, {
        method: 'POST',
        body: { input: validatedInput }
      });
    } catch (error) {
      if (error instanceof ValidationError) {
        logger.warn('Message validation failed', { error: error.message });
        throw error;
      }
      throw error;
    }
  },
  uploadAttachment: (serverUrl, session, payload = {}) => request(serverUrl, session, '/api/mobile/upload', {
    method: 'POST',
    timeout: Math.max(DEFAULT_TIMEOUT, 90000),
    body: {
      chatId: payload.chatId,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      base64: payload.base64,
      text: payload.text,
      autoSummarize: payload.autoSummarize !== false
    }
  }),
  liveSnapshot: (serverUrl, session, after = 0) => request(serverUrl, session, `/api/mobile/live/snapshot?after=${Number(after) || 0}`),
  suggestions: (serverUrl, session, chatId = null) => request(serverUrl, session, `/api/mobile/suggestions${chatId ? `?chatId=${encodeURIComponent(chatId)}` : ''}`),
  tasks: (serverUrl, session) => request(serverUrl, session, '/api/mobile/tasks'),
  cancelTask: (serverUrl, session, taskId) => request(serverUrl, session, `/api/mobile/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' }),
  retryTask: (serverUrl, session, taskId) => request(serverUrl, session, `/api/mobile/tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST' }),
  resumeTask: (serverUrl, session, taskId) => request(serverUrl, session, `/api/mobile/tasks/${encodeURIComponent(taskId)}/resume`, { method: 'POST' }),
  approvals: (serverUrl, session) => request(serverUrl, session, '/api/mobile/approvals'),
  approve: (serverUrl, session, approvalId) => request(serverUrl, session, `/api/mobile/approvals/${encodeURIComponent(approvalId)}/approve`, { method: 'POST' }),
  deny: (serverUrl, session, approvalId) => request(serverUrl, session, `/api/mobile/approvals/${encodeURIComponent(approvalId)}/deny`, { method: 'POST' }),
  outputs: (serverUrl, session) => request(serverUrl, session, '/api/mobile/outputs'),
  output: (serverUrl, session, outputId) => request(serverUrl, session, `/api/mobile/outputs/${encodeURIComponent(outputId)}`),
  openOutput: (serverUrl, session, outputId) => request(serverUrl, session, `/api/mobile/outputs/${encodeURIComponent(outputId)}/open`, { method: 'POST' }),
  artifact: (serverUrl, session, artifactId) => request(serverUrl, session, `/api/mobile/artifacts/${encodeURIComponent(artifactId)}`),
  devices: (serverUrl, session) => request(serverUrl, session, '/api/mobile/devices'),
  emergencyStop: (serverUrl, session) => request(serverUrl, session, '/api/mobile/emergency-stop', { method: 'POST' }),
  revoke: (serverUrl, session, deviceId) => request(serverUrl, session, `/api/mobile/devices/${encodeURIComponent(deviceId)}/revoke`, { method: 'POST' })
};
