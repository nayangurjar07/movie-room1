import { useState } from 'react';
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { SourceType } from '../shared/protocol';
import { formatTimecode } from '../utils/sync';

interface PlaybackControlsProps {
  sourceType: SourceType;
  playing: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  isFullscreen: boolean;
  driftMs: number;
  rttMs: number;
  isPresenter: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onRateChange: (rate: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onResync: () => void;
  onOpenSource: () => void;
  onStopScreenShare?: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export function PlaybackControls({
  sourceType,
  playing,
  currentTime,
  duration,
  playbackRate,
  volume,
  muted,
  isFullscreen,
  driftMs,
  rttMs,
  isPresenter,
  onTogglePlay,
  onSeek,
  onRateChange,
  onVolumeChange,
  onToggleMute,
  onToggleFullscreen,
  onResync,
  onOpenSource,
  onStopScreenShare,
}: PlaybackControlsProps) {
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);

  const isHtml5Synced = sourceType === 'gdrive' || sourceType === 'url' || sourceType === 'local';
  const isScreenShare = sourceType === 'screenshare';
  const displayTime = isScrubbing ? scrubValue : currentTime;
  const maxTime = duration > 0 ? duration : Math.max(displayTime, 1);
  const progressPct = Math.max(0, Math.min(100, (displayTime / maxTime) * 100));

  const absDrift = Math.abs(Math.round(driftMs));
  const syncLabel = !isHtml5Synced
    ? isScreenShare
      ? 'Live stream'
      : 'Ready'
    : absDrift <= 90
      ? 'In sync'
      : `${absDrift}ms drift`;

  return (
    <div className="bg-[#15171C] border-t border-white/8 px-3 sm:px-5 py-2.5 min-h-[60px] flex flex-col justify-center gap-2">
      {/* Seek scrubber */}
      {isHtml5Synced && (
        <div
          className="relative flex items-center group"
          onMouseMove={(e) => {
            if (duration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverPct(ratio * 100);
            setHoverTime(ratio * duration);
          }}
          onMouseLeave={() => setHoverTime(null)}
        >
          {hoverTime !== null && (
            <div
              className="pointer-events-none absolute -top-8 -translate-x-1/2 px-2 py-0.5 rounded bg-[#0E0F12] border border-white/12 font-mono text-[11px] tabular-nums text-[#F4F3EF]"
              style={{ left: `${hoverPct}%` }}
            >
              {formatTimecode(hoverTime)}
            </div>
          )}
          <div className="relative w-full h-5 flex items-center">
            <div className="absolute inset-x-0 h-1 rounded-full bg-white/15 overflow-hidden pointer-events-none">
              <div
                className="h-full bg-[#E5A93B]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              aria-label="Movie timeline"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={displayTime}
              onPointerDown={() => {
                setIsScrubbing(true);
                setScrubValue(currentTime);
              }}
              onChange={(e) => {
                const next = Number(e.target.value);
                setScrubValue(next);
                if (!isScrubbing) onSeek(next);
              }}
              onPointerUp={(e) => {
                const next = Number((e.target as HTMLInputElement).value);
                setIsScrubbing(false);
                onSeek(next);
              }}
              className="cinema-range relative w-full h-5 bg-transparent z-10"
            />
          </div>
        </div>
      )}

      {/* Main controls row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left group: transport + timecode */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {isHtml5Synced && (
            <>
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={playing ? 'Pause movie' : 'Play movie'}
                className="w-9 h-9 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                {playing ? (
                  <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSeek(Math.max(0, currentTime - 10))}
                aria-label="Rewind 10 seconds"
                className="p-2 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSeek(duration > 0 ? Math.min(duration, currentTime + 10) : currentTime + 10)}
                aria-label="Forward 10 seconds"
                className="p-2 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors shrink-0 cursor-pointer"
              >
                <RotateCw className="w-4 h-4" aria-hidden="true" />
              </button>

              <span className="ml-1 font-mono text-xs tabular-nums text-[#D8D7D2] whitespace-nowrap">
                {formatTimecode(displayTime)}
                <span className="text-[#666974]"> / {formatTimecode(duration)}</span>
              </span>
            </>
          )}

          {isScreenShare && isPresenter && onStopScreenShare && (
            <button
              type="button"
              onClick={onStopScreenShare}
              className="px-3.5 py-2 rounded-lg bg-[#D95C52] hover:bg-[#E56D63] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              Stop sharing
            </button>
          )}

          {/* Volume control (applies to video & viewer screen share audio) */}
          {(isHtml5Synced || (isScreenShare && !isPresenter)) && (
            <div className="hidden sm:flex items-center gap-1.5 ml-2">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? 'Unmute movie audio' : 'Mute movie audio'}
                className="p-1.5 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors cursor-pointer"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                aria-label="Movie volume"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="cinema-range w-20"
              />
            </div>
          )}
        </div>

        {/* Right group: sync, speed, source, fullscreen */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isHtml5Synced && (
            <>
              <button
                type="button"
                onClick={onResync}
                title={`Round-trip latency: ${rttMs}ms`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span className={absDrift <= 90 ? 'text-[#67B88F]' : 'text-[#E5A93B]'}>
                  {syncLabel}
                </span>
              </button>

              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={(e) => onRateChange(Number(e.target.value))}
                className="h-8 px-2 rounded-lg bg-[#0E0F12] border border-white/10 text-xs font-mono text-[#D8D7D2] focus:outline-none focus:border-[#E5A93B] cursor-pointer"
              >
                {SPEED_OPTIONS.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            onClick={onOpenSource}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/12 text-xs font-medium text-[#D8D7D2] hover:text-[#F4F3EF] hover:border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Change source</span>
            <span className="sm:hidden">Source</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="p-2 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors shrink-0 cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Maximize className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
