import { useEffect, useRef, useState, useCallback, memo } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// ─── GLSL Noise ──────────────────────────────────────────────────────────────
const noiseFunctions = `
  vec3 mod289v3(vec3 x){return x-floor(x*(1./289.))*289.;}
  vec4 mod289v4(vec4 x){return x-floor(x*(1./289.))*289.;}
  vec4 permute(vec4 x){return mod289v4(((x*34.)+1.)*x);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
  float snoise(vec3 v){
    const vec2 C=vec2(1./6.,1./3.);
    const vec4 D=vec4(0.,.5,1.,2.);
    vec3 i=floor(v+dot(v,C.yyy));
    vec3 x0=v-i+dot(i,C.xxx);
    vec3 g=step(x0.yzx,x0.xyz);
    vec3 l=1.-g;
    vec3 i1=min(g.xyz,l.zxy);
    vec3 i2=max(g.xyz,l.zxy);
    vec3 x1=x0-i1+C.xxx;
    vec3 x2=x0-i2+C.yyy;
    vec3 x3=x0-D.yyy;
    i=mod289v3(i);
    vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
    float n_=0.142857142857;
    vec3 ns=n_*D.wyz-D.xzx;
    vec4 j=p-49.*floor(p*ns.z*ns.z);
    vec4 x_=floor(j*ns.z);
    vec4 y_=floor(j-7.*x_);
    vec4 x=x_*ns.x+ns.yyyy;
    vec4 y=y_*ns.x+ns.yyyy;
    vec4 h=1.-abs(x)-abs(y);
    vec4 b0=vec4(x.xy,y.xy);
    vec4 b1=vec4(x.zw,y.zw);
    vec4 s0=floor(b0)*2.+1.;
    vec4 s1=floor(b1)*2.+1.;
    vec4 sh=-step(h,vec4(0.));
    vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
    vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
    vec3 p0=vec3(a0.xy,h.x);
    vec3 p1=vec3(a0.zw,h.y);
    vec3 p2=vec3(a1.xy,h.z);
    vec3 p3=vec3(a1.zw,h.w);
    vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
    p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
    vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);
    m=m*m;
    return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
  }
  float fbm(vec3 p){
    float t=0.,a=.5,f=1.;
    for(int i=0;i<4;i++){t+=snoise(p*f)*a;a*=.5;f*=2.;}
    return t;
  }
`;

// ─── Shaders ─────────────────────────────────────────────────────────────────
const shellVS = `
  varying vec3 vNormal; varying vec3 vViewPosition;
  void main(){
    vNormal=normalize(normalMatrix*normal);
    vec4 mv=modelViewMatrix*vec4(position,1.);
    vViewPosition=-mv.xyz;
    gl_Position=projectionMatrix*mv;
  }`;

const shellFS = `
  varying vec3 vNormal; varying vec3 vViewPosition;
  uniform vec3 uColor; uniform float uOpacity;
  void main(){
    float f=pow(1.-dot(normalize(vNormal),normalize(vViewPosition)),2.5);
    gl_FragColor=vec4(uColor,f*uOpacity);
  }`;

const plasmaVS = `
  uniform float uTime; uniform float uMicLevel;
  varying vec3 vPosition; varying vec3 vNormal; varying vec3 vViewPosition;
  ${noiseFunctions}
  void main(){
    vPosition=position;
    vec3 p=position*0.9;
    float disp=uMicLevel*0.22*(snoise(p*3.+uTime*1.2)+0.5);
    vec3 displaced=position*(1.+disp);
    vNormal=normalize(normalMatrix*normal);
    vec4 mv=modelViewMatrix*vec4(displaced,1.);
    vViewPosition=-mv.xyz;
    gl_Position=projectionMatrix*mv;
  }`;

const plasmaFS = `
  uniform float uTime; uniform float uScale; uniform float uBrightness;
  uniform float uThreshold; uniform float uMicLevel;
  uniform vec3 uColorDeep; uniform vec3 uColorMid; uniform vec3 uColorBright;
  varying vec3 vPosition; varying vec3 vNormal; varying vec3 vViewPosition;
  ${noiseFunctions}
  void main(){
    float speed=1.+uMicLevel*3.;
    vec3 p=vPosition*uScale;
    vec3 q=vec3(
      fbm(p+vec3(0.,uTime*0.05*speed,0.)),
      fbm(p+vec3(5.2,1.3,2.8)+uTime*0.05*speed),
      fbm(p+vec3(2.2,8.4,.5)-uTime*0.02*speed)
    );
    float density=fbm(p+2.*q);
    float t=(density+0.4)*0.8;
    float thresh=uThreshold-uMicLevel*0.05;
    float alpha=smoothstep(thresh,0.7,t);
    vec3 cWhite=vec3(1.,0.9,1.);
    vec3 color=mix(uColorDeep,uColorMid,smoothstep(thresh,.45,t));
    color=mix(color,uColorBright,smoothstep(.45,.78,t));
    color=mix(color,cWhite,smoothstep(.78,1.,t));
    float brightBoost=1.+uMicLevel*1.3;
    float facing=dot(normalize(vNormal),normalize(vViewPosition));
    float depthFactor=(facing+1.)*.5;
    float finalAlpha=alpha*(0.02+0.98*depthFactor);
    gl_FragColor=vec4(color*uBrightness*brightBoost,finalAlpha);
  }`;

const particlesVS = `
  uniform float uTime; uniform float uMicLevel;
  attribute float aSize; varying float vAlpha;
  void main(){
    vec3 pos=position*(1.+uMicLevel*0.28);
    pos.y+=sin(uTime*.2+pos.x)*.02;
    pos.x+=cos(uTime*.15+pos.z)*.02;
    vec4 mv=modelViewMatrix*vec4(pos,1.);
    gl_Position=projectionMatrix*mv;
    gl_PointSize=(8.*aSize+4.)*(1.+uMicLevel*1.5)*(1./-mv.z);
    vAlpha=.7+.3*sin(uTime+aSize*10.);
  }`;

const particlesFS = `
  uniform vec3 uColor; varying float vAlpha;
  void main(){
    vec2 uv=gl_PointCoord-vec2(.5);
    if(length(uv)>.5)discard;
    float g=pow(1.-length(uv)*2.,1.8);
    gl_FragColor=vec4(uColor,g*vAlpha);
  }`;

// ─── Component ───────────────────────────────────────────────────────────────
const PlasmaOrb = memo(({ config, setConfig, isDragMode, onTranscriptUpdate, onTranscriptFinal, onListeningChange, onMicEnabledChange, onVoiceStatus, micEnabled, micToggleRequestId, assistantPhase = 'idle', currentAgent = null, voiceCapabilities = {} }) => {
    const mountRef = useRef(null);
    const configRef = useRef(config);
    const micEnabledRef = useRef(micEnabled);
    const assistantPhaseRef = useRef(assistantPhase);
    const currentAgentRef = useRef(currentAgent);
    const voiceCapabilitiesRef = useRef(voiceCapabilities);
    const matsRef = useRef({});

    useEffect(() => { configRef.current = config; }, [config]);
    useEffect(() => { micEnabledRef.current = micEnabled; }, [micEnabled]);
    useEffect(() => { assistantPhaseRef.current = assistantPhase; }, [assistantPhase]);
    useEffect(() => { currentAgentRef.current = currentAgent; }, [currentAgent]);
    useEffect(() => { voiceCapabilitiesRef.current = voiceCapabilities || {}; }, [voiceCapabilities]);

    const stateRef = useRef({
        micActive: false,
        micLevel: 0,
        analyser: null,
        dataArray: null,
        audioCtx: null,
        mediaStream: null,
        recognition: null,
        recognitionRunning: false,
        recognitionRestartTimer: null,
        recognitionRestartAttempts: 0,
        utteranceRecorder: null,
        recorderChunks: [],
        recorderMimeType: "",
        recorderStopReason: null,
        monitorTimer: null,
        speechActive: false,
        speechStartedAt: 0,
        lastSpeechAt: 0,
        lastUtteranceEndedAt: 0,
        transcribing: false,
        emptyTranscriptCount: 0,
        captureMode: "browser",
        manualStop: false,
        startingMic: false,
        lastFinalTranscript: '',
        lastFinalTranscriptAt: 0,
        bargeCandidateStartedAt: 0,
        lastBargeInAt: 0,
        micWarmUntil: 0,
        noiseFloor: 0.008,
        scaleTarget: 1,
        scaleCurrent: 1,
    });
    const [listening, setListening] = useState(false);

    const stopVoiceSystems = useCallback(async () => {
        const s = stateRef.current;
        s.manualStop = true;
        s.startingMic = false;
        s.micActive = false;

        if (s.recognitionRestartTimer) {
            clearTimeout(s.recognitionRestartTimer);
            s.recognitionRestartTimer = null;
        }
        if (s.monitorTimer) {
            clearInterval(s.monitorTimer);
            s.monitorTimer = null;
        }

        if (s.recognition) {
            try { s.recognition.onend = null; } catch (e) {}
            try { s.recognition.onerror = null; } catch (e) {}
            try { s.recognition.onresult = null; } catch (e) {}
            try { s.recognition.onstart = null; } catch (e) {}
            try { s.recognition.stop(); } catch (e) {}
            s.recognition = null;
        }

        if (s.utteranceRecorder) {
            try {
                if (s.utteranceRecorder.state !== "inactive") {
                    s.utteranceRecorder.stop();
                }
            } catch (e) {}
            s.utteranceRecorder = null;
        }

        if (s.mediaStream) {
            s.mediaStream.getTracks().forEach(track => track.stop());
            s.mediaStream = null;
        }

        if (s.audioCtx) {
            try { await s.audioCtx.close(); } catch (e) {}
            s.audioCtx = null;
        }

        s.analyser = null;
        s.dataArray = null;
        s.recorderChunks = [];
        s.recorderMimeType = "";
        s.recorderStopReason = null;
        s.speechActive = false;
        s.speechStartedAt = 0;
        s.lastSpeechAt = 0;
        s.lastUtteranceEndedAt = 0;
        s.transcribing = false;
        s.emptyTranscriptCount = 0;
        s.recognitionRunning = false;
        s.recognitionRestartAttempts = 0;
        s.bargeCandidateStartedAt = 0;
        s.lastBargeInAt = 0;
        s.micWarmUntil = 0;
        s.noiseFloor = 0.008;
        setListening(false);
        if (onListeningChange) onListeningChange(false);
    }, [onListeningChange]);

    const blobToBase64 = useCallback((blob) => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const result = String(reader.result || "");
                const [, base64] = result.split(",");
                resolve(base64 || "");
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }, []);

    const shouldUseLocalStt = useCallback(() => {
        const localSttReady = Boolean(voiceCapabilitiesRef.current?.localSttReady) && typeof MediaRecorder !== "undefined";
        return localSttReady;
    }, []);

    const dispatchVoiceBargeIn = useCallback(() => {
        window.dispatchEvent(new Event("sunday-voice-barge-in"));
    }, []);

    const isAssistantSpeaking = useCallback(() => {
        if (typeof window === "undefined") {
            return false;
        }

        const speakingState = window.__SUNDAY_SPEAKING__;
        if (!speakingState) {
            return false;
        }

        if (typeof speakingState === 'boolean') {
            return speakingState;
        }

        const updatedAt = Number(speakingState.updatedAt || 0);
        const active = Boolean(speakingState.active);
        if (!active) {
            return false;
        }

        const staleAfterMs = speakingState.pending ? 30000 : 120000;
        return !updatedAt || Date.now() - updatedAt < staleAfterMs;
    }, []);

    const isStopCommand = useCallback((text) => {
        const normalized = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
        return ["stop", "sunday stop", "stop talking", "shut up", "pause", "quiet", "cancel", "listen to me"]
            .some((phrase) => normalized.includes(phrase));
    }, []);

    const startBrowserRecognition = useCallback(() => {
        const s = stateRef.current;
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            return false;
        }
        if (s.recognition) {
            return true;
        }

        s.captureMode = "browser";
        s.recognition = new SpeechRecognition();
        s.recognition.lang = config?.lang || configRef.current?.lang || 'en-US';
        s.recognition.continuous = true;
        s.recognition.interimResults = true;
        s.recognition.onresult = (event) => {
            const latestResult = event.results[event.results.length - 1];
            const text = latestResult[0].transcript;
            if (onTranscriptUpdate) onTranscriptUpdate(text);
            if (latestResult.isFinal && onTranscriptFinal) {
                const normalizedFinal = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
                const now = Date.now();

                if (
                    normalizedFinal &&
                    normalizedFinal === s.lastFinalTranscript &&
                    now - s.lastFinalTranscriptAt < 2500
                ) {
                    return;
                }

                s.lastFinalTranscript = normalizedFinal;
                s.lastFinalTranscriptAt = now;
                if (isAssistantSpeaking() && !isStopCommand(text)) {
                    return;
                }
                dispatchVoiceBargeIn();
                onTranscriptFinal(text);
            }
        };

        const scheduleRecognitionRestart = (resetInstance = false) => {
            if (!stateRef.current.micActive || stateRef.current.manualStop) {
                return;
            }

            if (stateRef.current.recognitionRestartTimer) {
                clearTimeout(stateRef.current.recognitionRestartTimer);
            }

            if (resetInstance && stateRef.current.recognition) {
                try { stateRef.current.recognition.onend = null; } catch (e) {}
                try { stateRef.current.recognition.onerror = null; } catch (e) {}
                try { stateRef.current.recognition.onresult = null; } catch (e) {}
                try { stateRef.current.recognition.onstart = null; } catch (e) {}
                try { stateRef.current.recognition.stop(); } catch (e) {}
                stateRef.current.recognition = null;
                stateRef.current.recognitionRunning = false;
            }

            const restartDelay = Math.min(1400, 300 + (stateRef.current.recognitionRestartAttempts * 180));
            stateRef.current.recognitionRestartAttempts += 1;

            stateRef.current.recognitionRestartTimer = setTimeout(() => {
                try {
                    if (!stateRef.current.micActive || stateRef.current.manualStop) {
                        return;
                    }
                    if (!stateRef.current.recognition) {
                        startBrowserRecognition();
                        return;
                    }
                    if (!stateRef.current.recognitionRunning) {
                        stateRef.current.recognition.start();
                    }
                } catch (e) {}
            }, restartDelay);
        };

        s.recognition.onstart = () => {
            stateRef.current.recognitionRunning = true;
            stateRef.current.recognitionRestartAttempts = 0;
        };

        s.recognition.onerror = (event) => {
            stateRef.current.recognitionRunning = false;
            const fatalErrors = ['not-allowed', 'service-not-allowed', 'audio-capture'];
            if (fatalErrors.includes(event.error)) {
                const hybridLocalCapture = ['local', 'hybrid'].includes(stateRef.current.captureMode);
                if (hybridLocalCapture && event.error === 'audio-capture') {
                    if (onVoiceStatus) {
                        onVoiceStatus('Browser speech recognition is unavailable right now. Keeping the local microphone path active.');
                    }
                    return;
                }

                if (onVoiceStatus) {
                    onVoiceStatus('Microphone access is blocked. Allow microphone permission in the browser and macOS, then try again.');
                }
                if (onMicEnabledChange) onMicEnabledChange(false);
                stopVoiceSystems();
                return;
            }

            if (!stateRef.current.manualStop) {
                scheduleRecognitionRestart(event.error !== 'no-speech');
            }
        };

        s.recognition.onend = () => {
            stateRef.current.recognitionRunning = false;
            if (stateRef.current.micActive && !stateRef.current.manualStop) {
                scheduleRecognitionRestart(true);
            }
        };

        try {
            s.recognition.start();
            return true;
        } catch (error) {
            return false;
        }
    }, [config?.lang, dispatchVoiceBargeIn, isAssistantSpeaking, isStopCommand, onMicEnabledChange, onTranscriptFinal, onTranscriptUpdate, onVoiceStatus, stopVoiceSystems]);

    const transcribeRecordedAudio = useCallback(async (audioBlob, mimeType = "audio/webm") => {
        const s = stateRef.current;
        if (!audioBlob || s.manualStop) {
            return;
        }

        s.transcribing = true;
        try {
            const audioBase64 = await blobToBase64(audioBlob);
            const response = await fetch('http://localhost:3001/api/voice/transcribe-upload', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    audioBase64,
                    mimeType,
                    language: 'auto',
                    modelSize: 'small'
                })
            });

            const payload = await response.json();
            if (!payload.success) {
                throw new Error(payload.error || 'Speech transcription failed.');
            }

            const text = String(payload.transcription || '').trim();
            if (!text) {
                throw new Error(payload.error || 'Speech transcription was empty.');
            }

            s.emptyTranscriptCount = 0;
            if (onTranscriptUpdate) {
                onTranscriptUpdate(text);
            }

            const normalizedFinal = text.toLowerCase().replace(/\s+/g, ' ');
            const now = Date.now();
            if (
                normalizedFinal &&
                normalizedFinal === s.lastFinalTranscript &&
                now - s.lastFinalTranscriptAt < 2500
            ) {
                return;
            }

            s.lastFinalTranscript = normalizedFinal;
            s.lastFinalTranscriptAt = now;
            if (isAssistantSpeaking() && !isStopCommand(text)) {
                return;
            }
            dispatchVoiceBargeIn();
            if (onTranscriptFinal) {
                onTranscriptFinal(text);
            }
        } catch (error) {
            console.warn('Local speech transcription failed.', error);
            s.emptyTranscriptCount += 1;
            if (onVoiceStatus && !isAssistantSpeaking()) {
                onVoiceStatus('Local speech understanding hit a problem. Switching to a safer fallback if possible.');
            }
            if (!s.recognition && (window.SpeechRecognition || window.webkitSpeechRecognition)) {
                startBrowserRecognition();
            }
        } finally {
            s.transcribing = false;
        }
    }, [blobToBase64, dispatchVoiceBargeIn, isAssistantSpeaking, isStopCommand, onTranscriptFinal, onTranscriptUpdate, onVoiceStatus, startBrowserRecognition]);

    const beginLocalUtterance = useCallback(() => {
        const s = stateRef.current;
        if (!s.mediaStream || s.transcribing) {
            return;
        }
        if (isAssistantSpeaking()) {
            return;
        }
        if (s.utteranceRecorder && s.utteranceRecorder.state !== "inactive") {
            return;
        }

        const mimeOptions = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg;codecs=opus'
        ];
        const chosenMimeType = mimeOptions.find((candidate) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(candidate)) || '';

        try {
            s.recorderChunks = [];
            s.recorderMimeType = chosenMimeType || 'audio/webm';
            s.recorderStopReason = null;
            s.utteranceRecorder = chosenMimeType
                ? new MediaRecorder(s.mediaStream, { mimeType: chosenMimeType })
                : new MediaRecorder(s.mediaStream);
            s.utteranceRecorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) {
                    s.recorderChunks.push(event.data);
                }
            };
            s.utteranceRecorder.onstop = async () => {
                const stopReason = s.recorderStopReason;
                const chunks = s.recorderChunks.slice();
                const mimeType = s.recorderMimeType || 'audio/webm';
                s.utteranceRecorder = null;
                s.recorderChunks = [];
                s.recorderMimeType = '';
                s.recorderStopReason = null;
                if (stopReason !== 'speech-complete' || chunks.length === 0 || s.manualStop) {
                    return;
                }

                const audioBlob = new Blob(chunks, { type: mimeType });
                await transcribeRecordedAudio(audioBlob, mimeType);
            };
            s.utteranceRecorder.start(120);
            s.speechActive = true;
            s.speechStartedAt = Date.now();
            s.lastSpeechAt = Date.now();
        } catch (error) {
            console.warn('Unable to start local utterance recorder.', error);
            if (!s.recognition && (window.SpeechRecognition || window.webkitSpeechRecognition)) {
                startBrowserRecognition();
            }
        }
    }, [isAssistantSpeaking, startBrowserRecognition, transcribeRecordedAudio]);

    const endLocalUtterance = useCallback((reason = 'speech-complete') => {
        const s = stateRef.current;
        if (!s.utteranceRecorder) {
            s.speechActive = false;
            return;
        }

        s.speechActive = false;
        s.recorderStopReason = reason;
        try {
            if (s.utteranceRecorder.state !== "inactive") {
                s.utteranceRecorder.stop();
            }
        } catch (error) {
            s.utteranceRecorder = null;
        }
        s.lastUtteranceEndedAt = Date.now();
    }, []);

    const startLocalSpeechMonitor = useCallback(() => {
        const s = stateRef.current;
        if (s.monitorTimer) {
            clearInterval(s.monitorTimer);
        }

        if (!['hybrid', 'local'].includes(s.captureMode)) {
            s.captureMode = 'local';
        }
        s.monitorTimer = setInterval(() => {
            if (!s.micActive || s.manualStop || !s.analyser || !s.dataArray) {
                return;
            }

            const now = Date.now();
            const assistantSpeaking = isAssistantSpeaking();
            const warmMic = now < s.micWarmUntil;
            if (!s.speechActive && !assistantSpeaking) {
                s.noiseFloor += (Math.min(s.micLevel, 0.05) - s.noiseFloor) * 0.015;
            }
            const speechThreshold = Math.max(warmMic ? 0.012 : 0.016, s.noiseFloor * 2.6);
            const strongSpeechNow = s.micLevel > Math.max(0.04, s.noiseFloor * 4.2);
            const speakingNow = s.micLevel > speechThreshold;

            if (assistantSpeaking) {
                if (s.speechActive) {
                    endLocalUtterance('assistant-speaking');
                }

                s.bargeCandidateStartedAt = strongSpeechNow ? now : 0;
                return;
            }

            s.bargeCandidateStartedAt = 0;

            if (speakingNow) {
                s.lastSpeechAt = now;
                if (!s.speechActive && !s.transcribing && now - s.lastUtteranceEndedAt > (warmMic ? 30 : 90)) {
                    beginLocalUtterance();
                }
                return;
            }

            if (s.speechActive && s.speechStartedAt && now - s.speechStartedAt > 260 && now - s.lastSpeechAt > 520) {
                endLocalUtterance('speech-complete');
            }
        }, 50);
    }, [beginLocalUtterance, endLocalUtterance, isAssistantSpeaking]);

    useEffect(() => {
        const el = mountRef.current;
        const s = stateRef.current;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(75, el.clientWidth / el.clientHeight, 0.1, 100);
        camera.position.z = 2.4;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setSize(el.clientWidth, el.clientHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.9;
        el.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.enablePan = false;
        controls.minDistance = 1.5;
        controls.maxDistance = 20;

        const mainGroup = new THREE.Group();
        scene.add(mainGroup);

        const shellGeo = new THREE.SphereGeometry(1.0, 32, 32);
        const shellBackMat = new THREE.ShaderMaterial({
            vertexShader: shellVS, fragmentShader: shellFS,
            uniforms: {
                uColor: { value: new THREE.Color(0x1a0033) },
                uOpacity: { value: 0.35 },
            },
            transparent: true, blending: THREE.AdditiveBlending,
            side: THREE.BackSide, depthWrite: false,
        });
        const shellFrontMat = new THREE.ShaderMaterial({
            vertexShader: shellVS, fragmentShader: shellFS,
            uniforms: {
                uColor: { value: new THREE.Color(0xaa00ff) },
                uOpacity: { value: 0.5 },
            },
            transparent: true, blending: THREE.AdditiveBlending,
            side: THREE.FrontSide, depthWrite: false,
        });
        mainGroup.add(new THREE.Mesh(shellGeo, shellBackMat));
        mainGroup.add(new THREE.Mesh(shellGeo, shellFrontMat));

        const plasmaGeo = new THREE.SphereGeometry(0.998, 64, 64);
        const plasmaMat = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uScale: { value: 0.13 },
                uBrightness: { value: 1.4 },
                uThreshold: { value: 0.065 },
                uMicLevel: { value: 0 },
                uColorDeep: { value: new THREE.Color(0x0d0020) },
                uColorMid: { value: new THREE.Color(0x7700cc) },
                uColorBright: { value: new THREE.Color(0xdd00ff) },
            },
            vertexShader: plasmaVS,
            fragmentShader: plasmaFS,
            transparent: true, blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide, depthWrite: false,
        });
        const plasmaMesh = new THREE.Mesh(plasmaGeo, plasmaMat);
        mainGroup.add(plasmaMesh);

        const pCount = 600;
        const pPos = new Float32Array(pCount * 3);
        const pSizes = new Float32Array(pCount);
        for (let i = 0; i < pCount; i++) {
            const r = 0.95 * Math.cbrt(Math.random());
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
            pPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
            pPos[i * 3 + 2] = r * Math.cos(phi);
            pSizes[i] = Math.random();
        }
        const pGeo = new THREE.BufferGeometry();
        pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
        pGeo.setAttribute("aSize", new THREE.BufferAttribute(pSizes, 1));
        const pMat = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uMicLevel: { value: 0 },
                uColor: { value: new THREE.Color(0xdd88ff) },
            },
            vertexShader: particlesVS,
            fragmentShader: particlesFS,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        });
        mainGroup.add(new THREE.Points(pGeo, pMat));

        matsRef.current = { plasmaMat, shellFrontMat, shellBackMat };

        const clock = new THREE.Clock();
        let rafId;
        const animate = () => {
            rafId = requestAnimationFrame(animate);
            const t = clock.getElapsedTime();

            const currentConfig = configRef.current || { size: 1, sensitivity: 1 };

            if (s.analyser) {
                s.analyser.getByteFrequencyData(s.dataArray);
                let sum = 0;
                for (let i = 0; i < s.dataArray.length; i++) sum += s.dataArray[i];
                const raw = (sum / s.dataArray.length) / 255;
                s.micLevel += (raw * currentConfig.sensitivity - s.micLevel) * 0.15;
            } else {
                s.micLevel += (0 - s.micLevel) * 0.05;
            }

            const phaseProfile = (() => {
                const agent = String(currentAgentRef.current || '').trim().toLowerCase();
                const agentMotion = agent === 'dex'
                    ? { brightnessLift: 0.08, spinLift: 0.018, pulseLift: 0.008 }
                    : agent === 'rex'
                        ? { brightnessLift: 0.05, spinLift: 0.024, pulseLift: 0.006 }
                        : agent === 'nova'
                            ? { brightnessLift: 0.03, spinLift: 0.01, pulseLift: 0.004 }
                            : agent === 'milo'
                                ? { brightnessLift: 0.04, spinLift: 0.014, pulseLift: 0.006 }
                                : { brightnessLift: 0.02, spinLift: 0.008, pulseLift: 0.003 };

                switch (assistantPhaseRef.current) {
                    case 'acknowledging':
                        return { pulseSpeed: 4.2, pulseAmount: 0.055 + agentMotion.pulseLift, brightness: 1.7 + agentMotion.brightnessLift, opacityBoost: 0.16, spinBoost: 0.06 + agentMotion.spinLift };
                    case 'processing':
                        return { pulseSpeed: 2.2, pulseAmount: 0.04 + agentMotion.pulseLift, brightness: 1.45 + agentMotion.brightnessLift, opacityBoost: 0.12, spinBoost: 0.03 + agentMotion.spinLift };
                    case 'replying':
                        return { pulseSpeed: 2.8, pulseAmount: 0.05 + agentMotion.pulseLift, brightness: 1.6 + agentMotion.brightnessLift, opacityBoost: 0.14, spinBoost: 0.045 + agentMotion.spinLift };
                    case 'error':
                        return { pulseSpeed: 3.4, pulseAmount: 0.03, brightness: 1.2, opacityBoost: 0.1, spinBoost: 0.02 };
                    case 'complete':
                        return { pulseSpeed: 1.6, pulseAmount: 0.02, brightness: 1.15, opacityBoost: 0.04, spinBoost: 0.015 };
                    default:
                        return { pulseSpeed: 1.2, pulseAmount: 0.025, brightness: 1.0, opacityBoost: 0, spinBoost: 0 };
                }
            })();

            s.scaleTarget = s.micActive
                ? 1.0 + s.micLevel * 0.35 + phaseProfile.pulseAmount * 0.35
                : 1.0 + Math.sin(t * phaseProfile.pulseSpeed) * phaseProfile.pulseAmount;
            s.scaleCurrent += (s.scaleTarget * currentConfig.size - s.scaleCurrent) * 0.08;
            mainGroup.scale.setScalar(s.scaleCurrent);

            plasmaMat.uniforms.uTime.value = t * 0.78;
            plasmaMat.uniforms.uMicLevel.value = s.micLevel;
            plasmaMat.uniforms.uBrightness.value = 1.4 * phaseProfile.brightness;
            pMat.uniforms.uTime.value = t;
            pMat.uniforms.uMicLevel.value = s.micLevel;
            shellFrontMat.uniforms.uOpacity.value = 0.5 + s.micLevel * 0.45 + phaseProfile.opacityBoost;

            plasmaMesh.rotation.y = t * (0.08 + phaseProfile.spinBoost);
            mainGroup.rotation.x += 0.002 + (phaseProfile.spinBoost * 0.15);
            mainGroup.rotation.y += 0.005 + (phaseProfile.spinBoost * 0.2);

            controls.update();
            renderer.render(scene, camera);
        };
        animate();

        const onResize = () => {
            camera.aspect = el.clientWidth / el.clientHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(el.clientWidth, el.clientHeight);
        };
        window.addEventListener("resize", onResize);

        return () => {
            cancelAnimationFrame(rafId);
            window.removeEventListener("resize", onResize);
            renderer.dispose();
            if (s.monitorTimer) clearInterval(s.monitorTimer);
            if (s.recognitionRestartTimer) clearTimeout(s.recognitionRestartTimer);
            if (s.utteranceRecorder) {
                try {
                    if (s.utteranceRecorder.state !== "inactive") {
                        s.utteranceRecorder.stop();
                    }
                } catch (e) {}
            }
            if (s.mediaStream) s.mediaStream.getTracks().forEach(track => track.stop());
            if (s.recognition) {
                try { s.recognition.stop(); } catch (e) {}
            }
            if (el.contains(renderer.domElement)) el.removeChild(renderer.domElement);
        };
    }, []);

    useEffect(() => {
        const hue = config?.hue;
        if (typeof hue !== 'number' || !matsRef.current.plasmaMat) return;
        const { plasmaMat, shellFrontMat, shellBackMat } = matsRef.current;

        plasmaMat.uniforms.uColorDeep.value.setHSL(hue / 360, 1.0, 0.08);
        plasmaMat.uniforms.uColorMid.value.setHSL(hue / 360, 1.0, 0.40);
        plasmaMat.uniforms.uColorBright.value.setHSL(hue / 360, 1.0, 0.65);

        shellBackMat.uniforms.uColor.value.setHSL(hue / 360, 1.0, 0.15);
        shellFrontMat.uniforms.uColor.value.setHSL(hue / 360, 1.0, 0.60);
    }, [config?.hue]);

    useEffect(() => {
        const recognition = stateRef.current.recognition;
        if (recognition) {
            recognition.lang = config?.lang || 'en-US';
        }
    }, [config?.lang]);

    const handlePointerDown = (e) => {
        if (!isDragMode) return;
        const s = stateRef.current;
        s.dragging = true;
        s.startX = e.clientX - (config?.position?.x || 0);
        s.startY = e.clientY - (config?.position?.y || 0);
        e.target.setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e) => {
        const s = stateRef.current;
        if (!isDragMode || !s.dragging) return;
        const newX = e.clientX - s.startX;
        const newY = e.clientY - s.startY;
        setConfig({ ...config, position: { x: newX, y: newY } });
    };

    const handlePointerUp = (e) => {
        if (!isDragMode) return;
        stateRef.current.dragging = false;
        e.target.releasePointerCapture(e.pointerId);
    };

    const startMic = useCallback(async () => {
        const s = stateRef.current;
        if (s.micActive || s.startingMic) {
            return;
        }

        try {
            s.startingMic = true;
            const prefersLocalStt = shouldUseLocalStt();
            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            const canUseBrowserRecognition = Boolean(SpeechRecognition);
            if (!prefersLocalStt && !canUseBrowserRecognition) {
                if (onVoiceStatus) {
                    onVoiceStatus('Speech recognition is not available in this browser. Try Chrome or a current Safari build.');
                }
                if (onMicEnabledChange) onMicEnabledChange(false);
                return;
            }

            s.manualStop = false;
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                    channelCount: 1
                }
            });
            if (!micEnabledRef.current || s.manualStop) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }

            s.mediaStream = stream;
            s.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            if (s.audioCtx.state === 'suspended' && s.audioCtx.resume) {
                await s.audioCtx.resume();
            }

            const src = s.audioCtx.createMediaStreamSource(stream);
            s.analyser = s.audioCtx.createAnalyser();
            s.analyser.fftSize = 256;
            s.analyser.smoothingTimeConstant = 0.8;
            src.connect(s.analyser);
            s.dataArray = new Uint8Array(s.analyser.frequencyBinCount);
            s.micActive = true;
            s.micWarmUntil = Date.now() + 2200;

            if (prefersLocalStt) {
                s.captureMode = canUseBrowserRecognition ? 'hybrid' : 'local';
                startLocalSpeechMonitor();
                if (canUseBrowserRecognition) {
                    startBrowserRecognition();
                }
            } else if (!startBrowserRecognition()) {
                throw new Error('Speech recognition could not be started.');
            }

            setListening(true);
            if (onListeningChange) onListeningChange(true);
        } catch (e) {
            console.error("Mic access denied", e);
            await stopVoiceSystems();
            if (onMicEnabledChange) onMicEnabledChange(false);
            if (onVoiceStatus) {
                onVoiceStatus('Microphone access was denied. Please allow mic access and turn the mic on again.');
            }
            if (onListeningChange) onListeningChange(false);
        } finally {
            s.startingMic = false;
        }
    }, [onListeningChange, onMicEnabledChange, onVoiceStatus, shouldUseLocalStt, startBrowserRecognition, startLocalSpeechMonitor, stopVoiceSystems]);

    useEffect(() => {
        const handleSleepCommand = () => {
            if (stateRef.current.micActive) {
                stopVoiceSystems();
                if (onMicEnabledChange) onMicEnabledChange(false);
            }
        };

        window.addEventListener('sunday-sleep-command', handleSleepCommand);
        return () => {
            window.removeEventListener('sunday-sleep-command', handleSleepCommand);
        };
    }, [onMicEnabledChange, stopVoiceSystems]);

    useEffect(() => {
        if (micToggleRequestId === 0) {
            return;
        }

        if (micEnabled) {
            startMic();
            return;
        }

        if (stateRef.current.micActive || stateRef.current.startingMic) {
            stopVoiceSystems();
        }
    }, [micEnabled, micToggleRequestId, startMic, stopVoiceSystems]);

    return (
        <>
            <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onDoubleClick={() => {
                    if (isDragMode || !onMicEnabledChange) return;
                    onMicEnabledChange(!micEnabled);
                }}
                style={{
                    position: "absolute",
                    width: "800px", height: "800px",
                    top: "50%", left: "50%",
                    marginLeft: "-400px", marginTop: "-400px",
                    background: isDragMode ? "rgba(0,255,225,0.05)" : "transparent",
                    transform: `translate(${config?.position?.x || 0}px, ${config?.position?.y || 0}px)`,
                    cursor: isDragMode ? "grab" : "default",
                    border: isDragMode ? "2px dashed rgba(0,255,225,0.5)" : "none",
                    zIndex: isDragMode ? 999 : 1
                }}
            >
                <div ref={mountRef} style={{ width: "100%", height: "100%", pointerEvents: isDragMode ? "none" : "auto" }} />
            </div>

            <p style={{
                position: "absolute", bottom: 76, left: "50%", transform: "translateX(-50%)",
                color: "rgba(180,80,255,0.5)", fontFamily: "sans-serif", fontSize: 12,
                letterSpacing: "0.08em", textTransform: "uppercase", whiteSpace: "nowrap", margin: 0,
                pointerEvents: "none", zIndex: 1001
            }}>
                {assistantPhase === 'acknowledging'
                    ? "Sunday Heard You"
                    : assistantPhase === 'processing'
                        ? "Sunday Working"
                        : assistantPhase === 'replying'
                            ? "Sunday With You"
                            : micEnabled
                                ? (listening ? "Sunday Listening" : "Sunday Awake")
                                : "Sunday Quiet"}
            </p>
        </>
    );
});

export default PlasmaOrb;
