import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ClientMessage,
  MediaSource,
  PeerInfo,
  PeerMediaStatus,
  PlaybackState,
  ReactionEvent,
  ServerMessage,
} from '../shared/protocol';
import {
  computeClockSample,
  selectBestClockOffset,
  type SyncSample,
} from '../utils/sync';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'error';

export type SignalPayload =
  | { kind: 'offer'; sdp: RTCSessionDescriptionInit; purpose?: string }
  | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
  | { kind: 'ice'; candidate: RTCIceCandidateInit }
  | { kind: 'renegotiate' };

export type SignalHandler = (fromPeerId: string, signal: SignalPayload) => void;

interface UseWatchRoomOptions {
  roomCode: string | null;
  displayName: string;
}

const EMPTY_PLAYBACK: PlaybackState = {
  playing: false,
  currentTime: 0,
  updatedAt: Date.now(),
  playbackRate: 1,
  duration: 0,
  media: {
    type: 'none',
    sourceId: '',
    streamUrl: '',
    title: '',
    presenterPeerId: null,
  },
  seq: 0,
  lastUpdatedBy: null,
};

export function useWatchRoom({ roomCode, displayName }: UseWatchRoomOptions) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [playback, setPlayback] = useState<PlaybackState>(EMPTY_PLAYBACK);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [reactions, setReactions] = useState<ReactionEvent[]>([]);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [rttMs, setRttMs] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const samplesRef = useRef<SyncSample[]>([]);
  const offsetRef = useRef(0);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const signalHandlerRef = useRef<SignalHandler | null>(null);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const lastSeqRef = useRef(-1);
  const errorMessageRef = useRef<string | null>(null);

  const sendRaw = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const getServerNow = useCallback(() => {
    return Date.now() + offsetRef.current;
  }, []);

  const registerSignalHandler = useCallback((handler: SignalHandler | null) => {
    signalHandlerRef.current = handler;
  }, []);

  const sendSignal = useCallback(
    (targetPeerId: string, signal: SignalPayload) => {
      sendRaw({ type: 'webrtc:signal', targetPeerId, signal });
    },
    [sendRaw],
  );

  const sendPlay = useCallback(
    (currentTime: number) => sendRaw({ type: 'playback:play', currentTime }),
    [sendRaw],
  );

  const sendPause = useCallback(
    (currentTime: number) => sendRaw({ type: 'playback:pause', currentTime }),
    [sendRaw],
  );

  const sendSeek = useCallback(
    (currentTime: number) => sendRaw({ type: 'playback:seek', currentTime }),
    [sendRaw],
  );

  const sendRate = useCallback(
    (playbackRate: number, currentTime: number) =>
      sendRaw({ type: 'playback:rate', playbackRate, currentTime }),
    [sendRaw],
  );

  const sendDuration = useCallback(
    (duration: number) => sendRaw({ type: 'playback:duration', duration }),
    [sendRaw],
  );

  const requestSync = useCallback(() => {
    sendRaw({ type: 'playback:request_sync' });
    sendRaw({ type: 'sync:ping', clientSentAt: Date.now() });
  }, [sendRaw]);

  const setMediaSource = useCallback(
    (media: MediaSource, resetTime = true) =>
      sendRaw({ type: 'media:set', media, resetTime }),
    [sendRaw],
  );

  const sendChatMessage = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sendRaw({ type: 'chat:send', id, text: clean });
    },
    [sendRaw],
  );

  const sendReaction = useCallback(
    (emoji: string) => {
      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sendRaw({ type: 'reaction:send', id, emoji });
    },
    [sendRaw],
  );

  const updatePeerMedia = useCallback(
    (media: Partial<PeerMediaStatus>) => {
      sendRaw({ type: 'peer:update_media', media });
    },
    [sendRaw],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (!roomCode) {
      return () => {
        mountedRef.current = false;
      };
    }

    const sendPingBurst = () => {
      for (let i = 0; i < 4; i += 1) {
        window.setTimeout(() => {
          sendRaw({ type: 'sync:ping', clientSentAt: Date.now() });
        }, i * 160);
      }
    };

    const connect = () => {
      if (!mountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      setConnectionState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      ws.onopen = () => {
        if (!mountedRef.current) return;
        reconnectAttemptRef.current = 0;
        errorMessageRef.current = null;
        setErrorMessage(null);
        setConnectionState('connected');
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomCode,
            name: displayName || 'Guest',
          } satisfies ClientMessage),
        );
        sendPingBurst();

        if (pingIntervalRef.current !== null) {
          window.clearInterval(pingIntervalRef.current);
        }
        pingIntervalRef.current = window.setInterval(() => {
          sendRaw({ type: 'sync:ping', clientSentAt: Date.now() });
        }, 8000);
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'room:joined': {
            const snap = msg.snapshot;
            setSelfId(snap.selfId);
            setHostId(snap.hostId);
            setPeers(snap.peers);
            lastSeqRef.current = snap.playback.seq;
            setPlayback(snap.playback);
            const seen = new Set<string>();
            for (const m of snap.messages) seen.add(m.id);
            seenMessageIdsRef.current = seen;
            setMessages(snap.messages);

            const initialOffset = snap.serverNow - Date.now();
            offsetRef.current = initialOffset;
            setClockOffsetMs(initialOffset);
            break;
          }

          case 'room:error': {
            errorMessageRef.current = msg.message;
            setErrorMessage(msg.message);
            setConnectionState('error');
            break;
          }

          case 'sync:pong': {
            const sample = computeClockSample(msg.clientSentAt, msg.serverNow, Date.now());
            samplesRef.current = [...samplesRef.current.slice(-7), sample];
            const best = selectBestClockOffset(samplesRef.current);
            offsetRef.current = best.offsetMs;
            setClockOffsetMs(best.offsetMs);
            setRttMs(Math.round(best.rttMs));
            break;
          }

          case 'playback:updated': {
            if (msg.playback.seq >= lastSeqRef.current) {
              lastSeqRef.current = msg.playback.seq;
              setPlayback(msg.playback);
            }
            break;
          }

          case 'peer:joined': {
            setHostId(msg.hostId);
            setPeers((prev) => {
              if (prev.some((p) => p.id === msg.peer.id)) return prev;
              return [...prev, msg.peer];
            });
            break;
          }

          case 'peer:left': {
            setHostId(msg.hostId);
            setPeers((prev) =>
              prev
                .filter((p) => p.id !== msg.peerId)
                .map((p) => ({ ...p, isHost: p.id === msg.hostId })),
            );
            break;
          }

          case 'peer:updated': {
            setPeers((prev) => prev.map((p) => (p.id === msg.peer.id ? msg.peer : p)));
            break;
          }

          case 'chat:message': {
            if (seenMessageIdsRef.current.has(msg.message.id)) return;
            seenMessageIdsRef.current.add(msg.message.id);
            setMessages((prev) => [...prev.slice(-149), msg.message]);
            break;
          }

          case 'reaction:event': {
            const reaction = msg.reaction;
            setReactions((prev) => [...prev.slice(-12), reaction]);
            window.setTimeout(() => {
              setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
            }, 2800);
            break;
          }

          case 'webrtc:signal': {
            if (signalHandlerRef.current) {
              signalHandlerRef.current(msg.fromPeerId, msg.signal);
            }
            break;
          }
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        if (pingIntervalRef.current !== null) {
          window.clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        if (errorMessageRef.current) return;
        reconnectAttemptRef.current += 1;
        const delay = Math.min(8000, 600 * Math.pow(1.6, reconnectAttemptRef.current));
        setConnectionState('reconnecting');
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pingIntervalRef.current !== null) {
        window.clearInterval(pingIntervalRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [roomCode, displayName, sendRaw]);

  return {
    connectionState,
    errorMessage,
    selfId,
    hostId,
    peers,
    playback,
    messages,
    reactions,
    clockOffsetMs,
    rttMs,
    getServerNow,
    registerSignalHandler,
    sendSignal,
    sendPlay,
    sendPause,
    sendSeek,
    sendRate,
    sendDuration,
    requestSync,
    setMediaSource,
    sendChatMessage,
    sendReaction,
    updatePeerMedia,
  };
}
