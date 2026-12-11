'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  MessageCircle,
  Send,
  Search,
  Radio,
  Check,
  CheckCheck,
  Sparkles,
  FileText,
  Users,
  BookOpen,
  Swords,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  FriendConnectionItem,
  FriendChatMessage,
  RegisteredStudentProfile,
  fetchFriendMessages,
  sendFriendMessage,
  markFriendMessagesRead,
  shareDocumentWithCohort,
} from '@/lib/cohort-service';
import { DocumentUploadItem } from '@/types';
import { cn } from '@/lib/utils';

interface FriendChatPanelProps {
  myProfile: RegisteredStudentProfile | null;
  friends: FriendConnectionItem[];
  myDocs: DocumentUploadItem[];
  unreadCounts: Record<string, number>;
  selectedConnectionId: string | null;
  onSelectConnection: (connectionId: string) => void;
  onMessagesRead: () => void;
  onGoToFindFriends: () => void;
  onGoToSharedNotes: () => void;
}

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function FriendChatPanel({
  myProfile,
  friends,
  myDocs,
  unreadCounts,
  selectedConnectionId,
  onSelectConnection,
  onMessagesRead,
  onGoToFindFriends,
  onGoToSharedNotes,
}: FriendChatPanelProps) {
  const [friendSearch, setFriendSearch] = useState('');
  const [messages, setMessages] = useState<FriendChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showNotePicker, setShowNotePicker] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeFriend = useMemo(() => {
    if (friends.length === 0) return null;
    return friends.find((f) => f.connectionId === selectedConnectionId) || friends[0];
  }, [friends, selectedConnectionId]);

  const filteredFriends = useMemo(() => {
    const q = friendSearch.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter(
      (f) =>
        f.student.name.toLowerCase().includes(q) ||
        f.student.handle.toLowerCase().includes(q) ||
        f.student.division.toLowerCase().includes(q) ||
        f.student.branch.toLowerCase().includes(q)
    );
  }, [friends, friendSearch]);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!activeFriend?.connectionId) {
        setMessages([]);
        return;
      }
      if (!silent) setLoadingMsgs(true);
      const list = await fetchFriendMessages(activeFriend.connectionId);
      setMessages(list);
      if (!silent) setLoadingMsgs(false);

      const hasUnreadIncoming = list.some(
        (m) => m.receiverId === myProfile?.id && !m.isRead
      );
      if (hasUnreadIncoming) {
        await markFriendMessagesRead(activeFriend.connectionId);
        onMessagesRead();
      }
    },
    [activeFriend?.connectionId, myProfile?.id, onMessagesRead]
  );

  useEffect(() => {
    void loadMessages(false);
  }, [loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeFriend?.connectionId]);

  // Real-time subscription + 5s fallback poll for instant delivery
  useEffect(() => {
    if (!activeFriend?.connectionId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`friend-chat-${activeFriend.connectionId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'friend_messages',
          filter: `connection_id=eq.${activeFriend.connectionId}`,
        },
        () => {
          void loadMessages(true);
        }
      )
      .subscribe();

    const poll = setInterval(() => {
      void loadMessages(true);
    }, 5000);

    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [activeFriend?.connectionId, loadMessages]);

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeFriend || !draft.trim() || sending) return;

    setSending(true);
    setErrorMsg(null);
    const res = await sendFriendMessage(
      activeFriend.connectionId,
      activeFriend.student.id,
      draft,
      'text'
    );
    if (res.success && res.data) {
      setMessages((prev) => [...prev, res.data!]);
      setDraft('');
    } else if (res.error) {
      setErrorMsg(res.error);
    }
    setSending(false);
  };

  const handleSendStudyInvite = async () => {
    if (!activeFriend || sending) return;
    setSending(true);
    setErrorMsg(null);
    const subj = myProfile?.currentStudySubject || 'our exam prep';
    const text = `Join me for a live study sprint on ${subj}! Start your Pomodoro or click Go Live Studying in Class & Friends.`;
    const res = await sendFriendMessage(
      activeFriend.connectionId,
      activeFriend.student.id,
      text,
      'study_invite'
    );
    if (res.success && res.data) {
      setMessages((prev) => [...prev, res.data!]);
    } else if (res.error) {
      setErrorMsg(res.error);
    }
    setSending(false);
  };

  const handleShareNoteInChat = async (doc: DocumentUploadItem) => {
    if (!activeFriend || sending) return;
    setSending(true);
    setShowNotePicker(false);
    setErrorMsg(null);

    if (!doc.isShared) {
      await shareDocumentWithCohort(doc, true, {
        name: myProfile?.name,
        handle: myProfile?.handle,
        college: myProfile?.college,
        branch: myProfile?.branch,
        division: myProfile?.division,
        year: myProfile?.year,
      });
    }

    const res = await sendFriendMessage(
      activeFriend.connectionId,
      activeFriend.student.id,
      `Shared a note with you: "${doc.title}" (${doc.subjectName}) — open Multi-Student Shared Notes to Sync to AI Tutor!`,
      'note_share',
      doc.id
    );
    if (res.success && res.data) {
      setMessages((prev) => [...prev, res.data!]);
    } else if (res.error) {
      setErrorMsg(res.error);
    }
    setSending(false);
  };

  if (friends.length === 0) {
    return (
      <div className="glass-card p-10 rounded-2xl border border-[var(--border-card)] text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-violet-500/15 text-violet-400 border border-violet-500/25 flex items-center justify-center mx-auto">
          <MessageCircle className="w-7 h-7" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h3 className="text-lg font-bold text-[var(--text-primary)]">
            Connect with Friends to Start Chatting
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Only connected registered classmates &amp; friends can message each other directly, send study invites, and share notes in chat.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToFindFriends}
          className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold inline-flex items-center gap-2"
        >
          <Users className="w-4 h-4" />
          Find Classmates &amp; Add Friends
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[540px]">
      {/* Left: Friends List */}
      <div className="glass-card p-4 rounded-2xl border border-[var(--border-card)] flex flex-col space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-violet-400" />
            Friends ({friends.length})
          </h3>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={friendSearch}
            onChange={(e) => setFriendSearch(e.target.value)}
            placeholder="Search friends..."
            className="w-full h-9 pl-8 pr-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
          />
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto max-h-[420px] pr-1">
          {filteredFriends.map((f) => {
            const isSelected = activeFriend?.connectionId === f.connectionId;
            const unread = unreadCounts[f.connectionId] || 0;
            return (
              <button
                key={f.connectionId}
                type="button"
                onClick={() => onSelectConnection(f.connectionId)}
                className={cn(
                  'w-full p-3 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-all',
                  isSelected
                    ? 'bg-violet-600/15 border-violet-500/45 shadow-sm'
                    : 'bg-[var(--input-bg)]/40 border-[var(--border-card)] hover:bg-[var(--bg-elevated)]'
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative w-9 h-9 rounded-full bg-indigo-600/30 flex items-center justify-center text-xs font-bold text-white shrink-0 overflow-hidden">
                    {f.student.avatarUrl ? (
                      <img
                        src={f.student.avatarUrl}
                        alt={f.student.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      f.student.name.charAt(0).toUpperCase()
                    )}
                    {f.student.isStudyingNow && (
                      <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {f.student.name}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {f.student.isStudyingNow
                        ? `LIVE: ${f.student.currentStudySubject || 'Studying'}`
                        : [f.student.division, f.student.branch].filter(Boolean).join(' · ') ||
                          f.student.handle}
                    </div>
                  </div>
                </div>

                {unread > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold shrink-0">
                    {unread}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Active Chat Window */}
      <div className="lg:col-span-2 glass-card rounded-2xl border border-[var(--border-card)] flex flex-col overflow-hidden h-[560px]">
        {activeFriend && (
          <>
            {/* Chat Header */}
            <div className="p-4 border-b border-[var(--border-card)] bg-[var(--bg-elevated)]/60 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-10 h-10 rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center text-sm font-bold text-white shrink-0 overflow-hidden">
                  {activeFriend.student.avatarUrl ? (
                    <img
                      src={activeFriend.student.avatarUrl}
                      alt={activeFriend.student.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    activeFriend.student.name.charAt(0).toUpperCase()
                  )}
                  {activeFriend.student.isStudyingNow && (
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">
                      {activeFriend.student.name}
                    </h4>
                    <span className="text-xs text-[var(--text-muted)] font-mono">
                      {activeFriend.student.handle}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate flex items-center gap-2">
                    {activeFriend.student.isStudyingNow ? (
                      <span className="text-emerald-400 font-semibold flex items-center gap-1">
                        <Radio className="w-3 h-3 animate-pulse" />
                        Studying {activeFriend.student.currentStudySubject || 'Live'}
                      </span>
                    ) : (
                      <span>
                        {[
                          activeFriend.student.college,
                          activeFriend.student.branch,
                          activeFriend.student.division,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Connected Friend'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSendStudyInvite()}
                  disabled={sending}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Invite to Study</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowNotePicker((v) => !v)}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-400 border border-indigo-500/30 text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Share Note</span>
                </button>
              </div>
            </div>

            {/* Optional Note Picker Drawer */}
            {showNotePicker && (
              <div className="p-3 border-b border-[var(--border-card)] bg-[var(--bg-surface)] space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[var(--text-primary)]">
                  <span>Pick a Note from Your Library to Share in Chat:</span>
                  <button
                    type="button"
                    onClick={() => setShowNotePicker(false)}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {myDocs.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    No uploaded notes yet. Upload a PDF/note in Upload Center first.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">
                    {myDocs.map((doc) => (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => void handleShareNoteInChat(doc)}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] hover:bg-indigo-600 hover:text-white border border-[var(--border-card)] text-xs font-medium flex items-center gap-1.5 transition-colors"
                      >
                        <BookOpen className="w-3 h-3" />
                        <span className="max-w-[200px] truncate">{doc.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Messages Thread */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {loadingMsgs ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Loading messages...
                </div>
              ) : messages.length === 0 ? (
                <div className="py-16 text-center space-y-2 text-xs text-[var(--text-muted)]">
                  <MessageCircle className="w-8 h-8 mx-auto opacity-40" />
                  <p>
                    Say hi to <strong>{activeFriend.student.name}</strong>! Ask doubts, coordinate study sprints, or share notes.
                  </p>
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.senderId === myProfile?.id;
                  return (
                    <div
                      key={m.id}
                      className={cn('flex flex-col max-w-[82%]', isMine ? 'ml-auto items-end' : 'mr-auto items-start')}
                    >
                      <div
                        className={cn(
                          'px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed border',
                          m.messageType === 'study_invite'
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-[var(--text-primary)]'
                            : m.messageType === 'note_share'
                            ? 'bg-indigo-500/15 border-indigo-500/35 text-[var(--text-primary)]'
                            : isMine
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-[var(--input-bg)] border-[var(--border-card)] text-[var(--text-primary)]'
                        )}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.message}</p>
                        {m.messageType === 'note_share' && !isMine && (
                          <button
                            type="button"
                            onClick={onGoToSharedNotes}
                            className="mt-2 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            View in Shared Notes Pool
                          </button>
                        )}
                        {m.messageType === 'study_invite' && m.sharedDocId?.startsWith('battle:') && (
                          <Link
                            href={`/flashcards?battle=${encodeURIComponent(m.sharedDocId.slice('battle:'.length))}`}
                            className="mt-2 px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-rose-600 hover:from-amber-400 hover:to-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm"
                          >
                            <Swords className="w-3.5 h-3.5" />
                            Join Peer Battle Now
                          </Link>
                        )}
                      </div>
                      <div className="flex items-center gap-1 mt-1 px-1 text-[10px] text-[var(--text-muted)]">
                        <span>{formatMessageTime(m.createdAt)}</span>
                        {isMine &&
                          (m.isRead ? (
                            <CheckCheck className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Check className="w-3 h-3" />
                          ))}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {errorMsg && (
              <div className="px-4 py-1.5 text-[11px] text-rose-400 bg-rose-500/10 border-t border-rose-500/20">
                {errorMsg}
              </div>
            )}

            {/* Input Composer */}
            <form
              onSubmit={handleSendText}
              className="p-3 border-t border-[var(--border-card)] bg-[var(--bg-surface)] flex items-center gap-2"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`Message ${activeFriend.student.name}...`}
                className="flex-1 h-10 px-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="h-10 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
