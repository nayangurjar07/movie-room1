export interface SyncSample {
  rttMs: number;
  offsetMs: number;
}

export type DriftAction =
  | { kind: 'none'; driftSec: number }
  | { kind: 'rate_nudge'; driftSec: number; adjustedRate: number }
  | { kind: 'hard_seek'; driftSec: number; targetTime: number };

/**
 * Computes an NTP-style clock offset (serverTime - clientTime) in ms
 * and round-trip latency in ms.
 */
export function computeClockSample(
  clientSentAt: number,
  serverNow: number,
  clientReceivedAt: number,
): SyncSample {
  const rttMs = Math.max(0, clientReceivedAt - clientSentAt);
  const estimatedServerAtReceive = serverNow + rttMs / 2;
  const offsetMs = estimatedServerAtReceive - clientReceivedAt;
  return { rttMs, offsetMs };
}

/**
 * Picks the lowest-RTT sample from a rolling window for the most accurate offset
 * while filtering out occasional network spikes.
 */
export function selectBestClockOffset(samples: SyncSample[]): { offsetMs: number; rttMs: number } {
  if (samples.length === 0) {
    return { offsetMs: 0, rttMs: 0 };
  }
  let best = samples[0];
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i].rttMs < best.rttMs) {
      best = samples[i];
    }
  }
  return { offsetMs: best.offsetMs, rttMs: best.rttMs };
}

/**
 * Projects the authoritative movie timestamp (in seconds) at a given server timestamp.
 */
export function projectPlaybackTime(
  currentTime: number,
  updatedAtMs: number,
  playing: boolean,
  playbackRate: number,
  targetServerNowMs: number,
  duration?: number,
): number {
  let projected = Math.max(0, currentTime);
  if (playing) {
    const elapsedSec = Math.max(0, (targetServerNowMs - updatedAtMs) / 1000);
    projected += elapsedSec * Math.max(0.25, playbackRate);
  }
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    projected = Math.min(projected, duration);
  }
  return projected;
}

/**
 * Chooses the smoothest drift-correction strategy to keep video frames
 * aligned without jarring audio clicks or unnecessary rebuffering.
 *
 * - |drift| < 0.08s: imperceptible; keep playing normally.
 * - 0.08s <= |drift| <= 0.65s (while playing): nudge playbackRate slightly (±5%).
 * - |drift| > 0.65s (or paused with |drift| > 0.15s): hard seek to exact target.
 */
export function computeDriftAction(
  localTime: number,
  targetTime: number,
  playing: boolean,
  baseRate: number,
): DriftAction {
  const driftSec = targetTime - localTime;
  const absDrift = Math.abs(driftSec);

  if (!playing) {
    if (absDrift > 0.15) {
      return { kind: 'hard_seek', driftSec, targetTime: Math.max(0, targetTime) };
    }
    return { kind: 'none', driftSec };
  }

  if (absDrift < 0.08) {
    return { kind: 'none', driftSec };
  }

  if (absDrift <= 0.65) {
    const nudge = Math.max(-0.05, Math.min(0.05, driftSec * 0.12));
    const adjustedRate = Number(Math.max(0.5, Math.min(2.5, baseRate + nudge)).toFixed(3));
    return { kind: 'rate_nudge', driftSec, adjustedRate };
  }

  return { kind: 'hard_seek', driftSec, targetTime: Math.max(0, targetTime) };
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export interface ChatSegment {
  type: 'text' | 'timecode';
  value: string;
  seconds?: number;
}

const TIMECODE_REGEX = /\b(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)\b/g;

/**
 * Splits a chat message into plain text and clickable movie timecodes (e.g. 12:34 or 1:05:10).
 */
export function parseChatTimecodes(text: string): ChatSegment[] {
  const segments: ChatSegment[] = [];
  let lastIndex = 0;
  TIMECODE_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null = TIMECODE_REGEX.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const hrs = match[1] ? Number(match[1]) : 0;
    const mins = Number(match[2]);
    const secs = Number(match[3]);
    const totalSeconds = hrs * 3600 + mins * 60 + secs;
    segments.push({
      type: 'timecode',
      value: match[0],
      seconds: totalSeconds,
    });
    lastIndex = match.index + match[0].length;
    match = TIMECODE_REGEX.exec(text);
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}
