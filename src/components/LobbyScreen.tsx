import { useState, type FormEvent } from 'react';
import { ArrowRight, Film } from 'lucide-react';
import { formatRoomCode, normalizeRoomCode, ROOM_CODE_REGEX } from '../utils/media';

interface LobbyScreenProps {
  initialRoomCode?: string;
  initialName: string;
  onCreateRoom: (name: string) => Promise<void>;
  onJoinRoom: (roomCode: string, name: string) => void;
  isCreating: boolean;
  error?: string | null;
}

export function LobbyScreen({
  initialRoomCode = '',
  initialName,
  onCreateRoom,
  onJoinRoom,
  isCreating,
  error,
}: LobbyScreenProps) {
  const [name, setName] = useState(initialName);
  const [joinCode, setJoinCode] = useState(initialRoomCode ? formatRoomCode(initialRoomCode) : '');
  const [mode, setMode] = useState<'create' | 'join'>(initialRoomCode ? 'join' : 'create');
  const [localError, setLocalError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const displayError = localError || error;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setLocalError('Enter your display name to open a screening room.');
      return;
    }
    setLocalError(null);
    await onCreateRoom(cleanName);
  };

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const normalized = normalizeRoomCode(joinCode);
    if (!cleanName) {
      setLocalError('Enter your display name before joining.');
      return;
    }
    if (!ROOM_CODE_REGEX.test(normalized)) {
      setLocalError('Enter a valid room code (4 to 8 letters or numbers).');
      return;
    }
    setLocalError(null);
    onJoinRoom(normalized, cleanName);
  };

  return (
    <div className="min-h-screen bg-[#0E0F12] text-[#F4F3EF] flex flex-col">
      {/* Top Bar Contract: single-element wordmark + concise links + 1 primary CTA */}
      <header className="w-full max-w-[1280px] mx-auto px-6 md:px-10 h-16 flex items-center justify-between gap-8 border-b border-white/8">
        <a
          href="/"
          className="font-display text-xl font-semibold tracking-tight text-[#F4F3EF] whitespace-nowrap shrink-0"
        >
          KinoRoom
        </a>
        <div className="hidden md:flex items-center gap-3 text-xs text-[#9699A3]">
          <span className="whitespace-nowrap shrink-0">Google Drive</span>
          <span aria-hidden="true" className="text-white/20">·</span>
          <span className="whitespace-nowrap shrink-0">Screen Share</span>
          <span aria-hidden="true" className="text-white/20">·</span>
          <span className="whitespace-nowrap shrink-0">Voice & Chat</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setMode('create');
            setLocalError(null);
            const input = document.getElementById('lobby-display-name');
            input?.focus();
          }}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#E5A93B] text-[#0E0F12] hover:bg-[#F0B94E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Start Screening
        </button>
      </header>

      {/* Main 2-column entry stage */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-6 md:px-10 py-10 md:py-16 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left column: Hero visual */}
          <div className="lg:col-span-7 relative rounded-2xl overflow-hidden bg-[#15171C] min-h-[280px] lg:min-h-[500px] flex flex-col justify-end">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/lobby_cinema_hero_1798650168387.jpg"
                alt="Dark private screening room illuminated by a warm amber projector beam"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <div className="absolute inset-0 bg-gradient-to-br from-[#231c12] via-[#15171C] to-[#0E0F12] flex items-center justify-center">
                <Film className="w-16 h-16 text-[#E5A93B]/40" aria-hidden="true" />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0E0F12]/95 via-[#0E0F12]/45 to-transparent" />
            <div className="relative p-7 md:p-10 max-w-xl">
              <h1
                className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold tracking-tight leading-[1.08] text-[#F4F3EF]"
                style={{ textWrap: 'balance' }}
              >
                Watch movies together in exact sync.
              </h1>
              <p className="mt-3 text-[15px] leading-relaxed text-[#D0CFC9]">
                Stream from any public Google Drive link, direct video URL, local movie file, or
                share your screen with stereo audio while you talk and chat live.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A5A8B3]">
                <span>Sub-second clock sync</span>
                <span aria-hidden="true">·</span>
                <span>Peer-to-peer voice</span>
                <span aria-hidden="true">·</span>
                <span>No sign-up required</span>
              </div>
            </div>
          </div>

          {/* Right column: Create / Join form */}
          <div className="lg:col-span-5 flex flex-col justify-center bg-[#15171C] rounded-2xl border border-white/8 p-7 md:p-9">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0E0F12] border border-white/8 mb-7">
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setLocalError(null);
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'create'
                    ? 'bg-[#1C1F26] text-[#F4F3EF]'
                    : 'text-[#9699A3] hover:text-[#F4F3EF]'
                }`}
              >
                Create room
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('join');
                  setLocalError(null);
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'join'
                    ? 'bg-[#1C1F26] text-[#F4F3EF]'
                    : 'text-[#9699A3] hover:text-[#F4F3EF]'
                }`}
              >
                Join room
              </button>
            </div>

            {initialRoomCode && mode === 'join' && (
              <p className="mb-5 text-sm text-[#E5A93B]">
                You were invited to room{' '}
                <span className="font-mono font-medium tracking-wider">
                  {formatRoomCode(initialRoomCode)}
                </span>
                . Enter your name to step inside.
              </p>
            )}

            <form
              onSubmit={mode === 'create' ? handleCreate : handleJoin}
              className="space-y-5"
              noValidate
            >
              <div>
                <label
                  htmlFor="lobby-display-name"
                  className="block text-sm font-medium text-[#D8D7D2] mb-2"
                >
                  Display name
                </label>
                <input
                  id="lobby-display-name"
                  type="text"
                  autoComplete="nickname"
                  maxLength={32}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="e.g. Alex"
                  className="w-full h-11 px-4 rounded-lg bg-[#0E0F12] border border-white/12 text-[15px] text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B] transition-colors"
                />
              </div>

              {mode === 'join' && (
                <div>
                  <label
                    htmlFor="lobby-room-code"
                    className="block text-sm font-medium text-[#D8D7D2] mb-2"
                  >
                    Room code
                  </label>
                  <input
                    id="lobby-room-code"
                    type="text"
                    maxLength={9}
                    value={joinCode}
                    onChange={(e) => {
                      const raw = normalizeRoomCode(e.target.value);
                      setJoinCode(raw.length > 3 ? `${raw.slice(0, 3)}-${raw.slice(3)}` : raw);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="ABC-123"
                    className="w-full h-11 px-4 rounded-lg bg-[#0E0F12] border border-white/12 font-mono text-[15px] tracking-widest uppercase text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B] transition-colors"
                  />
                </div>
              )}

              {displayError && (
                <p role="alert" className="text-sm text-[#F08074]">
                  {displayError}
                </p>
              )}

              <button
                type="submit"
                disabled={isCreating}
                className="w-full h-12 px-5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] disabled:opacity-60 text-[#0E0F12] text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>
                  {mode === 'create'
                    ? isCreating
                      ? 'Opening room...'
                      : 'Create screening room'
                    : 'Join screening room'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>

            <div className="mt-8 pt-6 border-t border-white/8 text-xs leading-relaxed text-[#8E919C]">
              {mode === 'create'
                ? 'A private invite link is generated immediately. Share it with your friend to start watching with synchronized audio, mic chat, and live messaging.'
                : 'Ask your friend for the 6-character code or paste the invite URL directly into your browser.'}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
