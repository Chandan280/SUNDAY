import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  NativeModules,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { mobileApi, normalizeServerUrl, parsePairingUrl } from '../api/mobileClient';

const AGENTS = ['nova', 'rex', 'dex', 'milo', 'atlas', 'prism'];

function short(value = '', limit = 72) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 3)}...` : text;
}

function statusText(connection) {
  if (connection === 'live') return 'Live sync';
  if (connection === 'connecting') return 'Linking';
  if (connection === 'polling') return 'Reconnecting';
  if (connection === 'cached') return 'Cached';
  return 'Offline';
}

function humanizeSundayText(value = '') {
  return String(value || '')
    .replace(/<THINK>[\s\S]*?<\/THINK>/gi, ' ')
    .replace(/\bHanding off to\s+\w+:\s*[^.]*\.?/gi, ' ')
    .replace(/\bIntent\s+"?[\w-]+"?\s+routed\s+to\s+\w+\s+agent\.?/gi, ' ')
    .replace(/\b(?:Rex|Nova|Dex|Nora|Ivy|Milo)\s+is\s+/g, "I'm ")
    .replace(/\bRouting to\s+(?:Rex|Nova|Dex|Nora|Ivy|Milo)\.\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function presenceLine(state = {}, latestEvent = null) {
  const activeCount = state.activeTasks?.length || 0;
  if (activeCount > 0) return `Working on ${activeCount} desktop task${activeCount === 1 ? '' : 's'}.`;
  if (latestEvent?.content) return humanizeSundayText(latestEvent.content);
  if (state.connection === 'live') return 'Desktop link is alive. Command anything from here.';
  if (state.connection === 'connecting' || state.connection === 'polling') return 'Rebuilding the live link to your Mac.';
  return 'Standing by for your next command.';
}

function defaultServerUrl() {
  if (Platform.OS === 'web') return 'http://localhost:3001';
  const scriptUrl = NativeModules?.SourceCode?.scriptURL || '';
  const host = scriptUrl.match(/^[a-z]+:\/\/([^/:]+)/i)?.[1];
  const expoTunnelHost = host && (host.includes('exp.direct') || host.includes('exp.host'));
  if (host && !expoTunnelHost && host !== 'localhost' && host !== '127.0.0.1') {
    return `http://${host}:3001`;
  }
  return 'http://192.168.0.100:3001';
}

function IconButton({ name, onPress, danger, active, label, disabled }) {
  return (
    <Pressable
      accessibilityLabel={label || name}
      disabled={disabled}
      onPress={onPress}
      style={[styles.iconButton, danger && styles.iconDanger, active && styles.iconActive, disabled && styles.disabled]}
    >
      <Ionicons name={name} size={18} color={danger ? '#ff6b63' : active ? '#050505' : '#f4f4f4'} />
    </Pressable>
  );
}

function AttachmentPill({ attachment }) {
  if (!attachment?.fileName) return null;
  const kind = attachment.kind || (attachment.mimeType || '').split('/')[0] || 'file';
  const icon = kind === 'image' ? 'image-outline' : kind === 'pdf' ? 'document-text-outline' : 'attach-outline';
  return (
    <View style={styles.attachmentPill}>
      <Ionicons name={icon} size={14} color="#7df9ff" />
      <Text style={styles.attachmentPillText}>{short(attachment.fileName, 42)}</Text>
    </View>
  );
}

function TextButton({ children, onPress, danger, muted, disabled }) {
  return (
    <Pressable disabled={disabled} onPress={onPress} style={[styles.textButton, danger && styles.textDanger, muted && styles.textMutedButton, disabled && styles.disabled]}>
      <Text style={[styles.textButtonLabel, danger && styles.dangerLabel, muted && styles.mutedButtonLabel]}>{children}</Text>
    </Pressable>
  );
}

export function PairingScreen({ onPaired }) {
  const [serverUrl, setServerUrl] = useState(defaultServerUrl);
  const [code, setCode] = useState('2126');
  const [deviceName, setDeviceName] = useState(`${Platform.OS} phone`);
  const [userName, setUserName] = useState('');
  const [busy, setBusy] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteHint, setRemoteHint] = useState('');
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  async function pair() {
    try {
      setBusy(true);
      const normalizedUrl = normalizeServerUrl(serverUrl);
      const result = await mobileApi.pair(normalizedUrl, {
        code: code.trim(),
        name: deviceName.trim() || `${Platform.OS} phone`,
        userName: userName.trim(),
        platform: Platform.OS
      });
      onPaired({
        serverUrl: normalizedUrl,
        deviceId: result.deviceId,
        token: result.token,
        name: result.name,
        userName: userName.trim() || result.userName,
        platform: result.platform,
        pairedAt: result.pairedAt
      });
    } catch (err) {
      const message = err?.message || 'Pairing failed. Check the Desktop URL and try again.';
      if (Platform.OS === 'web') window.alert(`Pairing failed: ${message}`);
      else Alert.alert('Pairing failed', message);
    } finally {
      setBusy(false);
    }
  }

  async function startScan() {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert('Camera permission needed', 'Allow camera access to scan the SUNDAY pairing QR.');
        return;
      }
    }
    setScanning(true);
  }

  async function useRemoteMode() {
    try {
      setRemoteBusy(true);
      setRemoteHint('');
      const normalizedUrl = normalizeServerUrl(serverUrl);
      const status = await mobileApi.status(normalizedUrl);
      const remoteUrl = status.serverUrls?.tailscale
        || status.serverUrls?.remote
        || status.remoteAccess?.tailscaleUrl
        || status.tailscaleUrl;
      if (remoteUrl) {
        setServerUrl(remoteUrl);
        setRemoteHint(`Remote mode ready: ${remoteUrl}`);
        return;
      }
      setRemoteHint('Tailscale is not visible on the Mac yet. Connect Tailscale on Mac and iPhone, then try again.');
    } catch (err) {
      const message = err?.message || 'Could not check remote mode.';
      setRemoteHint('Remote check needs the current Desktop URL to be reachable once. Use same Wi-Fi first or type the Mac Tailscale URL manually.');
      if (Platform.OS === 'web') window.alert(`Remote mode check failed: ${message}`);
      else Alert.alert('Remote mode check failed', message);
    } finally {
      setRemoteBusy(false);
    }
  }

  function handleScanned({ data }) {
    const parsed = parsePairingUrl(data);
    if (!parsed?.serverUrl || !parsed?.code) return;
    setServerUrl(parsed.serverUrl);
    setCode(parsed.code);
    setScanning(false);
  }

  if (scanning) {
    return (
      <SafeAreaView style={styles.safe}>
        <CameraView style={styles.camera} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={handleScanned}>
          <View style={styles.cameraOverlay}>
            <Text style={styles.scanTitle}>Scan SUNDAY QR</Text>
            <TextButton muted onPress={() => setScanning(false)}>Cancel</TextButton>
          </View>
        </CameraView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.pairShell}>
          <View style={styles.brandBlock}>
            <Text style={styles.brand}>SUNDAY</Text>
            <Text style={styles.brandSub}>Mobile command link</Text>
          </View>
          <View style={styles.panel}>
            <Text style={styles.label}>Desktop URL</Text>
            <TextInput style={styles.input} value={serverUrl} onChangeText={setServerUrl} autoCapitalize="none" autoCorrect={false} />
            <Text style={styles.remoteHint}>Remote mode uses your Mac Tailscale URL, usually http://100.x.x.x:3001.</Text>
            {remoteHint ? <Text style={styles.remoteStatus}>{remoteHint}</Text> : null}
            {remoteBusy ? <ActivityIndicator color="#7df9ff" style={styles.loader} /> : <TextButton muted onPress={useRemoteMode}>Use Remote Mode</TextButton>}
            <Text style={styles.label}>Pairing Code</Text>
            <TextInput style={styles.input} value={code} onChangeText={setCode} keyboardType="number-pad" placeholder="6 digit code" placeholderTextColor="#555" />
            <Text style={styles.label}>Device</Text>
            <TextInput style={styles.input} value={deviceName} onChangeText={setDeviceName} />
            <Text style={styles.label}>Name</Text>
            <TextInput style={styles.input} value={userName} onChangeText={setUserName} placeholder="Chandan" placeholderTextColor="#555" />
            {busy ? <ActivityIndicator color="#fff" style={styles.loader} /> : <TextButton onPress={pair}>Pair Phone</TextButton>}
            <TextButton muted onPress={startScan}>Scan QR</TextButton>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const StatusOrb = React.memo(function StatusOrb({ connection, activeCount }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1200, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1200, useNativeDriver: true })
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.56, 1] });

  return (
    <View style={styles.orbWrap}>
      <Animated.View style={[styles.orbOuter, { opacity, transform: [{ scale }] }]}>
        <Animated.View style={[styles.orbHalo, { opacity, transform: [{ scale }] }]} />
        <View style={styles.orbCore} />
      </Animated.View>
      <View style={styles.orbTextWrap}>
        <Text style={styles.orbTitle}>SUNDAY</Text>
        <Text style={styles.orbSub}>{statusText(connection)}{activeCount ? ` / ${activeCount} active` : ''}</Text>
      </View>
    </View>
  );
});

export function ConversationDrawer({ visible, chats, activeChatId, onClose, onSelect, onNew, onPin, onArchive, onDelete }) {
  if (!visible) return null;
  const safeChats = (Array.isArray(chats) ? chats : []).filter((chat) => chat?.chatId);
  return (
    <View style={styles.overlay}>
      <Pressable style={styles.overlayShade} onPress={onClose} />
      <View style={styles.leftDrawer}>
        <View style={styles.drawerHeader}>
          <Text style={styles.drawerTitle}>Threads</Text>
          <IconButton name="add" label="New chat" onPress={onNew} />
        </View>
        <ScrollView showsVerticalScrollIndicator={false}>
          {safeChats.map((chat) => {
            const active = chat.chatId === activeChatId;
            return (
              <Pressable key={chat.chatId} onPress={() => onSelect(chat.chatId)} style={[styles.threadRow, active && styles.threadActive]}>
                <View style={styles.threadTop}>
                  <Ionicons name={chat.pinned ? 'bookmark' : 'chatbubble-outline'} size={15} color={active ? '#050505' : '#9c9c9c'} />
                  <Text style={[styles.threadMeta, active && styles.threadMetaActive]}>{new Date(chat.lastMessageAt || chat.createdAt).toLocaleDateString()}</Text>
                </View>
                <Text style={[styles.threadTitle, active && styles.threadTitleActive]}>{chat.title}</Text>
                <View style={styles.threadActions}>
                  <IconButton name={chat.pinned ? 'bookmark' : 'bookmark-outline'} active={chat.pinned} label="Pin" onPress={() => onPin(chat.chatId, !chat.pinned)} />
                  <IconButton name="archive-outline" label="Archive" onPress={() => onArchive(chat.chatId)} />
                  <IconButton name="trash-outline" danger label="Delete" onPress={() => onDelete(chat.chatId)} />
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

function PresenceBar({ state, latestEvent, compact = false }) {
  const live = state.connection === 'live';
  return (
    <View style={[styles.presenceBar, compact && styles.presenceBarCompact]}>
      <View style={[styles.presenceDot, live && styles.presenceDotLive]} />
      <Text style={[styles.presenceText, compact && styles.presenceTextCompact]} numberOfLines={compact ? 1 : 2}>
        {short(presenceLine(state, latestEvent), compact ? 82 : 104)}
      </Text>
    </View>
  );
}

const MessageBubble = React.memo(function MessageBubble({ item }) {
  const user = item.role === 'user';
  const failed = item.status === 'failed';
  const pendingAck = !user && ['thinking', 'working'].includes(item.status) && item.metadata?.source === 'mobile_ack';
  const content = humanizeSundayText(item.content);
  if (pendingAck) {
    return (
      <View style={styles.messageWrap}>
        <View style={styles.typingBubble}>
          <ActivityIndicator color="#7df9ff" size="small" />
          <Text style={styles.typingText}>{content || "I'm working from your Mac"}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.messageWrap, user && styles.messageWrapUser]}>
      <View style={[styles.message, user && styles.messageUser, failed && styles.messageFailed]}>
        <AttachmentPill attachment={item.metadata?.attachment} />
        <Text selectable style={[styles.messageText, user && styles.messageTextUser]}>{content}</Text>
        <Text style={styles.messageMeta}>{item.status || 'sent'}</Text>
      </View>
    </View>
  );
});

const TaskStrip = React.memo(function TaskStrip({ tasks, onAction }) {
  if (!tasks.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.taskStrip}>
      {tasks.map((task) => (
        <View key={task.taskId} style={styles.taskChip}>
          <Text style={styles.taskTitle}>{short(task.taskDescription, 46)}</Text>
          <Text style={styles.taskMeta}>{task.status}</Text>
          <View style={styles.miniActions}>
            <IconButton name="stop" danger label="Cancel" onPress={() => onAction(task.taskId, 'cancel')} />
            <IconButton name="refresh" label="Retry" onPress={() => onAction(task.taskId, 'retry')} />
            <IconButton name="play" label="Resume" onPress={() => onAction(task.taskId, 'resume')} />
          </View>
        </View>
      ))}
    </ScrollView>
  );
});

export function ChatConsole({ state, activeChat, messages, onMenu, onOps, onSend, onAttach, onSuggestion, onTaskAction }) {
  const [input, setInput] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const listRef = useRef(null);
  const latestEvent = state.events[state.events.length - 1];
  const compactMode = keyboardVisible || attachOpen;
  const listBottomPadding = compactMode ? 30 : 36;
  const activeTitle = activeChat?.title && activeChat.title !== 'SUNDAY Command'
    ? short(activeChat.title, 42)
    : statusText(state.connection);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (keyboardVisible) {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
    }
  }, [keyboardVisible, messages.length]);

  function send(text = input) {
    if (!String(text || '').trim()) return;
    setInput('');
    onSend(text);
  }

  async function attachImage() {
    try {
      setAttachBusy(true);
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Photos permission needed', 'Allow photo access so SUNDAY can read images from this chat.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.9,
        base64: false
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        await onAttach?.({
          uri: asset.uri,
          fileName: asset.fileName || `sunday-image-${Date.now()}.jpg`,
          name: asset.fileName || `sunday-image-${Date.now()}.jpg`,
          mimeType: asset.mimeType || 'image/jpeg'
        });
        setAttachOpen(false);
      }
    } catch (err) {
      Alert.alert('Upload failed', err?.message || 'SUNDAY could not attach that image.');
    } finally {
      setAttachBusy(false);
    }
  }

  async function attachFile() {
    try {
      setAttachBusy(true);
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/*', 'text/*'],
        copyToCacheDirectory: true,
        multiple: false
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        await onAttach?.({
          uri: asset.uri,
          fileName: asset.name,
          name: asset.name,
          mimeType: asset.mimeType || 'application/octet-stream',
          size: asset.size
        });
        setAttachOpen(false);
      }
    } catch (err) {
      Alert.alert('Upload failed', err?.message || 'SUNDAY could not attach that file.');
    } finally {
      setAttachBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View style={styles.chatShell}>
          <View style={[styles.header, compactMode && styles.headerCompact]}>
            <IconButton name="menu" label="Threads" onPress={onMenu} />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail">SUNDAY Command</Text>
              <Text style={styles.headerSub} numberOfLines={1} ellipsizeMode="tail">{activeTitle}</Text>
            </View>
            <IconButton name="pulse" label="Live ops" active={state.activeTasks.length > 0} onPress={onOps} />
          </View>
          {!compactMode ? (
            <>
              <View style={styles.consoleTop}>
                <StatusOrb connection={state.connection} activeCount={state.activeTasks.length} />
                <PresenceBar state={state} latestEvent={latestEvent} />
              </View>
              <TaskStrip tasks={state.activeTasks} onAction={onTaskAction} />
              <View style={styles.suggestions}>
                {(state.suggestions || []).slice(0, 5).map((suggestion) => (
                  <Pressable key={`${suggestion.label}-${suggestion.command}`} onPress={() => send(suggestion.command)} style={styles.suggestion}>
                    <Text style={styles.suggestionText}>{suggestion.label}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : (
            <PresenceBar state={state} latestEvent={latestEvent} compact />
          )}
          <FlatList
            ref={listRef}
            style={styles.messagePane}
            data={messages}
            keyExtractor={(item) => item.messageId}
            renderItem={({ item }) => <MessageBubble item={item} />}
            contentContainerStyle={[
              styles.messageList,
              compactMode && styles.messageListCompact,
              { paddingBottom: listBottomPadding }
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets={false}
            removeClippedSubviews={Platform.OS !== 'web'}
            initialNumToRender={14}
            maxToRenderPerBatch={8}
            updateCellsBatchingPeriod={16}
            windowSize={7}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
            ListEmptyComponent={<Text style={[styles.emptyText, compactMode && styles.emptyTextCompact]}>SUNDAY is awake. Send the first command.</Text>}
          />
          <View style={styles.inputDock}>
            {attachOpen ? (
              <View style={styles.attachTray}>
                <Pressable disabled={attachBusy} onPress={attachImage} style={styles.attachAction}>
                  <Ionicons name="image-outline" size={18} color="#7df9ff" />
                  <Text style={styles.attachActionText}>Photo</Text>
                </Pressable>
                <Pressable disabled={attachBusy} onPress={attachFile} style={styles.attachAction}>
                  <Ionicons name="document-text-outline" size={18} color="#7df9ff" />
                  <Text style={styles.attachActionText}>PDF / File</Text>
                </Pressable>
                {attachBusy ? <ActivityIndicator color="#7df9ff" size="small" /> : null}
              </View>
            ) : null}
            <View style={styles.composer}>
              <IconButton
                name={attachOpen ? 'close' : 'add'}
                active={attachOpen}
                label="Attach"
                disabled={attachBusy}
                onPress={() => {
                  Keyboard.dismiss();
                  setAttachOpen((value) => !value);
                }}
              />
              <TextInput
                value={input}
                onChangeText={setInput}
                onFocus={() => setAttachOpen(false)}
                placeholder="Command SUNDAY..."
                placeholderTextColor="#6c6c6c"
                multiline
                returnKeyType="send"
                enterKeyHint="send"
                blurOnSubmit={false}
                submitBehavior="submit"
                onSubmitEditing={() => send()}
                maxLength={2400}
                style={styles.composerInput}
              />
              <IconButton name="arrow-up" active label="Send" disabled={!input.trim()} onPress={() => send()} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function LiveOpsDrawer({ visible, state, onClose, onTaskAction, onStop, onOpenOutput, onLogout }) {
  if (!visible) return null;
  const events = [...(state.events || [])].slice(-60).reverse();
  const agentState = AGENTS.map((agent) => ({
    agent,
    active: events.some((event) => (event.agent || event.workflow) === agent && event.status !== 'completed' && event.status !== 'failed')
  }));

  return (
    <View style={styles.overlay}>
      <Pressable style={styles.overlayShade} onPress={onClose} />
      <View style={styles.opsDrawer}>
        <View style={styles.drawerHeader}>
          <Text style={styles.drawerTitle}>Live Ops</Text>
          <View style={styles.row}>
            <IconButton name="hand-left" danger label="Stop" onPress={onStop} />
            <IconButton name="log-out-outline" danger label="Unlink" onPress={onLogout} />
            <IconButton name="close" label="Close" onPress={onClose} />
          </View>
        </View>
        <ScrollView showsVerticalScrollIndicator={false}>
          <View style={styles.agentGrid}>
            {agentState.map((agent) => (
              <View key={agent.agent} style={[styles.agentPill, agent.active && styles.agentPillActive]}>
                <Text style={[styles.agentText, agent.active && styles.agentTextActive]}>{agent.agent.toUpperCase()}</Text>
              </View>
            ))}
          </View>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Tasks</Text>
            {[...(state.activeTasks || []), ...(state.recentTasks || [])].slice(0, 10).map((task) => (
              <View key={task.taskId} style={styles.opsItem}>
                <Text style={styles.opsTitle}>{short(task.taskDescription, 90)}</Text>
                <Text style={styles.opsSub}>{task.status} / {task.taskId}</Text>
                <View style={styles.row}>
                  <IconButton name="stop" danger label="Cancel" onPress={() => onTaskAction(task.taskId, 'cancel')} />
                  <IconButton name="refresh" label="Retry" onPress={() => onTaskAction(task.taskId, 'retry')} />
                  <IconButton name="play" label="Resume" onPress={() => onTaskAction(task.taskId, 'resume')} />
                </View>
              </View>
            ))}
          </View>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Artifacts</Text>
            {(state.outputs || []).slice(0, 8).map((output) => (
              <View key={output.outputId || output.artifactId || output.filePath} style={styles.opsItem}>
                <Text style={styles.opsTitle}>{output.fileName || output.kind}</Text>
                <Text style={styles.opsSub}>{short(output.filePath || output.workflow || output.mimeType, 90)}</Text>
                {output.outputId ? <TextButton muted onPress={() => onOpenOutput(output.outputId)}>Open On Mac</TextButton> : null}
              </View>
            ))}
          </View>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Feed</Text>
            {events.map((event) => (
              <View key={event.sequence} style={styles.eventRow}>
                <Text style={styles.eventType}>{event.agent || event.workflow || event.type}</Text>
                <Text style={styles.eventText}>{short(event.content || event.phase || event.status, 104)}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#020304' },
  flex: { flex: 1 },
  chatShell: { flex: 1, position: 'relative', overflow: 'hidden' },
  loader: { marginVertical: 14 },
  pairShell: { flexGrow: 1, padding: 20, justifyContent: 'center', gap: 18 },
  brandBlock: { gap: 6 },
  brand: { color: '#fff', fontSize: 38, fontWeight: '800', letterSpacing: 7 },
  brandSub: { color: '#8c8c8c', fontSize: 13, textTransform: 'uppercase', letterSpacing: 2 },
  panel: { borderWidth: 1, borderColor: '#1e1e1e', borderRadius: 8, padding: 16, gap: 10, backgroundColor: '#080808' },
  label: { color: '#747474', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1.4 },
  input: { minHeight: 46, color: '#fff', borderWidth: 1, borderColor: '#252525', borderRadius: 8, paddingHorizontal: 13, backgroundColor: '#020202', fontSize: 15 },
  remoteHint: { color: '#868f91', fontSize: 12, lineHeight: 17 },
  remoteStatus: { color: '#d9fbff', fontSize: 12, lineHeight: 18, fontWeight: '700' },
  camera: { flex: 1 },
  cameraOverlay: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', padding: 28, backgroundColor: 'rgba(0,0,0,0.46)', gap: 14 },
  scanTitle: { color: '#fff', fontSize: 22, fontWeight: '700' },
  header: { paddingHorizontal: 14, paddingTop: Platform.OS === 'ios' ? 8 : 14, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderBottomColor: '#142026', backgroundColor: '#040607' },
  headerCompact: { paddingTop: Platform.OS === 'ios' ? 4 : 8, paddingBottom: 6 },
  headerCenter: { flex: 1 },
  headerTitle: { color: '#f7f7f2', fontSize: 15, fontWeight: '900' },
  headerSub: { color: '#8b8b84', fontSize: 12, marginTop: 2, fontWeight: '600' },
  iconButton: { width: 40, height: 40, borderRadius: 8, borderWidth: 1, borderColor: '#21323a', backgroundColor: '#071014', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  iconActive: { backgroundColor: '#f7fbff', borderColor: '#7df9ff' },
  iconDanger: { borderColor: '#351513', backgroundColor: '#150605' },
  disabled: { opacity: 0.42 },
  textButton: { minHeight: 42, borderRadius: 8, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  textButtonLabel: { color: '#000', fontWeight: '800' },
  textDanger: { backgroundColor: '#22100f', borderWidth: 1, borderColor: '#4c1d19' },
  dangerLabel: { color: '#ff6b63' },
  textMutedButton: { backgroundColor: '#111', borderWidth: 1, borderColor: '#262626' },
  mutedButtonLabel: { color: '#ddd' },
  consoleTop: { paddingHorizontal: 16, paddingTop: 16, gap: 12 },
  orbWrap: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  orbOuter: { width: 78, height: 78, borderRadius: 39, borderWidth: 1, borderColor: '#dffcff', alignItems: 'center', justifyContent: 'center', backgroundColor: '#071014', shadowColor: '#7df9ff', shadowOpacity: 0.24, shadowRadius: 18, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  orbHalo: { position: 'absolute', width: 62, height: 62, borderRadius: 31, borderWidth: 1, borderColor: 'rgba(125,249,255,0.28)' },
  orbCore: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#f9feff', shadowColor: '#7df9ff', shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 3 },
  orbTextWrap: { flex: 1 },
  orbTitle: { color: '#fff', fontSize: 24, fontWeight: '900', letterSpacing: 4 },
  orbSub: { color: '#8a8a8a', fontSize: 12, marginTop: 2 },
  liveLine: { color: '#bdbdbd', fontSize: 13, lineHeight: 19 },
  presenceBar: { minHeight: 42, borderRadius: 8, borderWidth: 1, borderColor: '#17303a', backgroundColor: '#061014', paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 9 },
  presenceBarCompact: { minHeight: 34, marginHorizontal: 12, marginTop: 8, marginBottom: 4, paddingVertical: 7 },
  presenceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#586166' },
  presenceDotLive: { backgroundColor: '#7df9ff', shadowColor: '#7df9ff', shadowOpacity: 0.6, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 2 },
  presenceText: { flex: 1, color: '#dceff2', fontSize: 13, lineHeight: 18, fontWeight: '700' },
  presenceTextCompact: { fontSize: 12, lineHeight: 16 },
  suggestions: { paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  suggestion: { borderRadius: 8, borderWidth: 1, borderColor: '#1e343d', paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#071014' },
  suggestionText: { color: '#e2e2dc', fontSize: 12, fontWeight: '800' },
  taskStrip: { paddingHorizontal: 16, paddingVertical: 10, gap: 10 },
  taskChip: { width: 220, borderRadius: 8, borderWidth: 1, borderColor: '#1e343d', padding: 12, backgroundColor: '#071014', gap: 8 },
  taskTitle: { color: '#f1f1f1', fontSize: 13, fontWeight: '800' },
  taskMeta: { color: '#777', fontSize: 11 },
  miniActions: { flexDirection: 'row', gap: 6 },
  messagePane: { flex: 1 },
  messageList: { flexGrow: 1, padding: 16, paddingBottom: 20, gap: 11 },
  messageListCompact: { paddingTop: 8, paddingBottom: 10 },
  emptyText: { color: '#666', textAlign: 'center', marginTop: 40 },
  emptyTextCompact: { marginTop: 14 },
  messageWrap: { width: '100%', alignItems: 'flex-start' },
  messageWrapUser: { alignItems: 'flex-end' },
  message: { maxWidth: '88%', borderWidth: 1, borderColor: '#1d2b31', borderRadius: 8, padding: 13, backgroundColor: '#071014', gap: 8, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 1 },
  messageUser: { backgroundColor: '#f7fbff', borderColor: '#f7fbff' },
  messageFailed: { borderColor: '#4c1d19', backgroundColor: '#140807' },
  messageText: { color: '#e8e8e8', fontSize: 15, lineHeight: 22 },
  messageTextUser: { color: '#050505' },
  messageMeta: { color: '#727272', fontSize: 10, textTransform: 'uppercase', letterSpacing: 1 },
  attachmentPill: { alignSelf: 'flex-start', maxWidth: '100%', minHeight: 30, borderRadius: 8, borderWidth: 1, borderColor: '#24444d', backgroundColor: '#06161a', paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 7 },
  attachmentPillText: { color: '#d9fbff', fontSize: 12, fontWeight: '800', flexShrink: 1 },
  inputDock: {
    marginHorizontal: 18,
    marginBottom: 10,
    paddingBottom: 18,
    transform: [{ translateY: -22 }],
    backgroundColor: 'rgba(5, 10, 13, 0.68)',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(125, 249, 255, 0.18)',
    shadowColor: '#7df9ff',
    shadowOpacity: 0.14,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    overflow: 'hidden'
  },
  attachTray: { marginHorizontal: 12, marginTop: 10, marginBottom: 8, borderWidth: 1, borderColor: '#17303a', borderRadius: 18, backgroundColor: 'rgba(6, 16, 20, 0.88)', padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  attachAction: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: '#1f3b45', backgroundColor: '#08191f', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  attachActionText: { color: '#eefeff', fontSize: 12, fontWeight: '900' },
  composer: { height: 64, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(5, 10, 13, 0.38)' },
  composerInput: { flex: 1, maxHeight: 42, minHeight: 42, color: '#fff', borderRadius: 22, borderWidth: 1, borderColor: 'rgba(125,249,255,0.14)', paddingHorizontal: 14, paddingVertical: Platform.OS === 'ios' ? 10 : 9, backgroundColor: 'rgba(7, 16, 20, 0.62)', fontSize: 16, lineHeight: 21 },
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 20, flexDirection: 'row' },
  overlayShade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.68)' },
  leftDrawer: { width: '84%', maxWidth: 360, height: '100%', backgroundColor: '#070706', borderRightWidth: 1, borderRightColor: '#282824', padding: 14, paddingTop: Platform.OS === 'ios' ? 54 : 24 },
  opsDrawer: { position: 'absolute', right: 0, width: '92%', maxWidth: 420, height: '100%', backgroundColor: '#070706', borderLeftWidth: 1, borderLeftColor: '#282824', padding: 14, paddingTop: Platform.OS === 'ios' ? 54 : 24 },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 8 },
  drawerTitle: { color: '#fff', fontSize: 20, fontWeight: '900' },
  threadRow: { borderRadius: 8, borderWidth: 1, borderColor: '#242420', padding: 12, marginBottom: 10, backgroundColor: '#0b0b0a', gap: 8 },
  threadActive: { backgroundColor: '#f7f4ec', borderColor: '#f7f4ec' },
  threadTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  threadTitle: { color: '#f2f2f2', fontSize: 14, fontWeight: '800' },
  threadTitleActive: { color: '#050505' },
  threadMeta: { color: '#777', fontSize: 11 },
  threadMetaActive: { color: '#333' },
  threadActions: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  typingBubble: { maxWidth: '78%', borderWidth: 1, borderColor: '#1e343d', borderRadius: 8, paddingHorizontal: 13, paddingVertical: 11, backgroundColor: '#061014', flexDirection: 'row', alignItems: 'center', gap: 8 },
  typingText: { color: '#d8f8fb', fontSize: 13, fontWeight: '700', flexShrink: 1 },
  typingDots: { color: '#777', fontSize: 18, fontWeight: '900', marginTop: -5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  section: { marginTop: 18, gap: 9 },
  sectionTitle: { color: '#fff', fontSize: 13, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1.2 },
  agentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  agentPill: { borderRadius: 8, borderWidth: 1, borderColor: '#242424', paddingHorizontal: 10, paddingVertical: 8 },
  agentPillActive: { backgroundColor: '#fff', borderColor: '#fff' },
  agentText: { color: '#aaa', fontSize: 11, fontWeight: '900' },
  agentTextActive: { color: '#000' },
  opsItem: { borderRadius: 8, borderWidth: 1, borderColor: '#222', padding: 12, backgroundColor: '#080808', gap: 8 },
  opsTitle: { color: '#f1f1f1', fontSize: 14, fontWeight: '800' },
  opsSub: { color: '#858585', fontSize: 12, lineHeight: 18 },
  eventRow: { borderLeftWidth: 2, borderLeftColor: '#333', paddingLeft: 10, paddingVertical: 7 },
  eventType: { color: '#8d8d8d', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1 },
  eventText: { color: '#ddd', fontSize: 13, marginTop: 3 }
});
