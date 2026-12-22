// =====================================================================
// Gita Nitya — Safe LocalStorage Persistence & Progress Analytics
// =====================================================================

const GUEST_STORAGE_KEY = 'gita_nitya_state_v1';
let activeStorageKey = GUEST_STORAGE_KEY;

export function setStorageUser(userSub) {
  activeStorageKey = userSub ? `gita_nitya_user_${userSub}_v1` : GUEST_STORAGE_KEY;
}

export function getActiveStorageKey() {
  return activeStorageKey;
}

export function hasGuestProgress() {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return false;
    const p = JSON.parse(raw);
    return (
      Object.keys(p.completedVerses || {}).length > 0 ||
      (Array.isArray(p.reflections) && p.reflections.length > 0) ||
      (Array.isArray(p.bookmarks) && p.bookmarks.length > 0)
    );
  } catch {
    return false;
  }
}

export function hasUserProgress(userSub) {
  if (!userSub) return false;
  try {
    return Boolean(localStorage.getItem(`gita_nitya_user_${userSub}_v1`));
  } catch {
    return false;
  }
}

export function migrateGuestToUser(userSub) {
  if (!userSub) return;
  try {
    const guestRaw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (guestRaw && !localStorage.getItem(`gita_nitya_user_${userSub}_v1`)) {
      localStorage.setItem(`gita_nitya_user_${userSub}_v1`, guestRaw);
    }
  } catch {
    // Ignore storage errors
  }
}

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultState() {
  return {
    theme: 'light',
    activePathId: 'equanimity',
    showSanskrit: true,
    showTranslit: true,
    showGlossary: true,
    chimeEnabled: false,
    completedVerses: {},      // { verseId: isoDateString }
    activityDays: {},         // { 'YYYY-MM-DD': { lessons: number, minutes: number } }
    bookmarks: [],            // [verseId]
    reflections: [],          // [{ id, verseId, date, prompt, text }]
    quizAnswers: {},          // { verseId: selectedIndex }
    checklists: {},           // { verseId: [bool, bool, bool] }
    japaCount: 0,
    japaMantraId: 'samatvam',
    japaRounds: 0,
    totalMinutes: 0,
    reminderEnabled: false,
    reminderTime: '08:00',
    lastRemindedDate: '',
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(activeStorageKey);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return {
      ...defaultState(),
      ...parsed,
      completedVerses: parsed.completedVerses || {},
      activityDays: parsed.activityDays || {},
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
      reflections: Array.isArray(parsed.reflections) ? parsed.reflections : [],
      quizAnswers: parsed.quizAnswers || {},
      checklists: parsed.checklists || {},
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(activeStorageKey, JSON.stringify(state));
  } catch {
    // Ignore quota/privacy-mode errors gracefully
  }
}

export function recordActivity(state, { lesson = 0, minutes = 0 } = {}) {
  const key = todayKey();
  if (!state.activityDays[key]) {
    state.activityDays[key] = { lessons: 0, minutes: 0 };
  }
  state.activityDays[key].lessons += lesson;
  state.activityDays[key].minutes += minutes;
  state.totalMinutes = Math.round((state.totalMinutes + minutes) * 10) / 10;
  saveState(state);
}

export function calculateStreak(state) {
  let streak = 0;
  const cursor = new Date();
  // Check today first; if today has no activity yet, start checking from yesterday
  const hasActivity = (key) => {
    const day = state.activityDays[key];
    return Boolean(day && (day.lessons > 0 || day.minutes > 0));
  };

  if (!hasActivity(todayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  for (let i = 0; i < 365; i += 1) {
    const key = todayKey(cursor);
    if (hasActivity(key)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export function getLastNDays(n = 28) {
  const days = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(base);
    d.setDate(base.getDate() - i);
    days.push({
      key: todayKey(d),
      dayNum: d.getDate(),
      label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      isToday: i === 0,
    });
  }
  return days;
}

export function exportReflectionsMarkdown(state, getVerseById) {
  const lines = [
    '# Gita Nitya — Reflection Journal',
    '',
    `Exported on ${new Date().toLocaleDateString()}`,
    '',
  ];
  if (!state.reflections.length) {
    lines.push('_No reflections saved yet._');
    return lines.join('\n');
  }
  for (const entry of state.reflections) {
    const verse = getVerseById(entry.verseId);
    lines.push(`## Bhagavad Gita ${verse.chapter}.${verse.verse} — ${verse.title}`);
    lines.push(`**Date:** ${new Date(entry.date).toLocaleDateString()}`);
    lines.push(`**Prompt:** _${entry.prompt}_`);
    lines.push('');
    lines.push(entry.text);
    lines.push('');
    lines.push('---');
    lines.push('');
  }
  return lines.join('\n');
}
