import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileVideo,
  Globe,
  HardDrive,
  Loader2,
  MonitorUp,
  Play,
  Volume2,
} from 'lucide-react';
import type { MediaSource, PeerInfo, PlaybackState, ReactionEvent } from '../shared/protocol';
import {
  computeDriftAction,
  formatTimecode,
  projectPlaybackTime,
} from '../utils/sync';
import type { SourceTab } from './SourceModal';

interface ScreeningStageProps {
  playback: PlaybackState;
  selfId: string | null;
  peers: PeerInfo[];
  localFileUrl: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  localCameraStream: MediaStream | null;
  remoteCameraStreams: Record<string, MediaStream>;
  reactions: ReactionEvent[];
  volume: number;
  muted: boolean;
  getServerNow: () => number;
  onLocalTimeUpdate: (time: number) => void;
  onDriftUpdate: (driftMs: number) => void;
  onVideoPlay: (time: number) => void;
  onVideoPause: (time: number) => void;
  onVideoSeeked: (time: number) => void;
  onVideoDuration: (duration: number) => void;
  onOpenSourceTab: (tab: SourceTab) => void;
  onStartScreenShare: () => Promise<void>;
  onSwitchToDriveEmbed: (media: MediaSource) => void;
  onPickLocalFile: (file: File) => void;
  onToggleFullscreen: () => void;
  stageRef: React.RefObject<HTMLDivElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

export function ScreeningStage({
  playback,
  selfId,
  peers,
  localFileUrl,
  localScreenStream,
  remoteScreenStream,
  localCameraStream,
  remoteCameraStreams,
  reactions,
  volume,
  muted,
  getServerNow,
  onLocalTimeUpdate,
  onDriftUpdate,
  onVideoPlay,
  onVideoPause,
  onVideoSeeked,
  onVideoDuration,
  onOpenSourceTab,
  onStartScreenShare,
  onSwitchToDriveEmbed,
  onPickLocalFile,
  onToggleFullscreen,
  stageRef,
  videoRef,
}: ScreeningStageProps) {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const localCamRef = useRef<HTMLVideoElement | null>(null);
  const isRemoteUpdateRef = useRef(false);
  const remoteLockTimerRef = useRef<number | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const media = playback.media;
  const isPresenter = Boolean(media.presenterPeerId && media.presenterPeerId === selfId);
  const activeScreenStream = isPresenter ? localScreenStream : remoteScreenStream;

  const activeHtml5Src =
    media.type === 'gdrive' || media.type === 'url'
      ? media.streamUrl
      : media.type === 'local'
        ? localFileUrl || ''
        : '';

  const isHtml5Synced =
    (media.type === 'gdrive' || media.type === 'url' || media.type === 'local') &&
    Boolean(activeHtml5Src);

  // Reset error state whenever media changes
  useEffect(() => {
    setStreamError(null);
    setAutoplayBlocked(false);
    setBuffering(false);
  }, [media.type, media.sourceId, media.streamUrl, localFileUrl]);

  // Apply volume & mute to HTML5 video and incoming screen-share video
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = Math.max(0, Math.min(1, volume));
      videoRef.current.muted = muted;
    }
    if (screenVideoRef.current && !isPresenter) {
      screenVideoRef.current.volume = Math.max(0, Math.min(1, volume));
      screenVideoRef.current.muted = muted;
    }
  }, [volume, muted, isPresenter, videoRef]);

  // Attach WebRTC screen share stream
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    if (activeScreenStream) {
      if (el.srcObject !== activeScreenStream) {
        el.srcObject = activeScreenStream;
      }
      el.muted = isPresenter ? true : muted;
      el.play().catch(() => {
        if (!isPresenter) setAutoplayBlocked(true);
      });
    } else {
      el.srcObject = null;
    }
  }, [activeScreenStream, isPresenter, muted]);

  // Attach local camera mini-preview
  useEffect(() => {
    const el = localCamRef.current;
    if (!el) return;
    if (localCameraStream) {
      el.srcObject = localCameraStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [localCameraStream]);

  // Helper to mark programmatic video mutations so they don't echo back to server
  const runRemoteVideoAction = (fn: () => void) => {
    isRemoteUpdateRef.current = true;
    if (remoteLockTimerRef.current !== null) {
      window.clearTimeout(remoteLockTimerRef.current);
    }
    try {
      fn();
    } finally {
      remoteLockTimerRef.current = window.setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 320);
    }
  };

  // Reconcile HTML5 video immediately when authoritative playback state updates
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isHtml5Synced) return;

    const targetTime = projectPlaybackTime(
      playback.currentTime,
      playback.updatedAt,
      playback.playing,
      playback.playbackRate,
      getServerNow(),
      playback.duration || video.duration,
    );

    const drift = targetTime - video.currentTime;
    onDriftUpdate(drift * 1000);

    runRemoteVideoAction(() => {
      if (Math.abs(drift) > 0.25 && Number.isFinite(targetTime)) {
        try {
          video.currentTime = targetTime;
        } catch {
          // Video metadata might not be ready yet
        }
      }
      if (Math.abs(video.playbackRate - playback.playbackRate) > 0.01) {
        video.playbackRate = playback.playbackRate;
      }
      if (playback.playing) {
        video
          .play()
          .then(() => setAutoplayBlocked(false))
          .catch(() => {
            setAutoplayBlocked(true);
          });
      } else {
        video.pause();
      }
    });
  }, [
    playback.seq,
    playback.playing,
    playback.currentTime,
    playback.updatedAt,
    playback.playbackRate,
    isHtml5Synced,
    getServerNow,
    onDriftUpdate,
    videoRef,
  ]);

  // Continuous smooth drift-correction loop while playing
  useEffect(() => {
    if (!isHtml5Synced) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.seeking) return;

      const targetTime = projectPlaybackTime(
        playback.currentTime,
        playback.updatedAt,
        playback.playing,
        playback.playbackRate,
        getServerNow(),
        playback.duration || video.duration,
      );

      onLocalTimeUpdate(video.currentTime);
      const action = computeDriftAction(
        video.currentTime,
        targetTime,
        playback.playing,
        playback.playbackRate,
      );
      onDriftUpdate(action.driftSec * 1000);

      if (action.kind === 'none') {
        if (Math.abs(video.playbackRate - playback.playbackRate) > 0.005) {
          video.playbackRate = playback.playbackRate;
        }
      } else if (action.kind === 'rate_nudge') {
        if (Math.abs(video.playbackRate - action.adjustedRate) > 0.005) {
          video.playbackRate = action.adjustedRate;
        }
      } else if (action.kind === 'hard_seek') {
        runRemoteVideoAction(() => {
          video.playbackRate = playback.playbackRate;
          video.currentTime = action.targetTime;
        });
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isHtml5Synced, playback, getServerNow, onDriftUpdate, onLocalTimeUpdate, videoRef]);

  const presenterName =
    peers.find((p) => p.id === media.presenterPeerId)?.name || 'Someone';

  const remoteCameraEntries = Object.entries(remoteCameraStreams);

  return (
    <div
      ref={stageRef}
      data-testid="screening-stage"
      className="relative flex-1 min-h-[260px] w-full bg-[#090A0D] flex items-center justify-center overflow-hidden select-none"
      onDoubleClick={(e) => {
        // Avoid double-click fullscreen inside empty-state buttons
        if ((e.target as HTMLElement).closest('button, input, label, iframe')) return;
        onToggleFullscreen();
      }}
    >
      {/* Empty Stage */}
      {media.type === 'none' && (
        <div className="relative w-full h-full flex items-center justify-center p-6 sm:p-10">
          {!backdropFailed && (
            <img
              src="/src/assets/images/stage_empty_backdrop_1798650169465.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
          )}
          <div className="relative z-10 max-w-2xl w-full text-center">
            <h2
              className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F3EF]"
              style={{ textWrap: 'balance' }}
            >
              Load a movie or share your screen
            </h2>
            <p className="mt-2.5 text-sm sm:text-[15px] text-[#A2A5B0] max-w-lg mx-auto">
              Everyone in this room stays synced down to the frame with voice chat and live
              messaging ready alongside the screen.
            </p>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl mx-auto">
              <button
                type="button"
                onClick={() => onOpenSourceTab('gdrive')}
                className="flex items-center gap-3.5 px-5 py-4 rounded-xl bg-[#15171C]/90 hover:bg-[#1C1F26] border border-white/10 hover:border-[#E5A93B]/60 text-left transition-colors cursor-pointer"
              >
                <HardDrive className="w-5 h-5 text-[#E5A93B] shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[#F4F3EF]">Google Drive Link</div>
                  <div className="text-xs text-[#8E919C]">Direct stream with synced audio</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void onStartScreenShare()}
                className="flex items-center gap-3.5 px-5 py-4 rounded-xl bg-[#15171C]/90 hover:bg-[#1C1F26] border border-white/10 hover:border-[#E5A93B]/60 text-left transition-colors cursor-pointer"
              >
                <MonitorUp className="w-5 h-5 text-[#E5A93B] shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[#F4F3EF]">Share Screen</div>
                  <div className="text-xs text-[#8E919C]">60fps tab or window with audio</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onOpenSourceTab('url')}
                className="flex items-center gap-3.5 px-5 py-4 rounded-xl bg-[#15171C]/90 hover:bg-[#1C1F26] border border-white/10 hover:border-white/25 text-left transition-colors cursor-pointer"
              >
                <Globe className="w-5 h-5 text-[#A2A5B0] shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[#F4F3EF]">Direct Video URL</div>
                  <div className="text-xs text-[#8E919C]">Any MP4, WebM, or OGG link</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onOpenSourceTab('local')}
                className="flex items-center gap-3.5 px-5 py-4 rounded-xl bg-[#15171C]/90 hover:bg-[#1C1F26] border border-white/10 hover:border-white/25 text-left transition-colors cursor-pointer"
              >
                <FileVideo className="w-5 h-5 text-[#A2A5B0] shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[#F4F3EF]">Local Movie File</div>
                  <div className="text-xs text-[#8E919C]">Sync identical files with zero lag</div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Local file waiting prompt (when friend chose a local file and you haven't picked yours yet) */}
      {media.type === 'local' && !localFileUrl && (
        <div className="relative z-10 max-w-md text-center p-6">
          <FileVideo className="w-10 h-10 text-[#E5A93B] mx-auto mb-3" aria-hidden="true" />
          <h3 className="font-display text-xl font-semibold text-[#F4F3EF]">
            Select matching local file
          </h3>
          <p className="mt-2 text-sm text-[#9699A3]">
            Your friend loaded <span className="text-[#F4F3EF]">{media.localFileName || media.title}</span>.
            Pick the same video file from your device for instant zero-lag sync.
          </p>
          <label className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold cursor-pointer">
            <span>Choose video file</span>
            <input
              type="file"
              accept="video/*,.mkv"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onPickLocalFile(file);
              }}
            />
          </label>
        </div>
      )}

      {/* Synced HTML5 Video Player (Google Drive proxy / Direct URL / Local file) */}
      {isHtml5Synced && (
        <video
          ref={videoRef}
          src={activeHtml5Src}
          playsInline
          preload="auto"
          className="w-full h-full object-contain bg-black"
          onClick={() => {
            const v = videoRef.current;
            if (!v || isRemoteUpdateRef.current) return;
            if (v.paused) onVideoPlay(v.currentTime);
            else onVideoPause(v.currentTime);
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration) && v.duration > 0) {
              onVideoDuration(v.duration);
            }
            const targetTime = projectPlaybackTime(
              playback.currentTime,
              playback.updatedAt,
              playback.playing,
              playback.playbackRate,
              getServerNow(),
              v.duration,
            );
            runRemoteVideoAction(() => {
              if (targetTime > 0.2) v.currentTime = targetTime;
              v.playbackRate = playback.playbackRate;
              if (playback.playing) {
                v.play().catch(() => setAutoplayBlocked(true));
              }
            });
          }}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => setBuffering(false)}
          onTimeUpdate={(e) => onLocalTimeUpdate(e.currentTarget.currentTime)}
          onPlay={(e) => {
            if (isRemoteUpdateRef.current) return;
            onVideoPlay(e.currentTarget.currentTime);
          }}
          onPause={(e) => {
            if (isRemoteUpdateRef.current) return;
            if (!e.currentTarget.seeking) {
              onVideoPause(e.currentTarget.currentTime);
            }
          }}
          onSeeked={(e) => {
            if (isRemoteUpdateRef.current) return;
            onVideoSeeked(e.currentTarget.currentTime);
          }}
          onError={() => {
            setBuffering(false);
            setStreamError(
              media.type === 'gdrive'
                ? 'Google Drive blocked direct video streaming for this file. Switch to Drive Preview or share the tab with audio.'
                : 'This video stream could not be loaded. Check the link format or CORS settings.',
            );
          }}
        />
      )}

      {/* Google Drive Embed Preview Fallback */}
      {media.type === 'gdrive_embed' && (
        <div className="relative w-full h-full flex flex-col">
          <iframe
            src={media.streamUrl}
            title={media.title || 'Google Drive Video Preview'}
            allow="autoplay; fullscreen; encrypted-media"
            allowFullScreen
            className="w-full h-full border-0 bg-black"
          />
          <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#0E0F12]/85 border border-white/10 text-xs text-[#D8D7D2]">
            Drive Preview mode · Start together at{' '}
            <span className="font-mono text-[#E5A93B]">
              {formatTimecode(playback.currentTime)}
            </span>{' '}
            or use Screen Share for automatic sync
          </div>
        </div>
      )}

      {/* Live WebRTC Screen Share */}
      {media.type === 'screenshare' && (
        <div className="relative w-full h-full flex items-center justify-center bg-black">
          {activeScreenStream ? (
            <video
              ref={screenVideoRef}
              autoPlay
              playsInline
              muted={isPresenter}
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-center p-6">
              <Loader2 className="w-7 h-7 animate-spin text-[#E5A93B] mx-auto mb-3" aria-hidden="true" />
              <p className="text-sm text-[#D8D7D2]">
                Connecting to {presenterName}&rsquo;s screen stream...
              </p>
              <p className="mt-1 text-xs text-[#8E919C]">
                Direct peer-to-peer WebRTC link with stereo movie audio
              </p>
            </div>
          )}
          <div className="absolute top-3 left-3 px-3 py-1 rounded-lg bg-[#0E0F12]/80 border border-white/10 text-xs text-[#F4F3EF]">
            {isPresenter ? 'You are sharing your screen' : `${presenterName} is sharing`}
          </div>
        </div>
      )}

      {/* Buffering indicator */}
      {buffering && isHtml5Synced && !streamError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
          <div className="flex items-center gap-2.5 px-4 py-2 rounded-lg bg-[#0E0F12]/85 border border-white/10 text-xs text-[#F4F3EF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#E5A93B]" aria-hidden="true" />
            <span>Buffering stream...</span>
          </div>
        </div>
      )}

      {/* Autoplay unlock button (browsers block unmuted autoplay until user clicks) */}
      {autoplayBlocked && !streamError && (isHtml5Synced || media.type === 'screenshare') && (
        <button
          type="button"
          onClick={() => {
            setAutoplayBlocked(false);
            if (isHtml5Synced && videoRef.current) {
              videoRef.current.muted = muted;
              videoRef.current.play().catch(() => {});
            } else if (media.type === 'screenshare' && screenVideoRef.current) {
              screenVideoRef.current.muted = isPresenter ? true : muted;
              screenVideoRef.current.play().catch(() => {});
            }
          }}
          className="absolute z-20 flex items-center gap-2.5 px-5 py-3 rounded-xl bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold shadow-lg cursor-pointer"
        >
          {media.type === 'screenshare' ? (
            <>
              <Volume2 className="w-4 h-4" aria-hidden="true" />
              <span>Tap to watch with audio</span>
            </>
          ) : (
            <>
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>Tap to sync & play</span>
            </>
          )}
        </button>
      )}

      {/* Stream Error Overlay with smart fallbacks */}
      {streamError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0E0F12]/92 p-6">
          <div className="max-w-md w-full text-center space-y-4">
            <AlertTriangle className="w-9 h-9 text-[#E5A93B] mx-auto" aria-hidden="true" />
            <h3 className="font-display text-lg font-semibold text-[#F4F3EF]">
              Direct stream unavailable
            </h3>
            <p className="text-sm leading-relaxed text-[#A2A5B0]">{streamError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {media.type === 'gdrive' && media.sourceId && (
                <button
                  type="button"
                  onClick={() => onSwitchToDriveEmbed(media)}
                  className="px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold cursor-pointer"
                >
                  Open Drive Preview
                </button>
              )}
              <button
                type="button"
                onClick={() => void onStartScreenShare()}
                className="px-4 py-2 rounded-lg bg-[#1C1F26] hover:bg-[#252933] border border-white/12 text-[#F4F3EF] text-sm font-medium cursor-pointer"
              >
                Share Screen Instead
              </button>
              <button
                type="button"
                onClick={() => onOpenSourceTab('gdrive')}
                className="px-4 py-2 rounded-lg text-sm text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
              >
                Change source
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Camera Mini-Tiles */}
      {(localCameraStream || remoteCameraEntries.length > 0) && (
        <div className="absolute top-3 right-3 z-20 flex flex-col gap-2">
          {localCameraStream && (
            <div className="relative w-32 sm:w-36 aspect-video rounded-lg overflow-hidden border border-white/15 bg-black">
              <video
                ref={localCamRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
              <span className="absolute bottom-1 left-1.5 text-[10px] font-medium text-white drop-shadow">
                You
              </span>
            </div>
          )}
          {remoteCameraEntries.map(([peerId, stream]) => (
            <RemoteCamTile
              key={peerId}
              stream={stream}
              label={peers.find((p) => p.id === peerId)?.name || 'Friend'}
            />
          ))}
        </div>
      )}

      {/* Floating Reaction Bursts */}
      {reactions.length > 0 && (
        <div className="pointer-events-none absolute bottom-6 right-6 z-20 flex items-end gap-2">
          {reactions.map((r, idx) => (
            <div
              key={r.id}
              className="animate-reaction-float flex flex-col items-center"
              style={{ marginRight: `${(idx % 3) * 10}px` }}
            >
              <span className="text-3xl drop-shadow">{r.emoji}</span>
              <span className="text-[10px] text-[#F4F3EF]/85 drop-shadow">{r.senderName}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RemoteCamTile({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
      ref.current.play().catch(() => {});
    }
  }, [stream]);

  return (
    <div className="relative w-32 sm:w-36 aspect-video rounded-lg overflow-hidden border border-white/15 bg-black">
      <video ref={ref} autoPlay playsInline muted className="w-full h-full object-cover" />
      <span className="absolute bottom-1 left-1.5 text-[10px] font-medium text-white drop-shadow">
        {label}
      </span>
    </div>
  );
}
