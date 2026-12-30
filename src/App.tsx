import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  LogOut,
  MessageSquare,
  Plus,
} from 'lucide-react';
import { LobbyScreen } from './components/LobbyScreen';
import { PlaybackControls } from './components/PlaybackControls';
import { RoomSidebar } from './components/RoomSidebar';
import { ScreeningStage } from './components/ScreeningStage';
import { SourceModal, type SourceTab } from './components/SourceModal';
import { useWatchRoom } from './hooks/useWatchRoom';
import { useWebRTC } from './hooks/useWebRTC';
import type { MediaSource } from './shared/protocol';
import {
  buildDrivePreviewUrl,
  formatRoomCode,
  normalizeRoomCode,
  ROOM_CODE_REGEX,
} from './utils/media';

const STORAGE_NAME_KEY = 'kinoroom_display_name';

function getInitialRoomFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (!raw) return null;
  const clean = normalizeRoomCode(raw);
  return ROOM_CODE_REGEX.test(clean) ? clean : null;
}

export default function App() {
  const initialUrlRoom = getInitialRoomFromUrl();
  const [savedName, setSavedName] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && initialUrlRoom) {
      return initialUrlRoom;
    }
    return null;
  });
  const [isCreating, setIsCreating] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  const persistName = useCallback((name: string) => {
    setSavedName(name);
    try {
      localStorage.setItem(STORAGE_NAME_KEY, name);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const handleCreateRoom = useCallback(
    async (name: string) => {
      setIsCreating(true);
      setLobbyError(null);
      persistName(name);
      try {
        const res = await fetch('/api/rooms', { method: 'POST' });
        if (!res.ok) throw new Error('Failed to create room');
        const data = (await res.json()) as { roomCode: string };
        const url = new URL(window.location.href);
        url.searchParams.set('room', data.roomCode);
        url.searchParams.delete('autostart');
        window.history.replaceState({}, '', url.toString());
        setActiveRoomCode(data.roomCode);
      } catch {
        setLobbyError('Could not create a room right now. Please try again.');
      } finally {
        setIsCreating(false);
      }
    },
    [persistName],
  );

  const handleJoinRoom = useCallback(
    (code: string, name: string) => {
      setLobbyError(null);
      persistName(name);
      const url = new URL(window.location.href);
      url.searchParams.set('room', code);
      url.searchParams.delete('autostart');
      window.history.replaceState({}, '', url.toString());
      setActiveRoomCode(code);
    },
    [persistName],
  );

  const handleLeaveRoom = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('autostart');
    window.history.replaceState({}, '', url.toString());
    setActiveRoomCode(null);
  }, []);

  if (!activeRoomCode) {
    return (
      <LobbyScreen
        initialRoomCode={initialUrlRoom || ''}
        initialName={savedName}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        isCreating={isCreating}
        error={lobbyError}
      />
    );
  }

  return (
    <ScreeningRoomView
      roomCode={activeRoomCode}
      displayName={savedName || 'Guest'}
      onLeave={handleLeaveRoom}
      toast={toast}
      showToast={showToast}
    />
  );
}

interface ScreeningRoomViewProps {
  roomCode: string;
  displayName: string;
  onLeave: () => void;
  toast: string | null;
  showToast: (message: string) => void;
}

function ScreeningRoomView({
  roomCode,
  displayName,
  onLeave,
  toast,
  showToast,
}: ScreeningRoomViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [localTime, setLocalTime] = useState(0);
  const [driftMs, setDriftMs] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [sourceInitialTab, setSourceInitialTab] = useState<SourceTab>('gdrive');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [localFileUrl, setLocalFileUrl] = useState<string | null>(null);

  const room = useWatchRoom({ roomCode, displayName });

  const webrtc = useWebRTC({
    selfId: room.selfId,
    peers: room.peers,
    presenterPeerId: room.playback.media.presenterPeerId,
    sendSignal: room.sendSignal,
    registerSignalHandler: room.registerSignalHandler,
    updatePeerMedia: room.updatePeerMedia,
    onScreenShareStarted: (label) => {
      room.setMediaSource({
        type: 'screenshare',
        sourceId: '',
        streamUrl: '',
        title: label,
      });
    },
    onScreenShareStopped: () => {
      if (
        room.playback.media.type === 'screenshare' &&
        room.playback.media.presenterPeerId === room.selfId
      ) {
        room.setMediaSource({
          type: 'none',
          sourceId: '',
          streamUrl: '',
          title: '',
        });
      }
    },
    onToast: showToast,
  });

  // Clean up object URL for local movie files
  useEffect(() => {
    return () => {
      if (localFileUrl) URL.revokeObjectURL(localFileUrl);
    };
  }, [localFileUrl]);

  // Keep fullscreen state in sync with browser Esc exits
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  const handleSelectMedia = useCallback(
    (media: MediaSource, localFile?: File) => {
      if (webrtc.localScreenStream && media.type !== 'screenshare') {
        webrtc.stopScreenShare();
      }
      if (localFile) {
        if (localFileUrl) URL.revokeObjectURL(localFileUrl);
        setLocalFileUrl(URL.createObjectURL(localFile));
      }
      room.setMediaSource(media, true);
    },
    [localFileUrl, room, webrtc],
  );

  const handlePickMatchingLocalFile = useCallback(
    (file: File) => {
      if (localFileUrl) URL.revokeObjectURL(localFileUrl);
      setLocalFileUrl(URL.createObjectURL(file));
      showToast(`Loaded "${file.name}" for synced playback`);
    },
    [localFileUrl, showToast],
  );

  const handleSwitchToDriveEmbed = useCallback(
    (media: MediaSource) => {
      room.setMediaSource(
        {
          type: 'gdrive_embed',
          sourceId: media.sourceId,
          streamUrl: buildDrivePreviewUrl(media.sourceId),
          title: media.title,
        },
        false,
      );
      showToast('Switched to Google Drive Preview player');
    },
    [room, showToast],
  );

  const handleCopyInvite = useCallback(async () => {
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      showToast('Invite link copied — send it to your friend');
      window.setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      showToast(`Room code: ${formatRoomCode(roomCode)}`);
    }
  }, [roomCode, showToast]);

  const handleTogglePlay = useCallback(() => {
    const v = videoRef.current;
    const t = v ? v.currentTime : localTime;
    if (room.playback.playing) room.sendPause(t);
    else room.sendPlay(t);
  }, [localTime, room]);

  // Keyboard shortcuts (Space, arrows, M, F, and V push-to-talk)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.code === 'KeyV' && !typing && webrtc.pushToTalk) {
        webrtc.setPttHeld(true);
        return;
      }

      if (typing) return;

      const isHtml5 =
        room.playback.media.type === 'gdrive' ||
        room.playback.media.type === 'url' ||
        room.playback.media.type === 'local';

      if (e.code === 'Space' && isHtml5) {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft' && isHtml5) {
        e.preventDefault();
        const t = Math.max(0, (videoRef.current?.currentTime ?? localTime) - 5);
        room.sendSeek(t);
      } else if (e.code === 'ArrowRight' && isHtml5) {
        e.preventDefault();
        const dur = room.playback.duration || videoRef.current?.duration || Infinity;
        const t = Math.min(dur, (videoRef.current?.currentTime ?? localTime) + 5);
        room.sendSeek(t);
      } else if (e.code === 'KeyM') {
        setMuted((prev) => !prev);
      } else if (e.code === 'KeyF') {
        toggleFullscreen();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyV' && webrtc.pushToTalk) {
        webrtc.setPttHeld(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleTogglePlay, localTime, room, toggleFullscreen, webrtc]);

  const isPresenter = Boolean(
    room.playback.media.presenterPeerId &&
      room.playback.media.presenterPeerId === room.selfId,
  );

  const openSourceTab = (tab: SourceTab) => {
    setSourceInitialTab(tab);
    setSourceModalOpen(true);
  };

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex flex-col bg-[#0E0F12] text-[#F4F3EF]">
      {/* Screening Room Top Bar */}
      <header className="h-14 px-4 sm:px-5 flex items-center justify-between gap-4 border-b border-white/8 bg-[#15171C] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave screening room"
            className="p-1.5 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4 rotate-180" aria-hidden="true" />
          </button>
          <span className="font-display text-lg font-semibold tracking-tight whitespace-nowrap shrink-0">
            KinoRoom
          </span>
          {room.playback.media.title && (
            <>
              <span className="hidden sm:inline text-white/20" aria-hidden="true">
                /
              </span>
              <span className="hidden sm:inline text-sm text-[#D0CFC9] truncate max-w-[260px]">
                {room.playback.media.title}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openSourceTab('gdrive')}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#D8D7D2] hover:text-[#F4F3EF] hover:bg-white/6 border border-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Load movie</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedInvite ? (
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="font-mono tracking-wider">{formatRoomCode(roomCode)}</span>
            <span className="hidden sm:inline font-sans">Invite</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open chat and voice sidebar"
            className="lg:hidden p-2 rounded-lg border border-white/12 text-[#D8D7D2] hover:text-[#F4F3EF] cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main theater layout */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <main className="flex-1 min-w-0 flex flex-col bg-[#090A0D]">
          {room.errorMessage ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
              <p className="text-base font-medium text-[#F4F3EF]">{room.errorMessage}</p>
              <button
                type="button"
                onClick={onLeave}
                className="mt-4 px-4 py-2 rounded-lg bg-[#E5A93B] text-[#0E0F12] text-sm font-semibold cursor-pointer"
              >
                Back to lobby
              </button>
            </div>
          ) : (
            <ScreeningStage
              playback={room.playback}
              selfId={room.selfId}
              peers={room.peers}
              localFileUrl={localFileUrl}
              localScreenStream={webrtc.localScreenStream}
              remoteScreenStream={webrtc.remoteScreenStream}
              localCameraStream={webrtc.localCameraStream}
              remoteCameraStreams={webrtc.remoteCameraStreams}
              reactions={room.reactions}
              volume={volume}
              muted={muted}
              getServerNow={room.getServerNow}
              onLocalTimeUpdate={setLocalTime}
              onDriftUpdate={setDriftMs}
              onVideoPlay={(t) => room.sendPlay(t)}
              onVideoPause={(t) => room.sendPause(t)}
              onVideoSeeked={(t) => room.sendSeek(t)}
              onVideoDuration={(d) => room.sendDuration(d)}
              onOpenSourceTab={openSourceTab}
              onStartScreenShare={webrtc.startScreenShare}
              onSwitchToDriveEmbed={handleSwitchToDriveEmbed}
              onPickLocalFile={handlePickMatchingLocalFile}
              onToggleFullscreen={toggleFullscreen}
              stageRef={stageRef}
              videoRef={videoRef}
            />
          )}

          <PlaybackControls
            sourceType={room.playback.media.type}
            playing={room.playback.playing}
            currentTime={localTime}
            duration={room.playback.duration}
            playbackRate={room.playback.playbackRate}
            volume={volume}
            muted={muted}
            isFullscreen={isFullscreen}
            driftMs={driftMs}
            rttMs={room.rttMs}
            isPresenter={isPresenter}
            onTogglePlay={handleTogglePlay}
            onSeek={(t) => room.sendSeek(t)}
            onRateChange={(rate) => room.sendRate(rate, localTime)}
            onVolumeChange={(v) => {
              setVolume(v);
              if (v > 0 && muted) setMuted(false);
            }}
            onToggleMute={() => setMuted((prev) => !prev)}
            onToggleFullscreen={toggleFullscreen}
            onResync={() => {
              room.requestSync();
              showToast('Synced playback clock');
            }}
            onOpenSource={() => openSourceTab('gdrive')}
            onStopScreenShare={webrtc.stopScreenShare}
          />
        </main>

        {/* Mobile backdrop */}
        {mobileSidebarOpen && (
          <div
            className="lg:hidden fixed inset-0 z-30 bg-black/60"
            onClick={() => setMobileSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        <RoomSidebar
          roomCode={roomCode}
          selfId={room.selfId}
          peers={room.peers}
          messages={room.messages}
          inVoice={webrtc.inVoice}
          micMuted={webrtc.micMuted}
          deafened={webrtc.deafened}
          cameraOn={webrtc.cameraOn}
          isScreenSharing={Boolean(webrtc.localScreenStream)}
          pushToTalk={webrtc.pushToTalk}
          isSpeaking={webrtc.isSpeaking}
          audioDevices={webrtc.audioDevices}
          selectedMicId={webrtc.selectedMicId}
          peerVolumes={webrtc.peerVolumes}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          onSendMessage={room.sendChatMessage}
          onSendReaction={room.sendReaction}
          onSeekToTime={(sec) => {
            room.sendSeek(sec);
            showToast(`Jumped to ${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`);
          }}
          onJoinVoice={webrtc.joinVoice}
          onLeaveVoice={webrtc.leaveVoice}
          onToggleMicMute={webrtc.toggleMicMute}
          onToggleDeafen={webrtc.toggleDeafen}
          onToggleCamera={webrtc.toggleCamera}
          onToggleScreenShare={() => {
            if (webrtc.localScreenStream) webrtc.stopScreenShare();
            else void webrtc.startScreenShare();
          }}
          onTogglePushToTalk={webrtc.togglePushToTalk}
          onSelectMicDevice={webrtc.selectMicDevice}
          onSetPeerVolume={webrtc.setPeerVolume}
          onCopyInvite={() => void handleCopyInvite()}
          copiedInvite={copiedInvite}
        />
      </div>

      {/* Reconnecting banner (only shown when connection drops) */}
      {room.connectionState === 'reconnecting' && (
        <div
          role="status"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-lg bg-[#3A2E14] border border-[#E5A93B]/40 text-xs text-[#F4D28A]"
        >
          Reconnecting to room...
        </div>
      )}

      {/* Subtle toast notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#1C1F26] border border-white/12 text-xs text-[#F4F3EF] shadow-lg"
        >
          {toast}
        </div>
      )}

      <SourceModal
        key={`${sourceModalOpen}-${sourceInitialTab}`}
        open={sourceModalOpen}
        initialTab={sourceInitialTab}
        isScreenSharing={Boolean(webrtc.localScreenStream)}
        onClose={() => setSourceModalOpen(false)}
        onSelectMedia={handleSelectMedia}
        onStartScreenShare={webrtc.startScreenShare}
        onStopScreenShare={webrtc.stopScreenShare}
      />
    </div>
  );
}
