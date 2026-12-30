import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Crown,
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Send,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import type { ChatMessage, PeerInfo } from '../shared/protocol';
import { formatRoomCode } from '../utils/media';
import { parseChatTimecodes } from '../utils/sync';

const REACTIONS = ['😂', '🔥', '❤️', '😮', '👏', '🍿'];

interface RoomSidebarProps {
  roomCode: string;
  selfId: string | null;
  peers: PeerInfo[];
  messages: ChatMessage[];
  inVoice: boolean;
  micMuted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  isScreenSharing: boolean;
  pushToTalk: boolean;
  isSpeaking: boolean;
  audioDevices: MediaDeviceInfo[];
  selectedMicId: string;
  peerVolumes: Record<string, number>;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSendMessage: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  onSeekToTime: (seconds: number) => void;
  onJoinVoice: () => Promise<void>;
  onLeaveVoice: () => void;
  onToggleMicMute: () => void;
  onToggleDeafen: () => void;
  onToggleCamera: () => Promise<void>;
  onToggleScreenShare: () => void;
  onTogglePushToTalk: () => void;
  onSelectMicDevice: (id: string) => Promise<void>;
  onSetPeerVolume: (peerId: string, volume: number) => void;
  onCopyInvite: () => void;
  copiedInvite: boolean;
}

export function RoomSidebar({
  roomCode,
  selfId,
  peers,
  messages,
  inVoice,
  micMuted,
  deafened,
  cameraOn,
  isScreenSharing,
  pushToTalk,
  isSpeaking,
  audioDevices,
  selectedMicId,
  peerVolumes,
  mobileOpen = false,
  onCloseMobile,
  onSendMessage,
  onSendReaction,
  onSeekToTime,
  onJoinVoice,
  onLeaveVoice,
  onToggleMicMute,
  onToggleDeafen,
  onToggleCamera,
  onToggleScreenShare,
  onTogglePushToTalk,
  onSelectMicDevice,
  onSetPeerVolume,
  onCopyInvite,
  copiedInvite,
}: RoomSidebarProps) {
  const [tab, setTab] = useState<'chat' | 'people'>('chat');
  const [draft, setDraft] = useState('');
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, tab]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onSendMessage(cleaned);
    setDraft('');
  };

  return (
    <aside
      aria-label="Room chat and voice controls"
      className={`${
        mobileOpen ? 'flex fixed inset-y-0 right-0 z-40 w-[min(100vw,360px)] shadow-2xl' : 'hidden lg:flex'
      } lg:static lg:w-[340px] lg:shrink-0 lg:shadow-none flex-col h-full bg-[#15171C] border-l border-white/8`}
    >
      {/* Tab header */}
      <div className="h-14 px-4 flex items-center justify-between gap-2 border-b border-white/8 shrink-0">
        <div className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0E0F12] border border-white/8">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'chat'
                ? 'bg-[#1C1F26] text-[#F4F3EF]'
                : 'text-[#9699A3] hover:text-[#F4F3EF]'
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setTab('people')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'people'
                ? 'bg-[#1C1F26] text-[#F4F3EF]'
                : 'text-[#9699A3] hover:text-[#F4F3EF]'
            }`}
          >
            Voice & People ({peers.length})
          </button>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close room sidebar"
            className="lg:hidden p-2 rounded-lg text-[#9699A3] hover:text-[#F4F3EF] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Body */}
      {tab === 'chat' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto cinema-scroll px-4 py-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <p className="text-sm font-medium text-[#D8D7D2]">No messages yet</p>
                <p className="mt-1 text-xs text-[#8E919C]">
                  Chat live while watching. Type a timecode like 12:34 to create a clickable jump
                  link.
                </p>
              </div>
            ) : (
              messages.map((msg) =>
                msg.kind === 'system' ? (
                  <div
                    key={msg.id}
                    className="text-center text-[11px] text-[#8E919C] py-0.5"
                  >
                    {msg.text}
                  </div>
                ) : (
                  <div key={msg.id} className="flex items-start gap-2.5">
                    <div
                      className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold text-[#0E0F12] mt-0.5"
                      style={{ backgroundColor: msg.senderColor || '#E5A93B' }}
                      aria-hidden="true"
                    >
                      {msg.senderName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-semibold text-[#F4F3EF] truncate">
                          {msg.senderName}
                          {msg.senderId === selfId ? ' (you)' : ''}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-[#666974] shrink-0">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-[#D8D7D2] break-words">
                        {parseChatTimecodes(msg.text).map((seg, i) =>
                          seg.type === 'timecode' && typeof seg.seconds === 'number' ? (
                            <button
                              key={`${msg.id}-${i}`}
                              type="button"
                              onClick={() => onSeekToTime(seg.seconds!)}
                              className="font-mono text-[#E5A93B] hover:underline cursor-pointer"
                            >
                              {seg.value}
                            </button>
                          ) : (
                            <span key={`${msg.id}-${i}`}>{seg.value}</span>
                          ),
                        )}
                      </p>
                    </div>
                  </div>
                ),
              )
            )}
            <div ref={listEndRef} />
          </div>

          {/* Quick reaction strip */}
          <div className="px-4 py-2 border-t border-white/8 flex items-center justify-between gap-1 shrink-0">
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`Send ${emoji} reaction`}
                onClick={() => onSendReaction(emoji)}
                className="flex-1 h-8 rounded-lg hover:bg-white/8 text-base flex items-center justify-center transition-transform active:scale-90 cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>

          {/* Chat composer */}
          <form
            onSubmit={handleSubmit}
            className="px-4 pb-3 pt-1 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              aria-label="Chat message"
              maxLength={1000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Send a message..."
              className="flex-1 h-10 px-3 rounded-lg bg-[#0E0F12] border border-white/10 text-sm text-[#F4F3EF] placeholder:text-[#666974] focus:outline-none focus:border-[#E5A93B]"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={!draft.trim()}
              className="w-10 h-10 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] disabled:opacity-40 text-[#0E0F12] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto cinema-scroll px-4 py-4 space-y-5">
          {/* Invite card */}
          <div className="rounded-xl bg-[#0E0F12] border border-white/8 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[#8E919C]">Room code</div>
                <div className="font-mono text-base font-medium tracking-widest text-[#F4F3EF]">
                  {formatRoomCode(roomCode)}
                </div>
              </div>
              <button
                type="button"
                onClick={onCopyInvite}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1C1F26] hover:bg-[#262A34] text-xs font-medium text-[#F4F3EF] transition-colors whitespace-nowrap cursor-pointer"
              >
                {copiedInvite ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#67B88F]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Voice settings */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#A2A5B0]">Voice settings</h3>
              {inVoice && (
                <button
                  type="button"
                  onClick={onLeaveVoice}
                  className="inline-flex items-center gap-1 text-xs text-[#F08074] hover:underline cursor-pointer"
                >
                  <PhoneOff className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Leave voice</span>
                </button>
              )}
            </div>

            {!inVoice ? (
              <button
                type="button"
                onClick={() => void onJoinVoice()}
                className="w-full h-10 rounded-lg bg-[#E5A93B] hover:bg-[#F0B94E] text-[#0E0F12] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Mic className="w-4 h-4" aria-hidden="true" />
                <span>Join voice chat</span>
              </button>
            ) : (
              <div className="space-y-2.5">
                {audioDevices.length > 0 && (
                  <div>
                    <label
                      htmlFor="mic-select"
                      className="block text-[11px] text-[#8E919C] mb-1"
                    >
                      Microphone
                    </label>
                    <select
                      id="mic-select"
                      value={selectedMicId}
                      onChange={(e) => void onSelectMicDevice(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#0E0F12] border border-white/10 text-xs text-[#D8D7D2] focus:outline-none focus:border-[#E5A93B]"
                    >
                      {audioDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="flex items-center justify-between gap-2 text-xs text-[#D8D7D2] cursor-pointer">
                  <span>Push-to-talk (hold V)</span>
                  <input
                    type="checkbox"
                    checked={pushToTalk}
                    onChange={onTogglePushToTalk}
                    className="accent-[#E5A93B] w-4 h-4"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Participants */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#A2A5B0]">
              In this room ({peers.length})
            </h3>
            <div className="space-y-2">
              {peers.map((peer) => {
                const isSelf = peer.id === selfId;
                const speakingNow = isSelf ? isSpeaking : peer.media.speaking;
                const peerVol = peerVolumes[peer.id] ?? 1;

                return (
                  <div
                    key={peer.id}
                    className="rounded-lg bg-[#0E0F12] border border-white/8 px-3 py-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-xs font-semibold text-[#0E0F12] transition-shadow ${
                            speakingNow ? 'ring-2 ring-[#34D399] ring-offset-2 ring-offset-[#0E0F12]' : ''
                          }`}
                          style={{ backgroundColor: peer.color }}
                          aria-hidden="true"
                        >
                          {peer.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-medium text-[#F4F3EF] truncate">
                              {peer.name}
                              {isSelf ? ' (you)' : ''}
                            </span>
                            {peer.isHost && (
                              <Crown
                                className="w-3.5 h-3.5 text-[#E5A93B] shrink-0"
                                aria-label="Room host"
                              />
                            )}
                          </div>
                          <div className="text-[11px] text-[#8E919C]">
                            {peer.media.screenSharing
                              ? 'Sharing screen'
                              : peer.media.inVoice
                                ? speakingNow
                                  ? 'Speaking'
                                  : peer.media.micMuted
                                    ? 'Muted'
                                    : 'In voice'
                                : 'Listening'}
                          </div>
                        </div>
                      </div>

                      {peer.media.inVoice && (
                        peer.media.micMuted ? (
                          <MicOff className="w-4 h-4 text-[#F08074] shrink-0" aria-hidden="true" />
                        ) : (
                          <Mic className="w-4 h-4 text-[#67B88F] shrink-0" aria-hidden="true" />
                        )
                      )}
                    </div>

                    {!isSelf && peer.media.inVoice && (
                      <div className="flex items-center gap-2 pt-1">
                        <Volume2 className="w-3.5 h-3.5 text-[#8E919C] shrink-0" aria-hidden="true" />
                        <input
                          type="range"
                          aria-label={`${peer.name} voice volume`}
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={peerVol}
                          onChange={(e) => onSetPeerVolume(peer.id, Number(e.target.value))}
                          className="cinema-range flex-1"
                        />
                        <span className="font-mono text-[10px] tabular-nums text-[#8E919C] w-8 text-right">
                          {Math.round(peerVol * 100)}%
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Always-available Voice & Screen Quick Controls Footer */}
      <div className="border-t border-white/8 bg-[#101216] px-3 min-h-[60px] flex items-center justify-between gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleMicMute}
          aria-label={!inVoice ? 'Join voice and unmute mic' : micMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`flex-1 h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
            !inVoice
              ? 'bg-[#1C1F26] hover:bg-[#262A34] text-[#F4F3EF]'
              : micMuted
                ? 'bg-[#3A1E1E] text-[#F29B92] hover:bg-[#492525]'
                : isSpeaking
                  ? 'bg-[#16362B] text-[#6EE7B7]'
                  : 'bg-[#1C1F26] text-[#F4F3EF] hover:bg-[#262A34]'
          }`}
        >
          {!inVoice || micMuted ? (
            <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Mic className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{!inVoice ? 'Talk' : micMuted ? 'Muted' : 'Mic On'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleDeafen}
          aria-label={deafened ? 'Undeafen audio' : 'Deafen audio'}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            deafened
              ? 'bg-[#3A1E1E] text-[#F29B92]'
              : 'bg-[#1C1F26] text-[#9699A3] hover:text-[#F4F3EF] hover:bg-[#262A34]'
          }`}
        >
          {deafened ? (
            <HeadphoneOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Headphones className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={() => void onToggleCamera()}
          aria-label={cameraOn ? 'Turn off camera' : 'Turn on camera'}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            cameraOn
              ? 'bg-[#E5A93B] text-[#0E0F12]'
              : 'bg-[#1C1F26] text-[#9699A3] hover:text-[#F4F3EF] hover:bg-[#262A34]'
          }`}
        >
          {cameraOn ? (
            <Video className="w-4 h-4" aria-hidden="true" />
          ) : (
            <VideoOff className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleScreenShare}
          aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            isScreenSharing
              ? 'bg-[#D95C52] text-white'
              : 'bg-[#1C1F26] text-[#9699A3] hover:text-[#F4F3EF] hover:bg-[#262A34]'
          }`}
        >
          <MonitorUp className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
