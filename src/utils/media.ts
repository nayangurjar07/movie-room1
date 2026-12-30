export const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,64}$/;
export const ROOM_CODE_REGEX = /^[A-Z0-9]{4,10}$/;

const DRIVE_PATTERNS: RegExp[] = [
  /\/file\/d\/([a-zA-Z0-9_-]{10,64})/,
  /\/d\/([a-zA-Z0-9_-]{10,64})/,
  /[?&]id=([a-zA-Z0-9_-]{10,64})/,
];

/**
 * Extracts a Google Drive file ID from common Drive sharing URLs
 * or returns null if the input does not match a valid Drive link/ID.
 */
export function extractGoogleDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Allow pasting a raw Drive file ID directly
  if (DRIVE_ID_REGEX.test(trimmed) && !trimmed.includes('.') && !trimmed.includes('/')) {
    return trimmed;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return null;
  }

  const host = parsedUrl.hostname.toLowerCase();
  const isDriveHost =
    host === 'drive.google.com' ||
    host === 'drive.usercontent.google.com' ||
    host === 'docs.google.com' ||
    host.endsWith('.googleusercontent.com');

  if (!isDriveHost) {
    return null;
  }

  const fullPath = `${parsedUrl.pathname}${parsedUrl.search}`;
  for (const pattern of DRIVE_PATTERNS) {
    const match = fullPath.match(pattern);
    if (match && match[1] && DRIVE_ID_REGEX.test(match[1])) {
      return match[1];
    }
  }

  return null;
}

export function buildDriveStreamUrl(fileId: string): string {
  return `/api/drive-stream/${encodeURIComponent(fileId)}`;
}

export function buildDrivePreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}

export function isValidDirectVideoUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function deriveTitleFromUrl(input: string, fallback = 'Shared stream'): string {
  try {
    const parsed = new URL(input.trim());
    const lastSegment = parsed.pathname.split('/').filter(Boolean).pop();
    if (!lastSegment) return fallback;
    const decoded = decodeURIComponent(lastSegment)
      .replace(/\.(mp4|webm|ogg|m4v|mov|mkv)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    return decoded.length >= 2 ? decoded.slice(0, 80) : fallback;
  } catch {
    return fallback;
  }
}

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function generateRoomCode(length = 6): string {
  // Omit visually ambiguous chars (0, O, 1, I)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i += 1) {
    result += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return result;
}

export function formatRoomCode(code: string): string {
  const clean = normalizeRoomCode(code);
  if (clean.length === 6) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean;
}
