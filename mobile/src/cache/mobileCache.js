import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import config from '../config/appConfig';
import { logger } from '../utils/logger';

const CACHE_KEY = 'sunday.mobile.console.cache.v1';
const CACHE_VERSION = 'v1';
const MAX_CACHE_AGE = 24 * 60 * 60 * 1000; // 24 hours

function sanitizeChat(chat) {
  if (!chat || typeof chat !== 'object' || !chat.chatId) return null;
  return {
    ...chat,
    title: chat.title || 'SUNDAY Command',
    status: chat.status || 'active'
  };
}

function sanitizeChats(chats) {
  const map = new Map();
  (Array.isArray(chats) ? chats : [])
    .map(sanitizeChat)
    .filter(Boolean)
    .forEach((chat) => map.set(chat.chatId, { ...(map.get(chat.chatId) || {}), ...chat }));
  return Array.from(map.values()).filter((chat) => chat.status !== 'deleted');
}

function sanitizeMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => message && typeof message === 'object' && message.messageId && message.chatId);
}

function sanitizeMessagesByChat(messagesByChat = {}) {
  return Object.fromEntries(
    Object.entries(messagesByChat || {})
      .filter(([chatId]) => Boolean(chatId))
      .map(([chatId, messages]) => [chatId, sanitizeMessages(messages)])
  );
}

/**
 * Read console cache from storage
 * @returns {Promise<Object|null>} Cached state or null if invalid/expired
 */
export async function readConsoleCache() {
  try {
    const value = Platform.OS === 'web'
      ? localStorage.getItem(CACHE_KEY)
      : await SecureStore.getItemAsync(CACHE_KEY);

    if (!value) return null;

    const cache = JSON.parse(value);

    // Check cache version
    if (cache.version !== CACHE_VERSION) {
      logger.debug('Cache version mismatch, ignoring cache');
      return null;
    }

    // Check cache age
    const cacheAge = Date.now() - new Date(cache.savedAt).getTime();
    if (cacheAge > MAX_CACHE_AGE) {
      logger.debug('Cache expired, ignoring cache', { age: cacheAge });
      return null;
    }

    logger.debug('Cache loaded successfully', { 
      chatsCount: cache.chats?.length || 0,
      eventsCount: cache.events?.length || 0,
      age: cacheAge 
    });

    const chats = sanitizeChats(cache.chats);
    return {
      ...cache,
      chats,
      activeChatId: cache.activeChatId && chats.some((chat) => chat.chatId === cache.activeChatId)
        ? cache.activeChatId
        : chats[0]?.chatId || null,
      messagesByChat: sanitizeMessagesByChat(cache.messagesByChat)
    };
  } catch (error) {
    logger.warn('Failed to read cache', error);
    return null;
  }
}

/**
 * Write console cache to storage
 * @param {Object} payload - State to cache
 * @returns {Promise<void>}
 */
export async function writeConsoleCache(payload) {
  try {
    const compact = {
      version: CACHE_VERSION,
      savedAt: new Date().toISOString(),
      activeChatId: payload.activeChatId || null,
      chats: sanitizeChats(payload.chats).slice(0, config.cache.maxChats),
      messagesByChat: sanitizeMessagesByChat(payload.messagesByChat || {}),
      events: (payload.events || []).slice(-config.cache.maxEvents),
      activeTasks: (payload.activeTasks || []).slice(0, config.cache.maxTasks),
      recentTasks: (payload.recentTasks || []).slice(0, config.cache.maxTasks),
      approvals: (payload.approvals || []).slice(0, config.cache.maxApprovals),
      outputs: (payload.outputs || []).slice(0, config.cache.maxOutputs),
      suggestions: (payload.suggestions || []).slice(0, config.cache.maxSuggestions),
      latestSequence: payload.latestSequence || 0
    };

    const value = JSON.stringify(compact);

    if (Platform.OS === 'web') {
      localStorage.setItem(CACHE_KEY, value);
    } else {
      await SecureStore.setItemAsync(CACHE_KEY, value);
    }

    logger.debug('Cache written successfully');
  } catch (error) {
    logger.warn('Failed to write cache', error);
    // Cache failures should never affect the command surface.
  }
}

/**
 * Clear console cache from storage
 * @returns {Promise<void>}
 */
export async function clearConsoleCache() {
  try {
    if (Platform.OS === 'web') {
      localStorage.removeItem(CACHE_KEY);
    } else {
      await SecureStore.deleteItemAsync(CACHE_KEY);
    }
    logger.debug('Cache cleared successfully');
  } catch (error) {
    logger.warn('Failed to clear cache', error);
  }
}
