import { useState, type FormEvent } from 'react';
import {
  FileVideo,
  Globe,
  HardDrive,
  Loader2,
  MonitorUp,
  X,
} from 'lucide-react';
import type { MediaSource } from '../shared/protocol';
import {
  buildDrivePreviewUrl,
  buildDriveStreamUrl,
  deriveTitleFromUrl,
  extractGoogleDriveFileId,
  isValidDirectVideoUrl,
} from '../utils/media';

export type SourceTab = 'gdrive' | 'screenshare' | 'url' | 'local';

interface SourceModalProps {
  open: boolean;
  initialTab?: SourceTab;
  isScreenSharing: boolean;
  onClose: () => void;
  onSelectMedia: (media: MediaSource, localFile?: File) => void;
  onStartScreenShare: () => Promise<void>;
  onStopScreenShare: () => void;
}

export function SourceModal({
  open,
  initialTab = 'gdrive',
  isScreenSharing,
  onClose,
  onSelectMedia,
  onStartScreenShare,
  onStopScreenShare,
}: SourceModalProps) {
  const [tab, setTab] = useState<SourceTab>(initialTab);
  const [driveInput, setDriveInput] = useState('');
  const [driveTitle, setDriveTitle] = useState('');
  const [driveMode, setDriveMode] = useState<'stream' | 'embed'>('stream');
  const [probing, setProbing] = useState(false);
  const [directUrl, setDirectUrl] = useState('');
  const [directTitle, setDirectTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const parsedDriveId = extractGoogleDriveFileId(driveInput);

  const handleLoadDrive = async (e: FormEvent) => {
    e.preventDefault();
    const fileId = extractGoogleDriveFileId(driveInput);
    if (!fileId) {
      setError('Paste a valid Google Drive share link (drive.google.com/file/d/.../view) or file ID.');
      return;
    }

    setError(null);
    let resolvedTitle = driveTitle.trim() || 'Google Drive Movie';
    let resolvedMode = driveMode;

    if (driveMode === 'stream') {
      setProbing(true);
      try {
        const res = await fetch(`/api/drive-meta/${encodeURIComponent(fileId)}`);
        if (res.ok) {
          const data = (await res.json()) as {
            accessible?: boolean;
            streamable?: boolean;
            fileName?: string;
            message?: string;
          };
          if (data.fileName && !driveTitle.trim()) {
            resolvedTitle = data.fileName.replace(/\.(mp4|mkv|webm|mov|m4v|avi)$/i, '');
          }
          if (!data.accessible || !data.streamable) {
            setError(
              `${data.message || 'Direct streaming is restricted for this Drive link.'} Click "Open Drive Preview" below to watch it now.`,
            );
            setProbing(false);
            setDriveMode('embed');
            return;
          }
        }
      } catch {
        // Proceed anyway and let player report real errors if any
      } finally {
        setProbing(false);
      }
    }

    if (resolvedMode === 'embed') {
      onSelectMedia({
        type: 'gdrive_embed',
        sourceId: fileId,
        streamUrl: buildDrivePreviewUrl(fileId),
        title: resolvedTitle,
      });
    } else {
      onSelectMedia({
        type: 'gdrive',
        sourceId: fileId,
        streamUrl: buildDriveStreamUrl(fileId),
        title: resolvedTitle,
      });
    }
    setDriveInput('');
    setDriveTitle('');
    onClose();
  };

  const handleLoadDirectUrl = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = directUrl.trim();
    if (!isValidDirectVideoUrl(cleaned)) {
      setError('Enter a valid http:// or https:// video stream URL.');
      return;
    }
    setError(null);
    onSelectMedia({
      type: 'url',
      sourceId: cleaned,
      streamUrl: cleaned,
      title: directTitle.trim() || deriveTitleFromUrl(cleaned),
    });
    setDirectUrl('');
    setDirectTitle('');
    onClose();
  };

  const handleLocalFilePicked = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|mkv|mov|m4v|ogg)$/i.test(file.name)) {
      setError('Pick a supported video file (.mp4, .webm, .mov, .m4v, or .mkv).');
      return;
    }
    setError(null);
    onSelectMedia(
      {
        type: 'local',
        sourceId: '',
        streamUrl: '',
        title: file.name.replace(/\.[^.]+$/, ''),
        localFileName: file.name,
      },
      file,
    );
    onClose();
  };

  const tabs: Array<{ id: SourceTab; label: string; icon: typeof HardDrive }> = [
    { id: 'gdrive', label: 'Google Drive', icon: HardDrive },
    { id: 'screenshare', label: 'Screen Share', icon: MonitorUp },
    { id: 'url', label: 'Direct URL', icon: Globe },
    { id: 'local', label: 'Local File', icon: FileVideo },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#15171C] border border-white/10 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/8">
          <h2 id="source-modal-title" className="font-display text-lg font-semibold text-[#F4F3EF]">
            Choose what to watch
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source dialog"
            className="p-2 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] hover:bg-white/6 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="px-6 pt-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-[#0E0F12] border border-white/8">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tab === id
                    ? 'bg-[#1C1F26] text-[#F4F3EF]'
                    : 'text-[#9699A3] hover:text-[#F4F3EF]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="p-6">
          {tab === 'gdrive' && (
            <form onSubmit={handleLoadDrive} className="space-y-4">
              <div>
                <label
                  htmlFor="gdrive-url-input"
                  className="block text-sm font-medium text-[#D8D7D2] mb-1.5"
                >
                  Google Drive share link or file ID
                </label>
                <input
                  id="gdrive-url-input"
                  type="text"
                  value={driveInput}
                  onChange={(e) => {
                    setDriveInput(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#0E0F12] border border-white/12 text-sm text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B]"
                />
                {parsedDriveId && (
                  <p className="mt-1.5 text-xs text-[#67B88F]">
                    Detected Drive ID: <span className="font-mono">{parsedDriveId}</span>
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="gdrive-title-input"
                  className="block text-sm font-medium text-[#D8D7D2] mb-1.5"
                >
                  Movie title (optional)
                </label>
                <input
                  id="gdrive-title-input"
                  type="text"
                  value={driveTitle}
                  onChange={(e) => setDriveTitle(e.target.value)}
                  placeholder="Auto-detected when available"
                  className="w-full h-10 px-3.5 rounded-lg bg-[#0E0F12] border border-white/12 text-sm text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#9699A3]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="driveMode"
                    checked={driveMode === 'stream'}
                    onChange={() => {
                      setDriveMode('stream');
                      setError(null);
                    }}
                    className="accent-[#E5A93B]"
                  />
                  <span className="text-[#D8D7D2]">Direct Sync Stream (best sync)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="driveMode"
                    checked={driveMode === 'embed'}
                    onChange={() => {
                      setDriveMode('embed');
                      setError(null);
                    }}
                    className="accent-[#E5A93B]"
                  />
                  <span className="text-[#D8D7D2]">Drive Preview Player (fallback)</span>
                </label>
              </div>

              <p className="text-xs leading-relaxed text-[#8E919C]">
                Make sure the file in Google Drive is set to &ldquo;Anyone with the link can
                view&rdquo;. Direct Sync Stream supports seeking and frame-accurate play/pause for
                both viewers.
              </p>

              {error && (
                <p role="alert" className="text-sm text-[#F08074]">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={probing}
                  className="px-5 py-2.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] disabled:opacity-60 text-[#0E0F12] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {probing && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>{driveMode === 'embed' ? 'Open Drive Preview' : 'Load Drive Movie'}</span>
                </button>
              </div>
            </form>
          )}

          {tab === 'screenshare' && (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-[#D0CFC9]">
                Share any browser tab, VLC player, or desktop window at up to 60fps directly to your
                friend with stereo audio over peer-to-peer WebRTC.
              </p>
              <div className="rounded-lg bg-[#0E0F12] border border-white/8 p-4 space-y-2 text-xs text-[#9699A3]">
                <p className="font-medium text-[#F4F3EF]">Best settings for zero-lag movie audio:</p>
                <p>1. Pick the browser tab playing the movie (works best in Chrome or Edge).</p>
                <p>2. Turn on the &ldquo;Share tab audio&rdquo; or &ldquo;Share system audio&rdquo; toggle.</p>
                <p>3. For full-screen movies, keep hardware acceleration enabled.</p>
              </div>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
                >
                  Cancel
                </button>
                {isScreenSharing ? (
                  <button
                    type="button"
                    onClick={() => {
                      onStopScreenShare();
                      onClose();
                    }}
                    className="px-5 py-2.5 rounded-lg bg-[#D95C52] hover:bg-[#E56D63] text-white text-sm font-semibold cursor-pointer"
                  >
                    Stop sharing screen
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      onClose();
                      await onStartScreenShare();
                    }}
                    className="px-5 py-2.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <MonitorUp className="w-4 h-4" aria-hidden="true" />
                    <span>Share screen with audio</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'url' && (
            <form onSubmit={handleLoadDirectUrl} className="space-y-4">
              <div>
                <label
                  htmlFor="direct-url-input"
                  className="block text-sm font-medium text-[#D8D7D2] mb-1.5"
                >
                  Direct video URL (.mp4, .webm, .ogg)
                </label>
                <input
                  id="direct-url-input"
                  type="url"
                  value={directUrl}
                  onChange={(e) => {
                    setDirectUrl(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="https://example.com/movie.mp4"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#0E0F12] border border-white/12 text-sm text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B]"
                />
              </div>

              <div>
                <label
                  htmlFor="direct-title-input"
                  className="block text-sm font-medium text-[#D8D7D2] mb-1.5"
                >
                  Title (optional)
                </label>
                <input
                  id="direct-title-input"
                  type="text"
                  value={directTitle}
                  onChange={(e) => setDirectTitle(e.target.value)}
                  placeholder="Movie title"
                  className="w-full h-10 px-3.5 rounded-lg bg-[#0E0F12] border border-white/12 text-sm text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B]"
                />
              </div>

              {error && (
                <p role="alert" className="text-sm text-[#F08074]">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold cursor-pointer"
                >
                  Load video
                </button>
              </div>
            </form>
          )}

          {tab === 'local' && (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-[#D0CFC9]">
                If you and your friend both have the same movie file saved locally, pick it here for
                instant 4K playback with zero upload delay and exact play/pause sync.
              </p>
              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/18 bg-[#0E0F12] px-6 py-10 text-center hover:border-[#E5A93B]/60 transition-colors cursor-pointer">
                <FileVideo className="w-8 h-8 text-[#E5A93B]" aria-hidden="true" />
                <span className="text-sm font-medium text-[#F4F3EF]">
                  Click to choose a movie file from your device
                </span>
                <span className="text-xs text-[#8E919C]">
                  MP4, WebM, MOV, M4V, or MKV · Stays on your device
                </span>
                <input
                  type="file"
                  accept="video/*,.mkv"
                  className="sr-only"
                  onChange={(e) => handleLocalFilePicked(e.target.files?.[0])}
                />
              </label>
              {error && (
                <p role="alert" className="text-sm text-[#F08074]">
                  {error}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
