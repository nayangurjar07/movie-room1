import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  ChatMessage,
  ClientMessage,
  MediaSource,
  PeerInfo,
  PeerMediaStatus,
  PlaybackState,
  RoomSnapshot,
  ServerMessage,
} from './src/shared/protocol.ts';
import { DRIVE_ID_REGEX, generateRoomCode, normalizeRoomCode, ROOM_CODE_REGEX } from './src/utils/media.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const PEER_COLORS = ['#E5A93B', '#5BA4CF', '#D97B6C', '#67B88F', '#A78BFA', '#E28AB0'];
const MAX_CHAT_HISTORY = 150;
const MAX_PEERS_PER_ROOM = 16;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface ConnectedClient {
  id: string;
  ws: WebSocket;
  roomCode: string | null;
  alive: boolean;
}

interface RoomState {
  code: string;
  hostId: string | null;
  playback: PlaybackState;
  peers: Map<string, { info: PeerInfo; ws: WebSocket }>;
  messages: ChatMessage[];
  seenMessageIds: Set<string>;
  lastActivityAt: number;
}

const rooms = new Map<string, RoomState>();

function createEmptyPlayback(): PlaybackState {
  return {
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
}

function getOrCreateRoom(rawCode: string): RoomState | null {
  const code = normalizeRoomCode(rawCode);
  if (!ROOM_CODE_REGEX.test(code)) return null;
  let room = rooms.get(code);
  if (!room) {
    room = {
      code,
      hostId: null,
      playback: createEmptyPlayback(),
      peers: new Map(),
      messages: [],
      seenMessageIds: new Set(),
      lastActivityAt: Date.now(),
    };
    rooms.set(code, room);
  }
  room.lastActivityAt = Date.now();
  return room;
}

function safeSend(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function broadcast(room: RoomState, message: ServerMessage, excludePeerId?: string): void {
  const payload = JSON.stringify(message);
  for (const [peerId, entry] of room.peers.entries()) {
    if (excludePeerId && peerId === excludePeerId) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(payload);
    }
  }
}

function pushSystemMessage(room: RoomState, text: string): void {
  const msg: ChatMessage = {
    id: `sys-${crypto.randomUUID()}`,
    kind: 'system',
    senderId: null,
    senderName: 'Room',
    senderColor: '#9699A3',
    text,
    createdAt: Date.now(),
  };
  room.messages.push(msg);
  if (room.messages.length > MAX_CHAT_HISTORY) {
    room.messages.splice(0, room.messages.length - MAX_CHAT_HISTORY);
  }
  broadcast(room, { type: 'chat:message', message: msg });
}

function advancePlaybackTime(room: RoomState, now = Date.now()): number {
  const pb = room.playback;
  let t = Math.max(0, pb.currentTime);
  if (pb.playing) {
    const elapsed = Math.max(0, (now - pb.updatedAt) / 1000);
    t += elapsed * pb.playbackRate;
    if (pb.duration > 0) {
      t = Math.min(t, pb.duration);
    }
  }
  return t;
}

function sanitizeMediaSource(media: MediaSource, senderPeerId: string): MediaSource | null {
  if (!media || typeof media !== 'object') return null;
  const allowedTypes = new Set(['none', 'gdrive', 'gdrive_embed', 'url', 'local', 'screenshare']);
  if (!allowedTypes.has(media.type)) return null;

  const title = typeof media.title === 'string' ? media.title.trim().slice(0, 140) : '';
  const sourceId = typeof media.sourceId === 'string' ? media.sourceId.trim().slice(0, 500) : '';
  const localFileName =
    typeof media.localFileName === 'string' ? media.localFileName.trim().slice(0, 180) : undefined;

  if (media.type === 'gdrive') {
    if (!DRIVE_ID_REGEX.test(sourceId)) return null;
    return {
      type: 'gdrive',
      sourceId,
      streamUrl: `/api/drive-stream/${encodeURIComponent(sourceId)}`,
      title: title || 'Google Drive Movie',
      presenterPeerId: null,
    };
  }

  if (media.type === 'gdrive_embed') {
    if (!DRIVE_ID_REGEX.test(sourceId)) return null;
    return {
      type: 'gdrive_embed',
      sourceId,
      streamUrl: `https://drive.google.com/file/d/${encodeURIComponent(sourceId)}/preview`,
      title: title || 'Google Drive Preview',
      presenterPeerId: null,
    };
  }

  if (media.type === 'url') {
    try {
      const parsed = new URL(media.streamUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return {
        type: 'url',
        sourceId: parsed.toString(),
        streamUrl: parsed.toString(),
        title: title || 'Direct Stream',
        presenterPeerId: null,
      };
    } catch {
      return null;
    }
  }

  if (media.type === 'local') {
    return {
      type: 'local',
      sourceId: '',
      streamUrl: '',
      title: title || localFileName || 'Local Movie File',
      localFileName,
      presenterPeerId: null,
    };
  }

  if (media.type === 'screenshare') {
    return {
      type: 'screenshare',
      sourceId: '',
      streamUrl: '',
      title: title || 'Live Screen Share',
      presenterPeerId: senderPeerId,
    };
  }

  return {
    type: 'none',
    sourceId: '',
    streamUrl: '',
    title: '',
    presenterPeerId: null,
  };
}

function removeClientFromRoom(client: ConnectedClient): void {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  const entry = room.peers.get(client.id);
  if (!entry) return;

  const leavingName = entry.info.name;
  const wasPresenter =
    room.playback.media.type === 'screenshare' &&
    room.playback.media.presenterPeerId === client.id;

  room.peers.delete(client.id);
  room.lastActivityAt = Date.now();

  if (room.hostId === client.id) {
    const nextPeer = room.peers.values().next().value;
    room.hostId = nextPeer ? nextPeer.info.id : null;
    if (nextPeer) {
      nextPeer.info.isHost = true;
      broadcast(room, { type: 'peer:updated', peer: nextPeer.info });
    }
  }

  broadcast(room, { type: 'peer:left', peerId: client.id, hostId: room.hostId });
  pushSystemMessage(room, `${leavingName} left the room`);

  if (wasPresenter) {
    room.playback = {
      ...room.playback,
      playing: false,
      currentTime: 0,
      updatedAt: Date.now(),
      duration: 0,
      media: {
        type: 'none',
        sourceId: '',
        streamUrl: '',
        title: '',
        presenterPeerId: null,
      },
      seq: room.playback.seq + 1,
      lastUpdatedBy: client.id,
    };
    broadcast(room, {
      type: 'playback:updated',
      playback: room.playback,
      serverNow: Date.now(),
    });
  }
}

// Periodically prune idle empty rooms
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.peers.size === 0 && now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
      rooms.delete(code);
    }
  }
}, 15 * 60 * 1000).unref();

// --- Google Drive Streaming Proxy helpers ---

const DRIVE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function collectCookies(headers: Headers): string {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') {
    return getSetCookie
      .call(headers)
      .map((c) => c.split(';')[0])
      .filter(Boolean)
      .join('; ');
  }
  const single = headers.get('set-cookie');
  return single ? single.split(';')[0] : '';
}

function parseDriveConfirmUrl(html: string, fileId: string): string | null {
  // Modern Drive interstitial uses a form pointing to drive.usercontent.google.com/download
  const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/);
  const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/);
  const idMatch = html.match(/name="id"\s+value="([^"]+)"/);
  const exportMatch = html.match(/name="export"\s+value="([^"]+)"/);
  const actionMatch = html.match(/<form[^>]+action="([^"]+drive\.usercontent\.google\.com[^"]*)"/i);

  if (uuidMatch || actionMatch) {
    const base = actionMatch
      ? actionMatch[1].replace(/&amp;/g, '&')
      : 'https://drive.usercontent.google.com/download';
    const url = new URL(base);
    url.searchParams.set('id', idMatch?.[1] || fileId);
    url.searchParams.set('export', exportMatch?.[1] || 'download');
    url.searchParams.set('confirm', confirmMatch?.[1] || 't');
    if (uuidMatch?.[1]) {
      url.searchParams.set('uuid', uuidMatch[1]);
    }
    return url.toString();
  }

  // Legacy confirm query token fallback
  const legacyMatch = html.match(/confirm=([0-9A-Za-z_-]+)/);
  if (legacyMatch) {
    return `https://drive.google.com/uc?export=download&confirm=${encodeURIComponent(
      legacyMatch[1],
    )}&id=${encodeURIComponent(fileId)}`;
  }

  return null;
}

function isDriveSignInHtml(html: string): boolean {
  return (
    /accounts\.google\.com\/ServiceLogin/i.test(html) ||
    /Sign in - Google Accounts/i.test(html) ||
    /You need access/i.test(html)
  );
}

function isDriveQuotaHtml(html: string): boolean {
  return (
    /Too many users have viewed or downloaded this file recently/i.test(html) ||
    /Download quota exceeded/i.test(html)
  );
}

async function fetchDriveStreamResponse(
  fileId: string,
  rangeHeader?: string,
  signal?: AbortSignal,
): Promise<
  | { ok: true; response: globalThis.Response; fileName?: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const baseHeaders: Record<string, string> = {
    'User-Agent': DRIVE_USER_AGENT,
    Accept: '*/*',
  };
  if (rangeHeader) {
    baseHeaders.Range = rangeHeader;
  }

  const initialUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    fileId,
  )}&export=download&confirm=t`;

  let res = await fetch(initialUrl, {
    headers: baseHeaders,
    redirect: 'follow',
    signal,
  });

  const firstContentType = (res.headers.get('content-type') || '').toLowerCase();

  // If Google Drive returns an HTML interstitial (virus scan confirm, sign-in, or quota error)
  if (firstContentType.includes('text/html')) {
    const cookies = collectCookies(res.headers);
    const html = await res.text();

    if (isDriveQuotaHtml(html)) {
      return {
        ok: false,
        status: 429,
        code: 'quota_exceeded',
        message:
          'Google Drive download quota was reached for this file. Switch to Drive Preview or use Screen Share with audio.',
      };
    }

    if (isDriveSignInHtml(html)) {
      return {
        ok: false,
        status: 403,
        code: 'access_denied',
        message:
          'This Google Drive link is restricted. Set sharing to "Anyone with the link" or use Screen Share with audio.',
      };
    }

    const confirmUrl = parseDriveConfirmUrl(html, fileId);
    if (confirmUrl) {
      const retryHeaders: Record<string, string> = { ...baseHeaders };
      if (cookies) {
        retryHeaders.Cookie = cookies;
      }
      res = await fetch(confirmUrl, {
        headers: retryHeaders,
        redirect: 'follow',
        signal,
      });
    } else {
      return {
        ok: false,
        status: 415,
        code: 'embed_only',
        message:
          'Google Drive returned a webpage instead of a direct video stream. Try Drive Preview or Screen Share.',
      };
    }
  }

  const finalContentType = (res.headers.get('content-type') || '').toLowerCase();
  if (finalContentType.includes('text/html')) {
    const html = await res.text();
    if (isDriveQuotaHtml(html)) {
      return {
        ok: false,
        status: 429,
        code: 'quota_exceeded',
        message:
          'Google Drive download quota was reached for this file. Switch to Drive Preview or use Screen Share.',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'embed_only',
      message:
        'Could not stream directly from Google Drive. Make sure the file is public ("Anyone with the link") or switch to Drive Preview.',
    };
  }

  if (!res.ok && res.status !== 206) {
    return {
      ok: false,
      status: res.status === 404 ? 404 : 502,
      code: res.status === 404 ? 'not_found' : 'upstream_error',
      message:
        res.status === 404
          ? 'Google Drive file not found. Check the link and try again.'
          : 'Google Drive could not deliver this video right now. Try Drive Preview or Screen Share.',
    };
  }

  const disposition = res.headers.get('content-disposition') || '';
  const nameMatch = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const fileName = nameMatch ? decodeURIComponent(nameMatch[1]) : undefined;

  return { ok: true, response: res, fileName };
}

function handleClientMessage(client: ConnectedClient, raw: string): void {
  let msg: ClientMessage;
  try {
    msg = JSON.parse(raw) as ClientMessage;
  } catch {
    return;
  }

  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'sync:ping') {
    safeSend(client.ws, {
      type: 'sync:pong',
      clientSentAt: typeof msg.clientSentAt === 'number' ? msg.clientSentAt : Date.now(),
      serverNow: Date.now(),
    });
    return;
  }

  if (msg.type === 'room:join') {
    const cleanCode = normalizeRoomCode(msg.roomCode || '');
    const room = getOrCreateRoom(cleanCode);
    if (!room) {
      safeSend(client.ws, { type: 'room:error', message: 'Invalid room code.' });
      return;
    }

    if (room.peers.size >= MAX_PEERS_PER_ROOM) {
      safeSend(client.ws, { type: 'room:error', message: 'This screening room is full.' });
      return;
    }

    if (client.roomCode && client.roomCode !== room.code) {
      removeClientFromRoom(client);
    }

    const displayName =
      typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim().slice(0, 32) : 'Guest';

    const color = PEER_COLORS[room.peers.size % PEER_COLORS.length];
    const isHost = !room.hostId || !room.peers.has(room.hostId);
    if (isHost) {
      room.hostId = client.id;
    }

    const peerInfo: PeerInfo = {
      id: client.id,
      name: displayName,
      color,
      isHost,
      joinedAt: Date.now(),
      media: {
        inVoice: false,
        micMuted: true,
        deafened: false,
        cameraOn: false,
        screenSharing: false,
        speaking: false,
      },
    };

    room.peers.set(client.id, { info: peerInfo, ws: client.ws });
    client.roomCode = room.code;
    room.lastActivityAt = Date.now();

    const snapshot: RoomSnapshot = {
      roomCode: room.code,
      selfId: client.id,
      hostId: room.hostId,
      serverNow: Date.now(),
      playback: { ...room.playback },
      peers: Array.from(room.peers.values()).map((p) => p.info),
      messages: room.messages.slice(-MAX_CHAT_HISTORY),
    };

    safeSend(client.ws, { type: 'room:joined', snapshot });
    broadcast(room, { type: 'peer:joined', peer: peerInfo, hostId: room.hostId }, client.id);
    pushSystemMessage(room, `${displayName} joined the room`);
    return;
  }

  // All remaining messages require being inside a room
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) return;
  const selfEntry = room.peers.get(client.id);
  if (!selfEntry) return;
  room.lastActivityAt = Date.now();

  switch (msg.type) {
    case 'playback:request_sync': {
      safeSend(client.ws, {
        type: 'playback:updated',
        playback: { ...room.playback },
        serverNow: Date.now(),
      });
      break;
    }

    case 'playback:play': {
      const now = Date.now();
      const targetTime =
        typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)
          ? Math.max(0, msg.currentTime)
          : advancePlaybackTime(room, now);
      room.playback = {
        ...room.playback,
        playing: true,
        currentTime: targetTime,
        updatedAt: now,
        seq: room.playback.seq + 1,
        lastUpdatedBy: client.id,
      };
      broadcast(room, { type: 'playback:updated', playback: room.playback, serverNow: now });
      break;
    }

    case 'playback:pause': {
      const now = Date.now();
      const targetTime =
        typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)
          ? Math.max(0, msg.currentTime)
          : advancePlaybackTime(room, now);
      room.playback = {
        ...room.playback,
        playing: false,
        currentTime: targetTime,
        updatedAt: now,
        seq: room.playback.seq + 1,
        lastUpdatedBy: client.id,
      };
      broadcast(room, { type: 'playback:updated', playback: room.playback, serverNow: now });
      break;
    }

    case 'playback:seek': {
      const now = Date.now();
      const targetTime =
        typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)
          ? Math.max(0, msg.currentTime)
          : 0;
      room.playback = {
        ...room.playback,
        currentTime: targetTime,
        updatedAt: now,
        seq: room.playback.seq + 1,
        lastUpdatedBy: client.id,
      };
      broadcast(room, { type: 'playback:updated', playback: room.playback, serverNow: now });
      break;
    }

    case 'playback:rate': {
      const now = Date.now();
      const rate =
        typeof msg.playbackRate === 'number' && Number.isFinite(msg.playbackRate)
          ? Math.max(0.25, Math.min(2.5, msg.playbackRate))
          : 1;
      const targetTime =
        typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)
          ? Math.max(0, msg.currentTime)
          : advancePlaybackTime(room, now);
      room.playback = {
        ...room.playback,
        playbackRate: rate,
        currentTime: targetTime,
        updatedAt: now,
        seq: room.playback.seq + 1,
        lastUpdatedBy: client.id,
      };
      broadcast(room, { type: 'playback:updated', playback: room.playback, serverNow: now });
      break;
    }

    case 'playback:duration': {
      if (
        typeof msg.duration === 'number' &&
        Number.isFinite(msg.duration) &&
        msg.duration > 0 &&
        Math.abs(room.playback.duration - msg.duration) > 1
      ) {
        room.playback = {
          ...room.playback,
          duration: msg.duration,
        };
        broadcast(room, {
          type: 'playback:updated',
          playback: room.playback,
          serverNow: Date.now(),
        });
      }
      break;
    }

    case 'media:set': {
      const sanitized = sanitizeMediaSource(msg.media, client.id);
      if (!sanitized) return;
      const now = Date.now();
      const shouldReset = msg.resetTime !== false;
      room.playback = {
        playing: sanitized.type === 'screenshare',
        currentTime: shouldReset ? 0 : advancePlaybackTime(room, now),
        updatedAt: now,
        playbackRate: shouldReset ? 1 : room.playback.playbackRate,
        duration: shouldReset ? 0 : room.playback.duration,
        media: sanitized,
        seq: room.playback.seq + 1,
        lastUpdatedBy: client.id,
      };
      broadcast(room, { type: 'playback:updated', playback: room.playback, serverNow: now });

      if (sanitized.type === 'screenshare') {
        pushSystemMessage(room, `${selfEntry.info.name} started sharing their screen`);
      } else if (sanitized.type === 'gdrive') {
        pushSystemMessage(room, `${selfEntry.info.name} loaded "${sanitized.title}" from Google Drive`);
      } else if (sanitized.type === 'gdrive_embed') {
        pushSystemMessage(room, `${selfEntry.info.name} switched to Drive Preview for "${sanitized.title}"`);
      } else if (sanitized.type === 'url') {
        pushSystemMessage(room, `${selfEntry.info.name} loaded "${sanitized.title}"`);
      } else if (sanitized.type === 'local') {
        pushSystemMessage(room, `${selfEntry.info.name} selected local file "${sanitized.title}"`);
      } else if (sanitized.type === 'none') {
        pushSystemMessage(room, `${selfEntry.info.name} cleared the screen`);
      }
      break;
    }

    case 'chat:send': {
      const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 1000) : '';
      const id = typeof msg.id === 'string' && msg.id.trim() ? msg.id.trim().slice(0, 80) : crypto.randomUUID();
      if (!text || room.seenMessageIds.has(id)) return;
      room.seenMessageIds.add(id);
      if (room.seenMessageIds.size > 600) {
        const first = room.seenMessageIds.values().next().value;
        if (first) room.seenMessageIds.delete(first);
      }

      const chatMsg: ChatMessage = {
        id,
        kind: 'user',
        senderId: client.id,
        senderName: selfEntry.info.name,
        senderColor: selfEntry.info.color,
        text,
        createdAt: Date.now(),
      };
      room.messages.push(chatMsg);
      if (room.messages.length > MAX_CHAT_HISTORY) {
        room.messages.splice(0, room.messages.length - MAX_CHAT_HISTORY);
      }
      broadcast(room, { type: 'chat:message', message: chatMsg });
      break;
    }

    case 'reaction:send': {
      const allowedEmojis = new Set(['😂', '🔥', '❤️', '😮', '👏', '🍿']);
      if (!allowedEmojis.has(msg.emoji)) return;
      const reaction = {
        id: typeof msg.id === 'string' ? msg.id.slice(0, 64) : crypto.randomUUID(),
        emoji: msg.emoji,
        senderId: client.id,
        senderName: selfEntry.info.name,
        createdAt: Date.now(),
      };
      broadcast(room, { type: 'reaction:event', reaction });
      break;
    }

    case 'peer:update_media': {
      if (!msg.media || typeof msg.media !== 'object') return;
      const patch: Partial<PeerMediaStatus> = {};
      if (typeof msg.media.inVoice === 'boolean') patch.inVoice = msg.media.inVoice;
      if (typeof msg.media.micMuted === 'boolean') patch.micMuted = msg.media.micMuted;
      if (typeof msg.media.deafened === 'boolean') patch.deafened = msg.media.deafened;
      if (typeof msg.media.cameraOn === 'boolean') patch.cameraOn = msg.media.cameraOn;
      if (typeof msg.media.screenSharing === 'boolean') patch.screenSharing = msg.media.screenSharing;
      if (typeof msg.media.speaking === 'boolean') patch.speaking = msg.media.speaking;

      selfEntry.info = {
        ...selfEntry.info,
        media: { ...selfEntry.info.media, ...patch },
      };
      broadcast(room, { type: 'peer:updated', peer: selfEntry.info });
      break;
    }

    case 'webrtc:signal': {
      if (!msg.targetPeerId || !msg.signal) return;
      const target = room.peers.get(msg.targetPeerId);
      if (!target) return;
      safeSend(target.ws, {
        type: 'webrtc:signal',
        fromPeerId: client.id,
        signal: msg.signal,
      });
      break;
    }

    default:
      break;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Create a new screening room
  app.post('/api/rooms', (_req: Request, res: Response) => {
    let code = generateRoomCode(6);
    for (let i = 0; i < 8 && rooms.has(code); i += 1) {
      code = generateRoomCode(6);
    }
    const room = getOrCreateRoom(code);
    if (!room) {
      res.status(500).json({ error: 'Could not create room.' });
      return;
    }
    res.json({ roomCode: room.code });
  });

  // Check if a room exists and how many peers are inside
  app.get('/api/rooms/:code', (req: Request, res: Response) => {
    const code = normalizeRoomCode(req.params.code || '');
    if (!ROOM_CODE_REGEX.test(code)) {
      res.status(400).json({ error: 'Invalid room code format.' });
      return;
    }
    const room = rooms.get(code);
    if (!room) {
      res.json({ exists: false, roomCode: code, peerCount: 0, title: '' });
      return;
    }
    res.json({
      exists: true,
      roomCode: room.code,
      peerCount: room.peers.size,
      title: room.playback.media.title || '',
    });
  });

  // Probe Google Drive file metadata (title + direct streamability)
  app.get('/api/drive-meta/:fileId', async (req: Request, res: Response) => {
    const fileId = (req.params.fileId || '').trim();
    if (!DRIVE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);

    try {
      const probe = await fetchDriveStreamResponse(fileId, 'bytes=0-1023', controller.signal);
      if (probe.ok) {
        const contentType = probe.response.headers.get('content-type') || 'video/mp4';
        const isVideo =
          contentType.startsWith('video/') ||
          contentType.includes('octet-stream') ||
          contentType.includes('matroska') ||
          contentType.includes('mp4');
        // Discard tiny probe body
        await probe.response.body?.cancel().catch(() => {});
        res.json({
          accessible: true,
          streamable: isVideo,
          fileName: probe.fileName || '',
          contentType,
        });
        return;
      }

      // Fallback: check public /view page title
      let fallbackTitle = '';
      try {
        const viewRes = await fetch(
          `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`,
          {
            headers: { 'User-Agent': DRIVE_USER_AGENT },
            signal: controller.signal,
          },
        );
        if (viewRes.ok) {
          const html = await viewRes.text();
          const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
          if (titleMatch) {
            fallbackTitle = titleMatch[1].replace(/\s*-\s*Google Drive\s*$/i, '').trim();
          }
        }
      } catch {
        // Ignore title lookup failures
      }

      res.status(200).json({
        accessible: false,
        streamable: false,
        code: probe.code,
        message: probe.message,
        fileName: fallbackTitle,
      });
    } catch {
      res.status(200).json({
        accessible: false,
        streamable: false,
        code: 'probe_timeout',
        message: 'Could not reach Google Drive right now. You can try Drive Preview or Screen Share.',
        fileName: '',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Google Drive HTTP Range streaming proxy
  app.get('/api/drive-stream/:fileId', async (req: Request, res: Response) => {
    const fileId = (req.params.fileId || '').trim();
    if (!DRIVE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    const abortController = new AbortController();
    req.on('close', () => {
      abortController.abort();
    });

    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const result = await fetchDriveStreamResponse(fileId, rangeHeader, abortController.signal);

      if (!result.ok) {
        res.status(result.status).json({
          error: result.message,
          code: result.code,
        });
        return;
      }

      const upstream = result.response;
      const rawContentType = upstream.headers.get('content-type') || 'video/mp4';
      const contentType =
        rawContentType.includes('octet-stream') ? 'video/mp4' : rawContentType;

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        return;
      }
      if (!res.headersSent) {
        res.status(502).json({
          error: 'Streaming from Google Drive failed. Try Drive Preview or Screen Share.',
          code: 'stream_error',
        });
      }
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    const client: ConnectedClient = {
      id: crypto.randomUUID(),
      ws,
      roomCode: null,
      alive: true,
    };

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (data) => {
      handleClientMessage(client, String(data));
    });

    ws.on('close', () => {
      removeClientFromRoom(client);
    });

    ws.on('error', () => {
      removeClientFromRoom(client);
    });
  });

  // Heartbeat to prune dead sockets cleanly
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 25000);
  wss.on('close', () => clearInterval(heartbeat));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
          res.status(404).json({ error: 'Not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KinoRoom server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KinoRoom server:', err);
  process.exit(1);
});
