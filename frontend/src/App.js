import React, { useState, useCallback, useRef, useEffect } from 'react';
import './App.css';
import Navbar from './component/Navbar/Navbar';
import PlasmaOrb from './component/Navbar/blob';
import Terminal from './component/Terminal/Terminal';
import JarvisHUD from './component/HUD/JarvisHUD';
import V2ControlCenter from './component/V2ControlCenter/V2ControlCenter';
import MemoryManager from './utils/MemoryManager';

const FALLBACK_STREAM_EVENTS = [
  'ack',
  'thinking',
  'task_progress',
  'tool_start',
  'tool_result',
  'partial_response',
  'task_complete',
  'task_error'
];

const STREAM_READ_TIMEOUT_MS = 20000;
const COMMAND_DEDUPE_WINDOW_MS = 1800;
const PROGRESSIVE_LINES = [
  'Just pulling the details.',
  'Working through it.',
  'Almost there.',
  'Finalizing this.'
];
const SUNDAY_VOICE_PROFILE = {
  voice: 'af_bella',
  fallbackVoice: 'af_heart',
  ackSpeed: 1.18,
  shortReplySpeed: 1.08,
  replySpeed: 1.02,
  maxSpokenSegmentChars: 760,
  ackTtsTimeoutMs: 2600,
  localTtsTimeoutMs: 22000,
  speechHeartbeatMs: 850,
  playbackGuardPaddingMs: 7000,
  playbackUnknownDurationMs: 90000,
  pronunciation: {
    SUNDAY: 'Sunday',
    STT: 'speech to text',
    TTS: 'text to speech',
    Ollama: 'oh llama',
    Kokoro: 'koh koh roh',
    WhatsApp: 'WhatsApp'
  }
};

function App() {
  const [blobConfig, setBlobConfig] = useState(() => {
    const saved = localStorage.getItem('blobConfig');
    if (saved) return JSON.parse(saved);
    return { hue: 280, size: 1, sensitivity: 1, position: { x: 0, y: 0 }, lang: 'en-US' };
  });

  const [isDragMode, setIsDragMode] = useState(false);
  const [isMicEnabled, setIsMicEnabled] = useState(() => {
    const saved = localStorage.getItem('sundayMicEnabled');
    return saved == null ? true : saved === 'true';
  });
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [assistantStatus, setAssistantStatus] = useState('');
  const [assistantReply, setAssistantReply] = useState('');
  const [assistantPhase, setAssistantPhase] = useState('idle');
  const [chatHistory, setChatHistory] = useState([]);
  const [currentSession] = useState("Awaiting instructions");
  const [isAwake, setIsAwake] = useState(false);
  const [currentAgent, setCurrentAgent] = useState(null);
  const [currentModel, setCurrentModel] = useState(null);
  const [currentTaskId, setCurrentTaskId] = useState(null);
  const [pendingConfirmation, setPendingConfirmation] = useState(null);
  const [micToggleRequestId, setMicToggleRequestId] = useState(0);
  const [showV2ControlCenter, setShowV2ControlCenter] = useState(false);
  const [voiceCapabilities, setVoiceCapabilities] = useState({
    localSttReady: false,
    localTtsReady: false,
    checked: false
  });
  const notesCacheRef = useRef({ value: '', expiresAt: 0 });

  // PRODUCTION STALE-CLOSURE BYPASS: 
  // Speech listeners heavily trap variable closures on initial mount. We MUST use a sync Ref to track live chatHistory.
  const chatHistoryRef = useRef(chatHistory);
  const currentSessionRef = useRef(currentSession);
  const currentAgentRef = useRef(currentAgent);
  const isAwakeRef = useRef(isAwake);
  const isListeningRef = useRef(isListening);
  const isMicEnabledRef = useRef(isMicEnabled);
  const assistantPhaseRef = useRef(assistantPhase);
  const chatContractRef = useRef(null);
  const chatContractLoadRef = useRef(null);
  const activeRequestRef = useRef({ id: 0, controller: null, active: false });
  const recentCommandRef = useRef({ text: '', timestamp: 0 });
  const activeSpeechRef = useRef({ audio: null, controller: null, promise: Promise.resolve(), mode: null, token: 0 });
  const interactionRef = useRef({ timer: null, lastFeedbackAt: 0, ackAt: 0, requestId: 0, progressIndex: 0 });
  const speechAudioContextRef = useRef(null);
  const speechAudioSourceRef = useRef(null);
  const streamSpeechRef = useRef({ requestId: 0, spokenLength: 0, started: false });

  const postVoiceFlightEvent = useCallback((event = {}) => {
    const payload = {
      ...event,
      transcript: event.transcript || transcript || '',
      model: event.model || currentModel || null,
      route: event.route || currentAgentRef.current || null
    };

    try {
      const body = JSON.stringify(payload);
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'application/json' });
        navigator.sendBeacon('http://localhost:3001/api/reliability/voice-flight', blob);
        return;
      }
    } catch (error) {}

    fetch('http://localhost:3001/api/reliability/voice-flight', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => null);
  }, [currentModel, transcript]);

  const setSpeakingState = useCallback((nextState) => {
    const payload = typeof nextState === 'object' && nextState !== null
      ? nextState
      : { active: Boolean(nextState) };

    if (typeof window !== 'undefined') {
      window.__SUNDAY_SPEAKING__ = {
        active: Boolean(payload.active),
        pending: Boolean(payload.pending),
        mode: payload.mode || null,
        token: Number(payload.token || 0),
        requestId: Number(payload.requestId || activeRequestRef.current.id || 0),
        updatedAt: Date.now()
      };
    }
  }, []);

  const fetchWithQuickRetry = useCallback(async (url, options = {}, retryOptions = {}) => {
    const {
      retries = 1,
      retryDelayMs = 250
    } = retryOptions;

    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await fetch(url, options);
      } catch (error) {
        if (error?.name === 'AbortError') {
          throw error;
        }

        lastError = error;
        if (attempt >= retries) {
          break;
        }

        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
      }
    }

    throw lastError || new Error('Local request failed');
  }, []);

  const refreshVoiceCapabilities = useCallback(async () => {
    try {
      const response = await fetchWithQuickRetry('http://localhost:3001/api/voice/dependencies', {}, {
        retries: 1,
        retryDelayMs: 300
      });
      const payload = await response.json();
      const nextCapabilities = {
        localSttReady: Boolean(payload?.preferred?.fasterWhisper),
        localTtsReady: Boolean(payload?.preferred?.kokoro),
        checked: true
      };
      setVoiceCapabilities(nextCapabilities);
      return nextCapabilities;
    } catch (error) {
      const fallbackCapabilities = {
        localSttReady: false,
        localTtsReady: false,
        checked: true
      };
      setVoiceCapabilities(fallbackCapabilities);
      return fallbackCapabilities;
    }
  }, [fetchWithQuickRetry]);

  useEffect(() => {
    localStorage.setItem('sundayMicEnabled', String(isMicEnabled));
  }, [isMicEnabled]);

  useEffect(() => {
    chatHistoryRef.current = chatHistory;
    currentSessionRef.current = currentSession;
    currentAgentRef.current = currentAgent;
    isAwakeRef.current = isAwake;
    isListeningRef.current = isListening;
    isMicEnabledRef.current = isMicEnabled;
    assistantPhaseRef.current = assistantPhase;
  }, [chatHistory, currentSession, currentAgent, isAwake, isListening, isMicEnabled, assistantPhase]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer = null;

    const runCheck = async () => {
      const nextCapabilities = await refreshVoiceCapabilities();
      if (cancelled) {
        return;
      }

      setVoiceCapabilities(nextCapabilities);

      if (!nextCapabilities.localSttReady && !nextCapabilities.localTtsReady) {
        retryTimer = setTimeout(runCheck, 2500);
      }
    };

    runCheck();

    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [refreshVoiceCapabilities]);

  useEffect(() => {
    if (isMicEnabled) {
      refreshVoiceCapabilities().catch(() => null);
    }
  }, [isMicEnabled, refreshVoiceCapabilities]);

  const ensureSpeechAudioContext = useCallback(async () => {
    if (typeof window === 'undefined') {
      throw new Error('Window is not available for audio playback.');
    }

    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) {
      throw new Error('Web Audio is not available in this browser.');
    }

    if (!speechAudioContextRef.current || speechAudioContextRef.current.state === 'closed') {
      speechAudioContextRef.current = new AudioContextCtor();
    }

    if (speechAudioContextRef.current.state === 'suspended' && speechAudioContextRef.current.resume) {
      await speechAudioContextRef.current.resume();
    }

    return speechAudioContextRef.current;
  }, []);

  useEffect(() => {
    const unlockAudio = () => {
      ensureSpeechAudioContext().catch(() => null);
    };

    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('touchend', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio);

    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('touchend', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, [ensureSpeechAudioContext]);

  const stopSpeechPlayback = useCallback((reason = 'manual') => {
    const hadActiveSpeech = Boolean(activeSpeechRef.current.audio || activeSpeechRef.current.controller || activeSpeechRef.current.mode);
    const nextToken = activeSpeechRef.current.token + 1;
    setSpeakingState({
      active: false,
      pending: false,
      mode: null,
      token: nextToken,
      requestId: activeRequestRef.current.id
    });
    if ('speechSynthesis' in window && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      window.speechSynthesis.cancel();
    }

    if (speechAudioSourceRef.current) {
      try {
        speechAudioSourceRef.current.stop(0);
      } catch (error) {}
      try {
        speechAudioSourceRef.current.disconnect();
      } catch (error) {}
      speechAudioSourceRef.current = null;
    }

    const activeSpeech = activeSpeechRef.current;
    if (activeSpeech.controller) {
      try {
        activeSpeech.controller.abort();
      } catch (error) {}
    }
    if (activeSpeech.audio) {
      try {
        activeSpeech.audio.pause();
        activeSpeech.audio.src = '';
      } catch (error) {}
      try {
        if (activeSpeech.audio._objectUrl) {
          URL.revokeObjectURL(activeSpeech.audio._objectUrl);
        }
      } catch (error) {}
    }

    activeSpeechRef.current = {
      audio: null,
      controller: null,
      promise: Promise.resolve(),
      mode: null,
      token: nextToken
    };
    if (hadActiveSpeech && reason !== 'replace') {
      postVoiceFlightEvent({
        eventType: 'speech_interrupted',
        interrupted: true
      });
    }
  }, [postVoiceFlightEvent, setSpeakingState]);

  useEffect(() => () => {
    stopSpeechPlayback();
  }, [stopSpeechPlayback]);

  useEffect(() => {
    const handleBargeIn = () => {
      stopSpeechPlayback();
    };

    window.addEventListener('sunday-voice-barge-in', handleBargeIn);
    return () => window.removeEventListener('sunday-voice-barge-in', handleBargeIn);
  }, [stopSpeechPlayback]);

  const clearInteractionWatchdog = useCallback(() => {
    if (interactionRef.current.timer) {
      clearInterval(interactionRef.current.timer);
      interactionRef.current.timer = null;
    }
  }, []);

  const markInteractionFeedback = useCallback(() => {
    interactionRef.current.lastFeedbackAt = Date.now();
  }, []);

  const startInteractionWatchdog = useCallback((requestId) => {
    clearInteractionWatchdog();
    interactionRef.current = {
      timer: null,
      lastFeedbackAt: Date.now(),
      ackAt: Date.now(),
      requestId,
      progressIndex: 0
    };

    interactionRef.current.timer = setInterval(() => {
      if (!activeRequestRef.current.active || activeRequestRef.current.id !== requestId) {
        return;
      }

      if (!['acknowledging', 'processing', 'replying'].includes(assistantPhaseRef.current)) {
        return;
      }

      const now = Date.now();
      if (now - interactionRef.current.lastFeedbackAt < 1200) {
        return;
      }

      const line = PROGRESSIVE_LINES[interactionRef.current.progressIndex % PROGRESSIVE_LINES.length];
      interactionRef.current.progressIndex += 1;
      interactionRef.current.lastFeedbackAt = now;
      setAssistantStatus(line);
      if (assistantPhaseRef.current === 'acknowledging') {
        setAssistantPhase('processing');
      }
    }, 250);
  }, [clearInteractionWatchdog]);

  const triggerTTS = useCallback((textToSpeak, mode = 'reply') => {
    const prepareSpeechText = (rawText) => {
      const applyPronunciation = (value) => {
        let nextValue = value;
        Object.entries(SUNDAY_VOICE_PROFILE.pronunciation).forEach(([source, target]) => {
          nextValue = nextValue.replace(new RegExp(`\\b${source}\\b`, 'gi'), target);
        });
        return nextValue;
      };

      const normalized = applyPronunciation(String(rawText || ''))
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\/Users\/[^\s]+/g, 'that path')
        .replace(/\b([A-Z]:\\[^\s]+)/g, 'that path')
        .replace(/[_*#>-]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([.,!?;:])/g, '$1')
        .trim();

      if (!normalized) {
        return '';
      }

      const withNaturalEnding = /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
      return withNaturalEnding;
    };

    const spokenText = prepareSpeechText(textToSpeak);
    const speechStartMs = Date.now();
    const shouldQueueBehindReply = mode !== 'ack' && activeSpeechRef.current.mode === 'reply';
    const speechToken = shouldQueueBehindReply
      ? activeSpeechRef.current.token
      : activeSpeechRef.current.token + 1;
    const splitSpeechSegments = (value = '') => {
      const text = String(value || '').trim();
      if (!text) {
        return [];
      }

      const sentences = text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [text];
      const segments = [];
      let current = '';
      for (const sentence of sentences) {
        const next = sentence.trim();
        if (!next) {
          continue;
        }

        if ((current ? `${current} ${next}` : next).length <= SUNDAY_VOICE_PROFILE.maxSpokenSegmentChars) {
          current = current ? `${current} ${next}` : next;
          continue;
        }

        if (current) {
          segments.push(current);
        }
        if (next.length <= SUNDAY_VOICE_PROFILE.maxSpokenSegmentChars) {
          current = next;
        } else {
          const parts = next.match(new RegExp(`.{1,${SUNDAY_VOICE_PROFILE.maxSpokenSegmentChars}}(?:\\s|$)`, 'g')) || [next];
          segments.push(...parts.map((part) => part.trim()).filter(Boolean));
          current = '';
        }
      }

      if (current) {
        segments.push(current);
      }
      return segments;
    };

    const getSpeechSpeed = (segmentText = spokenText) => {
      if (mode === 'ack') {
        return SUNDAY_VOICE_PROFILE.ackSpeed;
      }

      const wordCount = segmentText.split(/\s+/).filter(Boolean).length;
      if (wordCount <= 12) {
        return SUNDAY_VOICE_PROFILE.shortReplySpeed;
      }
      if (wordCount <= 28) {
        return 1.22;
      }
      return SUNDAY_VOICE_PROFILE.replySpeed;
    };

    const updateSpeechActivity = (state = {}) => {
      if (activeSpeechRef.current.token !== speechToken) {
        return;
      }

      setSpeakingState({
        active: state.active !== false,
        pending: Boolean(state.pending),
        mode,
        token: speechToken,
        requestId: activeRequestRef.current.id,
        ...state
      });
    };

    const releaseAudioElement = (audioElement) => {
      if (!audioElement) {
        return;
      }

      try {
        audioElement.pause();
      } catch (error) {}

      try {
        audioElement.src = '';
      } catch (error) {}

      try {
        if (audioElement._objectUrl) {
          URL.revokeObjectURL(audioElement._objectUrl);
        }
      } catch (error) {}
    };

    const speakWithHtmlAudio = async (byteArray, audioType, controller, segmentText = spokenText, expectedDurationMs = null) => {
      const audioBlob = new Blob([byteArray], { type: audioType || 'audio/wav' });
      const objectUrl = URL.createObjectURL(audioBlob);
      const audioElement = new Audio(objectUrl);
      audioElement.preload = 'auto';
      audioElement.playsInline = true;
      audioElement._objectUrl = objectUrl;
      audioElement.volume = 1;
      audioElement.muted = false;
      audioElement.currentTime = 0;

      activeSpeechRef.current.audio = audioElement;
      activeSpeechRef.current.controller = controller;

      await ensureSpeechAudioContext().catch(() => null);

      try {
        audioElement.load();

        await new Promise((resolve, reject) => {
          let didStart = false;
          let didFinish = false;
          let startTimer = null;
          let guardTimer = null;
          let heartbeatTimer = null;
          let lastProgressAt = Date.now();
          let lastCurrentTime = 0;
          let segmentStartedAt = null;
          const fallbackDurationMs = Math.min(
            SUNDAY_VOICE_PROFILE.playbackUnknownDurationMs,
            Math.max(12000, String(segmentText || '').split(/\s+/).filter(Boolean).length * 760)
          );
          const getGuardDurationMs = () => {
            const mediaDurationMs = Number.isFinite(audioElement.duration) && audioElement.duration > 0
              ? audioElement.duration * 1000
              : null;
            const measuredDurationMs = Number.isFinite(Number(expectedDurationMs)) && Number(expectedDurationMs) > 0
              ? Number(expectedDurationMs)
              : null;
            return (mediaDurationMs || measuredDurationMs || fallbackDurationMs) + SUNDAY_VOICE_PROFILE.playbackGuardPaddingMs;
          };

          const cleanup = () => {
            if (startTimer) clearTimeout(startTimer);
            if (guardTimer) clearTimeout(guardTimer);
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            audioElement.onloadedmetadata = null;
            audioElement.oncanplay = null;
            audioElement.onplay = null;
            audioElement.onplaying = null;
            audioElement.ontimeupdate = null;
            audioElement.onended = null;
            audioElement.onpause = null;
            audioElement.onerror = null;
            audioElement.onstalled = null;
            audioElement.onabort = null;
          };

          const finish = () => {
            if (didFinish) {
              return;
            }

            didFinish = true;
            cleanup();
            const speechDurationMs = didStart && segmentStartedAt ? Date.now() - segmentStartedAt : null;
            postVoiceFlightEvent({
              eventType: 'tts_segment_finished',
              speechDurationMs,
              cutoff: false
            });
            resolve();
          };

          const fail = (message) => {
            if (didFinish) {
              return;
            }

            didFinish = true;
            cleanup();
            postVoiceFlightEvent({
              eventType: 'tts_segment_failed',
              error: message,
              cutoff: didStart
            });
            reject(new Error(message));
          };

          const refreshGuard = () => {
            if (guardTimer) {
              clearTimeout(guardTimer);
            }
            guardTimer = setTimeout(() => {
              fail('HTML audio playback exceeded its safety window');
            }, getGuardDurationMs());
          };

          const markStarted = () => {
            if (didStart || didFinish) {
              return;
            }

            didStart = true;
            segmentStartedAt = Date.now();
            if (startTimer) clearTimeout(startTimer);
            lastProgressAt = Date.now();
            lastCurrentTime = audioElement.currentTime || 0;
            updateSpeechActivity({ active: true, pending: false });
            postVoiceFlightEvent({
              eventType: 'tts_first_audio',
              firstAudioMs: Date.now() - speechStartMs,
              cutoff: false
            });
            heartbeatTimer = setInterval(() => {
              if (didFinish) {
                return;
              }

              const currentTime = audioElement.currentTime || 0;
              if (currentTime !== lastCurrentTime) {
                lastCurrentTime = currentTime;
                lastProgressAt = Date.now();
              }

              updateSpeechActivity({ active: true, pending: false });
              if (Date.now() - lastProgressAt > 9000 && !audioElement.paused && !audioElement.ended) {
                fail('HTML audio playback stalled without progress');
              }
            }, SUNDAY_VOICE_PROFILE.speechHeartbeatMs);
            refreshGuard();
          };

          startTimer = setTimeout(() => {
            fail('HTML audio playback did not start');
          }, 2500);

          audioElement.onloadedmetadata = refreshGuard;
          audioElement.oncanplay = refreshGuard;
          audioElement.onplay = markStarted;
          audioElement.onplaying = markStarted;
          audioElement.ontimeupdate = () => {
            markStarted();
            lastCurrentTime = audioElement.currentTime || 0;
            lastProgressAt = Date.now();
          };
          audioElement.onended = finish;
          audioElement.onpause = () => {
            if (audioElement.ended) {
              finish();
            }
          };
          audioElement.onerror = () => fail('HTML audio playback failed');
          audioElement.onstalled = () => fail('HTML audio playback stalled');
          audioElement.onabort = () => fail('HTML audio playback aborted');

          const playAttempt = audioElement.play();
          if (playAttempt && typeof playAttempt.then === 'function') {
            playAttempt.then(() => {
              if (audioElement.readyState >= 2) {
                markStarted();
              }
            }).catch((error) => {
              fail(error?.message || 'HTML audio playback failed');
            });
          }
        });
      } finally {
        releaseAudioElement(audioElement);
        if (activeSpeechRef.current.token === speechToken && activeSpeechRef.current.audio === audioElement) {
          activeSpeechRef.current.audio = null;
        }
      }
    };

    const speakWithWebAudio = async (byteArray, controller) => {
      const audioContext = await ensureSpeechAudioContext();
      const decodedAudio = await audioContext.decodeAudioData(byteArray.buffer.slice(0));
      const sourceNode = audioContext.createBufferSource();
      sourceNode.buffer = decodedAudio;
      sourceNode.connect(audioContext.destination);
      speechAudioSourceRef.current = sourceNode;
      activeSpeechRef.current.controller = controller;

      await new Promise((resolve, reject) => {
        sourceNode.onended = () => {
          if (speechAudioSourceRef.current === sourceNode) {
            speechAudioSourceRef.current = null;
          }
          resolve();
        };

        try {
          updateSpeechActivity({ active: true, pending: false });
          sourceNode.start(0);
        } catch (error) {
          if (speechAudioSourceRef.current === sourceNode) {
            speechAudioSourceRef.current = null;
          }
          reject(error);
        }
      });
    };

    const synthesizeLocalAudio = async (segmentText) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = setTimeout(() => {
        if (controller) {
          controller.abort();
        }
      }, mode === 'ack' ? SUNDAY_VOICE_PROFILE.ackTtsTimeoutMs : SUNDAY_VOICE_PROFILE.localTtsTimeoutMs);

      updateSpeechActivity({ active: true, pending: true });

      try {
        const response = await fetchWithQuickRetry('http://localhost:3001/api/voice/synthesize', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify({
            text: segmentText,
            voice: SUNDAY_VOICE_PROFILE.voice,
            speed: getSpeechSpeed(segmentText)
          })
        }, {
          retries: 1,
          retryDelayMs: 220
        });

        if (!response.ok) {
          throw new Error(`Local synthesis HTTP ${response.status}`);
        }

        const payload = await response.json();
        if (!payload.success || !payload.audioBase64) {
          throw new Error(payload.error || 'Local synthesis failed');
        }

        const byteCharacters = atob(payload.audioBase64);
        const byteArray = new Uint8Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i += 1) {
          byteArray[i] = byteCharacters.charCodeAt(i);
        }

        return {
          byteArray,
          format: payload.format || 'audio/wav',
          durationMs: Number.isFinite(Number(payload.durationSec)) ? Number(payload.durationSec) * 1000 : null,
          controller,
          text: segmentText
        };
      } finally {
        clearTimeout(timeout);
      }
    };

    const playSynthesizedAudio = async (audioPayload) => {
      if (!audioPayload || !audioPayload.byteArray) {
        return;
      }

      try {
        await speakWithHtmlAudio(
          audioPayload.byteArray,
          audioPayload.format || 'audio/wav',
          audioPayload.controller,
          audioPayload.text,
          audioPayload.durationMs
        );
        return;
      } catch (htmlAudioError) {
        console.warn('HTML audio playback failed, retrying with Web Audio.', htmlAudioError);
      }

      await speakWithWebAudio(audioPayload.byteArray, audioPayload.controller);
    };

    const previousSpeech = activeSpeechRef.current;
    const runSpeech = async () => {
      if (!spokenText) {
        return;
      }

      if (mode === 'ack') {
        stopSpeechPlayback();
      } else {
        if (activeSpeechRef.current.mode === 'ack') {
          stopSpeechPlayback('replace');
        } else {
          try {
            await previousSpeech.promise;
          } catch (error) {}
        }
      }

      activeSpeechRef.current = {
        ...activeSpeechRef.current,
        audio: null,
        controller: null,
        mode,
        token: speechToken
      };

      const segments = splitSpeechSegments(spokenText);
      let nextAudioPromise = segments.length > 0
        ? synthesizeLocalAudio(segments[0])
        : null;

      for (let index = 0; index < segments.length; index += 1) {
        if (activeSpeechRef.current.token !== speechToken) {
          return;
        }

        try {
          const currentAudio = await nextAudioPromise;
          nextAudioPromise = index + 1 < segments.length
            ? synthesizeLocalAudio(segments[index + 1]).catch((error) => {
                console.warn('Kokoro speech synthesis skipped for preloaded segment.', error);
                return null;
              })
            : null;

          await playSynthesizedAudio(currentAudio);
        } catch (error) {
          console.warn('Kokoro speech synthesis skipped for segment.', error);
          nextAudioPromise = index + 1 < segments.length
            ? synthesizeLocalAudio(segments[index + 1]).catch(() => null)
            : null;
        }
      }
    };

    const speechPromise = runSpeech().catch((error) => {
      console.warn('Speech playback skipped.', error);
    }).finally(() => {
      if (activeSpeechRef.current.token !== speechToken) {
        return;
      }

      setSpeakingState({
        active: false,
        pending: false,
        mode: null,
        token: speechToken,
        requestId: activeRequestRef.current.id
      });
      activeSpeechRef.current.audio = null;
      activeSpeechRef.current.controller = null;
      activeSpeechRef.current.mode = null;
    });

    activeSpeechRef.current.token = speechToken;
    activeSpeechRef.current.promise = speechPromise;
    activeSpeechRef.current.mode = mode;
    return speechPromise;
  }, [ensureSpeechAudioContext, fetchWithQuickRetry, postVoiceFlightEvent, setSpeakingState, stopSpeechPlayback]);

  const chooseAcknowledgement = useCallback((text) => {
    const normalized = String(text || '').trim().toLowerCase();
    const pickVariant = (options = []) => {
      const hash = normalized.split('').reduce((total, char) => total + char.charCodeAt(0), 0);
      return options[hash % options.length] || options[0] || 'Checking that.';
    };

    if (!normalized) {
      return 'On it.';
    }

    if (/\b(open|close|quit|launch|delete|remove|uninstall|trash|visit|browse|go to|navigate)\b/.test(normalized)) {
      return pickVariant(['On it.', 'Handling it now.', 'Working on it.']);
    }

    if (/^\s*(remember|learn|save)\b/.test(normalized)) {
      return pickVariant(['Saving that.', 'I will remember that.', 'Got it.']);
    }

    if (/\b(code|function|script|program|component|class|api|database|bug|debug|fix|java|python|javascript|react|save it)\b/.test(normalized)) {
      return pickVariant(['Working on it.', 'Building it now.', 'On it.']);
    }

    return pickVariant(['On it.', 'Checking now.', 'Working on it.']);
  }, []);

  const saveConfig = useCallback(() => {
    localStorage.setItem('blobConfig', JSON.stringify(blobConfig));
    setIsDragMode(false);
  }, [blobConfig]);

  const requestMicToggle = useCallback(() => {
    setIsMicEnabled((current) => !current);
  }, []);

  useEffect(() => {
    setMicToggleRequestId((current) => current + 1);
  }, [isMicEnabled]);

  const handleVoiceStatus = useCallback((message) => {
    if (message) {
      clearInteractionWatchdog();
      const normalized = String(message).toLowerCase();
      const isFatal = /blocked|denied|not available|failed|problem/i.test(normalized)
        && !/keeping the local microphone path active/i.test(normalized);
      setAssistantPhase(isFatal ? 'error' : 'processing');
      setAssistantStatus(message);
      setAssistantReply('');
    }
  }, [clearInteractionWatchdog]);

  const extractPendingConfirmation = useCallback((agentResult) => {
    if (!agentResult || typeof agentResult !== 'object') {
      return null;
    }

    const nestedResult = agentResult.result || {};
    if (!nestedResult.requiresConfirmation) {
      return null;
    }

    const action = agentResult.action || {};
    const appName = nestedResult.appName || nestedResult.data?.appName || action.appName || null;
    const prompt = agentResult.response || nestedResult.message || 'Confirmation required.';

    return {
      agent: agentResult.agent || currentAgentRef.current || null,
      actionType: action.type || null,
      appName,
      prompt
    };
  }, []);

  const fetchWorkspaceNotes = useCallback(async () => {
    const now = Date.now();
    if (notesCacheRef.current.value && notesCacheRef.current.expiresAt > now) {
      return notesCacheRef.current.value;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 700) : null;

    try {
      const notesRes = await fetch('http://localhost:3001/api/notes', controller ? { signal: controller.signal } : undefined);
      const notesData = await notesRes.json();
      if (notesData.success && notesData.notes && notesData.notes.length > 0) {
        const workspaceNotes = "\nCURRENT WORKSPACE NOTES (You can read these to answer questions about user's notes):\n" + notesData.notes.map(n => `Title: ${n.title}\nContent: ${n.content}\n---`).join('\n') + "\n";
        notesCacheRef.current = {
          value: workspaceNotes,
          expiresAt: now + 30000
        };
        return workspaceNotes;
      }
    } catch (e) {
      console.warn("Could not fetch workspace notes for context.", e);
    } finally {
      if (timer) clearTimeout(timer);
    }

    return '';
  }, []);

  const normalizeVoiceCommand = useCallback((text) => {
    return String(text || '')
      .trim()
      .replace(/^(?:hey|hi|okay|ok)\s+(?:sunday|sundae|sundy)\b[\s,:-]*/i, '')
      .replace(/^(?:sunday|sundae|sundy)\b[\s,:-]*/i, '')
      .replace(/^(?:please\s+)?(?:can you|could you|would you|will you)\s+/i, '')
      .replace(/^please\s+/i, '')
      .replace(/\bfa(?:v|ve)?\b/gi, 'favorite')
      .replace(/\bcour\b/gi, 'color')
      .replace(/\bfree option for not taking\b/gi, 'free option for note taking')
      .replace(/\bnot taking app\b/gi, 'note taking app')
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const normalizeFastLaneInput = useCallback((text) => {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/\bsunday\b/g, ' ')
      .replace(/^(?:please\s+)?(?:can you|could you|would you|will you)\s+/i, '')
      .replace(/^please\s+/i, '')
      .replace(/[^a-z0-9' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const promoteSimpleMemoryLocally = useCallback((text = '') => {
    const normalized = String(text || '')
      .replace(/\bfa(?:v|ve)?\b/gi, 'favorite')
      .replace(/\bcour\b/gi, 'color')
      .replace(/\s+/g, ' ')
      .trim();

    const favoriteCodingMatch = normalized.match(/\bmy\s+favou?rite\s+coding\s+language\s+is\s+(.+)$/i);
    if (favoriteCodingMatch) {
      MemoryManager.savePreference(
        'favorite_coding_language',
        favoriteCodingMatch[1].replace(/[.!?]+$/, '').trim(),
        'voice-fast-memory'
      ).catch(() => null);
      return;
    }

    const codingMatch = normalized.match(/\bmy\s+coding\s+language\s+is\s+(.+)$/i);
    if (codingMatch) {
      MemoryManager.savePreference(
        'favorite_coding_language',
        codingMatch[1].replace(/[.!?]+$/, '').trim(),
        'voice-fast-memory'
      ).catch(() => null);
      return;
    }

    const nameCreatorMatch = normalized.match(/\bmy\s+name\s+is\s+(.+?)(?:\s+and\s+i\s+(?:created|made|built)\s+you|$)/i);
    if (nameCreatorMatch) {
      const name = nameCreatorMatch[1].replace(/[.!?]+$/, '').trim();
      if (name) {
        MemoryManager.savePreference('name', name, 'voice-fast-memory').catch(() => null);
      }
      if (/\bi\s+(?:created|made|built)\s+you\b/i.test(normalized)) {
        MemoryManager.savePreference('creator', name || 'the user', 'voice-fast-memory').catch(() => null);
      }
    }
  }, []);

  const shouldUseLightweightContext = useCallback((text) => {
    const normalized = normalizeFastLaneInput(text);
    if (!normalized || normalized.length > 90) {
      return false;
    }

    return /^(who|what|where|when|which|whats|what's|tell me|name|hi|hello|hey|good morning|good evening|good afternoon|how are you(?: doing| today)?|what's up|whats up|thanks|thank you)\b/.test(normalized);
  }, [normalizeFastLaneInput]);

  const buildSmartMemorySummary = useCallback((memory) => {
    const preferences = memory?.preferences || {};
    const facts = Array.isArray(memory?.facts) ? memory.facts : [];
    const getPreferenceValue = (key) => {
      const pref = preferences[key];
      if (!pref) {
        return null;
      }
      return pref && typeof pref === 'object' ? pref.value : pref;
    };

    const smartFacts = [];
    const userName = getPreferenceValue('name');
    const creator = getPreferenceValue('creator');
    if (userName) {
      smartFacts.push(`Your name is ${userName}.`);
    }
    if (creator) {
      smartFacts.push(creator === userName ? 'You created me, SUNDAY.' : `${creator} created me, SUNDAY.`);
    }

    Object.entries(preferences)
      .filter(([key]) => key.startsWith('favorite_'))
      .slice(0, 4)
      .forEach(([key, pref]) => {
        const value = pref && typeof pref === 'object' ? pref.value : pref;
        const label = key.replace(/^favorite_/, '').replace(/_/g, ' ');
        if (value) {
          smartFacts.push(`Your favorite ${label} is ${value}.`);
        }
      });

    facts
      .filter(Boolean)
      .slice(0, 3)
      .forEach((fact) => smartFacts.push(String(fact).replace(/\s+/g, ' ').trim()));

    if (smartFacts.length > 0) {
      return `Here is what I know about you: ${smartFacts.join(' ')}`;
    }

    return 'I do not have any reliable personal memory saved about you yet.';
  }, []);

  const getInstantKokoroReply = useCallback(async (text) => {
    const normalized = normalizeFastLaneInput(text);
    if (!normalized) {
      return null;
    }

    const greetingPrefix = '(?:hi|hello|hey|yo|good morning|good afternoon|good evening)';
    const howAreYouPattern = "(?:how are you|how're you|how are you doing|how are you today|how r you|how are things|how is it going|how's it going|hows it going|what is up|what's up|whats up)";
    const greetingHowAreYou = new RegExp(`^(?:${greetingPrefix}\\s+)?${howAreYouPattern}$`);

    if (/^(hi|hello|hey|good morning|good afternoon|good evening)$/.test(normalized)) {
      return 'I am here with you. Tell me what you need.';
    }

    if (greetingHowAreYou.test(normalized)) {
      return 'I am doing well and I am ready to help.';
    }

    if (/^(thanks|thank you|thank you so much|thanks so much)$/.test(normalized)) {
      return 'Always. I am right here when you need me.';
    }

    if (/^(what is photosynthesis|explain photosynthesis|tell me about photosynthesis)$/.test(normalized)) {
      return 'Photosynthesis is how plants use sunlight, water, and carbon dioxide to make food and release oxygen.';
    }

    if (/^(what do you know about me|what do you remember about me|tell me about me|who am i to you)$/.test(normalized)) {
      MemoryManager.clearCache();
      const memory = await MemoryManager.fetchMemory({ timeoutMs: 1000, cacheTtlMs: 1000 }).catch(() => MemoryManager.peekCachedMemory());
      return buildSmartMemorySummary(memory);
    }

    return null;
  }, [buildSmartMemorySummary, normalizeFastLaneInput]);

  const stripLegacyTags = useCallback((text) => {
    if (typeof text !== 'string') {
      return '';
    }

    return text
      .replace(/<THINK>[\s\S]*?<\/THINK>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/1\. Intent:[\s\S]*?(?:4\. Session Tracking:[^\n]*\n?|3\. Multi-step Planning:[^\n]*\n?)/gi, ' ')
      .replace(/\bHanding off to\s+\w+:\s*[^.]*\.?/gi, ' ')
      .replace(/\bIntent\s+"?[\w-]+"?\s+routed\s+to\s+\w+\s+agent\.?/gi, ' ')
      .replace(/\b(?:Rex|Nova|Dex|Nora|Ivy|Milo)\s+is\s+/g, "I'm ")
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const buildCanonicalAssistantReply = useCallback(({ rawReply, accumulatedReply, result }) => {
    const candidates = [
      result?.finalResponse,
      result?.response,
      accumulatedReply,
      rawReply
    ];

    for (const candidate of candidates) {
      const cleaned = stripLegacyTags(candidate || '');
      if (cleaned) {
        return cleaned;
      }
    }

    return 'Task completed.';
  }, [stripLegacyTags]);

  const humanizeLiveStatus = useCallback((payload = {}, route = null) => {
    const raw = stripLegacyTags(payload.content || '');
    if (!raw) {
      return '';
    }

    const event = String(payload.event || '').trim().toLowerCase();
    const agent = String(payload.agent || route?.agent || currentAgentRef.current || 'nova').trim().toLowerCase();
    const normalized = raw.toLowerCase();
    const lowerFirst = (value) => value ? `${value.charAt(0).toLowerCase()}${value.slice(1)}` : value;

    if (event === 'ack') {
      return raw;
    }

    if (event === 'thinking') {
      if (agent === 'dex') return "I'm building that now.";
      if (agent === 'rex') return "I'm taking care of your Mac.";
      if (agent === 'nora') return "I'm checking what I remember.";
      if (agent === 'ivy') return "I'm getting that ready.";
      if (agent === 'milo') return "I'm mapping that out.";
      return "I'm taking a closer look.";
    }

    if (agent === 'dex') {
      const creatingCodeMatch = normalized.match(/^creating\s+(.+?)\s+code\.?$/);
      if (creatingCodeMatch) {
        return `I'm building the ${creatingCodeMatch[1]} code.`;
      }
      if (normalized.includes('using fast project scaffold')) {
        return "I'm shaping the build.";
      }
      if (normalized.includes('saving file to sunday workspace')) {
        return "I'm saving it.";
      }
      if (normalized.startsWith('created ')) {
        return 'Created it for you.';
      }
    }

    if (agent === 'rex') {
      if (normalized.startsWith('opening ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('closing ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('launching ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('quitting ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('deleting ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
    }

    if (agent === 'nora') {
      if (normalized.includes('checking memory')) {
        return "I'm checking what I remember.";
      }
      if (normalized.startsWith('remembering ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
    }

    if (agent === 'ivy') {
      if (normalized.startsWith('drafting ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('preparing ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
    }

    if (agent === 'milo') {
      const stepMatch = raw.match(/^Step\s+(\d+):\s+(.+)$/i);
      if (stepMatch) {
        return `I'm on step ${stepMatch[1]}: ${stepMatch[2]}.`;
      }

      const completedStepMatch = raw.match(/^Completed step\s+(\d+):\s+(.+)$/i);
      if (completedStepMatch) {
        return `I finished step ${completedStepMatch[1]}: ${completedStepMatch[2]}.`;
      }
    }

    if (agent === 'nova') {
      if (normalized.startsWith('checking ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.startsWith('looking ')) {
        return `I'm ${lowerFirst(raw)}.`;
      }
      if (normalized.includes('taking a closer look')) {
        return "I'm taking a closer look.";
      }
    }

    if (normalized.startsWith('created ')) {
      return 'Created that for you.';
    }

    if (normalized.startsWith('opening ')) {
      return `I'm ${raw.charAt(0).toLowerCase()}${raw.slice(1)} for you.`;
    }

    if (normalized.startsWith('saving ')) {
      return `I'm ${raw.charAt(0).toLowerCase()}${raw.slice(1).replace(/\.\.\.$/, '.')}`;
    }

    return raw;
  }, [stripLegacyTags]);

  const loadChatContract = useCallback(async () => {
    if (chatContractRef.current) {
      return chatContractRef.current;
    }

    if (chatContractLoadRef.current) {
      return chatContractLoadRef.current;
    }

    chatContractLoadRef.current = (async () => {
      try {
        const response = await fetchWithQuickRetry('http://localhost:3001/api/chat/contract', {}, {
          retries: 1,
          retryDelayMs: 220
        });
        if (!response.ok) {
          throw new Error(`Contract endpoint failed with status ${response.status}`);
        }

        const payload = await response.json();
        const events = Array.isArray(payload.events) && payload.events.length > 0
          ? payload.events
          : FALLBACK_STREAM_EVENTS;

        const contract = {
          ...payload,
          events,
          eventSet: new Set(events)
        };

        chatContractRef.current = contract;
        return contract;
      } catch (error) {
        console.warn('Failed to load chat stream contract. Using fallback event list.', error);
        const fallback = {
          contract_version: 'fallback-local',
          events: FALLBACK_STREAM_EVENTS,
          eventSet: new Set(FALLBACK_STREAM_EVENTS)
        };
        chatContractRef.current = fallback;
        return fallback;
      } finally {
        chatContractLoadRef.current = null;
      }
    })();

    return chatContractLoadRef.current;
  }, [fetchWithQuickRetry]);

  useEffect(() => {
    loadChatContract();
  }, [loadChatContract]);

  const pickStreamSpeechLength = useCallback((text = '', alreadySpoken = 0) => {
    const remaining = String(text || '').slice(alreadySpoken);
    if (!remaining.trim()) {
      return alreadySpoken;
    }

    const sentenceMatches = [...remaining.matchAll(/[.!?](?=\s|$)/g)];
    if (sentenceMatches.length > 0) {
      const lastSentence = sentenceMatches[sentenceMatches.length - 1];
      const candidateLength = alreadySpoken + lastSentence.index + 1;
      if (candidateLength - alreadySpoken >= 20) {
        return candidateLength;
      }
    }

    const words = remaining.trim().split(/\s+/).filter(Boolean);
    if (words.length < 18) {
      return alreadySpoken;
    }

    const softBreakMatches = [...remaining.matchAll(/[,;:](?=\s|$)/g)];
    if (softBreakMatches.length > 0) {
      const lastSoftBreak = softBreakMatches[softBreakMatches.length - 1];
      if (lastSoftBreak.index > 140) {
        return alreadySpoken + lastSoftBreak.index + 1;
      }
    }

    const cutIndex = remaining.lastIndexOf(' ');
    if (cutIndex > 220) {
      return alreadySpoken + cutIndex;
    }

    return text.length;
  }, []);

  const maybeSpeakStreamingReply = useCallback(async (requestId, accumulatedReply, route) => {
    if (!requestId || streamSpeechRef.current.requestId !== requestId) {
      return;
    }

    if (streamSpeechRef.current.exactFinalOnly) {
      return;
    }

    const nextLength = pickStreamSpeechLength(accumulatedReply, streamSpeechRef.current.spokenLength);
    if (nextLength <= streamSpeechRef.current.spokenLength) {
      return;
    }

    const segment = stripLegacyTags(String(accumulatedReply || '').slice(streamSpeechRef.current.spokenLength, nextLength)).trim();
    streamSpeechRef.current.spokenLength = nextLength;
    if (!segment) {
      return;
    }

    streamSpeechRef.current.started = true;
    triggerTTS(segment, 'reply');
  }, [pickStreamSpeechLength, stripLegacyTags, triggerTTS]);

  const finalizeAssistantReply = useCallback(async ({ rawReply, accumulatedReply, commandBlock, route, result }) => {
    const displayReply = buildCanonicalAssistantReply({ rawReply, accumulatedReply, result });
    const ackElapsed = Date.now() - (interactionRef.current.ackAt || Date.now());
    if (ackElapsed < 220) {
      await new Promise((resolve) => setTimeout(resolve, 220 - ackElapsed));
    }

    if (result?.model) {
      setCurrentModel(result.model);
    }
    if (route?.agent) {
      setCurrentAgent(route.agent);
    }

    setChatHistory(prev => [...prev, { role: "assistant", content: displayReply }].slice(-10));
    setAssistantStatus('');
    setAssistantReply(displayReply);
    clearInteractionWatchdog();
    const spokenLength = streamSpeechRef.current.spokenLength || 0;
    const shouldReplayFullReply = streamSpeechRef.current.exactFinalOnly || spokenLength <= 0;
    const remainingReply = shouldReplayFullReply ? displayReply : displayReply.slice(spokenLength).trim();
    if (remainingReply) {
      setAssistantPhase('replying');
      await triggerTTS(remainingReply, 'reply');
    }
    setAssistantPhase('complete');
    await MemoryManager.logRecentTask(commandBlock);
    MemoryManager.fetchRoutineSuggestions({ limit: 1, minRepeats: 2 })
      .then((suggestions) => {
        const suggestion = suggestions[0];
        if (!suggestion || !suggestion.name) {
          return;
        }

        const normalizedCommand = String(commandBlock || '').toLowerCase().replace(/\s+/g, ' ').trim();
        const repeatedHere = (suggestion.examples || [])
          .some((example) => String(example || '').toLowerCase().replace(/\s+/g, ' ').trim() === normalizedCommand);
        if (repeatedHere) {
          setAssistantStatus(`Routine idea: I can save "${suggestion.description}" as ${suggestion.name}.`);
        }
      })
      .catch(() => null);
  }, [buildCanonicalAssistantReply, clearInteractionWatchdog, triggerTTS]);

  const handleFinalSpeech = async (text) => {
    if (!text.trim()) return;

    // PASSIVE WAKE-WORD FILTER
    const lowerText = text.toLowerCase().trim();
    
    // NATIVE VOICE KILL-SWITCH: Instant interruption logic
    if (["stop", "sunday stop", "stop talking", "shut up", "pause", "quiet", "cancel", "listen to me"].some(i => lowerText.includes(i))) {
      stopSpeechPlayback();
      setAssistantStatus('');
      setAssistantReply("Interrupted. I am listening.");
      setAssistantPhase('complete');
      return; 
    }

    const hasWakeWord = /\b(?:sunday|sundae|sundy)\b/i.test(lowerText);

    const allowDirectCommand = isMicEnabledRef.current || isListeningRef.current;

    // Manual mic mode should accept direct commands even without the wake word.
    if (!isAwakeRef.current && !hasWakeWord && !allowDirectCommand) return;

    let commandBlock = text.trim();
    if (hasWakeWord) {
      // Permanent Wake-Lock until explicit sleep command
      setIsAwake(true);
      
      // If the user *only* said 'Sunday' to wake her up, and no other words, gracefully acknowledge
      const stripped = lowerText
        .replace(/\b(?:hey|hi|okay|ok)\s+(?:sunday|sundae|sundy)\b/g, '')
        .replace(/\b(?:sunday|sundae|sundy)\b/g, '')
        .trim();
      if (!stripped || stripped.length < 2) {
        setAssistantStatus("Awaiting command...");
        setAssistantReply('');
        setAssistantPhase('idle');
        triggerTTS("I am listening.", 'ack');
        return;
      }

      commandBlock = normalizeVoiceCommand(text);
    } else {
      // If not awake, and no wake word, we already returned early above. 
      commandBlock = text.trim().replace(/\s+/g, ' ');
    }

    commandBlock = commandBlock.trim();
    if (!commandBlock) {
      setAssistantStatus("Awaiting command...");
      setAssistantReply('');
      setAssistantPhase('idle');
      triggerTTS("I am listening.", 'ack');
      return;
    }

    if (/^(remember|learn|save)\b/i.test(commandBlock)) {
      promoteSimpleMemoryLocally(commandBlock);
    }

    const normalizedCommandKey = commandBlock.toLowerCase().replace(/\s+/g, ' ').trim();
    const now = Date.now();
    if (
      recentCommandRef.current.text === normalizedCommandKey &&
      now - recentCommandRef.current.timestamp < COMMAND_DEDUPE_WINDOW_MS &&
      ['acknowledging', 'processing', 'replying'].includes(assistantPhase)
    ) {
      return;
    }
    recentCommandRef.current = {
      text: normalizedCommandKey,
      timestamp: now
    };

    if (/^(wake up|wake|listen|start listening|come back)$/i.test(commandBlock)) {
      setIsAwake(true);
      setAssistantStatus('');
      setAssistantReply('I am awake and listening.');
      setAssistantPhase('replying');
      await triggerTTS('I am awake and listening.', 'ack');
      setAssistantPhase('complete');
      return;
    }

    // NATIVE OS VOICE KILL-SWITCH
    if (commandBlock.toLowerCase() === "sleep" || commandBlock.toLowerCase() === "go to sleep") {
      setIsAwake(false);
      setAssistantStatus('');
      setAssistantReply("Powering down audio processors. Goodbye.");
      setAssistantPhase('complete');
      triggerTTS("Powering down audio processors. Goodbye.", 'reply');
      setTimeout(() => window.dispatchEvent(new Event('sunday-sleep-command')), 3500);
      return;
    }

    const instantKokoroReply = await getInstantKokoroReply(commandBlock);
    if (instantKokoroReply) {
      setAssistantStatus('');
      setAssistantReply(instantKokoroReply);
      setAssistantPhase('replying');
      setTranscript(commandBlock);
      setChatHistory(prev => [...prev, { role: "user", content: commandBlock }, { role: "assistant", content: instantKokoroReply }].slice(-10));
      await triggerTTS(instantKokoroReply, 'reply');
      setAssistantPhase('complete');
      MemoryManager.logRecentTask(commandBlock)
        .then(() => MemoryManager.fetchRoutineSuggestions({ limit: 1, minRepeats: 2 }))
        .then((suggestions) => {
          const suggestion = suggestions[0];
          if (suggestion?.examples?.some((example) => String(example || '').toLowerCase().trim() === commandBlock.toLowerCase().trim())) {
            setAssistantStatus(`Routine idea: I can save "${suggestion.description}" as ${suggestion.name}.`);
          }
        })
        .catch(() => null);
      return;
    }

    // Force synchronize the current history from the Ref to entirely bypass stale listener enclosures
    const currentHistory = chatHistoryRef.current;

    // Update local short-term history using ONLY the extracted command block
    let newHistory = [...currentHistory, { role: "user", content: commandBlock }].slice(-10);

    // Prevent Groq API HTTP 400 crashes by ensuring the truncated history array never starts natively with an 'assistant' role
    if (newHistory.length > 0 && newHistory[0].role === 'assistant') {
      newHistory.shift();
    }

    setChatHistory(newHistory);

    if (activeRequestRef.current.controller) {
      try {
        activeRequestRef.current.controller.abort();
      } catch (error) {}
    }

    const requestId = activeRequestRef.current.id + 1;
    const requestController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeRequestRef.current = {
      id: requestId,
      controller: requestController,
      active: true
    };
    streamSpeechRef.current = {
      requestId,
      spokenLength: 0,
      started: false,
      exactFinalOnly: false
    };

    const acknowledgement = chooseAcknowledgement(commandBlock);
    setAssistantReply('');
    setAssistantStatus(acknowledgement);
    setAssistantPhase('acknowledging');
    setPendingConfirmation(null);
    setCurrentTaskId(null);
    setTranscript(commandBlock);
    triggerTTS(acknowledgement, 'ack');
    markInteractionFeedback();
    startInteractionWatchdog(requestId);

    try {
      const lightweightContext = shouldUseLightweightContext(commandBlock);
      const cachedMemory = lightweightContext ? MemoryManager.getDefaultMemory() : MemoryManager.peekCachedMemory();
      const cachedWorkspaceNotes = (!lightweightContext && notesCacheRef.current.value && notesCacheRef.current.expiresAt > Date.now())
        ? notesCacheRef.current.value
        : '';
      const memoryContext = lightweightContext ? '' : MemoryManager.formatMemoryForPrompt(cachedMemory);
      const streamContractPromise = loadChatContract();
      const backgroundContextWarmup = lightweightContext
        ? Promise.resolve(null)
        : Promise.all([
            MemoryManager.fetchMemory({ timeoutMs: 250 }).catch(() => MemoryManager.getDefaultMemory()),
            fetchWorkspaceNotes().catch(() => '')
          ]);

      const response = await fetchWithQuickRetry('http://localhost:3001/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        signal: requestController ? requestController.signal : undefined,
        body: JSON.stringify({
          input: commandBlock,
          context: {
            currentSession: currentSessionRef.current,
            currentAgent: currentAgentRef.current,
            inputMode: 'voice',
            workspaceNotes: cachedWorkspaceNotes,
            memoryContext: memoryContext,
            chatHistory: newHistory
          }
        })
      }, {
        retries: 1,
        retryDelayMs: 300
      });

      void backgroundContextWarmup;
      let streamContract = chatContractRef.current || {
        contract_version: 'fallback-local',
        eventSet: new Set(FALLBACK_STREAM_EVENTS)
      };
      void streamContractPromise.then((loadedContract) => {
        if (loadedContract) {
          streamContract = loadedContract;
        }
      }).catch(() => null);
      const knownEvents = streamContract.eventSet || new Set(FALLBACK_STREAM_EVENTS);
      if (!response.ok || !response.body) {
        throw new Error(`Chat stream failed with status ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulatedReply = '';
      let latestRoute = null;
      let latestResult = null;
      let completed = false;

      const handleEvent = async (payload) => {
        if (!payload || typeof payload !== 'object') {
          return;
        }

        if (activeRequestRef.current.id !== requestId) {
          return;
        }

        if (!knownEvents.has(payload.event)) {
          console.warn('Ignoring unknown stream event:', payload.event);
          return;
        }

        if (
          payload.contract_version &&
          streamContract.contract_version &&
          streamContract.contract_version !== 'fallback-local' &&
          payload.contract_version !== streamContract.contract_version
        ) {
          console.warn('Stream contract version mismatch:', payload.contract_version, streamContract.contract_version);
        }

        if (payload.task_id) {
          setCurrentTaskId(payload.task_id);
        }
        if (payload.agent) {
          setCurrentAgent(payload.agent);
        }
        if (payload.model) {
          setCurrentModel(payload.model);
        }

        if (payload.route) {
          latestRoute = payload.route;
        }
        if (payload.result) {
          latestResult = payload.result;
        }

        if (payload.event === 'ack' || payload.event === 'thinking') {
          const statusMessage = humanizeLiveStatus(payload, payload.route || latestRoute);
          if (statusMessage) {
            setAssistantStatus(statusMessage);
            setAssistantPhase(payload.event === 'ack' ? 'acknowledging' : 'processing');
            markInteractionFeedback();
          }
          return;
        }

        if (payload.event === 'tool_start' || payload.event === 'tool_result' || payload.event === 'task_progress') {
          const statusMessage = humanizeLiveStatus(payload, payload.route || latestRoute);
          if (statusMessage) {
            setAssistantStatus(statusMessage);
            setAssistantPhase('processing');
            markInteractionFeedback();
          }
          return;
        }

        if (payload.event === 'partial_response') {
          accumulatedReply += payload.content || '';
          setAssistantReply(stripLegacyTags(accumulatedReply) || accumulatedReply);
          setAssistantPhase('replying');
          markInteractionFeedback();
          if (!payload.synthetic_chunk) {
            void maybeSpeakStreamingReply(requestId, accumulatedReply, payload.route || latestRoute);
          }
          return;
        }

        if (payload.event === 'task_complete') {
          const completedResult = payload.result || latestResult;
          completed = true;
          setPendingConfirmation(extractPendingConfirmation(completedResult));
          await finalizeAssistantReply({
            rawReply: payload.content,
            accumulatedReply,
            commandBlock,
            route: payload.route || latestRoute,
            result: completedResult
          });
          return;
        }

        if (payload.event === 'task_error') {
          throw new Error(stripLegacyTags(payload.content || '') || 'Task failed');
        }
      };

      while (true) {
        if (requestController?.signal?.aborted) {
          throw new DOMException('Superseded request', 'AbortError');
        }

        let readTimeout = null;
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            readTimeout = setTimeout(() => {
              reject(new Error('SUNDAY stopped responding. Please try again.'));
            }, STREAM_READ_TIMEOUT_MS);
          })
        ]);
        if (readTimeout) {
          clearTimeout(readTimeout);
        }
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const packets = buffer.split('\n\n');
        buffer = packets.pop() || '';

        for (const packet of packets) {
          const dataLine = packet.split('\n').find(line => line.startsWith('data: '));
          if (!dataLine) continue;

          const payload = JSON.parse(dataLine.slice(6));
          await handleEvent(payload);
        }
      }

      if (!completed && activeRequestRef.current.id === requestId) {
        if (accumulatedReply.trim() || latestResult || latestRoute) {
          await finalizeAssistantReply({
            rawReply: '',
            accumulatedReply,
            commandBlock,
            route: latestRoute,
            result: latestResult
          });
        } else {
          throw new Error('SUNDAY stopped responding. Please try again.');
        }
      }

    } catch (err) {
      if (err?.name === 'AbortError') {
        return;
      }
      console.error(err);
      const message = String(err?.message || err?.toString() || 'Unknown error');
      const isConnectionError = /load failed|failed to fetch|networkerror|network error/i.test(message);
      setAssistantStatus('');
      setAssistantReply(isConnectionError
        ? 'Backend connection failed. Please wait a moment and try again.'
        : `LLM Error: ${message}`);
      setAssistantPhase('error');
      clearInteractionWatchdog();
    } finally {
      if (activeRequestRef.current.id === requestId) {
        activeRequestRef.current = {
          id: requestId,
          controller: null,
          active: false
        };
      }
      clearInteractionWatchdog();
    }
  };

  return (
    <div className="App" style={{ '--theme-hue': blobConfig.hue }}>
      <JarvisHUD />
      <Navbar
        config={blobConfig}
        setConfig={setBlobConfig}
        isDragMode={isDragMode}
        setIsDragMode={setIsDragMode}
        saveConfig={saveConfig}
        micEnabled={isMicEnabled}
        isListening={isListening}
        assistantPhase={assistantPhase}
        onMicToggle={requestMicToggle}
        onV2ControlToggle={() => setShowV2ControlCenter((current) => !current)}
      />
      <V2ControlCenter
        open={showV2ControlCenter}
        onClose={() => setShowV2ControlCenter(false)}
      />
      <PlasmaOrb
        config={blobConfig}
        setConfig={setBlobConfig}
        isDragMode={isDragMode}
        onTranscriptUpdate={setTranscript}
        onTranscriptFinal={handleFinalSpeech}
        onListeningChange={setIsListening}
        onMicEnabledChange={setIsMicEnabled}
        onVoiceStatus={handleVoiceStatus}
        micEnabled={isMicEnabled}
        micToggleRequestId={micToggleRequestId}
        assistantPhase={assistantPhase}
        currentAgent={currentAgent}
        voiceCapabilities={voiceCapabilities}
      />
      <Terminal
        transcript={transcript}
        assistantStatus={assistantStatus}
        assistantReply={assistantReply}
        assistantPhase={assistantPhase}
        config={blobConfig}
        currentAgent={currentAgent}
        currentModel={currentModel}
        currentTaskId={currentTaskId}
        pendingConfirmation={pendingConfirmation}
        onConfirmationAccept={() => handleFinalSpeech('yes')}
        onConfirmationDecline={() => handleFinalSpeech('no')}
      />
    </div>
  );
}

export default App;
