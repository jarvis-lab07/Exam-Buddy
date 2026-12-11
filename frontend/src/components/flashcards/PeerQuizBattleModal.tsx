'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  Swords,
  Trophy,
  Users,
  Copy,
  Check,
  Zap,
  Clock,
  ArrowRight,
  RotateCcw,
  X,
  Share2,
  CheckCircle2,
  XCircle,
  Loader2,
  BookOpen,
  Flame,
  Sparkles,
  ShieldAlert,
  Snowflake,
  Split,
  Send,
  ChevronLeft,
  Radio,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { createClient } from '@/lib/supabase/client';
import {
  getActiveProvider,
  getStoredApiKeys,
  getSelectedModel,
  getOllamaEndpoint,
  getOllamaModel,
  hydrateEncryptedApiKeys,
} from '@/lib/ai-service';
import { aiGateway } from '@/lib/ai-gateway';
import { extractJsonFromAiText } from '@/lib/server-ai-helper';
import { getUserSubjects } from '@/lib/subject-service';
import { retrieveRagContext } from '@/lib/rag-service';
import { fetchFriendConnections, FriendConnectionItem } from '@/lib/cohort-service';
import {
  BattleAnswerRecord,
  BattleConfig,
  BattleDifficulty,
  BattleMode,
  BattleQuestion,
  PeerBattleRow,
  createBattleRoomInDb,
  fetchBattleRoomFromDb,
  getDisplayName,
  isBattleSupabaseConfigured,
  isRealAuthenticatedUser,
  joinBattleRoomInDb,
  recordBattleOutcomeToProfile,
  saveBattleMistakesToNotebook,
  sendBattleInviteToFriend,
  updateBattleProgressInDb,
  updateBattleRoomStateInDb,
} from '@/lib/battle-service';
import type { Subject } from '@/types';
import type { RealtimeChannel } from '@supabase/supabase-js';

interface PeerQuizBattleModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialBattleCode?: string;
}

type BattleStage = 'lobby' | 'setup' | 'host' | 'countdown' | 'battle' | 'results';

const MODE_PRESETS: Record<BattleMode, { label: string; desc: string; defaultTime: number }> = {
  classic: { label: 'Classic Duel', desc: 'Speed bonus + streak multipliers', defaultTime: 15 },
  blitz: { label: 'Rapid Blitz', desc: 'Fast 8s per question rush', defaultTime: 8 },
  sudden_death: { label: 'Sudden Death', desc: '1 wrong answer ends your run', defaultTime: 15 },
};

export function PeerQuizBattleModal({ isOpen, onClose, initialBattleCode }: PeerQuizBattleModalProps) {
  const { user, loading: authLoading } = useAuth();
  const [stage, setStage] = useState<BattleStage>('lobby');

  // Subjects & Setup Config
  const [userSubjects, setUserSubjects] = useState<Subject[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('custom');
  const [customSubjectName, setCustomSubjectName] = useState<string>('Computer Science');
  const [selectedTopic, setSelectedTopic] = useState<string>('');
  const [customTopic, setCustomTopic] = useState<string>('');
  const [difficulty, setDifficulty] = useState<BattleDifficulty>('medium');
  const [battleMode, setBattleMode] = useState<BattleMode>('classic');
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [timePerQuestion, setTimePerQuestion] = useState<number>(15);
  const [useRagNotes, setUseRagNotes] = useState<boolean>(true);
  const [activeConfig, setActiveConfig] = useState<BattleConfig>({
    subjectId: 'custom',
    subjectName: 'Computer Science',
    subjectCode: 'CS',
    topic: 'Core Syllabus Concepts',
    difficulty: 'medium',
    battleMode: 'classic',
    questionCount: 10,
    timePerQuestion: 15,
    useRagNotes: true,
  });

  // Room & Realtime State
  const [battleCode, setBattleCode] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState(initialBattleCode || '');
  const [isLoadingRoom, setIsLoadingRoom] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('Preparing battle arena...');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [questionSource, setQuestionSource] = useState<'ai' | 'fallback'>('ai');

  const [questions, setQuestions] = useState<BattleQuestion[]>([]);
  const [seenQuestionStems, setSeenQuestionStems] = useState<string[]>([]);
  const [role, setRole] = useState<'host' | 'guest'>('host');
  const [isLiveRealtime, setIsLiveRealtime] = useState(false);
  const [guestJoined, setGuestJoined] = useState(false);
  const [roundNumber, setRoundNumber] = useState(1);

  // Friends Invite State
  const [friends, setFriends] = useState<FriendConnectionItem[]>([]);
  const [invitedFriendIds, setInvitedFriendIds] = useState<Set<string>>(new Set());
  const [invitingId, setInvitingId] = useState<string | null>(null);

  // Countdown State
  const [countdownVal, setCountdownVal] = useState(3);

  // Arena Gameplay State
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [userScore, setUserScore] = useState(0);
  const [userStreak, setUserStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [userAnswers, setUserAnswers] = useState<BattleAnswerRecord[]>([]);
  const [isEliminated, setIsEliminated] = useState(false);
  const [timeLeft, setTimeLeft] = useState(15);
  const [isAnswerSubmitted, setIsAnswerSubmitted] = useState(false);

  // Power-ups (1 each per round)
  const [usedFiftyFifty, setUsedFiftyFifty] = useState(false);
  const [usedTimeFreeze, setUsedTimeFreeze] = useState(false);
  const [hiddenOptionIndices, setHiddenOptionIndices] = useState<number[]>([]);

  // Opponent Live State
  const [opponentName, setOpponentName] = useState('Waiting for classmate...');
  const [opponentScore, setOpponentScore] = useState(0);
  const [opponentProgress, setOpponentProgress] = useState(0);
  const [opponentStreak, setOpponentStreak] = useState(0);
  const [opponentEliminated, setOpponentEliminated] = useState(false);

  // Results Actions State
  const [savedMistakesCount, setSavedMistakesCount] = useState<number | null>(null);
  const [showReviewList, setShowReviewList] = useState(false);

  // Refs to prevent stale closures in Realtime callbacks
  const channelRef = useRef<RealtimeChannel | null>(null);
  const roleRef = useRef(role);
  const userIdRef = useRef(user?.id || 'local');
  const roundNumberRef = useRef(roundNumber);
  const stageRef = useRef(stage);
  const recordedOutcomeRoundRef = useRef<number>(0);
  const autoJoinedCodeRef = useRef<string>('');

  useEffect(() => {
    roleRef.current = role;
    userIdRef.current = user?.id || 'local';
    roundNumberRef.current = roundNumber;
    stageRef.current = stage;
  }, [role, user?.id, roundNumber, stage]);

  // Load user subjects & accepted friends whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const subjects = getUserSubjects();
    setUserSubjects(subjects);
    if (subjects.length > 0 && selectedSubjectId === 'custom') {
      const first = subjects[0];
      setSelectedSubjectId(first.id);
      const firstTopic = first.units?.[0]?.topics?.[0] || first.units?.[0]?.title || '';
      setSelectedTopic(firstTopic);
    }

    if (isRealAuthenticatedUser(user)) {
      void fetchFriendConnections().then((res) => setFriends(res.friends || []));
    }
  }, [isOpen, user, selectedSubjectId]);

  const selectedSubjectObj = useMemo(
    () => userSubjects.find((s) => s.id === selectedSubjectId) || null,
    [userSubjects, selectedSubjectId]
  );

  const availableTopics = useMemo(() => {
    if (!selectedSubjectObj) return [];
    const list: Array<{ label: string; value: string }> = [];
    for (const unit of selectedSubjectObj.units || []) {
      if (unit.title) {
        list.push({ label: `Unit ${unit.unitNumber}: ${unit.title} (Full Unit)`, value: unit.title });
      }
      for (const topic of unit.topics || []) {
        if (topic && topic.trim()) {
          list.push({ label: `Unit ${unit.unitNumber} • ${topic}`, value: topic });
        }
      }
    }
    return list;
  }, [selectedSubjectObj]);

  const buildCurrentConfig = useCallback((): BattleConfig => {
    const subjName =
      selectedSubjectId === 'custom'
        ? customSubjectName.trim() || 'Computer Science'
        : selectedSubjectObj?.name || selectedSubjectObj?.title || 'General Study';
    const subjCode =
      selectedSubjectId === 'custom'
        ? subjName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'GEN'
        : (selectedSubjectObj?.code || 'SUBJ').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
    const topicVal =
      customTopic.trim() ||
      selectedTopic.trim() ||
      (selectedSubjectObj ? `Full ${subjName} Syllabus` : 'Core Concepts');

    return {
      subjectId: selectedSubjectId,
      subjectName: subjName,
      subjectCode: subjCode,
      topic: topicVal,
      difficulty,
      battleMode,
      questionCount,
      timePerQuestion,
      useRagNotes,
    };
  }, [
    selectedSubjectId,
    customSubjectName,
    selectedSubjectObj,
    customTopic,
    selectedTopic,
    difficulty,
    battleMode,
    questionCount,
    timePerQuestion,
    useRagNotes,
  ]);

  const resetRoundArenaState = useCallback((qTime: number) => {
    setCurrentQuestionIdx(0);
    setSelectedOption(null);
    setUserScore(0);
    setUserStreak(0);
    setBestStreak(0);
    setUserAnswers([]);
    setIsEliminated(false);
    setTimeLeft(qTime);
    setIsAnswerSubmitted(false);
    setUsedFiftyFifty(false);
    setUsedTimeFreeze(false);
    setHiddenOptionIndices([]);
    setOpponentScore(0);
    setOpponentProgress(0);
    setOpponentStreak(0);
    setOpponentEliminated(false);
    setSavedMistakesCount(null);
    setShowReviewList(false);
  }, []);

  const fetchBattleQuestions = useCallback(
    async (
      cfg: BattleConfig,
      excludeStems: string[] = []
    ): Promise<{ items: BattleQuestion[]; source: 'ai' | 'fallback' }> => {
      await hydrateEncryptedApiKeys();
      const seed = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      let ragContext = '';
      if (cfg.useRagNotes) {
        try {
          const scope = cfg.subjectId !== 'custom' ? 'scope3_subject' : 'scope4_global';
          const matches = await retrieveRagContext(
            `${cfg.subjectName} ${cfg.topic}`,
            scope,
            cfg.subjectId !== 'custom' ? cfg.subjectId : undefined
          );
          ragContext = matches.map((m) => m.content).join('\n\n');
        } catch {}
      }

      try {
        const provider = getActiveProvider();
        const res = await fetch('/api/generate-quiz', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectName: cfg.subjectName,
            topic: cfg.topic,
            difficulty: cfg.difficulty,
            count: cfg.questionCount,
            seed,
            excludeQuestions: excludeStems.slice(-15),
            ragContext: ragContext || undefined,
            provider,
            apiKeys: getStoredApiKeys(provider),
            model: getSelectedModel(provider),
            ollamaEndpoint: getOllamaEndpoint(),
            ollamaModel: getOllamaModel(),
          }),
        });
        const data = await res.json();

        if (Array.isArray(data.questions) && data.questions.length > 0 && data.generatedBy === 'ai') {
          const mapped: BattleQuestion[] = data.questions.map((q: any, idx: number) => ({
            id: idx + 1,
            question: String(q.question),
            options: Array.isArray(q.options) ? q.options.map(String) : [],
            correctIndex: Number(q.correctIndex) || 0,
            explanation: String(q.explanation || ''),
            topicTag: q.topicTag ? String(q.topicTag) : cfg.topic,
          }));
          return { items: mapped, source: 'ai' };
        }

        // Second-chance client-side aiGateway fallback (handles local Ollama / cross-provider rotation)
        try {
          const gwRes = await aiGateway.execute({
            feature: 'flashcards',
            temperature: 0.75,
            messages: [
              {
                role: 'system',
                content:
                  'Return ONLY a valid JSON array of MCQs with no markdown prose. Schema: [{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"...","topicTag":"..."}]',
              },
              {
                role: 'user',
                content: `Generate ${cfg.questionCount} fresh ${cfg.difficulty} MCQ questions for Subject: "${cfg.subjectName}" on Topic: "${cfg.topic}". Seed: ${seed}.${
                  ragContext ? `\n\nContext:\n${ragContext.slice(0, 3500)}` : ''
                }${
                  excludeStems.length > 0
                    ? `\n\nAvoid repeating:\n- ${excludeStems.slice(-10).join('\n- ')}`
                    : ''
                }`,
              },
            ],
          });
          if (gwRes.text) {
            const parsed = extractJsonFromAiText<Array<Partial<BattleQuestion>>>(gwRes.text);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const valid = parsed
                .filter((q) => q?.question && Array.isArray(q?.options) && q.options.length >= 2)
                .slice(0, cfg.questionCount)
                .map((q, idx) => ({
                  id: idx + 1,
                  question: String(q.question),
                  options: (q.options as string[]).slice(0, 4).map(String),
                  correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0)),
                  explanation: String(q.explanation || 'Review core syllabus concepts.'),
                  topicTag: String(q.topicTag || cfg.topic),
                }));
              if (valid.length > 0) {
                return { items: valid, source: 'ai' };
              }
            }
          }
        } catch {}

        if (Array.isArray(data.questions) && data.questions.length > 0) {
          const mapped: BattleQuestion[] = data.questions.map((q: any, idx: number) => ({
            id: idx + 1,
            question: String(q.question),
            options: Array.isArray(q.options) ? q.options.map(String) : [],
            correctIndex: Number(q.correctIndex) || 0,
            explanation: String(q.explanation || ''),
            topicTag: q.topicTag ? String(q.topicTag) : cfg.topic,
          }));
          return { items: mapped, source: 'fallback' };
        }
      } catch {}
      return { items: [], source: 'fallback' };
    },
    []
  );

  const broadcastBattleEvent = useCallback((payload: Record<string, unknown>) => {
    const ch = channelRef.current;
    if (!ch) return;
    void ch.send({
      type: 'broadcast',
      event: 'battle_event',
      payload: {
        ...payload,
        senderId: userIdRef.current,
      },
    });
  }, []);

  const syncFromDbRow = useCallback((row: PeerBattleRow | null) => {
    if (!row) return;
    const myRole = roleRef.current;

    if (row.subject_name) {
      setActiveConfig((prev) => ({
        ...prev,
        subjectName: row.subject_name || prev.subjectName,
        topic: row.topic_name || prev.topic,
        difficulty: (row.difficulty as BattleDifficulty) || prev.difficulty,
        battleMode: (row.battle_mode as BattleMode) || prev.battleMode,
        timePerQuestion: Number(row.time_per_question || prev.timePerQuestion || 15),
        questionCount: Number(row.question_count || (Array.isArray(row.questions) ? row.questions.length : prev.questionCount)),
      }));
    }

    if (myRole === 'host') {
      if (row.guest_name) {
        setOpponentName(row.guest_name);
        setGuestJoined(true);
      }
      setOpponentScore(Number(row.guest_score || 0));
      setOpponentProgress(Number(row.guest_progress || 0));
      setOpponentStreak(Number(row.guest_streak || 0));
    } else {
      if (row.host_name) setOpponentName(row.host_name);
      setOpponentScore(Number(row.host_score || 0));
      setOpponentProgress(Number(row.host_progress || 0));
      setOpponentStreak(Number(row.host_streak || 0));

      // If host triggered a new rematch round in DB, sync guest cleanly
      const dbRound = Number(row.round_number || 1);
      if (dbRound > roundNumberRef.current && Array.isArray(row.questions) && row.questions.length > 0) {
        setRoundNumber(dbRound);
        setQuestions(row.questions);
        resetRoundArenaState(Number(row.time_per_question || 15));
        setCountdownVal(3);
        setStage('countdown');
        return;
      }

      // If host started battle while guest was waiting
      if (row.started_at && stageRef.current === 'host') {
        setCountdownVal(3);
        setStage('countdown');
      }
    }
  }, [resetRoundArenaState]);

  // Persistent Realtime Broadcast + Postgres Changes + 2.5s Polling Sync
  useEffect(() => {
    if (!isOpen || !isLiveRealtime || !isBattleSupabaseConfigured() || !battleCode) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`peer-battle-live-${battleCode}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'battle_event' }, ({ payload }) => {
        if (!payload || payload.senderId === userIdRef.current) return;

        if (payload.type === 'guest_joined') {
          if (payload.guestName) setOpponentName(String(payload.guestName));
          setGuestJoined(true);
        } else if (payload.type === 'start_countdown') {
          if (stageRef.current === 'host' || stageRef.current === 'results') {
            setCountdownVal(3);
            setStage('countdown');
          }
        } else if (payload.type === 'score_update') {
          if (payload.senderName) setOpponentName(String(payload.senderName));
          setOpponentScore(Number(payload.score || 0));
          setOpponentProgress(Number(payload.progress || 0));
          setOpponentStreak(Number(payload.streak || 0));
          if (payload.eliminated) setOpponentEliminated(true);
          setGuestJoined(true);
        } else if (payload.type === 'rematch_round') {
          const nextRound = Number(payload.roundNumber || roundNumberRef.current + 1);
          if (nextRound > roundNumberRef.current && Array.isArray(payload.questions)) {
            setRoundNumber(nextRound);
            setQuestions(payload.questions as BattleQuestion[]);
            const qTime = Number(payload.timePerQuestion || 15);
            resetRoundArenaState(qTime);
            setCountdownVal(3);
            setStage('countdown');
          }
        }
      })
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'peer_battles',
          filter: `room_code=eq.${battleCode}`,
        },
        (payload) => {
          syncFromDbRow(payload.new as PeerBattleRow);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void fetchBattleRoomFromDb(battleCode).then(syncFromDbRow);
          if (roleRef.current === 'guest') {
            broadcastBattleEvent({
              type: 'guest_joined',
              guestName: getDisplayName(user, 'Classmate'),
            });
          }
        }
      });

    channelRef.current = channel;

    const pollInterval = setInterval(() => {
      if (['host', 'countdown', 'battle', 'results'].includes(stageRef.current)) {
        void fetchBattleRoomFromDb(battleCode).then(syncFromDbRow);
      }
    }, 2500);

    return () => {
      clearInterval(pollInterval);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [isOpen, isLiveRealtime, battleCode, user, syncFromDbRow, broadcastBattleEvent, resetRoundArenaState]);

  const handleJoinRoom = useCallback(
    async (rawCode?: string) => {
      const code = (rawCode ?? joinCodeInput).trim().toUpperCase();
      if (!code) return;
      setRoomError(null);
      setLoadingMessage('Connecting to battle room...');
      setIsLoadingRoom(true);
      setBattleCode(code);

      if (isBattleSupabaseConfigured() && isRealAuthenticatedUser(user) && user) {
        const joined = await joinBattleRoomInDb(code, user);
        if (joined.room) {
          const room = joined.room;
          const roomQuestions = Array.isArray(room.questions) ? room.questions : [];
          const qTime = Number(room.time_per_question || 15);
          const roomCfg: BattleConfig = {
            subjectId: 'custom',
            subjectName: room.subject_name || 'Computer Science',
            subjectCode: code.split('-')[1] || 'QUIZ',
            topic: room.topic_name || 'Live Challenge',
            difficulty: (room.difficulty as BattleDifficulty) || 'medium',
            battleMode: (room.battle_mode as BattleMode) || 'classic',
            questionCount: roomQuestions.length || Number(room.question_count || 10),
            timePerQuestion: qTime,
            useRagNotes: true,
          };

          setActiveConfig(roomCfg);
          setRole(joined.role);
          setIsLiveRealtime(true);
          setRoundNumber(Number(room.round_number || 1));
          setQuestions(roomQuestions);
          setSeenQuestionStems(roomQuestions.map((q) => q.question));
          resetRoundArenaState(qTime);

          if (joined.role === 'host') {
            setOpponentName(room.guest_name || 'Waiting for classmate...');
            setOpponentScore(Number(room.guest_score || 0));
            setOpponentProgress(Number(room.guest_progress || 0));
            setOpponentStreak(Number(room.guest_streak || 0));
            setGuestJoined(Boolean(room.guest_name));
            setStage(room.started_at || room.status === 'active' ? 'battle' : 'host');
          } else {
            setOpponentName(room.host_name || 'Host Classmate');
            setOpponentScore(Number(room.host_score || 0));
            setOpponentProgress(Number(room.host_progress || 0));
            setOpponentStreak(Number(room.host_streak || 0));
            setGuestJoined(true);
            // If host hasn't started yet, show ready waiting room; otherwise enter battle directly
            setStage(room.started_at || Number(room.host_progress || 0) > 0 ? 'battle' : 'host');
          }

          setIsLoadingRoom(false);
          return;
        }
        setRoomError(joined.error || 'Battle room not found in cloud. Starting offline practice match instead.');
      } else if (!isRealAuthenticatedUser(user)) {
        setRoomError('Sign in with Google/Cloud account to battle friends live. Starting offline practice.');
      }

      const fallbackCfg = buildCurrentConfig();
      setActiveConfig(fallbackCfg);
      const generated = await fetchBattleQuestions(fallbackCfg, seenQuestionStems);
      setQuestionSource(generated.source);
      setRole('host');
      setIsLiveRealtime(false);
      setOpponentName('Practice Bot (Offline)');
      setQuestions(generated.items);
      setSeenQuestionStems((prev) => [...prev, ...generated.items.map((q) => q.question)].slice(-25));
      resetRoundArenaState(fallbackCfg.timePerQuestion);
      setStage('battle');
      setIsLoadingRoom(false);
    },
    [joinCodeInput, user, buildCurrentConfig, fetchBattleQuestions, seenQuestionStems, resetRoundArenaState]
  );

  // Auto-join from ?battle=CODE only after auth finishes loading
  useEffect(() => {
    if (!isOpen || !initialBattleCode || authLoading) return;
    const normalized = initialBattleCode.trim().toUpperCase();
    if (autoJoinedCodeRef.current === normalized) return;
    autoJoinedCodeRef.current = normalized;
    setJoinCodeInput(normalized);
    void handleJoinRoom(normalized);
  }, [isOpen, initialBattleCode, authLoading, handleJoinRoom]);

  // Synchronized 3-2-1 Countdown effect
  useEffect(() => {
    if (stage !== 'countdown') return;
    if (countdownVal <= 0) {
      setTimeLeft(activeConfig.timePerQuestion);
      setStage('battle');
      return;
    }
    const timer = setTimeout(() => {
      setCountdownVal((c) => c - 1);
    }, 800);
    return () => clearTimeout(timer);
  }, [stage, countdownVal, activeConfig.timePerQuestion]);

  const handleOptionSubmit = useCallback(
    (optionIndex: number) => {
      if (isAnswerSubmitted || questions.length === 0) return;
      setSelectedOption(optionIndex);
      setIsAnswerSubmitted(true);

      const currentQ = questions[currentQuestionIdx];
      const isCorrect = optionIndex === currentQ.correctIndex;
      const nextStreak = isCorrect ? userStreak + 1 : 0;
      const streakBonus = isCorrect ? Math.min(nextStreak - 1, 4) * 25 : 0;
      const pointsEarned = isCorrect ? 100 + timeLeft * 10 + streakBonus : 0;
      const nextScore = userScore + pointsEarned;
      const nextProgress = currentQuestionIdx + 1;
      const eliminatedNow = !isCorrect && activeConfig.battleMode === 'sudden_death';

      setUserScore(nextScore);
      setUserStreak(nextStreak);
      setBestStreak((prev) => Math.max(prev, nextStreak));
      if (eliminatedNow) setIsEliminated(true);

      const newRecord: BattleAnswerRecord = {
        questionIndex: currentQuestionIdx,
        selectedIndex: optionIndex,
        isCorrect,
        pointsEarned,
        timeUsed: Math.max(0, activeConfig.timePerQuestion - timeLeft),
      };
      const updatedAnswers = [...userAnswers, newRecord];
      setUserAnswers(updatedAnswers);

      if (isLiveRealtime && isBattleSupabaseConfigured() && isRealAuthenticatedUser(user)) {
        broadcastBattleEvent({
          type: 'score_update',
          senderName: getDisplayName(user, 'Classmate'),
          score: nextScore,
          progress: nextProgress,
          streak: nextStreak,
          eliminated: eliminatedNow,
        });

        void updateBattleProgressInDb(battleCode, role, {
          score: nextScore,
          progress: nextProgress,
          streak: nextStreak,
          answers: updatedAnswers,
        });
      } else {
        // Offline Practice Bot simulation
        const opponentCorrect = Math.random() > 0.32;
        const opponentSpeed = Math.floor(Math.random() * Math.max(4, activeConfig.timePerQuestion - 3)) + 2;
        const nextOppStreak = opponentCorrect ? opponentStreak + 1 : 0;
        const oppPoints = opponentCorrect ? 100 + opponentSpeed * 10 + Math.min(nextOppStreak - 1, 4) * 25 : 0;
        setOpponentStreak(nextOppStreak);
        setOpponentProgress(nextProgress);
        if (opponentCorrect) setOpponentScore((prev) => prev + oppPoints);
      }
    },
    [
      isAnswerSubmitted,
      questions,
      currentQuestionIdx,
      userStreak,
      timeLeft,
      userScore,
      activeConfig.battleMode,
      activeConfig.timePerQuestion,
      userAnswers,
      isLiveRealtime,
      user,
      broadcastBattleEvent,
      battleCode,
      role,
      opponentStreak,
    ]
  );

  // Per-question countdown timer
  useEffect(() => {
    if (stage !== 'battle' || isAnswerSubmitted) return;
    if (timeLeft <= 0) {
      handleOptionSubmit(-1);
      return;
    }
    const timer = setInterval(() => {
      setTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [stage, timeLeft, isAnswerSubmitted, handleOptionSubmit]);

  // Record battle outcome to profile stats once round finishes & opponent is done (or offline)
  const opponentDone =
    !isLiveRealtime ||
    !guestJoined ||
    opponentEliminated ||
    opponentProgress >= questions.length;

  useEffect(() => {
    if (stage !== 'results' || !opponentDone) return;
    if (recordedOutcomeRoundRef.current === roundNumber) return;
    if (!isLiveRealtime || !guestJoined) return;

    recordedOutcomeRoundRef.current = roundNumber;
    const outcome: 'win' | 'loss' | 'tie' =
      userScore > opponentScore ? 'win' : userScore < opponentScore ? 'loss' : 'tie';
    void recordBattleOutcomeToProfile(user, outcome, userScore);
  }, [stage, opponentDone, roundNumber, isLiveRealtime, guestJoined, userScore, opponentScore, user]);

  if (!isOpen) return null;

  const handleCreateRoom = async () => {
    const cfg = buildCurrentConfig();
    setActiveConfig(cfg);
    setRoomError(null);
    setLoadingMessage(`Generating ${cfg.questionCount} ${cfg.difficulty} questions for ${cfg.subjectName}...`);
    setIsLoadingRoom(true);

    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const code = `BATTLE-${cfg.subjectCode}-${randomNum}`;
    setBattleCode(code);

    const generated = await fetchBattleQuestions(cfg, seenQuestionStems);
    setQuestions(generated.items);
    setQuestionSource(generated.source);
    setSeenQuestionStems((prev) => [...prev, ...generated.items.map((q) => q.question)].slice(-25));
    setRole('host');
    setRoundNumber(1);
    setGuestJoined(false);
    resetRoundArenaState(cfg.timePerQuestion);

    if (isBattleSupabaseConfigured() && isRealAuthenticatedUser(user) && user) {
      const dbResult = await createBattleRoomInDb({
        roomCode: code,
        user,
        config: cfg,
        questions: generated.items,
      });
      if (dbResult.ok) {
        setIsLiveRealtime(true);
        setOpponentName('Waiting for classmate...');
      } else {
        setIsLiveRealtime(false);
        setOpponentName('Practice Bot (Offline)');
        setRoomError(`Cloud sync unavailable (${dbResult.error || 'table/RLS'}). Running in offline practice mode.`);
      }
    } else {
      setIsLiveRealtime(false);
      setOpponentName('Practice Bot (Offline)');
    }

    setIsLoadingRoom(false);
    setStage('host');
  };

  const handleCopyLink = () => {
    const link = `${window.location.origin}/flashcards?battle=${battleCode}`;
    void navigator.clipboard.writeText(link);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const handleInviteFriend = async (friend: FriendConnectionItem) => {
    setInvitingId(friend.student.id);
    const res = await sendBattleInviteToFriend({
      connectionId: friend.connectionId,
      friendId: friend.student.id,
      battleCode,
      subjectName: activeConfig.subjectName,
      topicName: activeConfig.topic,
    });
    if (res.success) {
      setInvitedFriendIds((prev) => new Set(prev).add(friend.student.id));
    } else if (res.error) {
      setRoomError(res.error);
    }
    setInvitingId(null);
  };

  const handleStartBattle = () => {
    resetRoundArenaState(activeConfig.timePerQuestion);
    if (isLiveRealtime && isBattleSupabaseConfigured()) {
      void updateBattleRoomStateInDb(battleCode, {
        status: 'active',
        started_at: new Date().toISOString(),
      });
      broadcastBattleEvent({ type: 'start_countdown' });
    }
    setCountdownVal(3);
    setStage('countdown');
  };

  const handleNextQuestion = () => {
    const endBySuddenDeath = isEliminated && activeConfig.battleMode === 'sudden_death';
    if (!endBySuddenDeath && currentQuestionIdx + 1 < questions.length) {
      setCurrentQuestionIdx((prev) => prev + 1);
      setSelectedOption(null);
      setIsAnswerSubmitted(false);
      setHiddenOptionIndices([]);
      setTimeLeft(activeConfig.timePerQuestion);
    } else {
      if (isLiveRealtime && isBattleSupabaseConfigured()) {
        void updateBattleRoomStateInDb(battleCode, { status: 'finished' });
      }
      setStage('results');
    }
  };

  const handleRematch = async () => {
    setLoadingMessage(`Generating fresh ${activeConfig.subjectName} questions for Round ${roundNumber + 1}...`);
    setIsLoadingRoom(true);
    const generated = await fetchBattleQuestions(activeConfig, seenQuestionStems);
    const nextRound = roundNumber + 1;
    setRoundNumber(nextRound);
    setQuestions(generated.items);
    setQuestionSource(generated.source);
    setSeenQuestionStems((prev) => [...prev, ...generated.items.map((q) => q.question)].slice(-30));
    resetRoundArenaState(activeConfig.timePerQuestion);

    if (isLiveRealtime && isBattleSupabaseConfigured()) {
      await updateBattleRoomStateInDb(battleCode, {
        questions: generated.items,
        host_score: 0,
        guest_score: 0,
        host_progress: 0,
        guest_progress: 0,
        host_streak: 0,
        guest_streak: 0,
        round_number: nextRound,
        status: 'active',
        started_at: new Date().toISOString(),
      });
      broadcastBattleEvent({
        type: 'rematch_round',
        roundNumber: nextRound,
        questions: generated.items,
        timePerQuestion: activeConfig.timePerQuestion,
      });
    }

    setIsLoadingRoom(false);
    setCountdownVal(3);
    setStage('countdown');
  };

  const handleUseFiftyFifty = () => {
    if (usedFiftyFifty || isAnswerSubmitted || !currentQuestion) return;
    const wrongIndices = currentQuestion.options
      .map((_, idx) => idx)
      .filter((idx) => idx !== currentQuestion.correctIndex);
    const shuffledWrong = wrongIndices.sort(() => Math.random() - 0.5).slice(0, 2);
    setHiddenOptionIndices(shuffledWrong);
    setUsedFiftyFifty(true);
  };

  const handleUseTimeFreeze = () => {
    if (usedTimeFreeze || isAnswerSubmitted) return;
    setTimeLeft((prev) => prev + 5);
    setUsedTimeFreeze(true);
  };

  const handleSaveMistakes = () => {
    const count = saveBattleMistakesToNotebook({
      questions,
      answers: userAnswers,
      subjectId: activeConfig.subjectId,
      subjectName: activeConfig.subjectName,
      subjectCode: activeConfig.subjectCode,
      topicName: activeConfig.topic,
    });
    setSavedMistakesCount(count);
  };

  const currentQuestion = questions[currentQuestionIdx];
  const missedCount = userAnswers.filter((a) => !a.isCorrect).length;
  const totalArenaPoints = Math.max(1, userScore + opponentScore);
  const userScoreSharePct = Math.round((userScore / totalArenaPoints) * 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-lg p-3 sm:p-4 animate-in fade-in duration-200 overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-[#0b0e21] border border-violet-500/30 rounded-3xl shadow-2xl p-5 sm:p-6 text-slate-100 overflow-hidden my-4 max-h-[94vh] overflow-y-auto">
        <div className="absolute -top-32 -right-32 w-64 h-64 bg-violet-600/25 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-32 -left-32 w-64 h-64 bg-indigo-600/25 rounded-full blur-3xl pointer-events-none" />

        {/* Modal Header */}
        <div className="relative flex items-center justify-between pb-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="p-2.5 sm:p-3 bg-gradient-to-br from-amber-500 to-rose-600 rounded-2xl text-white shadow-lg shadow-amber-500/30">
              <Swords className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                  Peer Quiz Battle Arena
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                    isLiveRealtime
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                  }`}
                >
                  {isLiveRealtime ? 'Live Sync Room' : '1v1 Arena'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {stage === 'lobby' || stage === 'setup'
                  ? 'Pick any subject & syllabus topic, then challenge classmates live!'
                  : `${activeConfig.subjectName} · ${activeConfig.topic} · ${MODE_PRESETS[activeConfig.battleMode].label}`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close battle arena"
            className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {roomError && (
          <div className="mt-3 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{roomError}</span>
          </div>
        )}

        {isLoadingRoom ? (
          <div className="py-16 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-violet-400 mx-auto" />
            <p className="text-sm font-semibold text-white">{loadingMessage}</p>
            <p className="text-xs text-slate-400">Grounding questions in your selected subject &amp; topic...</p>
          </div>
        ) : (
          <>
            {/* STAGE 1: LOBBY */}
            {stage === 'lobby' && (
              <div className="mt-6 space-y-5 py-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    onClick={() => {
                      setRoomError(null);
                      setStage('setup');
                    }}
                    className="p-6 bg-gradient-to-br from-violet-900/45 to-indigo-900/45 hover:from-violet-900/65 hover:to-indigo-900/65 border-2 border-violet-500/40 hover:border-violet-400 rounded-3xl text-left transition-all group shadow-xl"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-violet-600 flex items-center justify-center text-white shadow-lg shadow-violet-600/30 mb-4 group-hover:scale-110 transition-transform">
                      <Zap className="w-6 h-6" />
                    </div>
                    <h3 className="text-lg font-bold text-white mb-1">Host a Battle Room</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Choose your Subject, Topic, Difficulty &amp; Mode, then invite a friend or share the code.
                    </p>
                  </button>

                  <div className="p-6 bg-gradient-to-br from-slate-900 to-[#12142d] border-2 border-white/10 rounded-3xl flex flex-col justify-between shadow-xl">
                    <div>
                      <div className="w-12 h-12 rounded-2xl bg-rose-600 flex items-center justify-center text-white shadow-lg shadow-rose-600/30 mb-4">
                        <Users className="w-6 h-6" />
                      </div>
                      <h3 className="text-lg font-bold text-white mb-1">Join Challenge Room</h3>
                      <p className="text-xs text-slate-400 mb-3">
                        Enter the battle code shared by your classmate to sync live.
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="e.g. BATTLE-DBMS-4821"
                        value={joinCodeInput}
                        onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                        className="flex-1 bg-[#181a38] border border-white/10 rounded-xl px-3 py-2 text-xs text-white uppercase font-mono focus:outline-none focus:border-rose-500"
                      />
                      <button
                        onClick={() => void handleJoinRoom()}
                        disabled={!joinCodeInput.trim()}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-bold text-xs rounded-xl transition-colors shrink-0"
                      >
                        Join
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* STAGE 2: SUBJECT / TOPIC / MODE SETUP */}
            {stage === 'setup' && (
              <div className="mt-5 space-y-4">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setStage('lobby')}
                    className="text-xs text-slate-400 hover:text-white flex items-center gap-1 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Back to Lobby
                  </button>
                  <span className="text-[11px] text-violet-300 font-semibold">
                    Step 1 of 2 • Configure Match
                  </span>
                </div>

                {/* Subject Picker */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-violet-400" />
                    Select Subject
                  </label>
                  <select
                    value={selectedSubjectId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedSubjectId(id);
                      setCustomTopic('');
                      const subj = userSubjects.find((s) => s.id === id);
                      const firstTopic = subj?.units?.[0]?.topics?.[0] || subj?.units?.[0]?.title || '';
                      setSelectedTopic(firstTopic);
                    }}
                    className="w-full bg-[#141736] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-violet-500"
                  >
                    {userSubjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code ? `[${s.code}] ` : ''}{s.name || s.title}
                      </option>
                    ))}
                    <option value="custom">Custom / Any Subject...</option>
                  </select>

                  {selectedSubjectId === 'custom' && (
                    <input
                      type="text"
                      value={customSubjectName}
                      onChange={(e) => setCustomSubjectName(e.target.value)}
                      placeholder="Enter subject name (e.g. DBMS, Operating Systems, Anatomy)"
                      className="w-full mt-2 bg-[#141736] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-violet-500"
                    />
                  )}
                </div>

                {/* Unit / Topic Picker */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Select Unit / Topic
                  </label>

                  {availableTopics.length > 0 && (
                    <select
                      value={selectedTopic}
                      onChange={(e) => {
                        setSelectedTopic(e.target.value);
                        setCustomTopic('');
                      }}
                      className="w-full bg-[#141736] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-violet-500"
                    >
                      <option value="">All Units / Full Subject Mix</option>
                      {availableTopics.map((t, idx) => (
                        <option key={`${t.value}-${idx}`} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <input
                    type="text"
                    value={customTopic}
                    onChange={(e) => setCustomTopic(e.target.value)}
                    placeholder={
                      availableTopics.length > 0
                        ? 'Or type a specific topic (overrides dropdown above)...'
                        : 'Enter topic (e.g. Normalization, Deadlocks, TCP Congestion)'
                    }
                    className="w-full bg-[#141736] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                </div>

                {/* Battle Mode Cards */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">Battle Mode</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(MODE_PRESETS) as BattleMode[]).map((modeKey) => {
                      const preset = MODE_PRESETS[modeKey];
                      const active = battleMode === modeKey;
                      return (
                        <button
                          key={modeKey}
                          type="button"
                          onClick={() => {
                            setBattleMode(modeKey);
                            setTimePerQuestion(preset.defaultTime);
                          }}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            active
                              ? 'bg-violet-600/25 border-violet-400 text-white'
                              : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-bold">{preset.label}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{preset.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Difficulty, Count, Timer & RAG Toggle */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400">Difficulty</label>
                    <select
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value as BattleDifficulty)}
                      className="w-full bg-[#141736] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium (Exam)</option>
                      <option value="hard">Hard (Traps)</option>
                      <option value="mixed">Mixed</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400">Questions</label>
                    <select
                      value={questionCount}
                      onChange={(e) => setQuestionCount(Number(e.target.value))}
                      className="w-full bg-[#141736] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                    >
                      <option value={5}>5 Questions (Quick)</option>
                      <option value={10}>10 Questions (Standard)</option>
                      <option value={15}>15 Questions (Marathon)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400">Timer / Question</label>
                    <select
                      value={timePerQuestion}
                      onChange={(e) => setTimePerQuestion(Number(e.target.value))}
                      className="w-full bg-[#141736] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                    >
                      <option value={8}>8s (Blitz)</option>
                      <option value={12}>12s (Fast)</option>
                      <option value={15}>15s (Standard)</option>
                      <option value={25}>25s (Deep Think)</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl bg-white/5 border border-white/10 cursor-pointer">
                  <div>
                    <div className="text-xs font-bold text-white">Ground in My Uploaded Notes (RAG)</div>
                    <div className="text-[10px] text-slate-400">
                      Pull relevant study chunks from your uploaded subject materials when available.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={useRagNotes}
                    onChange={(e) => setUseRagNotes(e.target.checked)}
                    className="w-4 h-4 accent-violet-500"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => void handleCreateRoom()}
                  className="w-full py-3 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-black rounded-2xl text-xs uppercase tracking-wider shadow-lg shadow-violet-600/30 transition-all flex items-center justify-center gap-2"
                >
                  <Zap className="w-4 h-4" />
                  <span>Create Battle Room &amp; Generate Questions</span>
                </button>
              </div>
            )}

            {/* STAGE 3: HOST / WAITING ROOM */}
            {stage === 'host' && (
              <div className="mt-5 space-y-5 text-center py-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-violet-500/20 border border-violet-500/30 text-[11px] font-bold text-violet-300">
                    {activeConfig.subjectName}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300">
                    {activeConfig.topic}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/10 text-[11px] font-semibold text-slate-300">
                    {questions.length} Qs • {activeConfig.timePerQuestion}s • {activeConfig.difficulty.toUpperCase()}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                      questionSource === 'ai'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {questionSource === 'ai' ? 'AI Fresh Questions' : 'Offline Shuffled Bank'}
                  </span>
                </div>

                <div className="p-4 bg-[#12152e] border border-violet-500/40 rounded-2xl max-w-md mx-auto space-y-3">
                  <span className="text-[11px] text-slate-400 uppercase font-bold tracking-wider block">
                    Shareable Challenge Code
                  </span>
                  <div className="text-2xl font-black text-amber-400 font-mono tracking-widest bg-black/40 py-2 rounded-xl border border-white/10">
                    {battleCode}
                  </div>

                  <button
                    onClick={handleCopyLink}
                    className="w-full py-2.5 bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md shadow-violet-600/30"
                  >
                    {copiedLink ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedLink ? 'Challenge Link Copied!' : 'Copy Battle Link'}</span>
                  </button>
                </div>

                {/* Live Guest Presence Indicator */}
                <div
                  className={`max-w-md mx-auto p-3 rounded-xl border flex items-center justify-between text-xs ${
                    guestJoined
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-white/5 border-white/10 text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Radio className={`w-4 h-4 ${guestJoined ? 'text-emerald-400 animate-pulse' : 'text-slate-400'}`} />
                    <span className="font-semibold">
                      {role === 'guest'
                        ? `Connected with Host: ${opponentName}`
                        : guestJoined
                        ? `${opponentName} joined & is ready!`
                        : 'Waiting for classmate to join...'}
                    </span>
                  </div>
                  <span className="text-[10px] uppercase font-bold tracking-wider">
                    {guestJoined || role === 'guest' ? 'READY' : 'WAITING'}
                  </span>
                </div>

                {/* 1-Click Friend Challenge List (Host only) */}
                {role === 'host' && friends.length > 0 && (
                  <div className="max-w-md mx-auto p-3 rounded-2xl bg-white/5 border border-white/10 text-left space-y-2">
                    <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Share2 className="w-3.5 h-3.5 text-violet-400" />
                      1-Click Challenge a Friend
                    </div>
                    <div className="space-y-1.5 max-h-32 overflow-y-auto">
                      {friends.map((f) => {
                        const invited = invitedFriendIds.has(f.student.id);
                        return (
                          <div
                            key={f.connectionId}
                            className="flex items-center justify-between p-2 rounded-xl bg-[#131632] border border-white/5"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-white truncate">{f.student.name}</div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">{f.student.handle}</div>
                            </div>
                            <button
                              type="button"
                              disabled={invited || invitingId === f.student.id}
                              onClick={() => void handleInviteFriend(f)}
                              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors shrink-0 ${
                                invited
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-violet-600 hover:bg-violet-500 text-white'
                              }`}
                            >
                              {invited ? <Check className="w-3 h-3" /> : <Send className="w-3 h-3" />}
                              <span>{invited ? 'Invited' : invitingId === f.student.id ? 'Sending...' : 'Challenge'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-1">
                  {role === 'host' ? (
                    <button
                      onClick={handleStartBattle}
                      className="px-8 py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-2xl text-xs uppercase tracking-wider shadow-lg shadow-emerald-500/30 transition-all flex items-center gap-2 mx-auto"
                    >
                      <Zap className="w-4 h-4 fill-slate-950" />
                      <span>{guestJoined ? 'Start Synchronized Battle' : 'Start Now (Solo / While Waiting)'}</span>
                    </button>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Waiting for <strong className="text-white">{opponentName}</strong> to start the countdown...
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* STAGE 4: SYNCHRONIZED 3-2-1 COUNTDOWN */}
            {stage === 'countdown' && (
              <div className="py-16 text-center space-y-4">
                <div className="text-xs font-bold uppercase tracking-widest text-violet-300">
                  Round {roundNumber} • {activeConfig.subjectName}
                </div>
                <div className="text-7xl font-black text-transparent bg-clip-text bg-gradient-to-br from-amber-300 via-rose-400 to-violet-400 animate-bounce">
                  {countdownVal > 0 ? countdownVal : 'GO!'}
                </div>
                <p className="text-xs text-slate-400">
                  {opponentName !== 'Waiting for classmate...'
                    ? `Battling ${opponentName} on "${activeConfig.topic}"`
                    : `Topic: ${activeConfig.topic}`}
                </p>
              </div>
            )}

            {/* STAGE 5: LIVE BATTLE ARENA */}
            {stage === 'battle' && currentQuestion && (
              <div className="mt-4 space-y-4">
                {/* Live Scoreboard */}
                <div className="p-3 bg-[#0e1026] border border-white/10 rounded-2xl space-y-2.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex items-center gap-2.5 p-2 bg-violet-950/40 border border-violet-500/30 rounded-xl min-w-0">
                      <div className="w-9 h-9 rounded-full bg-violet-600 flex items-center justify-center font-bold text-white text-xs ring-2 ring-violet-400 shrink-0">
                        {getDisplayName(user, 'Y').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white truncate">You</span>
                          {userStreak >= 2 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold flex items-center gap-0.5">
                              <Flame className="w-2.5 h-2.5" />
                              {userStreak}x
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-black text-amber-400 font-mono">
                          {userScore} <span className="text-[10px] text-slate-400">pts</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 p-2 bg-rose-950/40 border border-rose-500/30 rounded-xl justify-end min-w-0">
                      <div className="text-right min-w-0">
                        <div className="flex items-center justify-end gap-1.5">
                          {opponentStreak >= 2 && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold flex items-center gap-0.5">
                              <Flame className="w-2.5 h-2.5" />
                              {opponentStreak}x
                            </span>
                          )}
                          <span className="text-xs font-bold text-white truncate">{opponentName}</span>
                        </div>
                        <div className="text-sm font-black text-rose-400 font-mono">
                          {opponentScore} <span className="text-[10px] text-slate-400">pts</span>
                          <span className="text-[10px] text-slate-400 ml-1.5">
                            ({opponentEliminated ? 'Out' : `Q${opponentProgress}/${questions.length}`})
                          </span>
                        </div>
                      </div>
                      <div className="w-9 h-9 rounded-full bg-rose-600 flex items-center justify-center font-bold text-white text-xs ring-2 ring-rose-400 shrink-0">
                        {opponentName.charAt(0).toUpperCase()}
                      </div>
                    </div>
                  </div>

                  {/* Tug-of-War Score Bar */}
                  <div className="h-1.5 w-full rounded-full bg-rose-500/40 overflow-hidden flex">
                    <div
                      className="h-full bg-gradient-to-r from-violet-500 to-amber-400 transition-all duration-300"
                      style={{ width: `${userScore === 0 && opponentScore === 0 ? 50 : userScoreSharePct}%` }}
                    />
                  </div>
                </div>

                {/* Question Meta & Power-ups */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-300 font-semibold">
                      Question {currentQuestionIdx + 1} of {questions.length}
                    </span>
                    {currentQuestion.topicTag && (
                      <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] text-slate-400">
                        {currentQuestion.topicTag}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={usedFiftyFifty || isAnswerSubmitted}
                      onClick={handleUseFiftyFifty}
                      title="Eliminate 2 wrong options (1 per battle)"
                      className="px-2.5 py-1 rounded-full bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-35 border border-indigo-500/30 text-indigo-300 text-[11px] font-bold flex items-center gap-1 transition-colors"
                    >
                      <Split className="w-3 h-3" />
                      50/50
                    </button>
                    <button
                      type="button"
                      disabled={usedTimeFreeze || isAnswerSubmitted}
                      onClick={handleUseTimeFreeze}
                      title="Add +5 seconds (1 per battle)"
                      className="px-2.5 py-1 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-35 border border-cyan-500/30 text-cyan-300 text-[11px] font-bold flex items-center gap-1 transition-colors"
                    >
                      <Snowflake className="w-3 h-3" />
                      +5s
                    </button>
                    <div
                      className={`flex items-center gap-1.5 px-3 py-1 rounded-full font-mono font-bold border ${
                        timeLeft <= 5
                          ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 animate-pulse'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>{timeLeft}s</span>
                    </div>
                  </div>
                </div>

                {/* Question Card */}
                <div className="p-4 bg-[#12142e] border border-violet-500/30 rounded-2xl space-y-3">
                  <h3 className="text-base font-extrabold text-white leading-relaxed">
                    {currentQuestion.question}
                  </h3>

                  <div className="space-y-2 pt-1">
                    {currentQuestion.options.map((option, idx) => {
                      const isHiddenByPowerup = hiddenOptionIndices.includes(idx);
                      if (isHiddenByPowerup) {
                        return (
                          <div
                            key={idx}
                            className="w-full p-3 rounded-xl border border-white/5 bg-white/[0.02] text-slate-600 text-xs line-through"
                          >
                            {option}
                          </div>
                        );
                      }

                      let btnStyle = 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200';
                      if (isAnswerSubmitted) {
                        if (idx === currentQuestion.correctIndex) {
                          btnStyle = 'bg-emerald-600/30 border-emerald-500 text-emerald-300 font-bold';
                        } else if (selectedOption === idx) {
                          btnStyle = 'bg-rose-600/30 border-rose-500 text-rose-300 font-bold';
                        } else {
                          btnStyle = 'bg-white/5 opacity-40 border-transparent';
                        }
                      }

                      return (
                        <button
                          key={idx}
                          onClick={() => handleOptionSubmit(idx)}
                          disabled={isAnswerSubmitted}
                          className={`w-full p-3 rounded-xl border text-left text-xs transition-all flex items-center justify-between ${btnStyle}`}
                        >
                          <span>{option}</span>
                          {isAnswerSubmitted && idx === currentQuestion.correctIndex && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          )}
                          {isAnswerSubmitted && selectedOption === idx && idx !== currentQuestion.correctIndex && (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {isAnswerSubmitted && (
                  <div className="p-3 bg-violet-950/50 border border-violet-500/40 rounded-2xl space-y-2 animate-in fade-in duration-200">
                    {isEliminated && activeConfig.battleMode === 'sudden_death' && (
                      <div className="flex items-center gap-2 text-xs font-bold text-rose-300 pb-1">
                        <ShieldAlert className="w-4 h-4" />
                        <span>Sudden Death: Incorrect answer! Your run ends here.</span>
                      </div>
                    )}
                    <p className="text-xs text-violet-200">
                      <span className="font-bold">Explanation:</span> {currentQuestion.explanation}
                    </p>

                    <button
                      onClick={handleNextQuestion}
                      className="w-full py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-extrabold rounded-xl text-xs uppercase transition-colors flex items-center justify-center gap-2"
                    >
                      <span>
                        {isEliminated && activeConfig.battleMode === 'sudden_death'
                          ? 'View Battle Results'
                          : currentQuestionIdx + 1 < questions.length
                          ? 'Next Question'
                          : 'View Results'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* STAGE 6: RESULTS & POST-MATCH REVIEW */}
            {stage === 'results' && (
              <div className="mt-5 space-y-5 text-center py-2">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-amber-500/20 border-2 border-amber-400 text-amber-400 animate-bounce">
                  <Trophy className="w-8 h-8" />
                </div>

                <div>
                  <h3 className="text-2xl font-black text-white">
                    {!opponentDone
                      ? 'Finished! Waiting for Opponent...'
                      : userScore > opponentScore
                      ? 'VICTORY! You Won the Battle!'
                      : userScore === opponentScore
                      ? 'DRAW! Deadlocked Match!'
                      : 'Great Match! Nice Effort!'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    {activeConfig.subjectName} · {activeConfig.topic} · Room{' '}
                    <span className="font-mono text-violet-400">{battleCode}</span> (Round {roundNumber})
                  </p>
                  {!opponentDone && (
                    <div className="mt-2 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>
                        {opponentName} is on Q {opponentProgress}/{questions.length} — score updates live!
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4 p-4 bg-[#11132b] border border-white/10 rounded-2xl max-w-md mx-auto">
                  <div className="p-3 bg-violet-950/40 border border-violet-500/30 rounded-xl">
                    <div className="text-xs text-slate-400 font-semibold">Your Score</div>
                    <div className="text-2xl font-black text-amber-400 font-mono mt-1">{userScore}</div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      {userAnswers.filter((a) => a.isCorrect).length}/{questions.length} correct • Best {bestStreak}x
                    </div>
                  </div>

                  <div className="p-3 bg-rose-950/40 border border-rose-500/30 rounded-xl">
                    <div className="text-xs text-slate-400 font-semibold truncate">{opponentName}</div>
                    <div className="text-2xl font-black text-rose-400 font-mono mt-1">{opponentScore}</div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      Progress {opponentProgress}/{questions.length}
                      {opponentEliminated ? ' (Eliminated)' : ''}
                    </div>
                  </div>
                </div>

                {/* Save Missed Questions to Mistake Notebook */}
                {missedCount > 0 && (
                  <div className="max-w-md mx-auto p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-3 text-left">
                    <div>
                      <div className="text-xs font-bold text-rose-300">
                        {missedCount} Missed Question{missedCount > 1 ? 's' : ''}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {savedMistakesCount !== null
                          ? `Saved ${savedMistakesCount} card(s) to your Mistake Notebook!`
                          : 'Add missed questions to Mistake Notebook flashcards.'}
                      </div>
                    </div>
                    {savedMistakesCount !== null ? (
                      <Link
                        href="/flashcards?filterDeck=deck-mistakes"
                        onClick={onClose}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0"
                      >
                        Review Deck
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSaveMistakes}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0"
                      >
                        Save Mistakes
                      </button>
                    )}
                  </div>
                )}

                {/* Toggle Question Review */}
                <div className="max-w-md mx-auto text-left">
                  <button
                    type="button"
                    onClick={() => setShowReviewList((v) => !v)}
                    className="w-full py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 flex items-center justify-between"
                  >
                    <span>Question-by-Question Review ({questions.length})</span>
                    <span>{showReviewList ? 'Hide ▲' : 'Show ▼'}</span>
                  </button>

                  {showReviewList && (
                    <div className="mt-2 space-y-2 max-h-56 overflow-y-auto pr-1">
                      {questions.map((q, idx) => {
                        const ans = userAnswers.find((a) => a.questionIndex === idx);
                        const isRight = ans?.isCorrect;
                        return (
                          <div
                            key={q.id}
                            className={`p-3 rounded-xl border text-xs space-y-1 ${
                              isRight
                                ? 'bg-emerald-500/10 border-emerald-500/30'
                                : 'bg-rose-500/10 border-rose-500/30'
                            }`}
                          >
                            <div className="font-bold text-white">
                              Q{idx + 1}. {q.question}
                            </div>
                            <div className="text-[11px] text-emerald-300">
                              Correct: {q.options[q.correctIndex]}
                            </div>
                            {!isRight && ans && (
                              <div className="text-[11px] text-rose-300">
                                Your pick:{' '}
                                {ans.selectedIndex >= 0 ? q.options[ans.selectedIndex] : 'Timed out'}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-300">{q.explanation}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    onClick={() => void handleRematch()}
                    className="px-6 py-2.5 bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Fresh Rematch (New Qs)</span>
                  </button>

                  <button
                    onClick={() => {
                      setStage('setup');
                      setRoomError(null);
                    }}
                    className="px-5 py-2.5 bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-400/30 text-indigo-200 font-semibold text-xs rounded-xl transition-colors"
                  >
                    Change Topic
                  </button>

                  <button
                    onClick={onClose}
                    className="px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white font-semibold text-xs rounded-xl transition-colors"
                  >
                    Close Arena
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
