import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { liveSocketUrl, mobileApi } from '../api/mobileClient';
import { readConsoleCache, writeConsoleCache, clearConsoleCache } from '../cache/mobileCache';
import { logger } from '../utils/logger';
import config from '../config/appConfig';

const INITIAL_STATE = {
  hydrated: false,
  connection: 'offline',
  latestSequence: 0,
  chats: [],
  activeChatId: null,
  messagesByChat: {},
  events: [],
  activeTasks: [],
  recentTasks: [],
  approvals: [],
  outputs: [],
  suggestions: [],
  desktopAutomation: null
};

function uniqueById(items, key) {
  const map = new Map();
  items.filter(Boolean).forEach((item) => {
    const id = item?.[key];
    if (!id) return;
    map.set(id, { ...(map.get(id) || {}), ...item });
  });
  return Array.from(map.values());
}

function sanitizeChat(chat) {
  if (!chat || typeof chat !== 'object' || !chat.chatId) return null;
  return {
    ...chat,
    title: chat.title || 'SUNDAY Command',
    status: chat.status || 'active'
  };
}

function sanitizeChats(chats) {
  return uniqueById((Array.isArray(chats) ? chats : []).map(sanitizeChat).filter(Boolean), 'chatId')
    .filter((chat) => chat.status !== 'deleted');
}

function sanitizeMessage(message) {
  if (!message || typeof message !== 'object' || !message.messageId || !message.chatId) return null;
  return message;
}

function sanitizeMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map(sanitizeMessage).filter(Boolean);
}

function sanitizeMessagesByChat(messagesByChat = {}) {
  return Object.fromEntries(
    Object.entries(messagesByChat || {})
      .filter(([chatId]) => Boolean(chatId))
      .map(([chatId, messages]) => [chatId, sanitizeMessages(messages)])
  );
}

function normalizeStatePatch(patch = {}) {
  const chats = sanitizeChats(patch.chats || []);
  const activeChatId = patch.activeChatId && chats.some((chat) => chat.chatId === patch.activeChatId)
    ? patch.activeChatId
    : chats[0]?.chatId || null;

  return {
    ...patch,
    chats,
    activeChatId,
    messagesByChat: sanitizeMessagesByChat(patch.messagesByChat || {})
  };
}

function sortChats(chats) {
  return sanitizeChats(chats).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return String(b.lastMessageAt || b.updatedAt || '').localeCompare(String(a.lastMessageAt || a.updatedAt || ''));
  });
}

function mergeMessage(messages, message) {
  const normalizedMessage = sanitizeMessage(message);
  if (!normalizedMessage) return sanitizeMessages(messages);
  const cleaned = messages.filter((item) => {
    if (!String(item?.messageId || '').startsWith('local_')) return true;
    if (item.role !== normalizedMessage.role) return true;
    return item.content !== normalizedMessage.content;
  });
  return uniqueById([...cleaned, normalizedMessage], 'messageId').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

export function useMobileConsole(serverUrl, session) {
  const [state, setState] = useState(INITIAL_STATE);
  const socketRef = useRef(null);
  const reconnectTimer = useRef(null);
  const mountedRef = useRef(true);
  const latestSequenceRef = useRef(0);
  const activeChatIdRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const maxReconnectAttempts = config.websocket.maxReconnectAttempts;
  const baseReconnectDelay = config.websocket.baseReconnectDelay;

  const activeChat = useMemo(
    () => sanitizeChats(state.chats).find((chat) => chat.chatId === state.activeChatId) || sanitizeChats(state.chats)[0] || null,
    [state.activeChatId, state.chats]
  );
  const activeMessages = state.messagesByChat[activeChat?.chatId] || [];

  useEffect(() => {
    latestSequenceRef.current = state.latestSequence || 0;
    activeChatIdRef.current = state.activeChatId || null;
  }, [state.latestSequence, state.activeChatId]);

  const applySnapshot = useCallback((snapshot = {}) => {
    setState((current) => ({
      ...current,
      latestSequence: Math.max(current.latestSequence || 0, snapshot.latestSequence || 0),
      events: uniqueById([...(current.events || []), ...(snapshot.events || [])], 'sequence').slice(-160),
      activeTasks: snapshot.activeTasks || current.activeTasks,
      recentTasks: snapshot.recentTasks || current.recentTasks,
      approvals: snapshot.pendingApprovals || current.approvals,
      outputs: snapshot.recentOutputs || current.outputs,
      desktopAutomation: snapshot.desktopAutomation || current.desktopAutomation
    }));
  }, []);

  const applyLiveEvent = useCallback((event) => {
    if (!event) return;
    setState((current) => {
      let next = {
        ...current,
        latestSequence: Math.max(current.latestSequence || 0, event.sequence || 0),
        events: uniqueById([...(current.events || []), event], 'sequence').slice(-160)
      };
      const message = event.payload?.message;
      if (message?.chatId) {
        next = {
          ...next,
          messagesByChat: {
            ...next.messagesByChat,
            [message.chatId]: mergeMessage(next.messagesByChat[message.chatId] || [], message)
          }
        };
      }
      const chat = sanitizeChat(event.payload?.chat);
      if (chat?.chatId) {
        next = {
          ...next,
          chats: sortChats([...(next.chats || []), chat]),
          activeChatId: next.activeChatId || chat.chatId
        };
      }
      if (event.type === 'artifact.ready' && event.payload?.artifact) {
        next = {
          ...next,
          outputs: uniqueById([event.payload.artifact, ...(next.outputs || [])], 'artifactId').slice(0, 24)
        };
      }
      return next;
    });
  }, []);

  const loadMessages = useCallback(async (chatId) => {
    if (!serverUrl || !session || !chatId) return;
    const result = await mobileApi.messages(serverUrl, session, chatId);
    setState((current) => ({
      ...current,
      messagesByChat: {
        ...current.messagesByChat,
        [chatId]: result.messages || []
      }
    }));
  }, [serverUrl, session]);

  const refresh = useCallback(async () => {
    if (!serverUrl || !session) {
      logger.warn('Cannot refresh: missing server URL or session');
      return;
    }

    logger.debug('Refreshing data from server');
    setState((current) => ({ ...current, connection: current.connection === 'live' ? 'live' : 'syncing' }));

    try {
      const [chatResult, snapshot, suggestionResult] = await Promise.all([
        mobileApi.chats(serverUrl, session, { limit: 50 }),
        mobileApi.liveSnapshot(serverUrl, session, latestSequenceRef.current || 0),
        mobileApi.suggestions(serverUrl, session, activeChatIdRef.current)
      ]);

      let chats = sanitizeChats(chatResult.chats || []);
      if (chats.length === 0) {
        logger.debug('No chats found, creating default chat');
        const created = await mobileApi.createChat(serverUrl, session, { title: 'SUNDAY Command' });
        chats = sanitizeChats([created.chat]);
      }

      const activeChatId = activeChatIdRef.current && chats.some((chat) => chat.chatId === activeChatIdRef.current)
        ? activeChatIdRef.current
        : chats[0]?.chatId || null;

      setState((current) => ({
        ...current,
        hydrated: true,
        connection: current.connection === 'live' ? 'live' : 'polling',
        chats: sortChats(chats),
        activeChatId,
        suggestions: suggestionResult.suggestions || []
      }));
      applySnapshot(snapshot);

      if (activeChatId) {
        await loadMessages(activeChatId);
      }

      logger.debug('Data refresh successful');
    } catch (error) {
      logger.error('Failed to refresh data from server', error);
      setState((current) => ({
        ...current,
        hydrated: true,
        connection: 'offline'
      }));
    }
  }, [applySnapshot, loadMessages, serverUrl, session]);

  const connect = useCallback(() => {
    if (!serverUrl || !session?.deviceId || !session?.token) {
      logger.warn('Cannot connect: missing server URL or session credentials');
      return;
    }

    if (socketRef.current) {
      logger.debug('Closing existing socket connection');
      socketRef.current.close();
      socketRef.current = null;
    }

    setState((current) => ({ ...current, connection: 'connecting' }));

    try {
      const socketUrl = liveSocketUrl(serverUrl);
      logger.debug('Attempting WebSocket connection', { 
        url: socketUrl.replace(/\/\/.*@/, '//***@'), // Hide credentials in logs
        attempt: reconnectAttemptsRef.current + 1 
      });

      const socket = new WebSocket(socketUrl);
      socketRef.current = socket;

      // Set connection timeout
      const connectionTimeout = setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) {
          logger.warn('WebSocket connection timeout');
          socket.close();
        }
      }, config.websocket.connectionTimeout);

      socket.onopen = () => {
        clearTimeout(connectionTimeout);
        logger.info('WebSocket connected successfully');
        reconnectAttemptsRef.current = 0; // Reset reconnect counter on successful connection

        try {
          socket.send(JSON.stringify({
            type: 'auth',
            deviceId: session.deviceId,
            token: session.token,
            after: latestSequenceRef.current || 0
          }));
        } catch (error) {
          logger.error('Failed to send auth message', error);
          socket.close();
        }
      };

      socket.onmessage = (message) => {
        try {
          const payload = JSON.parse(message.data);
          logger.debug('WebSocket message received', { type: payload.type });

          if (payload.type === 'auth.ok') {
            logger.info('WebSocket authentication successful');
            setState((current) => ({ ...current, connection: 'live', hydrated: true }));
            applySnapshot(payload.snapshot);
          } else if (payload.type === 'snapshot') {
            applySnapshot(payload.snapshot);
          } else if (payload.type === 'event') {
            applyLiveEvent(payload.event);
          } else if (payload.type === 'chat.accepted') {
            const result = payload.result;
            if (result?.chat) applyLiveEvent({ sequence: Date.now(), type: 'chat.updated', payload: { chat: result.chat } });
            if (result?.userMessage) applyLiveEvent({ sequence: Date.now() + 1, type: 'message.user', payload: { message: result.userMessage } });
            if (result?.assistantMessage) applyLiveEvent({ sequence: Date.now() + 2, type: 'message.assistant', payload: { message: result.assistantMessage } });
          } else if (payload.type === 'approve.result' || payload.type === 'deny.result') {
            const approvalId = payload.result?.approvalId;
            if (approvalId) {
              setState((current) => ({
                ...current,
                approvals: (current.approvals || []).filter((approval) => approval.approvalId !== approvalId)
              }));
            }
            refresh().catch(() => {});
          } else if (payload.type === 'cancel_task.result' || payload.type === 'retry_task.result' || payload.type === 'resume_task.result') {
            refresh().catch(() => {});
          } else if (payload.type === 'error') {
            logger.error('WebSocket error from server', new Error(payload.message || 'Unknown error'), payload);
          }
        } catch (error) {
          logger.error('Failed to parse WebSocket message', error, { data: message.data });
        }
      };

      socket.onerror = (error) => {
        clearTimeout(connectionTimeout);
        logger.error('WebSocket error occurred', error);
        if (!mountedRef.current) return;
        setState((current) => ({ ...current, connection: 'polling' }));
      };

      socket.onclose = (event) => {
        clearTimeout(connectionTimeout);
        if (socketRef.current === socket) socketRef.current = null;

        if (!mountedRef.current) {
          logger.debug('WebSocket closed but component unmounted, not reconnecting');
          return;
        }

        logger.warn('WebSocket connection closed', { 
          code: event.code, 
          reason: event.reason,
          wasClean: event.wasClean 
        });

        setState((current) => ({ ...current, connection: 'polling' }));

        // Calculate exponential backoff delay
        const delay = Math.min(
          baseReconnectDelay * Math.pow(2, reconnectAttemptsRef.current),
          config.websocket.maxReconnectDelay
        );

        reconnectAttemptsRef.current++;

        if (reconnectAttemptsRef.current <= maxReconnectAttempts) {
          logger.debug(`Scheduling reconnect attempt ${reconnectAttemptsRef.current} in ${delay}ms`);
          clearTimeout(reconnectTimer.current);
          reconnectTimer.current = setTimeout(() => {
            if (mountedRef.current) connect();
          }, delay);
        } else {
          logger.error('Max reconnection attempts reached, giving up');
          setState((current) => ({ ...current, connection: 'offline' }));
        }
      };
    } catch (error) {
      logger.error('Failed to create WebSocket connection', error);
      setState((current) => ({ ...current, connection: 'offline' }));
    }
  }, [applyLiveEvent, applySnapshot, refresh, serverUrl, session]);

  useEffect(() => {
    mountedRef.current = true;
    readConsoleCache().then((cache) => {
      if (!cache || !mountedRef.current) return;
      logger.info('Loaded cache on startup', { 
        chatsCount: cache.chats?.length || 0,
        hasActiveChat: !!cache.activeChatId
      });
      setState((current) => ({
        ...current,
        ...normalizeStatePatch(cache),
        hydrated: true,
        connection: 'cached'
      }));
    });
    return () => {
      mountedRef.current = false;
      clearTimeout(reconnectTimer.current);
      socketRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!serverUrl || !session) return;
    refresh().catch(() => setState((current) => ({ ...current, hydrated: true, connection: 'offline' })));
    connect();
  }, [connect, refresh, serverUrl, session]);

  // Debounced cache write
  useEffect(() => {
    if (!state.hydrated) return;

    const cacheTimer = setTimeout(() => {
      if (mountedRef.current) {
        writeConsoleCache(state).catch((err) => {
          logger.warn('Failed to write cache on state change', err);
        });
      }
    }, 2000); // Write cache 2 seconds after state changes

    return () => clearTimeout(cacheTimer);
  }, [state]);

  useEffect(() => {
    if (!serverUrl || !session) return undefined;
    const timer = setInterval(() => {
      if (state.connection !== 'live') {
        refresh().catch(() => setState((current) => ({ ...current, connection: 'offline' })));
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [refresh, serverUrl, session, state.connection]);

  useEffect(() => {
    writeConsoleCache(state);
  }, [state]);

  const selectChat = useCallback((chatId) => {
    setState((current) => ({ ...current, activeChatId: chatId }));
    loadMessages(chatId).catch(() => {});
  }, [loadMessages]);

  const createChat = useCallback(async () => {
    const result = await mobileApi.createChat(serverUrl, session, { title: 'New SUNDAY thread' });
    setState((current) => ({
      ...current,
      chats: sortChats([result.chat, ...(current.chats || [])]),
      activeChatId: result.chat?.chatId || current.activeChatId,
      messagesByChat: result.chat?.chatId
        ? { ...current.messagesByChat, [result.chat.chatId]: [] }
        : current.messagesByChat
    }));
  }, [serverUrl, session]);

  const ensureActiveChat = useCallback(async (title = 'SUNDAY Upload') => {
    let chatId = activeChat?.chatId;
    if (chatId) return chatId;
    const created = await mobileApi.createChat(serverUrl, session, { title });
    chatId = created.chat?.chatId;
    if (!chatId) {
      throw new Error('SUNDAY could not create a mobile chat. Please refresh and try again.');
    }
    setState((current) => ({
      ...current,
      chats: sortChats([created.chat, ...(current.chats || [])]),
      activeChatId: chatId,
      messagesByChat: { ...current.messagesByChat, [chatId]: [] }
    }));
    return chatId;
  }, [activeChat, serverUrl, session]);

  const sendMessage = useCallback(async (input) => {
    const text = String(input || '').trim();
    if (!text) return;
    const chatId = await ensureActiveChat(text.slice(0, 48) || 'SUNDAY Command');
    const now = new Date().toISOString();
    const optimisticUser = { messageId: `local_user_${Date.now()}`, chatId, role: 'user', content: text, status: 'sent', createdAt: now };
    const optimisticAssistant = { messageId: `local_assistant_${Date.now()}`, chatId, role: 'assistant', content: "I'm with you. Sending this to the desktop now.", status: 'thinking', createdAt: now, metadata: { source: 'mobile_ack' } };
    setState((current) => ({
      ...current,
      activeChatId: chatId,
      messagesByChat: {
        ...current.messagesByChat,
        [chatId]: [...(current.messagesByChat[chatId] || []), optimisticUser, optimisticAssistant]
      }
    }));

    if (socketRef.current?.readyState === WebSocket.OPEN && state.connection === 'live') {
      socketRef.current.send(JSON.stringify({ type: 'send_message', chatId, input: text }));
      return;
    }

    const result = await mobileApi.sendMessage(serverUrl, session, chatId, text);
    if (result.chat) applyLiveEvent({ sequence: Date.now(), type: 'chat.updated', payload: { chat: result.chat } });
    if (result.userMessage) applyLiveEvent({ sequence: Date.now() + 1, type: 'message.user', payload: { message: result.userMessage } });
    if (result.assistantMessage) applyLiveEvent({ sequence: Date.now() + 2, type: 'message.assistant', payload: { message: result.assistantMessage } });
  }, [applyLiveEvent, ensureActiveChat, serverUrl, session, state.connection]);

  const uploadAttachment = useCallback(async (asset) => {
    if (!asset?.uri) return;
    const fileName = asset.name || asset.fileName || `sunday-upload-${Date.now()}`;
    const mimeType = asset.mimeType || asset.type || 'application/octet-stream';
    const chatId = await ensureActiveChat(fileName.slice(0, 48) || 'SUNDAY Upload');
    const now = new Date().toISOString();
    const localUser = {
      messageId: `local_upload_${Date.now()}`,
      chatId,
      role: 'user',
      content: `Uploading ${fileName}`,
      status: 'sent',
      createdAt: now,
      metadata: {
        source: 'mobile_upload_pending',
        attachment: { fileName, mimeType, localUri: asset.uri, kind: mimeType.startsWith('image/') ? 'image' : mimeType.includes('pdf') ? 'pdf' : 'file' }
      }
    };
    const localAssistant = {
      messageId: `local_upload_assistant_${Date.now()}`,
      chatId,
      role: 'assistant',
      content: `Reading ${fileName} now.`,
      status: 'thinking',
      createdAt: now,
      metadata: { source: 'mobile_ack' }
    };
    setState((current) => ({
      ...current,
      activeChatId: chatId,
      messagesByChat: {
        ...current.messagesByChat,
        [chatId]: [...(current.messagesByChat[chatId] || []), localUser, localAssistant]
      }
    }));

    const base64 = asset.base64 || await FileSystem.readAsStringAsync(asset.uri, {
      encoding: FileSystem.EncodingType.Base64
    });
    const result = await mobileApi.uploadAttachment(serverUrl, session, {
      chatId,
      fileName,
      mimeType,
      base64,
      autoSummarize: true
    });
    if (result.chat) applyLiveEvent({ sequence: Date.now(), type: 'chat.updated', payload: { chat: result.chat } });
    if (result.userMessage) applyLiveEvent({ sequence: Date.now() + 1, type: 'message.user', payload: { message: result.userMessage } });
    if (result.assistantMessage) applyLiveEvent({ sequence: Date.now() + 2, type: 'message.assistant', payload: { message: result.assistantMessage } });
  }, [applyLiveEvent, ensureActiveChat, serverUrl, session]);

  const updateChat = useCallback(async (chatId, payload) => {
    const result = await mobileApi.updateChat(serverUrl, session, chatId, payload);
    if (result.chat) applyLiveEvent({ sequence: Date.now(), type: 'chat.updated', payload: { chat: result.chat } });
  }, [applyLiveEvent, serverUrl, session]);

  const pinChat = useCallback(async (chatId, pinned) => {
    const result = await mobileApi.pinChat(serverUrl, session, chatId, pinned);
    if (result.chat) applyLiveEvent({ sequence: Date.now(), type: 'chat.updated', payload: { chat: result.chat } });
  }, [applyLiveEvent, serverUrl, session]);

  const archiveChat = useCallback(async (chatId) => {
    await mobileApi.archiveChat(serverUrl, session, chatId);
    setState((current) => ({
      ...current,
      chats: sanitizeChats(current.chats).filter((chat) => chat.chatId !== chatId),
      activeChatId: current.activeChatId === chatId ? sanitizeChats(current.chats).find((chat) => chat.chatId !== chatId)?.chatId || null : current.activeChatId
    }));
  }, [serverUrl, session]);

  const deleteChat = useCallback(async (chatId) => {
    await mobileApi.deleteChat(serverUrl, session, chatId);
    setState((current) => ({
      ...current,
      chats: sanitizeChats(current.chats).filter((chat) => chat.chatId !== chatId),
      activeChatId: current.activeChatId === chatId ? sanitizeChats(current.chats).find((chat) => chat.chatId !== chatId)?.chatId || null : current.activeChatId
    }));
  }, [serverUrl, session]);

  const taskAction = useCallback(async (taskId, action) => {
    if (socketRef.current?.readyState === WebSocket.OPEN && state.connection === 'live') {
      socketRef.current.send(JSON.stringify({ type: `${action}_task`, taskId }));
      setTimeout(() => refresh().catch(() => {}), 350);
      return;
    }
    if (action === 'cancel') await mobileApi.cancelTask(serverUrl, session, taskId);
    if (action === 'retry') await mobileApi.retryTask(serverUrl, session, taskId);
    if (action === 'resume') await mobileApi.resumeTask(serverUrl, session, taskId);
    await refresh();
  }, [refresh, serverUrl, session, state.connection]);

  const decideApproval = useCallback(async (approvalId, decision) => {
    if (socketRef.current?.readyState === WebSocket.OPEN && state.connection === 'live') {
      socketRef.current.send(JSON.stringify({ type: decision, approvalId }));
      setState((current) => ({
        ...current,
        approvals: (current.approvals || []).filter((approval) => approval.approvalId !== approvalId)
      }));
      setTimeout(() => refresh().catch(() => {}), 350);
      return;
    }
    if (decision === 'approve') await mobileApi.approve(serverUrl, session, approvalId);
    else await mobileApi.deny(serverUrl, session, approvalId);
    await refresh();
  }, [refresh, serverUrl, session, state.connection]);

  return {
    state,
    activeChat,
    activeMessages,
    refresh,
    selectChat,
    createChat,
    sendMessage,
    uploadAttachment,
    updateChat,
    pinChat,
    archiveChat,
    deleteChat,
    taskAction,
    decideApproval
  };
}
