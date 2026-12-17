import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type { GlobalThemeConfig, GlobalThemeMode } from '../types';

const THEME_STORAGE_KEY = 'sfis_global_theme_mode';

export const DEFAULT_GLOBAL_THEME_CONFIG: GlobalThemeConfig = {
  active_theme: 'classic',
  birthday_system_enabled: true,
  birthday_celebration_headline: 'Happy Birthday from Class 10 D!',
  birthday_celebration_message:
    'Wishing you an unforgettable birthday filled with joy, confidence, and a brilliant IGCSE year ahead!',
  updated_at: new Date().toISOString(),
};

export function isValidGlobalThemeMode(value: unknown): value is GlobalThemeMode {
  return value === 'classic' || value === 'christmas' || value === 'ramadan' || value === 'birthday';
}

export function getCachedGlobalThemeMode(): GlobalThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidGlobalThemeMode(saved)) return saved;
  } catch {
    // ignore storage restriction
  }
  return 'classic';
}

export function applyGlobalThemeToDocument(mode: GlobalThemeMode): void {
  const safeMode: GlobalThemeMode = isValidGlobalThemeMode(mode) ? mode : 'classic';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.globalTheme = safeMode;
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safeMode);
  } catch {
    // ignore storage restriction
  }
}

/**
 * Computes the user's current local calendar date string (YYYY-MM-DD)
 * without converting through UTC so midnight boundaries stay exact.
 */
export function getLocalCalendarDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalCalendarYear(now: Date = new Date()): number {
  return now.getFullYear();
}

export async function fetchPublicGlobalTheme(): Promise<GlobalThemeConfig> {
  try {
    const res = await fetch('/api/public/global-theme', { credentials: 'include' });
    if (res.ok) {
      const data = (await res.json()) as Partial<GlobalThemeConfig>;
      return {
        active_theme: isValidGlobalThemeMode(data.active_theme) ? data.active_theme : 'classic',
        birthday_system_enabled: data.birthday_system_enabled !== false,
        birthday_celebration_headline:
          data.birthday_celebration_headline || DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_headline,
        birthday_celebration_message:
          data.birthday_celebration_message || DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_message,
        updated_at: data.updated_at || new Date().toISOString(),
        updated_by: data.updated_by,
      };
    }
  } catch {
    // fallback below
  }

  try {
    const snap = await getDoc(doc(db, 'config', 'global_theme'));
    if (snap.exists()) {
      const d = snap.data();
      return {
        active_theme: isValidGlobalThemeMode(d.activeTheme) ? d.activeTheme : 'classic',
        birthday_system_enabled: d.birthdaySystemEnabled !== false,
        birthday_celebration_headline:
          typeof d.birthdayHeadline === 'string' && d.birthdayHeadline.trim()
            ? d.birthdayHeadline
            : DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_headline,
        birthday_celebration_message:
          typeof d.birthdayMessage === 'string' && d.birthdayMessage.trim()
            ? d.birthdayMessage
            : DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_message,
        updated_at: new Date().toISOString(),
      };
    }
  } catch {
    // non-fatal fallback if offline or not initialized yet
  }

  return {
    ...DEFAULT_GLOBAL_THEME_CONFIG,
    active_theme: getCachedGlobalThemeMode(),
  };
}

export function subscribeGlobalThemeFromFirestore(
  onUpdate: (cfg: Partial<GlobalThemeConfig>) => void
): () => void {
  const path = 'config/global_theme';
  return onSnapshot(
    doc(db, 'config', 'global_theme'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      if (!isValidGlobalThemeMode(d.activeTheme)) return;
      onUpdate({
        active_theme: d.activeTheme,
        birthday_system_enabled: d.birthdaySystemEnabled !== false,
        birthday_celebration_headline:
          typeof d.birthdayHeadline === 'string' && d.birthdayHeadline.trim()
            ? d.birthdayHeadline
            : DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_headline,
        birthday_celebration_message:
          typeof d.birthdayMessage === 'string' && d.birthdayMessage.trim()
            ? d.birthdayMessage
            : DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_message,
      });
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('Missing or insufficient permissions')) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  );
}

export async function saveGlobalThemeConfigToFirestore(cfg: GlobalThemeConfig): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return;
  const path = 'config/global_theme';
  try {
    await setDoc(doc(db, 'config', 'global_theme'), {
      activeTheme: isValidGlobalThemeMode(cfg.active_theme) ? cfg.active_theme : 'classic',
      birthdaySystemEnabled: Boolean(cfg.birthday_system_enabled),
      birthdayHeadline: String(
        cfg.birthday_celebration_headline || DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_headline
      ).slice(0, 160),
      birthdayMessage: String(
        cfg.birthday_celebration_message || DEFAULT_GLOBAL_THEME_CONFIG.birthday_celebration_message
      ).slice(0, 400),
      updatedByUid: current.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markBirthdayCelebratedInFirestore(
  year: number,
  localDate: string
): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return;
  const path = `users/${current.uid}/private/birthday_state`;
  try {
    const userDoc = await getDoc(doc(db, 'users', current.uid));
    if (!userDoc.exists()) return;
    const ref = doc(db, 'users', current.uid, 'private', 'birthday_state');
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: current.uid,
        lastCelebratedYear: Math.floor(year),
        lastCelebratedDate: localDate.slice(0, 10),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        lastCelebratedYear: Math.floor(year),
        lastCelebratedDate: localDate.slice(0, 10),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
