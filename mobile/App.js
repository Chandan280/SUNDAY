import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, SafeAreaView, StyleSheet, Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { mobileApi } from './src/api/mobileClient';
import { useMobileConsole } from './src/hooks/useMobileConsole';
import { clearConsoleCache } from './src/cache/mobileCache';
import {
  ChatConsole,
  ConversationDrawer,
  LiveOpsDrawer,
  PairingScreen
} from './src/components/ConsoleUI';

const SESSION_KEY = 'sunday.mobile.session.v4';

async function readSession() {
  try {
    const value = Platform.OS === 'web'
      ? localStorage.getItem(SESSION_KEY)
      : await SecureStore.getItemAsync(SESSION_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

async function writeSession(session) {
  const value = JSON.stringify(session);
  if (Platform.OS === 'web') {
    localStorage.setItem(SESSION_KEY, value);
  } else {
    await SecureStore.setItemAsync(SESSION_KEY, value);
  }
}

async function clearSession() {
  if (Platform.OS === 'web') {
    localStorage.removeItem(SESSION_KEY);
  } else {
    await SecureStore.deleteItemAsync(SESSION_KEY);
  }
}

function ConsoleApp({ session, onLogout }) {
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [opsOpen, setOpsOpen] = useState(false);
  const consoleState = useMobileConsole(session.serverUrl, session);
  const {
    state,
    activeChat,
    activeMessages,
    selectChat,
    createChat,
    sendMessage,
    uploadAttachment,
    pinChat,
    archiveChat,
    deleteChat,
    taskAction,
    refresh
  } = consoleState;

  async function emergencyStop() {
    await mobileApi.emergencyStop(session.serverUrl, session);
    await refresh();
  }

  async function openOutput(outputId) {
    await mobileApi.openOutput(session.serverUrl, session, outputId);
  }

  async function revokeAndLogout() {
    try {
      await mobileApi.revoke(session.serverUrl, session, session.deviceId);
    } catch {}
    await clearSession();
    await clearConsoleCache();
    onLogout();
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ChatConsole
        state={state}
        activeChat={activeChat}
        messages={activeMessages}
        onMenu={() => setThreadsOpen(true)}
        onOps={() => setOpsOpen(true)}
        onSend={sendMessage}
        onAttach={uploadAttachment}
        onSuggestion={sendMessage}
        onTaskAction={taskAction}
      />
      <ConversationDrawer
        visible={threadsOpen}
        chats={state.chats}
        activeChatId={state.activeChatId}
        onClose={() => setThreadsOpen(false)}
        onSelect={(chatId) => {
          selectChat(chatId);
          setThreadsOpen(false);
        }}
        onNew={createChat}
        onPin={pinChat}
        onArchive={archiveChat}
        onDelete={deleteChat}
      />
      <LiveOpsDrawer
        visible={opsOpen}
        state={state}
        onClose={() => setOpsOpen(false)}
        onTaskAction={taskAction}
        onStop={emergencyStop}
        onOpenOutput={openOutput}
        onLogout={revokeAndLogout}
      />
    </SafeAreaView>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.race([
      readSession(),
      new Promise((resolve) => setTimeout(() => resolve(null), 1200))
    ])
      .then((stored) => {
        if (alive && stored) setSession(stored);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function handlePaired(nextSession) {
    await writeSession(nextSession);
    setSession(nextSession);
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.bootTitle}>SUNDAY</Text>
        <Text style={styles.bootSub}>Opening mobile console</Text>
        <ActivityIndicator color="#fff" />
      </SafeAreaView>
    );
  }

  if (!session) {
    return <PairingScreen onPaired={handlePaired} />;
  }

  return <ConsoleApp session={session} onLogout={() => setSession(null)} />;
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#000'
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000',
    gap: 12
  },
  bootTitle: {
    color: '#fff',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 4
  },
  bootSub: {
    color: '#8b8b8b',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase'
  }
});
