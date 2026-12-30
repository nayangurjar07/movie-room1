export type SourceType =
  | 'none'
  | 'gdrive'
  | 'gdrive_embed'
  | 'url'
  | 'local'
  | 'screenshare';

export interface MediaSource {
  type: SourceType;
  /** File ID for Google Drive, direct URL for 'url', or empty for local/screenshare/none */
  sourceId: string;
  /** Streamable URL (e.g. /api/drive-stream/:id or direct video URL) */
  streamUrl: string;
  /** Display title of the movie/stream */
  title: string;
  /** Peer ID sharing their screen (when type === 'screenshare') */
  presenterPeerId?: string | null;
  /** Optional filename hint when using local synced file */
  localFileName?: string;
}

export interface PlaybackState {
  playing: boolean;
  /** Playback position in seconds at `updatedAt` */
  currentTime: number;
  /** Authoritative server timestamp (ms since epoch) when currentTime was recorded */
  updatedAt: number;
  playbackRate: number;
  duration: number;
  media: MediaSource;
  /** Monotonic counter for idempotent reconciliation */
  seq: number;
  lastUpdatedBy: string | null;
}

export interface PeerMediaStatus {
  inVoice: boolean;
  micMuted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  speaking: boolean;
}

export interface PeerInfo {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
  media: PeerMediaStatus;
}

export interface ChatMessage {
  id: string;
  kind: 'user' | 'system';
  senderId: string | null;
  senderName: string;
  senderColor: string;
  text: string;
  createdAt: number;
}

export interface ReactionEvent {
  id: string;
  emoji: string;
  senderId: string;
  senderName: string;
  createdAt: number;
}

export interface RoomSnapshot {
  roomCode: string;
  selfId: string;
  hostId: string | null;
  serverNow: number;
  playback: PlaybackState;
  peers: PeerInfo[];
  messages: ChatMessage[];
}

export type ClientMessage =
  | { type: 'room:join'; roomCode: string; name: string }
  | { type: 'sync:ping'; clientSentAt: number }
  | { type: 'playback:play'; currentTime: number }
  | { type: 'playback:pause'; currentTime: number }
  | { type: 'playback:seek'; currentTime: number }
  | { type: 'playback:rate'; playbackRate: number; currentTime: number }
  | { type: 'playback:duration'; duration: number }
  | { type: 'playback:request_sync' }
  | { type: 'media:set'; media: MediaSource; resetTime?: boolean }
  | { type: 'chat:send'; id: string; text: string }
  | { type: 'reaction:send'; id: string; emoji: string }
  | { type: 'peer:update_media'; media: Partial<PeerMediaStatus> }
  | {
      type: 'webrtc:signal';
      targetPeerId: string;
      signal:
        | { kind: 'offer'; sdp: RTCSessionDescriptionInit; purpose?: string }
        | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'ice'; candidate: RTCIceCandidateInit }
        | { kind: 'renegotiate' };
    };

export type ServerMessage =
  | { type: 'room:joined'; snapshot: RoomSnapshot }
  | { type: 'room:error'; message: string }
  | { type: 'sync:pong'; clientSentAt: number; serverNow: number }
  | { type: 'playback:updated'; playback: PlaybackState; serverNow: number }
  | { type: 'peer:joined'; peer: PeerInfo; hostId: string | null }
  | { type: 'peer:left'; peerId: string; hostId: string | null }
  | { type: 'peer:updated'; peer: PeerInfo }
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'reaction:event'; reaction: ReactionEvent }
  | {
      type: 'webrtc:signal';
      fromPeerId: string;
      signal:
        | { kind: 'offer'; sdp: RTCSessionDescriptionInit; purpose?: string }
        | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'ice'; candidate: RTCIceCandidateInit }
        | { kind: 'renegotiate' };
    };
