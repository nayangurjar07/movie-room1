import { useCallback, useEffect, useRef, useState } from 'react';
import type { PeerInfo, PeerMediaStatus } from '../shared/protocol';
import type { SignalHandler, SignalPayload } from './useWatchRoom';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 4,
};

/**
 * Boosts Opus stereo bitrate for movie/system audio and sets
 * high-quality low-latency video hints in WebRTC SDP.
 */
function tuneCinemaSdp(sdp: string | undefined): string | undefined {
  if (!sdp) return sdp;
  let tuned = sdp;
  // Enable stereo, higher maxaveragebitrate (160 kbps) & low latency for Opus
  tuned = tuned.replace(
    /a=fmtp:(\d+)\s+minptime=10;useinbandfec=1/g,
    'a=fmtp:$1 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=160000',
  );
  return tuned;
}

interface PeerConnectionBundle {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  audioEl: HTMLAudioElement;
  gainNode: GainNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  voiceStream: MediaStream;
  screenStream: MediaStream | null;
  pendingIce: RTCIceCandidateInit[];
}

interface UseWebRTCOptions {
  selfId: string | null;
  peers: PeerInfo[];
  presenterPeerId: string | null | undefined;
  sendSignal: (targetPeerId: string, signal: SignalPayload) => void;
  registerSignalHandler: (handler: SignalHandler | null) => void;
  updatePeerMedia: (media: Partial<PeerMediaStatus>) => void;
  onScreenShareStarted?: (title: string) => void;
  onScreenShareStopped?: () => void;
  onToast?: (message: string) => void;
}

export function useWebRTC({
  selfId,
  peers,
  presenterPeerId,
  sendSignal,
  registerSignalHandler,
  updatePeerMedia,
  onScreenShareStarted,
  onScreenShareStopped,
  onToast,
}: UseWebRTCOptions) {
  const [inVoice, setInVoice] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [pushToTalk, setPushToTalk] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});

  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<Record<string, MediaStream>>({});

  const peerBundlesRef = useRef<Map<string, PeerConnectionBundle>>(new Map());
  const localVoiceTrackRef = useRef<MediaStreamTrack | null>(null);
  const localVoiceStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localCameraStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const deafenedRef = useRef(false);
  const peerVolumesRef = useRef<Record<string, number>>({});
  const selfIdRef = useRef<string | null>(selfId);
  const presenterPeerIdRef = useRef<string | null | undefined>(presenterPeerId);
  const pttHeldRef = useRef(false);
  const micMutedRef = useRef(false);
  const pushToTalkRef = useRef(false);
  const inVoiceRef = useRef(false);
  const speakingRef = useRef(false);

  selfIdRef.current = selfId;
  presenterPeerIdRef.current = presenterPeerId;
  deafenedRef.current = deafened;
  peerVolumesRef.current = peerVolumes;
  micMutedRef.current = micMuted;
  pushToTalkRef.current = pushToTalk;
  inVoiceRef.current = inVoice;

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtxRef.current = new AudioCtx();
      }
    }
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(list.filter((d) => d.kind === 'audioinput'));
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  const attachLocalTracksToPeer = useCallback((pc: RTCPeerConnection) => {
    const existingTrackIds = new Set(
      pc.getSenders().map((s) => s.track?.id).filter(Boolean) as string[],
    );

    if (localVoiceStreamRef.current) {
      for (const track of localVoiceStreamRef.current.getTracks()) {
        if (!existingTrackIds.has(track.id)) {
          pc.addTrack(track, localVoiceStreamRef.current);
        }
      }
    }

    if (localCameraStreamRef.current) {
      for (const track of localCameraStreamRef.current.getTracks()) {
        if (!existingTrackIds.has(track.id)) {
          pc.addTrack(track, localCameraStreamRef.current);
        }
      }
    }

    if (localScreenStreamRef.current) {
      for (const track of localScreenStreamRef.current.getTracks()) {
        if (!existingTrackIds.has(track.id)) {
          const sender = pc.addTrack(track, localScreenStreamRef.current);
          if (track.kind === 'video' && sender.setParameters) {
            try {
              const params = sender.getParameters();
              if (!params.encodings || params.encodings.length === 0) {
                params.encodings = [{}];
              }
              params.encodings[0].maxBitrate = 6_000_000;
              params.encodings[0].maxFramerate = 60;
              params.degradationPreference = 'maintain-framerate';
              sender.setParameters(params).catch(() => {});
            } catch {
              // Ignore unsupported encoder hints
            }
          }
        }
      }
    }
  }, []);

  const getOrCreatePeerBundle = useCallback(
    (peerId: string): PeerConnectionBundle => {
      const existing = peerBundlesRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const audioEl = new Audio();
      audioEl.autoplay = true;
      audioEl.setAttribute('playsinline', 'true');
      const voiceStream = new MediaStream();

      const bundle: PeerConnectionBundle = {
        pc,
        makingOffer: false,
        ignoreOffer: false,
        audioEl,
        gainNode: null,
        sourceNode: null,
        voiceStream,
        screenStream: null,
        pendingIce: [],
      };

      const isPolite = (selfIdRef.current || '') < peerId;

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendSignal(peerId, { kind: 'ice', candidate: event.candidate.toJSON() });
        }
      };

      pc.onnegotiationneeded = async () => {
        try {
          bundle.makingOffer = true;
          const offer = await pc.createOffer();
          const sdp: RTCSessionDescriptionInit = {
            type: offer.type,
            sdp: tuneCinemaSdp(offer.sdp),
          };
          await pc.setLocalDescription(sdp);
          if (pc.localDescription) {
            sendSignal(peerId, { kind: 'offer', sdp: pc.localDescription.toJSON() });
          }
        } catch {
          // Ignore transient negotiation race; polite peer reconciles
        } finally {
          bundle.makingOffer = false;
        }
      };

      pc.ontrack = (event) => {
        const track = event.track;
        const incomingStream = event.streams[0];
        const isScreenSender = presenterPeerIdRef.current === peerId;

        if (track.kind === 'video') {
          const hasScreenLabel = /screen|window|display|monitor|tab|web-contents/i.test(
            track.label || '',
          );
          const streamHasAudio = Boolean(incomingStream && incomingStream.getAudioTracks().length > 0);
          const looksLikeCamera = /camera|webcam|facetime|integrated|hd video|usb/i.test(
            track.label || '',
          );
          const isScreenTrack =
            hasScreenLabel ||
            (isScreenSender && (streamHasAudio || !looksLikeCamera) && !bundle.screenStream);

          if (isScreenTrack) {
            const stream = incomingStream || new MediaStream([track]);
            bundle.screenStream = stream;
            setRemoteScreenStream(new MediaStream(stream.getTracks()));
            track.onended = () => {
              bundle.screenStream = null;
              setRemoteScreenStream(null);
            };
          } else {
            const camStream = incomingStream || new MediaStream([track]);
            setRemoteCameraStreams((prev) => ({
              ...prev,
              [peerId]: new MediaStream(camStream.getTracks()),
            }));
            track.onended = () => {
              setRemoteCameraStreams((prev) => {
                const next = { ...prev };
                delete next[peerId];
                return next;
              });
            };
          }
          return;
        }

        if (track.kind === 'audio') {
          // Route screen-share audio into the screen video stream so the viewer gets synced stereo movie audio
          if (
            isScreenSender &&
            incomingStream &&
            incomingStream.getVideoTracks().length > 0
          ) {
            bundle.screenStream = incomingStream;
            setRemoteScreenStream(new MediaStream(incomingStream.getTracks()));
            return;
          }

          // Otherwise treat as peer voice chat microphone
          bundle.voiceStream.addTrack(track);
          const vol = peerVolumesRef.current[peerId] ?? 1;

          const ctx = ensureAudioContext();
          if (ctx) {
            try {
              if (!bundle.sourceNode) {
                bundle.sourceNode = ctx.createMediaStreamSource(bundle.voiceStream);
                bundle.gainNode = ctx.createGain();
                bundle.gainNode.gain.value = deafenedRef.current ? 0 : vol;
                bundle.sourceNode.connect(bundle.gainNode);
                bundle.gainNode.connect(ctx.destination);
              }
            } catch {
              audioEl.srcObject = bundle.voiceStream;
              audioEl.volume = Math.min(1, vol);
              audioEl.muted = deafenedRef.current;
              audioEl.play().catch(() => {});
            }
          } else {
            audioEl.srcObject = bundle.voiceStream;
            audioEl.volume = Math.min(1, vol);
            audioEl.muted = deafenedRef.current;
            audioEl.play().catch(() => {});
          }

          track.onended = () => {
            bundle.voiceStream.removeTrack(track);
          };
        }
      };

      // Suppress unused warning while documenting polite role
      void isPolite;

      peerBundlesRef.current.set(peerId, bundle);
      attachLocalTracksToPeer(pc);
      return bundle;
    },
    [attachLocalTracksToPeer, ensureAudioContext, sendSignal],
  );

  const destroyPeerBundle = useCallback((peerId: string) => {
    const bundle = peerBundlesRef.current.get(peerId);
    if (!bundle) return;
    try {
      bundle.sourceNode?.disconnect();
      bundle.gainNode?.disconnect();
      bundle.audioEl.pause();
      bundle.audioEl.srcObject = null;
      bundle.pc.close();
    } catch {
      // Ignore cleanup errors
    }
    peerBundlesRef.current.delete(peerId);
    setRemoteCameraStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    if (presenterPeerIdRef.current === peerId) {
      setRemoteScreenStream(null);
    }
  }, []);

  // Wire signaling listener
  useEffect(() => {
    const handleSignal: SignalHandler = async (fromPeerId, signal) => {
      if (!selfIdRef.current || fromPeerId === selfIdRef.current) return;
      const bundle = getOrCreatePeerBundle(fromPeerId);
      const pc = bundle.pc;
      const isPolite = selfIdRef.current < fromPeerId;

      try {
        if (signal.kind === 'offer') {
          const offerCollision = bundle.makingOffer || pc.signalingState !== 'stable';
          bundle.ignoreOffer = !isPolite && offerCollision;
          if (bundle.ignoreOffer) return;

          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          for (const cand of bundle.pendingIce) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          bundle.pendingIce = [];

          const answer = await pc.createAnswer();
          const sdp: RTCSessionDescriptionInit = {
            type: answer.type,
            sdp: tuneCinemaSdp(answer.sdp),
          };
          await pc.setLocalDescription(sdp);
          if (pc.localDescription) {
            sendSignal(fromPeerId, { kind: 'answer', sdp: pc.localDescription.toJSON() });
          }
        } else if (signal.kind === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            for (const cand of bundle.pendingIce) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            bundle.pendingIce = [];
          }
        } else if (signal.kind === 'ice') {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
          } else {
            bundle.pendingIce.push(signal.candidate);
          }
        }
      } catch {
        // Ignore transient signaling mismatch
      }
    };

    registerSignalHandler(handleSignal);
    return () => registerSignalHandler(null);
  }, [getOrCreatePeerBundle, registerSignalHandler, sendSignal]);

  // Keep peer connections aligned with room membership
  useEffect(() => {
    if (!selfId) return;
    const activeIds = new Set(peers.map((p) => p.id));

    for (const existingPeerId of Array.from(peerBundlesRef.current.keys())) {
      if (!activeIds.has(existingPeerId)) {
        destroyPeerBundle(existingPeerId);
      }
    }

    for (const peer of peers) {
      if (peer.id === selfId) continue;
      if (!peerBundlesRef.current.has(peer.id)) {
        getOrCreatePeerBundle(peer.id);
      }
    }
  }, [peers, selfId, getOrCreatePeerBundle, destroyPeerBundle]);

  // Apply deafen / per-peer volume changes
  useEffect(() => {
    for (const [peerId, bundle] of peerBundlesRef.current.entries()) {
      const vol = deafened ? 0 : (peerVolumes[peerId] ?? 1);
      if (bundle.gainNode && audioCtxRef.current) {
        bundle.gainNode.gain.setTargetAtTime(vol, audioCtxRef.current.currentTime, 0.02);
      } else {
        bundle.audioEl.muted = deafened;
        bundle.audioEl.volume = Math.min(1, vol);
      }
    }
  }, [deafened, peerVolumes]);

  // Voice Activity Detection loop
  const startSpeakingMonitor = useCallback(
    (stream: MediaStream) => {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        const buffer = new Uint8Array(analyser.frequencyBinCount);

        let lastState = false;
        let holdUntil = 0;

        const tick = () => {
          if (!localVoiceStreamRef.current) {
            source.disconnect();
            return;
          }
          analyser.getByteFrequencyData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i += 1) sum += buffer[i];
          const avg = sum / buffer.length;
          const trackEnabled = localVoiceTrackRef.current?.enabled ?? false;
          const now = performance.now();
          let active = trackEnabled && avg > 16;
          if (active) holdUntil = now + 260;
          else if (now < holdUntil && trackEnabled) active = true;

          if (active !== lastState) {
            lastState = active;
            speakingRef.current = active;
            setIsSpeaking(active);
            updatePeerMedia({ speaking: active });
          }
          analyserRafRef.current = window.requestAnimationFrame(tick);
        };
        analyserRafRef.current = window.requestAnimationFrame(tick);
      } catch {
        // Ignore AudioContext analyser restrictions
      }
    },
    [ensureAudioContext, updatePeerMedia],
  );

  const applyMicEnabledState = useCallback(
    (muted: boolean, pttActive: boolean, pttHeld: boolean) => {
      const track = localVoiceTrackRef.current;
      const shouldEnable = !muted && (!pttActive || pttHeld);
      if (track) {
        track.enabled = shouldEnable;
      }
      if (!shouldEnable && speakingRef.current) {
        speakingRef.current = false;
        setIsSpeaking(false);
        updatePeerMedia({ speaking: false });
      }
    },
    [updatePeerMedia],
  );

  const joinVoice = useCallback(async (deviceId?: string) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast?.('Microphone access is not supported in this browser.');
      return;
    }
    try {
      ensureAudioContext();
      const targetDevice = deviceId || selectedMicId;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: targetDevice ? { exact: targetDevice } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      const oldStream = localVoiceStreamRef.current;
      if (oldStream) {
        oldStream.getTracks().forEach((t) => t.stop());
      }

      localVoiceStreamRef.current = stream;
      const track = stream.getAudioTracks()[0] || null;
      localVoiceTrackRef.current = track;

      for (const bundle of peerBundlesRef.current.values()) {
        // Replace existing audio sender if present, otherwise add track
        const existingAudioSender = bundle.pc
          .getSenders()
          .find((s) => s.track && s.track.kind === 'audio' && s.track !== localScreenStreamRef.current?.getAudioTracks()[0]);
        if (existingAudioSender && track) {
          existingAudioSender.replaceTrack(track).catch(() => {});
        } else if (track) {
          bundle.pc.addTrack(track, stream);
        }
      }

      setInVoice(true);
      setMicMuted(false);
      applyMicEnabledState(false, pushToTalkRef.current, pttHeldRef.current);
      updatePeerMedia({ inVoice: true, micMuted: false, deafened: deafenedRef.current });
      startSpeakingMonitor(stream);
      refreshAudioDevices();
    } catch {
      onToast?.('Could not access microphone. Check browser permissions and try again.');
    }
  }, [
    applyMicEnabledState,
    ensureAudioContext,
    onToast,
    refreshAudioDevices,
    selectedMicId,
    startSpeakingMonitor,
    updatePeerMedia,
  ]);

  const leaveVoice = useCallback(() => {
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    const stream = localVoiceStreamRef.current;
    if (stream) {
      const trackIds = new Set(stream.getTracks().map((t) => t.id));
      for (const bundle of peerBundlesRef.current.values()) {
        for (const sender of bundle.pc.getSenders()) {
          if (sender.track && trackIds.has(sender.track.id)) {
            bundle.pc.removeTrack(sender);
          }
        }
      }
      stream.getTracks().forEach((t) => t.stop());
    }
    localVoiceStreamRef.current = null;
    localVoiceTrackRef.current = null;
    setInVoice(false);
    setIsSpeaking(false);
    updatePeerMedia({ inVoice: false, micMuted: true, speaking: false });
  }, [updatePeerMedia]);

  const toggleMicMute = useCallback(() => {
    if (!inVoiceRef.current) {
      void joinVoice();
      return;
    }
    setMicMuted((prev) => {
      const next = !prev;
      applyMicEnabledState(next, pushToTalkRef.current, pttHeldRef.current);
      updatePeerMedia({ micMuted: next });
      return next;
    });
  }, [applyMicEnabledState, joinVoice, updatePeerMedia]);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      updatePeerMedia({ deafened: next });
      return next;
    });
  }, [updatePeerMedia]);

  const togglePushToTalk = useCallback(() => {
    setPushToTalk((prev) => {
      const next = !prev;
      applyMicEnabledState(micMutedRef.current, next, pttHeldRef.current);
      return next;
    });
  }, [applyMicEnabledState]);

  const setPttHeld = useCallback(
    (held: boolean) => {
      pttHeldRef.current = held;
      if (pushToTalkRef.current && inVoiceRef.current) {
        applyMicEnabledState(micMutedRef.current, true, held);
      }
    },
    [applyMicEnabledState],
  );

  const selectMicDevice = useCallback(
    async (deviceId: string) => {
      setSelectedMicId(deviceId);
      if (inVoiceRef.current) {
        await joinVoice(deviceId);
      }
    },
    [joinVoice],
  );

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    setPeerVolumes((prev) => ({
      ...prev,
      [peerId]: Math.max(0, Math.min(1.5, volume)),
    }));
  }, []);

  const toggleCamera = useCallback(async () => {
    if (localCameraStreamRef.current) {
      const stream = localCameraStreamRef.current;
      const trackIds = new Set(stream.getTracks().map((t) => t.id));
      for (const bundle of peerBundlesRef.current.values()) {
        for (const sender of bundle.pc.getSenders()) {
          if (sender.track && trackIds.has(sender.track.id)) {
            bundle.pc.removeTrack(sender);
          }
        }
      }
      stream.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current = null;
      setLocalCameraStream(null);
      setCameraOn(false);
      updatePeerMedia({ cameraOn: false });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onToast?.('Camera access is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } },
        audio: false,
      });
      localCameraStreamRef.current = stream;
      setLocalCameraStream(stream);
      setCameraOn(true);
      for (const bundle of peerBundlesRef.current.values()) {
        for (const track of stream.getTracks()) {
          bundle.pc.addTrack(track, stream);
        }
      }
      updatePeerMedia({ cameraOn: true });
    } catch {
      onToast?.('Could not turn on camera. Check permissions and try again.');
    }
  }, [onToast, updatePeerMedia]);

  const stopScreenShare = useCallback(() => {
    const stream = localScreenStreamRef.current;
    if (!stream) return;
    const trackIds = new Set(stream.getTracks().map((t) => t.id));
    for (const bundle of peerBundlesRef.current.values()) {
      for (const sender of bundle.pc.getSenders()) {
        if (sender.track && trackIds.has(sender.track.id)) {
          bundle.pc.removeTrack(sender);
        }
      }
    }
    stream.getTracks().forEach((t) => t.stop());
    localScreenStreamRef.current = null;
    setLocalScreenStream(null);
    updatePeerMedia({ screenSharing: false });
    onScreenShareStopped?.();
  }, [onScreenShareStopped, updatePeerMedia]);

  const startScreenShare = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast?.('Screen sharing is not supported in this browser. Try desktop Chrome or Edge.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 60, max: 60 },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          sampleRate: 48000,
        } as MediaTrackConstraints,
      });

      // Stop any previous share cleanly
      if (localScreenStreamRef.current) {
        localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        try {
          videoTrack.contentHint = 'motion';
        } catch {
          // Ignore unsupported contentHint
        }
        videoTrack.onended = () => {
          stopScreenShare();
        };
      }

      const hasAudio = stream.getAudioTracks().length > 0;
      localScreenStreamRef.current = stream;
      setLocalScreenStream(stream);

      for (const bundle of peerBundlesRef.current.values()) {
        for (const track of stream.getTracks()) {
          const sender = bundle.pc.addTrack(track, stream);
          if (track.kind === 'video' && sender.setParameters) {
            try {
              const params = sender.getParameters();
              if (!params.encodings || params.encodings.length === 0) {
                params.encodings = [{}];
              }
              params.encodings[0].maxBitrate = 6_000_000;
              params.encodings[0].maxFramerate = 60;
              params.degradationPreference = 'maintain-framerate';
              sender.setParameters(params).catch(() => {});
            } catch {
              // Ignore unsupported encoder hints
            }
          }
        }
      }

      const label = videoTrack?.label || 'Live Screen Share';
      updatePeerMedia({ screenSharing: true });
      onScreenShareStarted?.(hasAudio ? `${label} (Audio)` : label);
      if (!hasAudio) {
        onToast?.('Screen started without audio. To share movie sound, pick a browser tab and enable "Share tab audio".');
      }
    } catch {
      // User cancelled share picker or denied permission
    }
  }, [onScreenShareStarted, onToast, stopScreenShare, updatePeerMedia]);

  // Cleanup on unmount
  useEffect(() => {
    refreshAudioDevices();
    return () => {
      if (analyserRafRef.current !== null) {
        window.cancelAnimationFrame(analyserRafRef.current);
      }
      localVoiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      for (const peerId of Array.from(peerBundlesRef.current.keys())) {
        destroyPeerBundle(peerId);
      }
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [destroyPeerBundle, refreshAudioDevices]);

  return {
    inVoice,
    micMuted,
    deafened,
    cameraOn,
    pushToTalk,
    isSpeaking,
    audioDevices,
    selectedMicId,
    peerVolumes,
    localScreenStream,
    remoteScreenStream,
    localCameraStream,
    remoteCameraStreams,
    joinVoice,
    leaveVoice,
    toggleMicMute,
    toggleDeafen,
    togglePushToTalk,
    setPttHeld,
    selectMicDevice,
    setPeerVolume,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
  };
}
