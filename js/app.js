// =====================================================================
// Gita Nitya — Main Interactive Application
// =====================================================================

import {
  VERSES,
  THEMES,
  MOODS,
  LEARNING_PATHS,
  BREATH_PATTERNS,
  MANTRAS,
  getVerseById,
  getVerseForDate,
} from './data.js';

import {
  loadState,
  saveState,
  defaultState,
  recordActivity,
  calculateStreak,
  getLastNDays,
  exportReflectionsMarkdown,
  todayKey,
  setStorageUser,
  hasGuestProgress,
  hasUserProgress,
  migrateGuestToUser,
} from './storage.js';

import {
  playBell,
  isSpeechSupported,
  speakText,
  stopSpeaking,
} from './audio.js';

import {
  getSavedUser,
  getClientIdOverride,
  setClientIdOverride,
  getResolvedClientId,
  loadAuthConfig,
  initializeGoogleSignIn,
  signOutGoogle,
} from './auth.js';

import {
  notificationsSupported,
  getNotificationPermission,
  requestNotificationPermission,
  registerServiceWorker,
  showReminderNotification,
  scheduleDailyReminder,
  clearScheduledReminder,
  buildDailyReminderIcs,
} from './reminders.js';

// ---- Application State ----
let currentUser = getSavedUser();
setStorageUser(currentUser?.sub || null);
let state = loadState();
let deferredInstallPrompt = null;

const ui = {
  view: 'today',
  selectedVerseId: getVerseForDate().id,
  dayOffset: 0,                // relative to today when stepping prev/next
  lessonStep: 0,               // 0: Read, 1: Understand, 2: Practice
  selectedWordIdx: null,
  isSpeaking: false,

  // Silence timer in Lesson Step 3
  timerDuration: 180,
  timerRemaining: 180,
  timerRunning: false,
  timerInterval: null,

  // Breath pacer
  breathPatternId: 'sama',
  breathRunning: false,
  breathPhaseIdx: 0,
  breathPhaseSecLeft: 4,
  breathCycles: 0,
  breathElapsedSec: 0,
  breathInterval: null,

  // Explore filters
  searchQuery: '',
  selectedTheme: 'All',
  selectedChapter: 'All',
  selectedStatus: 'All',

  // Journal filter
  journalSearch: '',
};

const VALID_VIEWS = ['today', 'lessons', 'practice', 'explore', 'journal'];

// ---- Helpers ----
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatDisplayDate(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
  }, 2600);
}

let modalConfirmHandler = null;
function openModal({ title, body, confirmText = 'Confirm', onConfirm }) {
  const backdrop = document.getElementById('modal-backdrop');
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').textContent = body;
  const confirmBtn = document.getElementById('modal-confirm');
  confirmBtn.textContent = confirmText;
  modalConfirmHandler = onConfirm;
  backdrop.hidden = false;
  confirmBtn.focus();
}

function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  backdrop.hidden = true;
  modalConfirmHandler = null;
}

function downloadText(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', state.theme === 'dark' ? '#15110E' : '#FAF6EE');
  }
  const toggleBtn = document.getElementById('theme-toggle');
  if (toggleBtn) {
    toggleBtn.setAttribute(
      'aria-label',
      state.theme === 'dark' ? 'Switch to light sandstone theme' : 'Switch to evening dark theme'
    );
  }
}

function updateHeaderStats() {
  const streakEl = document.getElementById('streak-count');
  if (streakEl) {
    streakEl.textContent = String(calculateStreak(state));
  }
  updateAccountButton();
}

function updateAccountButton() {
  const btn = document.getElementById('account-btn');
  if (!btn) return;
  if (currentUser) {
    const safeName = escapeHtml(currentUser.givenName || currentUser.name || 'Account');
    const safePic = currentUser.picture ? escapeHtml(currentUser.picture) : '';
    btn.innerHTML = safePic
      ? `<img src="${safePic}" alt="" class="account-avatar" referrerpolicy="no-referrer" /><span class="account-label">${safeName}</span>`
      : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.6-4 5-6 8-6s6.4 2 8 6"/></svg><span class="account-label">${safeName}</span>`;
    btn.setAttribute('aria-label', `Signed in as ${currentUser.name || currentUser.email}`);
    btn.title = `Signed in as ${currentUser.email || currentUser.name}`;
  } else {
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c1.6-4 5-6 8-6s6.4 2 8 6"></path></svg><span class="account-label">Sign in</span>`;
    btn.setAttribute('aria-label', 'Account and Google Sign-In');
    btn.title = 'Sign in with Google';
  }
}

function formatReminderTime(hhmm = '08:00') {
  const [hStr, mStr] = String(hhmm).split(':');
  const h = Number(hStr) || 0;
  const m = String(Number(mStr) || 0).padStart(2, '0');
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${m} ${suffix}`;
}

function handleGoogleSignedIn(user) {
  const shouldOfferImport = hasGuestProgress() && !hasUserProgress(user.sub);
  if (shouldOfferImport) {
    migrateGuestToUser(user.sub);
  }
  currentUser = user;
  setStorageUser(user.sub);
  state = loadState();
  applyTheme();
  scheduleDailyReminder(state, onReminderSent);
  updateHeaderStats();
  renderCurrentView();
  showToast(
    shouldOfferImport
      ? `Welcome, ${user.givenName}! Guest progress moved to your account.`
      : `Welcome back, ${user.givenName}!`
  );
  closeAuthModal();
}

function onReminderSent(dayKey) {
  state.lastRemindedDate = dayKey;
  saveState(state);
}

async function openAuthModal() {
  const backdrop = document.getElementById('auth-modal-backdrop');
  const content = document.getElementById('auth-modal-content');
  if (!backdrop || !content) return;

  backdrop.hidden = false;

  if (currentUser) {
    content.innerHTML = `
      <div class="auth-profile">
        ${currentUser.picture ? `<img src="${escapeHtml(currentUser.picture)}" alt="" referrerpolicy="no-referrer" />` : ''}
        <div>
          <div class="auth-profile-name">${escapeHtml(currentUser.name)}</div>
          <div class="auth-profile-email">${escapeHtml(currentUser.email)}</div>
        </div>
      </div>
      <p style="font-size:0.88rem;color:var(--ink-secondary);line-height:1.6;margin-bottom:18px">
        Your reflections, streak, bookmarks, and reminder settings are saved in a dedicated space for this Google account on this device. Use <strong>Export JSON</strong> in Journal to back up or move across devices.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="auth-done-btn">Done</button>
        <button type="button" class="btn btn-ghost" id="auth-signout-btn" style="color:var(--danger)">Sign out</button>
      </div>
    `;
    document.getElementById('auth-done-btn')?.addEventListener('click', closeAuthModal);
    document.getElementById('auth-signout-btn')?.addEventListener('click', () => {
      signOutGoogle();
      currentUser = null;
      setStorageUser(null);
      state = loadState();
      applyTheme();
      scheduleDailyReminder(state, onReminderSent);
      updateHeaderStats();
      renderCurrentView();
      closeAuthModal();
      showToast('Signed out — switched to local guest profile');
    });
    return;
  }

  const clientId = getResolvedClientId();
  content.innerHTML = `
    <p style="font-size:0.9rem;color:var(--ink-secondary);line-height:1.6;margin-bottom:8px">
      Sign in with Google to keep a personal study profile for your daily Gita streak, saved verses, and reflections.
    </p>
    <div id="gsi-button-slot" class="gsi-btn-slot">
      ${clientId ? `<span style="font-size:0.84rem;color:var(--ink-muted)">Loading Google Sign-In…</span>` : ''}
    </div>
    ${!clientId ? `
      <div class="auth-config-box">
        <strong>Google OAuth Client ID needed</strong>
        <p style="margin-top:4px;line-height:1.5">
          Set <code>GOOGLE_CLIENT_ID</code> in Vercel Environment Variables, or paste your Web OAuth Client ID below for local testing:
        </p>
        <input type="text" id="auth-client-id-input" class="auth-config-input" placeholder="123456-abc.apps.googleusercontent.com" value="${escapeHtml(getClientIdOverride())}" />
        <div style="display:flex;justify-content:flex-end;margin-top:10px">
          <button type="button" class="btn btn-primary btn-sm" id="auth-save-cid-btn">Save &amp; Enable Google Sign-In</button>
        </div>
      </div>
    ` : `
      <details style="margin-top:10px;font-size:0.8rem;color:var(--ink-muted)">
        <summary style="cursor:pointer">Configure Client ID</summary>
        <div class="auth-config-box" style="margin-top:8px">
          <input type="text" id="auth-client-id-input" class="auth-config-input" value="${escapeHtml(clientId)}" />
          <div style="display:flex;justify-content:space-between;gap:8px;margin-top:10px">
            <button type="button" class="btn btn-ghost btn-sm" id="auth-clear-cid-btn">Reset</button>
            <button type="button" class="btn btn-secondary btn-sm" id="auth-save-cid-btn">Update</button>
          </div>
        </div>
      </details>
    `}
  `;

  document.getElementById('auth-save-cid-btn')?.addEventListener('click', () => {
    const val = document.getElementById('auth-client-id-input')?.value?.trim() || '';
    if (!val.includes('.apps.googleusercontent.com')) {
      showToast('Enter a valid *.apps.googleusercontent.com Client ID');
      return;
    }
    setClientIdOverride(val);
    openAuthModal();
  });

  document.getElementById('auth-clear-cid-btn')?.addEventListener('click', () => {
    setClientIdOverride('');
    loadAuthConfig().then(() => openAuthModal());
  });

  if (clientId) {
    const slot = document.getElementById('gsi-button-slot');
    try {
      await initializeGoogleSignIn({
        clientId,
        onSignIn: handleGoogleSignedIn,
        buttonContainer: slot,
      });
    } catch {
      if (slot) {
        slot.innerHTML = `<span style="font-size:0.84rem;color:var(--danger)">Could not load Google Sign-In right now. Check your internet connection or Client ID origins.</span>`;
      }
    }
  }
}

function closeAuthModal() {
  const backdrop = document.getElementById('auth-modal-backdrop');
  if (backdrop) backdrop.hidden = true;
}

function navigateTo(view, { verseId = null, step = null, updateHash = true } = {}) {
  const next = VALID_VIEWS.includes(view) ? view : 'today';

  // Stop speech when switching away from today
  if (next !== 'today' && ui.isSpeaking) {
    stopSpeaking();
    ui.isSpeaking = false;
  }

  ui.view = next;
  if (verseId) {
    ui.selectedVerseId = verseId;
    ui.selectedWordIdx = null;
    ui.lessonStep = step ?? 0;
  } else if (step !== null) {
    ui.lessonStep = step;
  }

  // Update nav tabs active state
  document.querySelectorAll('[data-view]').forEach((btn) => {
    if (btn.dataset.view === next) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  // Show/hide view sections
  VALID_VIEWS.forEach((v) => {
    const sec = document.getElementById(`view-${v}`);
    if (!sec) return;
    if (v === next) {
      sec.hidden = false;
      sec.classList.add('is-active');
    } else {
      sec.hidden = true;
      sec.classList.remove('is-active');
    }
  });

  if (updateHash && window.location.hash !== `#${next}`) {
    history.replaceState(null, '', `#${next}`);
  }

  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderCurrentView() {
  updateHeaderStats();
  switch (ui.view) {
    case 'today':
      renderTodayView();
      break;
    case 'lessons':
      renderLessonsView();
      break;
    case 'practice':
      renderPracticeView();
      break;
    case 'explore':
      renderExploreView();
      break;
    case 'journal':
      renderJournalView();
      break;
  }
}

// ---- SVG Icons ----
const ICON = {
  flame: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2c1.5 3.2 4 5.2 4.8 8.3A5.8 5.8 0 0 1 18 14a6 6 0 0 1-12 0c0-2.4 1.2-4.6 3-6.1-.1 1.6.5 2.8 1.5 3.5-.3-2.5.4-5.7 1.5-9.4z"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  bookmark: (filled) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  speaker: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  chevronLeft: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  chevronRight: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  sparkle: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>`,
  book: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
};

// =====================================================================
// VIEW 1: TODAY'S GUIDED LESSON
// =====================================================================
function renderTodayView() {
  const container = document.getElementById('view-today');
  const verse = getVerseById(ui.selectedVerseId);
  const isCompleted = Boolean(state.completedVerses[verse.id]);
  const isBookmarked = state.bookmarks.includes(verse.id);
  const streak = calculateStreak(state);
  const completedCount = Object.keys(state.completedVerses).length;
  const isCalendarToday = verse.id === getVerseForDate().id && ui.dayOffset === 0;

  const quizAnswer = state.quizAnswers[verse.id];
  const quizCorrect = quizAnswer === verse.quiz.correctIndex;
  const checks = state.checklists[verse.id] || verse.practice.steps.map(() => false);
  const latestReflection = state.reflections.find((r) => r.verseId === verse.id);

  const selectedWord =
    ui.selectedWordIdx !== null && verse.words[ui.selectedWordIdx]
      ? verse.words[ui.selectedWordIdx]
      : null;

  // Step content
  let stepHtml = '';
  if (ui.lessonStep === 0) {
    stepHtml = `
      <div class="verse-stage">
        ${state.showSanskrit ? `<p class="verse-sanskrit" lang="sa">${escapeHtml(verse.sanskrit)}</p>` : ''}
        ${state.showTranslit ? `<p class="verse-translit">${escapeHtml(verse.transliteration)}</p>` : ''}
        <div class="ornament" aria-hidden="true">${ICON.sparkle}</div>
        <blockquote class="verse-translation" style="margin-inline:auto">“${escapeHtml(verse.translation)}”</blockquote>

        <div class="script-toggles" role="group" aria-label="Verse display options">
          <button class="btn btn-ghost btn-sm ${state.showSanskrit ? 'is-active' : ''}" data-toggle="showSanskrit" aria-pressed="${state.showSanskrit}">
            Devanagari
          </button>
          <button class="btn btn-ghost btn-sm ${state.showTranslit ? 'is-active' : ''}" data-toggle="showTranslit" aria-pressed="${state.showTranslit}">
            Transliteration
          </button>
          <button class="btn btn-ghost btn-sm ${state.showGlossary ? 'is-active' : ''}" data-toggle="showGlossary" aria-pressed="${state.showGlossary}">
            Word Meanings
          </button>
        </div>
      </div>

      ${state.showGlossary ? `
        <div class="glossary-panel">
          <p class="glossary-heading">Key Sanskrit Terms — click a term to focus</p>
          <div class="glossary-grid">
            ${verse.words.map((w, idx) => `
              <button type="button" class="word-chip ${ui.selectedWordIdx === idx ? 'is-open' : ''}" data-word-idx="${idx}">
                <div class="word-sa">${escapeHtml(w.term)}</div>
                <div class="word-meaning-inline">${escapeHtml(w.meaning)}</div>
              </button>
            `).join('')}
          </div>
          ${selectedWord ? `
            <div class="word-detail-banner" role="status">
              <strong>${escapeHtml(selectedWord.term)}</strong> — ${escapeHtml(selectedWord.meaning)}
            </div>
          ` : ''}
        </div>
      ` : ''}
    `;
  } else if (ui.lessonStep === 1) {
    stepHtml = `
      <div class="commentary-grid">
        <div class="chapter-context">
          ${ICON.book}
          <span>Chapter ${verse.chapter} &middot; ${escapeHtml(verse.chapterName)}</span>
        </div>

        <article class="insight-block">
          <p class="eyebrow">Living Commentary</p>
          <h3>${escapeHtml(verse.title)}</h3>
          <p>${escapeHtml(verse.commentary)}</p>
        </article>

        <div class="quiz-card">
          <p class="eyebrow">Quick Understanding Check</p>
          <h3 class="quiz-question">${escapeHtml(verse.quiz.question)}</h3>
          <div class="quiz-options" role="group" aria-label="Answer options">
            ${verse.quiz.options.map((opt, idx) => {
              const chosen = quizAnswer === idx;
              const cls = chosen
                ? idx === verse.quiz.correctIndex
                  ? 'is-correct'
                  : 'is-incorrect'
                : '';
              return `
                <button type="button" class="quiz-option ${cls}" data-quiz-idx="${idx}" aria-pressed="${chosen}">
                  <span class="quiz-letter">${String.fromCharCode(65 + idx)}</span>
                  <span>${escapeHtml(opt)}</span>
                </button>
              `;
            }).join('')}
          </div>
          ${quizAnswer !== undefined ? `
            <div class="quiz-feedback ${quizCorrect ? '' : 'try-again'}" role="status">
              <strong>${quizCorrect ? 'Clear insight!' : 'Revisit the verse and try another option:'}</strong>
              ${quizCorrect ? ` ${escapeHtml(verse.quiz.explanation)}` : ' Look gently at what Krishna emphasizes most in the translation.'}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  } else {
    stepHtml = `
      <div class="practice-card">
        <p class="eyebrow">Daily Practice Exercise</p>
        <h3>${escapeHtml(verse.practice.title)}</h3>
        <p>${escapeHtml(verse.practice.summary)}</p>
        <div class="practice-checklist">
          ${verse.practice.steps.map((s, idx) => `
            <label class="check-item ${checks[idx] ? 'is-checked' : ''}">
              <input type="checkbox" data-check-idx="${idx}" ${checks[idx] ? 'checked' : ''} />
              <span>${escapeHtml(s)}</span>
            </label>
          `).join('')}
        </div>
      </div>

      <div class="mini-timer" aria-label="Contemplation timer">
        <div class="timer-display" id="lesson-timer-display">${formatClock(ui.timerRemaining)}</div>
        <div class="timer-meta">
          <div class="timer-title">Quiet Contemplation Timer</div>
          <div class="timer-sub">Sit with this verse before stepping back into the day.</div>
        </div>
        <div class="timer-controls">
          <button type="button" class="btn btn-ghost btn-sm ${ui.timerDuration === 60 ? 'is-active' : ''}" data-timer-set="60">1m</button>
          <button type="button" class="btn btn-ghost btn-sm ${ui.timerDuration === 180 ? 'is-active' : ''}" data-timer-set="180">3m</button>
          <button type="button" class="btn btn-ghost btn-sm ${ui.timerDuration === 300 ? 'is-active' : ''}" data-timer-set="300">5m</button>
          <button type="button" class="btn btn-secondary btn-sm" id="lesson-timer-toggle">
            ${ui.timerRunning ? 'Pause' : 'Start'}
          </button>
        </div>
      </div>

      <form class="journal-prompt-box" id="reflection-form">
        <label for="reflection-input">${escapeHtml(verse.reflectionPrompt)}</label>
        <textarea
          id="reflection-input"
          class="journal-textarea"
          placeholder="Write a few honest lines for yourself (saved privately in this browser)..."
        >${escapeHtml(latestReflection ? latestReflection.text : '')}</textarea>
        <div class="journal-footer">
          <span>${latestReflection ? `Last saved ${new Date(latestReflection.date).toLocaleDateString()}` : 'Not saved yet'}</span>
          <button type="submit" class="btn btn-secondary btn-sm">Save Reflection</button>
        </div>
      </form>
    `;
  }

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <p class="eyebrow">${escapeHtml(formatDisplayDate(ui.dayOffset))}</p>
        <h1 class="page-title">${isCalendarToday ? 'Today’s Knowledge &amp; Practice' : escapeHtml(verse.title)}</h1>
        <p class="page-subtitle">Read slowly, reflect honestly, and carry one steady verse into your ordinary day.</p>
      </div>
    </div>

    <div class="stats-strip" aria-label="Your practice summary">
      <div class="stat-tile">
        <div class="stat-icon">${ICON.flame}</div>
        <div>
          <div class="stat-value">${streak}</div>
          <div class="stat-label">${streak === 1 ? 'Day streak' : 'Day streak'}</div>
        </div>
      </div>
      <div class="stat-tile">
        <div class="stat-icon sage">${ICON.check}</div>
        <div>
          <div class="stat-value">${completedCount}<span style="font-size:0.95rem;color:var(--ink-muted);font-weight:500"> / ${VERSES.length}</span></div>
          <div class="stat-label">Verses practiced</div>
        </div>
      </div>
      <div class="stat-tile">
        <div class="stat-icon gold">${ICON.clock}</div>
        <div>
          <div class="stat-value">${Math.round(state.totalMinutes)}</div>
          <div class="stat-label">Minutes practiced</div>
        </div>
      </div>
    </div>

    <div class="today-toolbar">
      <div class="date-label-group">
        ${isCalendarToday ? `<span class="badge badge-gold">Daily Selection</span>` : `<button class="btn btn-ghost btn-sm" id="jump-today-btn">Back to Today</button>`}
        <span class="badge badge-accent">${escapeHtml(verse.theme)}</span>
        <span class="badge">${verse.readMinutes} min study</span>
        ${isCompleted ? `<span class="badge badge-sage">${ICON.check} Completed</span>` : ''}
        <button type="button" class="reminder-pill ${state.reminderEnabled && getNotificationPermission() === 'granted' ? 'is-on' : ''}" id="today-reminder-btn" title="Configure daily practice reminder">
          ${ICON.bell} ${state.reminderEnabled && getNotificationPermission() === 'granted' ? formatReminderTime(state.reminderTime) : 'Daily reminder'}
        </button>
      </div>
      <div class="day-nav-controls" role="group" aria-label="Switch verse">
        <button class="icon-btn" id="prev-verse-btn" title="Previous verse (k)" aria-label="Previous verse">${ICON.chevronLeft}</button>
        <button class="icon-btn" id="next-verse-btn" title="Next verse (j)" aria-label="Next verse">${ICON.chevronRight}</button>
      </div>
    </div>

    <article class="lesson-card" aria-labelledby="active-verse-title">
      <div class="lesson-header">
        <div class="verse-meta">
          <span class="verse-ref">Bhagavad Gita ${verse.chapter}.${verse.verse}</span>
          <span class="verse-meta-dot" aria-hidden="true">&bull;</span>
          <h2 id="active-verse-title" style="font-size:1.28rem">${escapeHtml(verse.title)}</h2>
        </div>
        <div class="lesson-actions">
          ${isSpeechSupported() ? `
            <button class="icon-btn ${ui.isSpeaking ? 'is-active' : ''}" id="speak-verse-btn" title="Listen to English verse reading" aria-label="${ui.isSpeaking ? 'Stop reading' : 'Listen to verse'}">
              ${ICON.speaker}
            </button>
          ` : ''}
          <button class="icon-btn" id="copy-verse-btn" title="Copy verse quote" aria-label="Copy verse quote">
            ${ICON.copy}
          </button>
          <button class="icon-btn" id="bookmark-verse-btn" title="${isBookmarked ? 'Remove bookmark' : 'Save bookmark'}" aria-label="${isBookmarked ? 'Remove bookmark' : 'Bookmark verse'}" aria-pressed="${isBookmarked}" style="${isBookmarked ? 'color:var(--accent);border-color:var(--accent)' : ''}">
            ${ICON.bookmark(isBookmarked)}
          </button>
        </div>
      </div>

      <div class="step-tabs" role="tablist" aria-label="Lesson steps">
        <button class="step-tab" role="tab" aria-selected="${ui.lessonStep === 0}" data-step="0">
          <span class="step-num">1</span>
          <span>Read</span>
        </button>
        <button class="step-tab ${quizCorrect ? 'is-done' : ''}" role="tab" aria-selected="${ui.lessonStep === 1}" data-step="1">
          <span class="step-num">${quizCorrect ? '✓' : '2'}</span>
          <span>Understand</span>
        </button>
        <button class="step-tab ${isCompleted ? 'is-done' : ''}" role="tab" aria-selected="${ui.lessonStep === 2}" data-step="2">
          <span class="step-num">${isCompleted ? '✓' : '3'}</span>
          <span>Practice</span>
        </button>
      </div>

      <div class="lesson-body" role="tabpanel">
        ${stepHtml}

        ${isCompleted ? `
          <div class="complete-banner">
            <span>${ICON.check} Lesson completed on ${new Date(state.completedVerses[verse.id]).toLocaleDateString()}. May this clarity stay with you.</span>
            <button type="button" class="btn btn-ghost btn-sm" id="next-lesson-after-done">Explore Next Verse →</button>
          </div>
        ` : ''}

        <div class="lesson-footer-nav">
          ${ui.lessonStep > 0
            ? `<button type="button" class="btn btn-secondary" data-step-go="${ui.lessonStep - 1}">← Previous Step</button>`
            : `<button type="button" class="btn btn-ghost btn-sm" id="open-breath-shortcut">Pair with Breath Practice →</button>`
          }
          ${ui.lessonStep < 2
            ? `<button type="button" class="btn btn-primary" data-step-go="${ui.lessonStep + 1}">Continue to ${ui.lessonStep === 0 ? 'Understand' : 'Practice'} →</button>`
            : `<button type="button" class="btn ${isCompleted ? 'btn-sage' : 'btn-primary'}" id="complete-lesson-btn">
                 ${ICON.check} ${isCompleted ? 'Practiced Again (+1)' : 'Mark Today’s Practice Complete'}
               </button>`
          }
        </div>
      </div>
    </article>

    <section class="mood-strip" aria-label="Verse for this moment">
      <h3>Seeking guidance for this moment?</h3>
      <p>Choose what feels closest right now and jump straight to a fitting verse.</p>
      <div class="mood-chips">
        ${MOODS.map((m) => `
          <button type="button" class="mood-chip ${ui.selectedVerseId === m.verseId ? 'is-active' : ''}" data-mood-verse="${m.verseId}">
            ${escapeHtml(m.label)}
          </button>
        `).join('')}
      </div>
    </section>
  `;

  bindTodayEvents(verse);
}

function bindTodayEvents(verse) {
  const container = document.getElementById('view-today');

  container.querySelectorAll('[data-step], [data-step-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextStep = Number(btn.dataset.step ?? btn.dataset.stepGo);
      ui.lessonStep = nextStep;
      renderTodayView();
    });
  });

  container.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.toggle;
      state[key] = !state[key];
      saveState(state);
      renderTodayView();
    });
  });

  container.querySelectorAll('[data-word-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.wordIdx);
      ui.selectedWordIdx = ui.selectedWordIdx === idx ? null : idx;
      renderTodayView();
    });
  });

  container.querySelectorAll('[data-quiz-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.quizIdx);
      state.quizAnswers[verse.id] = idx;
      saveState(state);
      renderTodayView();
    });
  });

  container.querySelectorAll('[data-check-idx]').forEach((input) => {
    input.addEventListener('change', () => {
      const idx = Number(input.dataset.checkIdx);
      if (!state.checklists[verse.id]) {
        state.checklists[verse.id] = verse.practice.steps.map(() => false);
      }
      state.checklists[verse.id][idx] = input.checked;
      saveState(state);
      input.closest('.check-item')?.classList.toggle('is-checked', input.checked);
    });
  });

  container.querySelectorAll('[data-mood-verse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.selectedVerseId = btn.dataset.moodVerse;
      ui.selectedWordIdx = null;
      ui.lessonStep = 0;
      renderTodayView();
      document.querySelector('.lesson-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  const prevBtn = document.getElementById('prev-verse-btn');
  const nextBtn = document.getElementById('next-verse-btn');
  prevBtn?.addEventListener('click', () => stepSelectedVerse(-1));
  nextBtn?.addEventListener('click', () => stepSelectedVerse(1));

  document.getElementById('jump-today-btn')?.addEventListener('click', () => {
    ui.dayOffset = 0;
    ui.selectedVerseId = getVerseForDate().id;
    ui.lessonStep = 0;
    ui.selectedWordIdx = null;
    renderTodayView();
  });

  document.getElementById('bookmark-verse-btn')?.addEventListener('click', () => {
    const idx = state.bookmarks.indexOf(verse.id);
    if (idx === -1) {
      state.bookmarks.push(verse.id);
      showToast(`Saved Gita ${verse.chapter}.${verse.verse} to bookmarks`);
    } else {
      state.bookmarks.splice(idx, 1);
      showToast(`Removed bookmark for Gita ${verse.chapter}.${verse.verse}`);
    }
    saveState(state);
    renderTodayView();
  });

  document.getElementById('copy-verse-btn')?.addEventListener('click', async () => {
    const text = `“${verse.translation}”\n— Bhagavad Gita ${verse.chapter}.${verse.verse}\n\n${verse.transliteration}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Verse copied to clipboard');
    } catch {
      showToast('Copy unavailable in this browser');
    }
  });

  document.getElementById('speak-verse-btn')?.addEventListener('click', () => {
    if (ui.isSpeaking) {
      stopSpeaking();
      ui.isSpeaking = false;
      renderTodayView();
    } else {
      ui.isSpeaking = true;
      renderTodayView();
      const readText = `Bhagavad Gita, chapter ${verse.chapter}, verse ${verse.verse}. ${verse.title}. ${verse.translation}`;
      speakText(readText, {
        onEnd: () => {
          ui.isSpeaking = false;
          if (ui.view === 'today') renderTodayView();
        },
      });
    }
  });

  document.getElementById('open-breath-shortcut')?.addEventListener('click', () => {
    navigateTo('practice');
  });

  document.getElementById('today-reminder-btn')?.addEventListener('click', () => {
    navigateTo('journal');
    setTimeout(() => {
      document.getElementById('reminder-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
  });

  document.getElementById('next-lesson-after-done')?.addEventListener('click', () => {
    stepSelectedVerse(1);
    ui.lessonStep = 0;
    renderTodayView();
  });

  document.getElementById('complete-lesson-btn')?.addEventListener('click', () => {
    const already = Boolean(state.completedVerses[verse.id]);
    state.completedVerses[verse.id] = new Date().toISOString();
    recordActivity(state, { lesson: 1, minutes: verse.readMinutes });
    if (state.chimeEnabled) playBell(320, 2.2, 0.08);
    updateHeaderStats();
    showToast(already ? 'Practice logged again — well done' : `Gita ${verse.chapter}.${verse.verse} marked complete!`);
    renderTodayView();
  });

  // Reflection save
  document.getElementById('reflection-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const textarea = document.getElementById('reflection-input');
    const text = (textarea?.value || '').trim();
    if (!text) {
      showToast('Write a line or two before saving');
      textarea?.focus();
      return;
    }
    const existing = state.reflections.find((r) => r.verseId === verse.id);
    if (existing) {
      existing.text = text;
      existing.date = new Date().toISOString();
    } else {
      state.reflections.unshift({
        id: `ref-${Date.now()}`,
        verseId: verse.id,
        date: new Date().toISOString(),
        prompt: verse.reflectionPrompt,
        text,
      });
    }
    saveState(state);
    showToast('Reflection saved privately in your journal');
    renderTodayView();
  });

  // Lesson silence timer
  container.querySelectorAll('[data-timer-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopLessonTimer();
      ui.timerDuration = Number(btn.dataset.timerSet);
      ui.timerRemaining = ui.timerDuration;
      renderTodayView();
    });
  });

  document.getElementById('lesson-timer-toggle')?.addEventListener('click', () => {
    if (ui.timerRunning) {
      stopLessonTimer();
      renderTodayView();
    } else {
      startLessonTimer();
      renderTodayView();
    }
  });
}

function stepSelectedVerse(delta) {
  const idx = VERSES.findIndex((v) => v.id === ui.selectedVerseId);
  const nextIdx = (idx + delta + VERSES.length) % VERSES.length;
  ui.selectedVerseId = VERSES[nextIdx].id;
  ui.dayOffset += delta;
  ui.selectedWordIdx = null;
  renderTodayView();
}

function startLessonTimer() {
  if (ui.timerRemaining <= 0) ui.timerRemaining = ui.timerDuration;
  ui.timerRunning = true;
  clearInterval(ui.timerInterval);
  ui.timerInterval = setInterval(() => {
    ui.timerRemaining -= 1;
    const disp = document.getElementById('lesson-timer-display');
    if (disp) disp.textContent = formatClock(ui.timerRemaining);
    if (ui.timerRemaining <= 0) {
      stopLessonTimer();
      const mins = Math.max(1, Math.round(ui.timerDuration / 60));
      recordActivity(state, { minutes: mins });
      updateHeaderStats();
      playBell(288, 2.8, 0.09);
      showToast(`Contemplation complete (+${mins} min logged)`);
      if (ui.view === 'today') renderTodayView();
    }
  }, 1000);
}

function stopLessonTimer() {
  ui.timerRunning = false;
  clearInterval(ui.timerInterval);
  ui.timerInterval = null;
}

// =====================================================================
// VIEW 2: STRUCTURED 7-DAY LEARNING PATHS
// =====================================================================
function renderLessonsView() {
  const container = document.getElementById('view-lessons');
  const circ = 2 * Math.PI * 28;

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <p class="eyebrow">Guided Curricula</p>
        <h1 class="page-title">Seven-Day Practice Paths</h1>
        <p class="page-subtitle">Follow a curated sequence of verses designed to build steadiness, focus, and compassionate wisdom one day at a time.</p>
      </div>
    </div>

    <div class="paths-grid">
      ${LEARNING_PATHS.map((path) => {
        const doneCount = path.verseIds.filter((id) => state.completedVerses[id]).length;
        const pct = Math.round((doneCount / path.verseIds.length) * 100);
        const offset = circ - (pct / 100) * circ;
        const isActive = state.activePathId === path.id;
        const nextVerseId = path.verseIds.find((id) => !state.completedVerses[id]) || path.verseIds[0];

        return `
          <article class="path-card ${isActive ? 'is-active-path' : ''}">
            <div class="path-top">
              <div class="path-title-group">
                <div class="path-sanskrit" lang="sa">${escapeHtml(path.sanskrit)} &middot; ${escapeHtml(path.subtitle)}</div>
                <h2 class="path-title">${escapeHtml(path.title)}</h2>
                <p class="path-desc">${escapeHtml(path.description)}</p>
              </div>
              <div class="progress-ring-wrap" aria-label="${pct}% complete">
                <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
                  <circle cx="34" cy="34" r="28" fill="none" stroke="var(--surface-muted)" stroke-width="5"/>
                  <circle cx="34" cy="34" r="28" fill="none" stroke="${pct === 100 ? 'var(--sage)' : 'var(--accent)'}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"/>
                </svg>
                <span class="progress-ring-text">${doneCount}/${path.verseIds.length}</span>
              </div>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px">
              <button type="button" class="btn btn-primary btn-sm" data-start-path="${path.id}" data-next-verse="${nextVerseId}">
                ${doneCount === 0 ? 'Begin Path' : doneCount === path.verseIds.length ? 'Revisit Path' : 'Continue Next Lesson →'}
              </button>
              ${isActive ? `<span class="badge badge-gold">Active Path</span>` : ''}
            </div>

            <div class="path-days-grid">
              ${path.verseIds.map((vid, idx) => {
                const v = getVerseById(vid);
                const done = Boolean(state.completedVerses[vid]);
                return `
                  <button type="button" class="path-day-card ${done ? 'is-complete' : ''}" data-open-verse="${vid}">
                    <span class="path-day-meta">
                      <span>${idx === path.verseIds.length - 1 ? `Day ${idx + 1} · Capstone` : `Day ${idx + 1}`}</span>
                      <span>${done ? '✓ Done' : `Ch ${v.chapter}.${v.verse}`}</span>
                    </span>
                    <span class="path-day-title">${escapeHtml(v.title)}</span>
                    <span class="path-day-ref">${escapeHtml(v.practice.title)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('[data-start-path]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePathId = btn.dataset.startPath;
      saveState(state);
      navigateTo('today', { verseId: btn.dataset.nextVerse, step: 0 });
    });
  });

  container.querySelectorAll('[data-open-verse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('today', { verseId: btn.dataset.openVerse, step: 0 });
    });
  });
}

// =====================================================================
// VIEW 3: BREATH & MANTRA PRACTICE
// =====================================================================
function getActiveBreathPattern() {
  return BREATH_PATTERNS.find((p) => p.id === ui.breathPatternId) || BREATH_PATTERNS[0];
}

function renderPracticeView() {
  const container = document.getElementById('view-practice');
  const pattern = getActiveBreathPattern();
  const phase = pattern.phases[ui.breathPhaseIdx % pattern.phases.length];
  const mantra = MANTRAS.find((m) => m.id === state.japaMantraId) || MANTRAS[0];
  const japaCirc = 2 * Math.PI * 72;
  const japaOffset = japaCirc - ((state.japaCount % 108) / 108) * japaCirc;

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <p class="eyebrow">Sadhana Studio</p>
        <h1 class="page-title">Breath &amp; Mantra Practice</h1>
        <p class="page-subtitle">Steady the breath to calm the wandering mind (Gita 6.26). Minutes practiced here count toward your daily streak.</p>
      </div>
    </div>

    <div class="practice-grid">
      <section class="breath-card" aria-label="Guided breathing pacer">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px">
          <h2 style="font-size:1.45rem">Pranayama Pacer</h2>
          <button type="button" class="btn btn-ghost btn-sm ${state.chimeEnabled ? 'is-active' : ''}" id="toggle-chime-btn" aria-pressed="${state.chimeEnabled}">
            ${ICON.bell} ${state.chimeEnabled ? 'Chime On' : 'Chime Off'}
          </button>
        </div>

        <div class="cadence-pills" role="group" aria-label="Breathing cadence">
          ${BREATH_PATTERNS.map((p) => `
            <button type="button" class="btn btn-sm ${ui.breathPatternId === p.id ? 'btn-primary' : 'btn-secondary'}" data-pattern="${p.id}">
              ${escapeHtml(p.name)} <span style="opacity:0.8">(${escapeHtml(p.subtitle.split(' ')[1])})</span>
            </button>
          `).join('')}
        </div>

        <div class="breath-stage">
          <div class="breath-mandala-wrap">
            <div class="breath-halo ${ui.breathRunning ? phase.cls : ''}" id="breath-halo"></div>
            <div class="breath-circle ${ui.breathRunning ? phase.cls : ''}" id="breath-circle" style="transition-duration:${phase.seconds}s">
              <span class="breath-phase-label" id="breath-label">${ui.breathRunning ? phase.label : 'Ready'}</span>
              <span class="breath-phase-count" id="breath-count">${ui.breathRunning ? ui.breathPhaseSecLeft : escapeHtml(pattern.subtitle)}</span>
            </div>
          </div>

          <div class="breath-controls">
            <button type="button" class="btn btn-primary btn-lg" id="breath-toggle-btn">
              ${ui.breathRunning ? 'Pause Session' : 'Begin Breathing'}
            </button>
            <button type="button" class="btn btn-secondary" id="breath-reset-btn">Reset</button>
          </div>
          <p class="breath-meta" id="breath-meta">
            Cycles completed: <strong>${ui.breathCycles}</strong> &middot; Session time: <strong>${formatClock(ui.breathElapsedSec)}</strong>
          </p>
        </div>
      </section>

      <section class="japa-card" aria-label="108-bead mantra counter">
        <h2 style="font-size:1.45rem">Mantra Japa Counter</h2>
        <p style="font-size:0.85rem;color:var(--ink-muted);margin-top:4px">Tap the circle or press <kbd style="padding:1px 6px;border:1px solid var(--border-strong);border-radius:4px">Space</kbd> to count softly.</p>

        <select class="japa-mantra-select" id="japa-select" aria-label="Select mantra">
          ${MANTRAS.map((m) => `
            <option value="${m.id}" ${m.id === state.japaMantraId ? 'selected' : ''}>${escapeHtml(m.title)}</option>
          `).join('')}
        </select>

        <div class="japa-mantra-display">
          <div class="japa-sa" lang="sa">${escapeHtml(mantra.sanskrit)}</div>
          <div class="japa-meaning">${escapeHtml(mantra.meaning)}</div>
        </div>

        <button type="button" class="japa-ring-btn" id="japa-tap-btn" aria-label="Count one mantra repetition (${state.japaCount} of 108)">
          <svg viewBox="0 0 158 158" width="158" height="158" aria-hidden="true">
            <circle cx="79" cy="79" r="72" fill="none" stroke="var(--border)" stroke-width="5"/>
            <circle cx="79" cy="79" r="72" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${japaCirc}" stroke-dashoffset="${japaOffset}"/>
          </svg>
          <div style="text-align:center;position:relative;z-index:2">
            <div class="japa-count-big">${state.japaCount}</div>
            <div class="japa-count-sub">of 108 beads</div>
          </div>
        </button>

        <div style="display:flex;align-items:center;justify-content:space-between;font-size:0.84rem;color:var(--ink-muted);margin-top:6px">
          <span>Completed malas: <strong>${state.japaRounds}</strong></span>
          <button type="button" class="btn btn-ghost btn-sm" id="japa-reset-btn">Reset Count</button>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-pattern]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopBreathing();
      ui.breathPatternId = btn.dataset.pattern;
      ui.breathPhaseIdx = 0;
      ui.breathPhaseSecLeft = getActiveBreathPattern().phases[0].seconds;
      renderPracticeView();
    });
  });

  document.getElementById('toggle-chime-btn')?.addEventListener('click', () => {
    state.chimeEnabled = !state.chimeEnabled;
    saveState(state);
    if (state.chimeEnabled) playBell(288, 1.4, 0.07);
    renderPracticeView();
  });

  document.getElementById('breath-toggle-btn')?.addEventListener('click', () => {
    if (ui.breathRunning) {
      stopBreathing(true);
    } else {
      startBreathing();
    }
    renderPracticeView();
  });

  document.getElementById('breath-reset-btn')?.addEventListener('click', () => {
    stopBreathing(true);
    ui.breathCycles = 0;
    ui.breathElapsedSec = 0;
    ui.breathPhaseIdx = 0;
    ui.breathPhaseSecLeft = getActiveBreathPattern().phases[0].seconds;
    renderPracticeView();
  });

  document.getElementById('japa-select')?.addEventListener('change', (e) => {
    state.japaMantraId = e.target.value;
    saveState(state);
    renderPracticeView();
  });

  document.getElementById('japa-tap-btn')?.addEventListener('click', incrementJapa);
  document.getElementById('japa-reset-btn')?.addEventListener('click', () => {
    state.japaCount = 0;
    saveState(state);
    renderPracticeView();
  });
}

function incrementJapa() {
  state.japaCount += 1;
  if (state.japaCount >= 108) {
    state.japaCount = 0;
    state.japaRounds += 1;
    recordActivity(state, { minutes: 5 });
    playBell(320, 2.8, 0.09);
    showToast(`Full mala (108) complete! Rounds: ${state.japaRounds}`);
    updateHeaderStats();
  } else if (state.chimeEnabled && state.japaCount % 27 === 0) {
    playBell(288, 1.0, 0.04);
  }
  saveState(state);
  if (ui.view === 'practice') renderPracticeView();
}

function updateBreathDom() {
  const pattern = getActiveBreathPattern();
  const phase = pattern.phases[ui.breathPhaseIdx % pattern.phases.length];
  const circle = document.getElementById('breath-circle');
  const halo = document.getElementById('breath-halo');
  const label = document.getElementById('breath-label');
  const count = document.getElementById('breath-count');
  const meta = document.getElementById('breath-meta');
  if (circle) {
    circle.className = `breath-circle ${phase.cls}`;
    circle.style.transitionDuration = `${phase.seconds}s`;
  }
  if (halo) {
    halo.className = `breath-halo ${phase.cls}`;
    halo.style.transitionDuration = `${phase.seconds}s`;
  }
  if (label) label.textContent = phase.label;
  if (count) count.textContent = String(ui.breathPhaseSecLeft);
  if (meta) {
    meta.innerHTML = `Cycles completed: <strong>${ui.breathCycles}</strong> &middot; Session time: <strong>${formatClock(ui.breathElapsedSec)}</strong>`;
  }
}

function startBreathing() {
  const pattern = getActiveBreathPattern();
  ui.breathRunning = true;
  if (ui.breathPhaseSecLeft <= 0) {
    ui.breathPhaseIdx = 0;
    ui.breathPhaseSecLeft = pattern.phases[0].seconds;
  }
  if (state.chimeEnabled) playBell(264, 1.5, 0.06);

  clearInterval(ui.breathInterval);
  ui.breathInterval = setInterval(() => {
    ui.breathElapsedSec += 1;
    ui.breathPhaseSecLeft -= 1;

    if (ui.breathPhaseSecLeft <= 0) {
      ui.breathPhaseIdx += 1;
      if (ui.breathPhaseIdx >= pattern.phases.length) {
        ui.breathPhaseIdx = 0;
        ui.breathCycles += 1;
      }
      const nextPhase = pattern.phases[ui.breathPhaseIdx];
      ui.breathPhaseSecLeft = nextPhase.seconds;
      if (state.chimeEnabled) {
        playBell(nextPhase.label === 'Inhale' ? 320 : 256, 1.2, 0.045);
      }
    }

    if (ui.view === 'practice') {
      updateBreathDom();
    }
  }, 1000);
}

function stopBreathing(logMinutes = false) {
  if (logMinutes && ui.breathElapsedSec >= 30) {
    const mins = Math.round((ui.breathElapsedSec / 60) * 10) / 10;
    recordActivity(state, { minutes: mins });
    updateHeaderStats();
    showToast(`Logged ${mins} min of breathing practice`);
  }
  ui.breathRunning = false;
  clearInterval(ui.breathInterval);
  ui.breathInterval = null;
}

// =====================================================================
// VIEW 4: EXPLORE VERSES
// =====================================================================
function renderExploreView() {
  const container = document.getElementById('view-explore');
  const chapters = [...new Set(VERSES.map((v) => v.chapter))].sort((a, b) => a - b);

  const q = ui.searchQuery.trim().toLowerCase();
  const filtered = VERSES.filter((v) => {
    if (ui.selectedTheme !== 'All' && v.theme !== ui.selectedTheme) return false;
    if (ui.selectedChapter !== 'All' && v.chapter !== Number(ui.selectedChapter)) return false;
    if (ui.selectedStatus === 'Completed' && !state.completedVerses[v.id]) return false;
    if (ui.selectedStatus === 'Saved' && !state.bookmarks.includes(v.id)) return false;
    if (q) {
      const hay = `${v.chapter}.${v.verse} ${v.title} ${v.translation} ${v.transliteration} ${v.theme} ${v.commentary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <p class="eyebrow">Curated Library</p>
        <h1 class="page-title">Explore Bhagavad Gita Verses</h1>
        <p class="page-subtitle">Search ${VERSES.length} foundational shlokas by chapter, theme, keyword, or practice status.</p>
      </div>
    </div>

    <div class="explore-controls">
      <div class="search-row">
        <div class="search-input-wrap">
          <svg class="search-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
          <input type="search" id="explore-search" class="search-input" placeholder="Search verses, words, or topics (press /)" value="${escapeHtml(ui.searchQuery)}" aria-label="Search verses" />
        </div>
        <select id="explore-chapter" class="filter-select" aria-label="Filter by chapter">
          <option value="All">All Chapters</option>
          ${chapters.map((c) => `<option value="${c}" ${ui.selectedChapter === String(c) ? 'selected' : ''}>Chapter ${c}</option>`).join('')}
        </select>
        <select id="explore-status" class="filter-select" aria-label="Filter by status">
          <option value="All" ${ui.selectedStatus === 'All' ? 'selected' : ''}>All Status</option>
          <option value="Completed" ${ui.selectedStatus === 'Completed' ? 'selected' : ''}>Completed</option>
          <option value="Saved" ${ui.selectedStatus === 'Saved' ? 'selected' : ''}>Bookmarked</option>
        </select>
      </div>

      <div class="theme-chips" role="group" aria-label="Filter by theme">
        <button type="button" class="mood-chip ${ui.selectedTheme === 'All' ? 'is-active' : ''}" data-theme-chip="All">All Themes</button>
        ${THEMES.map((t) => `
          <button type="button" class="mood-chip ${ui.selectedTheme === t ? 'is-active' : ''}" data-theme-chip="${escapeHtml(t)}">${escapeHtml(t)}</button>
        `).join('')}
      </div>
    </div>

    ${filtered.length ? `
      <div class="verses-grid">
        ${filtered.map((v) => {
          const done = Boolean(state.completedVerses[v.id]);
          const saved = state.bookmarks.includes(v.id);
          return `
            <button type="button" class="verse-tile" data-open-verse="${v.id}">
              <div class="verse-tile-top">
                <span class="verse-ref">Gita ${v.chapter}.${v.verse}</span>
                <span class="badge ${done ? 'badge-sage' : ''}">${done ? '✓ Done' : escapeHtml(v.theme)}</span>
              </div>
              <div class="verse-tile-title">${escapeHtml(v.title)}</div>
              <div class="verse-tile-quote">“${escapeHtml(v.translation)}”</div>
              <div class="verse-tile-foot">
                <span>${escapeHtml(v.practice.title)}</span>
                <span>${saved ? '★ Saved' : `${v.readMinutes} min →`}</span>
              </div>
            </button>
          `;
        }).join('')}
      </div>
    ` : `
      <div class="empty-state">
        <h3>No matching verses found</h3>
        <p>Try clearing your search term or selecting “All Themes”.</p>
        <button type="button" class="btn btn-secondary btn-sm" id="clear-filters-btn" style="margin-top:12px">Reset Filters</button>
      </div>
    `}
  `;

  const searchEl = document.getElementById('explore-search');
  searchEl?.addEventListener('input', (e) => {
    ui.searchQuery = e.target.value;
    const caret = e.target.selectionStart;
    renderExploreView();
    const fresh = document.getElementById('explore-search');
    if (fresh) {
      fresh.focus();
      fresh.setSelectionRange(caret, caret);
    }
  });

  document.getElementById('explore-chapter')?.addEventListener('change', (e) => {
    ui.selectedChapter = e.target.value;
    renderExploreView();
  });

  document.getElementById('explore-status')?.addEventListener('change', (e) => {
    ui.selectedStatus = e.target.value;
    renderExploreView();
  });

  container.querySelectorAll('[data-theme-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.selectedTheme = btn.dataset.themeChip;
      renderExploreView();
    });
  });

  container.querySelectorAll('[data-open-verse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('today', { verseId: btn.dataset.openVerse, step: 0 });
    });
  });

  document.getElementById('clear-filters-btn')?.addEventListener('click', () => {
    ui.searchQuery = '';
    ui.selectedTheme = 'All';
    ui.selectedChapter = 'All';
    ui.selectedStatus = 'All';
    renderExploreView();
  });
}

// =====================================================================
// VIEW 5: JOURNAL, CONSISTENCY & SETTINGS
// =====================================================================
function renderJournalView() {
  const container = document.getElementById('view-journal');
  const days = getLastNDays(28);
  const jQ = ui.journalSearch.trim().toLowerCase();
  const entries = state.reflections.filter((r) => {
    if (!jQ) return true;
    const v = getVerseById(r.verseId);
    return `${r.text} ${r.prompt} ${v.title} ${v.chapter}.${v.verse}`.toLowerCase().includes(jQ);
  });

  const bookmarkedVerses = state.bookmarks.map((id) => getVerseById(id));

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <p class="eyebrow">Private Reflection</p>
        <h1 class="page-title">Journal &amp; Consistency</h1>
        <p class="page-subtitle">Your reflections, bookmarks, and practice rhythm remain entirely on your device.</p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="export-md-btn">Export Journal (.md)</button>
    </div>

    <div class="journal-grid">
      <section class="panel-card" aria-label="28-day practice consistency">
        <div class="panel-header">
          <h2>Last 28 Days</h2>
          <span class="badge badge-sage">${calculateStreak(state)} day current streak</span>
        </div>
        <div class="heatmap-grid" role="list" aria-label="Daily practice calendar">
          ${days.map((d) => {
            const act = state.activityDays[d.key];
            const score = act ? act.lessons + (act.minutes >= 5 ? 1 : 0) : 0;
            const lvl = score >= 2 ? 'level-2' : score >= 1 ? 'level-1' : '';
            const titleText = act
              ? `${d.label}: ${act.lessons} lesson(s), ${Math.round(act.minutes)} min`
              : `${d.label}: No practice recorded`;
            return `<div class="heatmap-cell ${lvl} ${d.isToday ? 'is-today' : ''}" role="listitem" title="${escapeHtml(titleText)}" aria-label="${escapeHtml(titleText)}">${d.dayNum}</div>`;
          }).join('')}
        </div>
      </section>

      <section class="panel-card" aria-label="Saved reflections">
        <div class="panel-header">
          <h2>Saved Reflections (${state.reflections.length})</h2>
          <input type="search" id="journal-search" class="filter-select" placeholder="Filter notes..." value="${escapeHtml(ui.journalSearch)}" aria-label="Search journal reflections" />
        </div>
        ${entries.length ? `
          <div class="entry-list">
            ${entries.map((entry) => {
              const v = getVerseById(entry.verseId);
              return `
                <article class="entry-card">
                  <div class="entry-meta">
                    <button type="button" class="verse-ref" style="text-align:left" data-open-verse="${v.id}">
                      Gita ${v.chapter}.${v.verse} — ${escapeHtml(v.title)}
                    </button>
                    <div style="display:flex;align-items:center;gap:10px">
                      <span>${new Date(entry.date).toLocaleDateString()}</span>
                      <button type="button" class="btn btn-ghost btn-sm" data-delete-ref="${escapeHtml(entry.id)}" style="color:var(--danger)">Delete</button>
                    </div>
                  </div>
                  <p class="entry-prompt">${escapeHtml(entry.prompt)}</p>
                  <p class="entry-text">${escapeHtml(entry.text)}</p>
                </article>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="empty-state">
            <h3>${state.reflections.length ? 'No notes match your search' : 'Your reflection journal is waiting'}</h3>
            <p>${state.reflections.length ? 'Try a different keyword.' : 'Open Step 3 (“Practice”) on any daily lesson to save your first reflection.'}</p>
          </div>
        `}
      </section>

      <section class="panel-card" aria-label="Bookmarked verses">
        <div class="panel-header">
          <h2>Bookmarked Verses (${bookmarkedVerses.length})</h2>
        </div>
        ${bookmarkedVerses.length ? `
          <div class="verses-grid">
            ${bookmarkedVerses.map((v) => `
              <button type="button" class="verse-tile" data-open-verse="${v.id}">
                <div class="verse-tile-top">
                  <span class="verse-ref">Gita ${v.chapter}.${v.verse}</span>
                  <span class="badge">${escapeHtml(v.theme)}</span>
                </div>
                <div class="verse-tile-title">${escapeHtml(v.title)}</div>
                <div class="verse-tile-quote">“${escapeHtml(v.translation)}”</div>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="empty-state">
            <h3>No bookmarked verses yet</h3>
            <p>Tap the bookmark icon on any lesson to keep favorite shlokas close.</p>
          </div>
        `}
      </section>

      <section class="panel-card" id="reminder-panel" aria-label="Daily reminder notifications">
        <div class="panel-header">
          <h2>Daily Reminder Notification</h2>
          <span class="badge ${state.reminderEnabled && getNotificationPermission() === 'granted' ? 'badge-sage' : getNotificationPermission() === 'denied' ? '' : 'badge-gold'}">
            ${getNotificationPermission() === 'unsupported'
              ? 'Not supported'
              : getNotificationPermission() === 'denied'
                ? 'Blocked in browser'
                : state.reminderEnabled && getNotificationPermission() === 'granted'
                  ? `Active · ${formatReminderTime(state.reminderTime)}`
                  : 'Not enabled'}
          </span>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Browser &amp; PWA Notification</strong>
            <span>Gentle reminder if you haven’t practiced yet today. Keep the app installed or open for live alerts.</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="reminder-toggle" ${state.reminderEnabled && getNotificationPermission() === 'granted' ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Preferred Reminder Time</strong>
            <span>Choose a quiet daily time for your verse and reflection.</span>
          </div>
          <input type="time" id="reminder-time-input" class="time-input" value="${escapeHtml(state.reminderTime || '08:00')}" aria-label="Daily reminder time" />
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Test &amp; Phone Alarm Backup</strong>
            <span>Download a recurring Calendar reminder (<code>.ics</code>) for guaranteed daily phone alerts even when the browser is closed.</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            <button type="button" class="btn btn-secondary btn-sm" id="test-reminder-btn">Send Test</button>
            <button type="button" class="btn btn-primary btn-sm" id="download-ics-btn">Add to Calendar (.ics)</button>
            ${deferredInstallPrompt ? `<button type="button" class="btn btn-sage btn-sm" id="install-pwa-btn">Install App</button>` : ''}
          </div>
        </div>
      </section>

      <section class="panel-card" aria-label="Preferences and backup">
        <div class="panel-header">
          <h2>Display &amp; Data</h2>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Show Devanagari Script</strong>
            <span>Display original Sanskrit verse text in lessons.</span>
          </div>
          <label class="switch">
            <input type="checkbox" data-setting="showSanskrit" ${state.showSanskrit ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Show IAST Transliteration</strong>
            <span>Display phonetic pronunciation guide below Devanagari.</span>
          </div>
          <label class="switch">
            <input type="checkbox" data-setting="showTranslit" ${state.showTranslit ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Show Word-by-Word Meanings</strong>
            <span>Include clickable Sanskrit vocabulary chips.</span>
          </div>
          <label class="switch">
            <input type="checkbox" data-setting="showGlossary" ${state.showGlossary ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
        </div>
        <div class="settings-row">
          <div class="settings-label">
            <strong>Backup &amp; Restore</strong>
            <span>Download your progress and reflections as JSON, or clear all local data.</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            <button type="button" class="btn btn-secondary btn-sm" id="export-json-btn">Export JSON</button>
            <button type="button" class="btn btn-ghost btn-sm" id="reset-all-btn" style="color:var(--danger)">Reset Progress</button>
          </div>
        </div>
      </section>
    </div>
  `;

  document.getElementById('export-md-btn')?.addEventListener('click', () => {
    const md = exportReflectionsMarkdown(state, getVerseById);
    downloadText(`gita-nitya-journal-${todayKey()}.md`, md, 'text/markdown;charset=utf-8');
    showToast('Journal exported as Markdown');
  });

  document.getElementById('export-json-btn')?.addEventListener('click', () => {
    downloadText(`gita-nitya-backup-${todayKey()}.json`, JSON.stringify(state, null, 2), 'application/json');
    showToast('Backup downloaded as JSON');
  });

  document.getElementById('reset-all-btn')?.addEventListener('click', () => {
    openModal({
      title: 'Reset all progress?',
      body: 'This will clear your completed lessons, streak, bookmarks, and saved reflections from this browser. Export a backup first if you want to keep them.',
      confirmText: 'Reset Everything',
      onConfirm: () => {
        const keepTheme = state.theme;
        state = defaultState();
        state.theme = keepTheme;
        saveState(state);
        showToast('All local progress cleared');
        renderJournalView();
        updateHeaderStats();
      },
    });
  });

  document.getElementById('journal-search')?.addEventListener('input', (e) => {
    ui.journalSearch = e.target.value;
    const caret = e.target.selectionStart;
    renderJournalView();
    const fresh = document.getElementById('journal-search');
    if (fresh) {
      fresh.focus();
      fresh.setSelectionRange(caret, caret);
    }
  });

  container.querySelectorAll('[data-open-verse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('today', { verseId: btn.dataset.openVerse, step: 0 });
    });
  });

  container.querySelectorAll('[data-delete-ref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.deleteRef;
      openModal({
        title: 'Delete this reflection?',
        body: 'This note will be permanently removed from your local journal.',
        confirmText: 'Delete',
        onConfirm: () => {
          state.reflections = state.reflections.filter((r) => r.id !== id);
          saveState(state);
          showToast('Reflection deleted');
          renderJournalView();
        },
      });
    });
  });

  container.querySelectorAll('[data-setting]').forEach((input) => {
    input.addEventListener('change', () => {
      state[input.dataset.setting] = input.checked;
      saveState(state);
      showToast('Preference updated');
    });
  });

  // Daily reminder controls
  document.getElementById('reminder-toggle')?.addEventListener('change', async (e) => {
    if (e.target.checked) {
      if (!notificationsSupported()) {
        e.target.checked = false;
        showToast('Browser notifications unavailable — use Add to Calendar (.ics)!');
        return;
      }
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') {
        e.target.checked = false;
        state.reminderEnabled = false;
        saveState(state);
        showToast(perm === 'denied' ? 'Notifications blocked — allow them in browser settings' : 'Notification permission not granted');
        renderJournalView();
        return;
      }
      state.reminderEnabled = true;
      saveState(state);
      scheduleDailyReminder(state, onReminderSent);
      showToast(`Daily reminder set for ${formatReminderTime(state.reminderTime)}`);
      renderJournalView();
    } else {
      state.reminderEnabled = false;
      saveState(state);
      clearScheduledReminder();
      showToast('Daily reminder paused');
      renderJournalView();
    }
  });

  document.getElementById('reminder-time-input')?.addEventListener('change', (e) => {
    state.reminderTime = e.target.value || '08:00';
    state.lastRemindedDate = '';
    saveState(state);
    if (state.reminderEnabled && getNotificationPermission() === 'granted') {
      scheduleDailyReminder(state, onReminderSent);
      showToast(`Reminder updated to ${formatReminderTime(state.reminderTime)}`);
    } else {
      showToast(`Reminder time saved (${formatReminderTime(state.reminderTime)})`);
    }
    renderJournalView();
  });

  document.getElementById('test-reminder-btn')?.addEventListener('click', async () => {
    if (!notificationsSupported()) {
      showToast('Notifications not supported in this browser — try Add to Calendar (.ics)');
      return;
    }
    if (getNotificationPermission() !== 'granted') {
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') {
        showToast('Please allow notification permission to send a test');
        renderJournalView();
        return;
      }
    }
    const ok = await showReminderNotification({
      title: 'Gita Nitya — Daily Reminder Test',
      body: 'Equanimity is yoga (Gita 2.48). Your daily notifications are working!',
    });
    showToast(ok ? 'Test notification sent!' : 'Could not display notification');
  });

  document.getElementById('download-ics-btn')?.addEventListener('click', () => {
    const ics = buildDailyReminderIcs(state.reminderTime || '08:00');
    downloadText('gita-nitya-daily-reminder.ics', ics, 'text/calendar;charset=utf-8');
    showToast('Calendar reminder downloaded — open it to add daily alerts');
  });

  document.getElementById('install-pwa-btn')?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    renderJournalView();
  });
}

// =====================================================================
// GLOBAL INIT & KEYBOARD SHORTCUTS
// =====================================================================
function init() {
  applyTheme();

  // Bind navigation buttons
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.view));
  });

  document.getElementById('header-streak-btn')?.addEventListener('click', () => {
    navigateTo('journal');
  });

  document.getElementById('account-btn')?.addEventListener('click', openAuthModal);
  document.getElementById('auth-modal-close')?.addEventListener('click', closeAuthModal);
  document.getElementById('auth-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-modal-backdrop') closeAuthModal();
  });

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState(state);
    applyTheme();
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (ui.view === 'journal') renderJournalView();
  });

  // Modal controls
  document.getElementById('modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('modal-confirm')?.addEventListener('click', () => {
    const fn = modalConfirmHandler;
    closeModal();
    if (fn) fn();
  });
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      closeModal();
      closeAuthModal();
      return;
    }

    if (isTyping) return;

    if (ui.view === 'today') {
      if (e.key === 'j' || e.key === 'ArrowRight') {
        stepSelectedVerse(1);
      } else if (e.key === 'k' || e.key === 'ArrowLeft') {
        stepSelectedVerse(-1);
      }
    } else if (ui.view === 'explore' && e.key === '/') {
      e.preventDefault();
      document.getElementById('explore-search')?.focus();
    } else if (ui.view === 'practice' && e.code === 'Space' && tag !== 'BUTTON') {
      e.preventDefault();
      incrementJapa();
    }
  });

  // Hash-based deep linking
  const initialHash = window.location.hash.replace('#', '');
  navigateTo(VALID_VIEWS.includes(initialHash) ? initialHash : 'today', { updateHash: false });

  // Register Service Worker, load Google OAuth config, and schedule daily reminder
  registerServiceWorker();
  loadAuthConfig();
  scheduleDailyReminder(state, onReminderSent);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
