// =====================================================================
// Gita Nitya — Daily Reminder Notifications & Calendar (.ics) Export
// =====================================================================

import { getVerseForDate } from './data.js';
import { todayKey } from './storage.js';

let reminderTimer = null;

export function notificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return reg;
  } catch {
    return null;
  }
}

export async function showReminderNotification({
  title,
  body,
  tag = 'gita-nitya-daily',
  url = '/#today',
} = {}) {
  const verse = getVerseForDate();
  const notifTitle = title || `Gita Nitya · Gita ${verse.chapter}.${verse.verse}`;
  const notifBody = body || `“${verse.title}” — take 3 quiet minutes for today’s verse & practice.`;

  if (getNotificationPermission() !== 'granted') return false;

  const options = {
    body: notifBody,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag,
    renotify: true,
    data: { url },
  };

  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg && 'showNotification' in reg) {
      await reg.showNotification(notifTitle, options);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const n = new Notification(notifTitle, options);
    n.onclick = () => {
      window.focus();
      window.location.hash = '#today';
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

function parseTimeHHMM(hhmm = '08:00') {
  const [hStr, mStr] = String(hhmm).split(':');
  const hour = Math.min(23, Math.max(0, Number(hStr) || 8));
  const minute = Math.min(59, Math.max(0, Number(mStr) || 0));
  return { hour, minute };
}

export function clearScheduledReminder() {
  if (reminderTimer) {
    clearTimeout(reminderTimer);
    reminderTimer = null;
  }
}

/**
 * Schedules the next daily reminder while the app/PWA is open,
 * and sends a gentle catch-up notification if the user opens the app
 * after today's reminder time without having practiced yet.
 */
export function scheduleDailyReminder(state, onNotified) {
  clearScheduledReminder();
  if (!state.reminderEnabled || getNotificationPermission() !== 'granted') return;

  const { hour, minute } = parseTimeHHMM(state.reminderTime || '08:00');
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  const today = todayKey(now);
  const alreadyPracticedToday = Boolean(
    state.activityDays?.[today]?.lessons > 0 || state.activityDays?.[today]?.minutes > 0
  );

  // If past reminder time today and not yet reminded today or practiced today -> gentle catch-up
  if (now >= target && state.lastRemindedDate !== today && !alreadyPracticedToday) {
    showReminderNotification().then((sent) => {
      if (sent && onNotified) onNotified(today);
    });
  }

  // Schedule next occurrence
  const next = new Date(target);
  if (next <= now) {
    next.setDate(next.getDate() + 1);
  }
  const delayMs = Math.max(1000, Math.min(next.getTime() - now.getTime(), 24 * 60 * 60 * 1000));

  reminderTimer = setTimeout(async () => {
    const dayNow = todayKey();
    const practiced = Boolean(
      state.activityDays?.[dayNow]?.lessons > 0 || state.activityDays?.[dayNow]?.minutes > 0
    );
    if (!practiced && state.lastRemindedDate !== dayNow) {
      const sent = await showReminderNotification();
      if (sent && onNotified) onNotified(dayNow);
    }
    scheduleDailyReminder(state, onNotified);
  }, delayMs);
}

/**
 * Generates a recurring daily .ics Calendar file so iOS, Android,
 * and Google Calendar users get reliable OS-level reminders even when
 * the browser is completely closed.
 */
export function buildDailyReminderIcs(hhmm = '08:00') {
  const { hour, minute } = parseTimeHHMM(hhmm);
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');

  const endMin = (minute + 5) % 60;
  const endHour = minute + 5 >= 60 ? (hour + 1) % 24 : hour;
  const ehh = String(endHour).padStart(2, '0');
  const emm = String(endMin).padStart(2, '0');

  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const appUrl = typeof window !== 'undefined' ? window.location.origin + '/#today' : 'https://gita-nitya.vercel.app/#today';

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Gita Nitya//Daily Practice Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:gita-nitya-daily-${stamp}@gita-nitya`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${y}${m}${d}T${hh}${mm}00`,
    `DTEND:${y}${m}${d}T${ehh}${emm}00`,
    'RRULE:FREQ=DAILY',
    'SUMMARY:Gita Nitya — Daily Knowledge & Practice',
    `DESCRIPTION:Take 3 quiet minutes for today's Bhagavad Gita verse, commentary, and practice lesson.\\nOpen: ${appUrl}`,
    `URL:${appUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Time for your daily Bhagavad Gita verse & practice.',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
