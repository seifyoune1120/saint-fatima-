import React, { useCallback, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  Clock,
  Eye,
  EyeOff,
  HelpCircle,
  Lock,
  Mail,
  Moon,
  Play,
  ShieldCheck,
  Sparkles,
  Sun,
  Trophy,
  Upload,
  User,
  Users,
} from 'lucide-react';
import type { AuthCredential } from 'firebase/auth';
import { ApiError, apiRequest, setAuthToken } from '../lib/api';
import { fetchReturningUserProfileFromFirestore } from '../lib/cloudPersistence';
import {
  AppleCredentialConflictError,
  completeCredentialLinkWithGoogle,
  completeCredentialLinkWithPassword,
  forceRefreshFirebaseIdToken,
  formatFirebaseAuthClientError,
  registerWithFirebaseEmailPassword,
  signInWithApplePopup,
  signInWithDirectApplePopup,
  signInWithFirebaseEmailPassword,
  signInWithGooglePopup,
  syncSignedInProfileToFirestore,
} from '../lib/firebase';
import { authenticatePasskeyWithServer, isWebAuthnSupported } from '../lib/webauthn';
import { EGYPT_COUNTRY_CODE, validateAndNormalizeEgyptianPhone } from '../lib/phone';
import type { BootstrapStatus, FinalExamConfig, GlobalThemeMode, UserProfile } from '../types';
import { AppleIntroSequence } from './AppleIntroSequence';
import { ClassMemoriesGallery } from './ClassMemoriesGallery';
import { EgyptianPhoneInput } from './EgyptianPhoneInput';
import {
  AuthFestiveShowcase,
  SeasonalSectionCornerAccents,
  SeasonalSectionDivider,
  SeasonalThemeTransitionWrapper,
} from './FestiveDecorations';
import { SchoolCrest, SchoolIdentity } from './SchoolLogo';

interface AuthViewProps {
  theme: 'light' | 'dark';
  globalTheme?: GlobalThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (user: UserProfile, token: string) => void;
}

const PRESET_AVATARS = [
  { label: 'Portrait A', url: '/src/assets/images/avatar_student_male_1796548481406.jpg' },
  { label: 'Portrait B', url: '/src/assets/images/avatar_student_female_1796548482896.jpg' },
];

const CLASS_SUBJECTS = [
  { name: 'English', board: 'Oxford', code: '9280', color: '#1D4ED8' },
  { name: 'Mathematics', board: 'Pearson Edexcel', code: '4MA1', color: '#B45309' },
  { name: 'Chemistry', board: 'Cambridge', code: '0620', color: '#0F766E' },
  { name: 'Physics', board: 'Cambridge', code: '0625', color: '#4338CA' },
  { name: 'ICT', board: 'Cambridge', code: '0417', color: '#7E22CE' },
  { name: 'Arabic', board: 'Egyptian Ministry', code: 'MOE-AR', color: '#047857' },
  { name: 'History', board: 'Egyptian Ministry', code: 'MOE-HIS', color: '#B91C1C' },
];

function computeAge(dob: string): number | null {
  const clean = String(dob || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [yStr, mStr, dStr] = clean.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const day = Number(dStr);
  const check = new Date(Date.UTC(y, m - 1, day));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== day) {
    return null;
  }
  const now = new Date();
  let age = now.getFullYear() - y;
  const curM = now.getMonth() + 1;
  const curD = now.getDate();
  if (curM < m || (curM === m && curD < day)) age--;
  return age >= 0 ? age : null;
}

function getExamCountdownParts(targetIso: string, nowMs: number) {
  if (!targetIso) {
    return { configured: false, reachedZero: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { configured: false, reachedZero: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { configured: true, reachedZero: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { configured: true, reachedZero: false, days, hours, minutes, seconds };
}

export const AuthView: React.FC<AuthViewProps> = ({
  theme,
  globalTheme = 'classic',
  onToggleTheme,
  onAuthenticated,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [showIntro, setShowIntro] = useState<boolean>(false);
  const [mode, setMode] = useState<'login' | 'register'>(() => {
    if (typeof window !== 'undefined' && window.location.pathname === '/register') return 'register';
    return 'login';
  });
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);
  const [examConfig, setExamConfig] = useState<FinalExamConfig | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPw, setShowPw] = useState(false);

  const handleIntroComplete = useCallback(() => {
    try {
      window.sessionStorage.setItem('sfis_10d_intro_seen', '1');
    } catch {
      // ignore storage errors
    }
    setShowIntro(false);
  }, []);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register state (never prefilled with demo names, default age, or student number)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [countryCode, setCountryCode] = useState(EGYPT_COUNTRY_CODE);
  const [phone, setPhone] = useState('');
  const [className, setClassName] = useState('YEAR 10 – CLASS 10 D');
  const [avatarUrl, setAvatarUrl] = useState(PRESET_AVATARS[0].url);
  const [aboutMe, setAboutMe] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Firebase Google & Apple Sign-In & first-time profile completion state
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [pendingFirebaseToken, setPendingFirebaseToken] = useState('');
  const [pendingDirectAppleToken, setPendingDirectAppleToken] = useState('');
  const [pendingFirebaseEmail, setPendingFirebaseEmail] = useState('');
  const [pendingProviderLabel, setPendingProviderLabel] = useState<'Google' | 'Apple'>('Google');
  const [pendingIsPrivateRelay, setPendingIsPrivateRelay] = useState(false);
  const [pendingIsSuperAdmin, setPendingIsSuperAdmin] = useState(false);
  const [appleSetupGuideOpen, setAppleSetupGuideOpen] = useState(false);

  // Account-linking conflict state when Google/Password user tries Apple
  const [pendingLinkConflict, setPendingLinkConflict] = useState<{
    email: string;
    existingMethods: string[];
    firebaseCredential?: AuthCredential | null;
    firebaseIdToken?: string;
    directAppleToken?: string;
  } | null>(null);
  const [linkPasswordInput, setLinkPasswordInput] = useState('');
  const [linkSubmitting, setLinkSubmitting] = useState(false);

  useEffect(() => {
    apiRequest<BootstrapStatus>('/api/auth/bootstrap-status')
      .then((res) => {
        setBootstrap(res);
      })
      .catch(() => {});

    apiRequest<FinalExamConfig>('/api/public/exam-countdown')
      .then((cfg) => setExamConfig(cfg))
      .catch(() => {});

    // Handle redirect fallback from Direct Apple Web OAuth (?apple_handoff=... or ?apple_error=...)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const handoff = params.get('apple_handoff');
      const appleErr = params.get('apple_error');
      if (handoff || appleErr) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, '', cleanUrl || '/');
      }
      if (appleErr) {
        setError(appleErr);
      } else if (handoff) {
        void completeDirectAppleHandoff(handoff);
      }
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const computedAge = computeAge(dateOfBirth);
  const countdown = getExamCountdownParts(examConfig?.final_exam_target_iso || '', nowMs);

  function scrollToSection(id: string, nextMode?: 'login' | 'register') {
    if (nextMode) {
      setMode(nextMode);
      setError('');
    }
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function handleAvatarSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/auth/upload-avatar', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Avatar upload failed');
      setAvatarUrl(data.fileUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload photo');
    } finally {
      setUploadingAvatar(false);
    }
  }

  type FirebaseAuthBackendResponse =
    | {
        token: string;
        user: UserProfile;
        claimsRefreshed?: boolean;
        superAdminClaimStatus?: string;
      }
    | {
        needsProfileCompletion: true;
        firebaseEmail: string;
        firebaseName: string;
        firebasePicture: string;
        isSuperAdmin: boolean;
        isPrivateRelay?: boolean;
        provider?: string;
      };

  async function verifyFirebaseSessionWithBackend(
    idToken: string,
    registrationProfile?: Record<string, unknown>
  ): Promise<FirebaseAuthBackendResponse> {
    try {
      return await apiRequest<FirebaseAuthBackendResponse>('/api/auth/firebase', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Firebase-Id-Token': idToken,
        },
        body: JSON.stringify({
          idToken,
          ...(registrationProfile ? { registrationProfile } : {}),
        }),
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'token_expired') {
        const refreshed = await forceRefreshFirebaseIdToken();
        if (refreshed) {
          return await apiRequest<FirebaseAuthBackendResponse>(
            '/api/auth/firebase',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${refreshed}`,
                'X-Firebase-Id-Token': refreshed,
              },
              body: JSON.stringify({
                idToken: refreshed,
                ...(registrationProfile ? { registrationProfile } : {}),
              }),
            },
            false
          );
        }
      }
      throw err;
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    const cleanEmail = loginEmail.trim().toLowerCase();
    const isPrimarySuperEmail = cleanEmail === 'seifyounes775@gmail.com';
    const firebaseEmailPwEnabled = bootstrap?.providers?.emailPasswordEnabled;

    try {
      if (isPrimarySuperEmail && firebaseEmailPwEnabled === false) {
        const projectName = bootstrap?.providers?.projectId || 'hopeful-cinema-n1w5c';
        throw new Error(
          `Firebase Email/Password sign-in is disabled on project ${projectName}. Click "Continue with Google" above to sign in as Primary Super Administrator, or enable Email/Password in Firebase Console → Authentication → Sign-in method.`
        );
      }

      let firebaseIdToken: string | null = null;
      if (firebaseEmailPwEnabled !== false) {
        try {
          const { idToken } = await signInWithFirebaseEmailPassword(cleanEmail, loginPassword);
          firebaseIdToken = idToken;
        } catch (fbErr) {
          const fbCode = String((fbErr as { code?: string })?.code || '');
          const canFallbackToLocalSession =
            !isPrimarySuperEmail &&
            (fbCode === 'auth/user-not-found' ||
              fbCode === 'auth/invalid-credential' ||
              fbCode === 'auth/invalid-login-credentials' ||
              fbCode === 'auth/operation-not-allowed');
          if (!canFallbackToLocalSession) {
            throw new Error(formatFirebaseAuthClientError(fbErr));
          }
        }
      }

      if (firebaseIdToken) {
        const fbRes = await verifyFirebaseSessionWithBackend(firebaseIdToken);

        if ('needsProfileCompletion' in fbRes && fbRes.needsProfileCompletion) {
          const restored = await fetchReturningUserProfileFromFirestore();
          if (restored?.dateOfBirth && restored?.phone && restored?.className) {
            const restoredRes = await verifyFirebaseSessionWithBackend(firebaseIdToken, {
              fullName: restored.fullName || fbRes.firebaseName || 'Student',
              dateOfBirth: restored.dateOfBirth,
              countryCode: EGYPT_COUNTRY_CODE,
              phone: restored.phone,
              className: restored.className,
              avatarUrl: restored.avatarUrl,
              aboutMe: restored.aboutMe,
              birthdayVisibility: restored.birthdayVisibility,
              themePreference: restored.themePreference,
              emailNotifications: restored.emailNotifications,
              whatsappNotifications: restored.whatsappNotifications,
              whatsappConsent: restored.whatsappConsent,
            });
            if ('token' in restoredRes && 'user' in restoredRes) {
              setAuthToken(restoredRes.token);
              await syncSignedInProfileToFirestore(restoredRes.user);
              onAuthenticated(restoredRes.user, restoredRes.token);
              return;
            }
          }
          setPendingFirebaseToken(firebaseIdToken);
          setPendingFirebaseEmail(fbRes.firebaseEmail);
          setPendingIsSuperAdmin(Boolean(fbRes.isSuperAdmin));
          if (fbRes.firebaseName && !fullName.trim()) {
            setFullName(fbRes.firebaseName);
          }
          setNotice('Account verified! Complete your Year 10 Class 10 D profile details below.');
          return;
        }

        if ('token' in fbRes && 'user' in fbRes) {
          if (fbRes.claimsRefreshed) {
            await forceRefreshFirebaseIdToken();
          }
          setAuthToken(fbRes.token);
          await syncSignedInProfileToFirestore(fbRes.user).catch(() => {});
          onAuthenticated(fbRes.user, fbRes.token);
          return;
        }
      }

      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password: loginPassword }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Sign in failed'));
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail === 'seifyounes775@gmail.com') {
      setError('This email is reserved for the Primary Super Administrator.');
      return;
    }

    if (!dateOfBirth || computedAge === null || computedAge < 10 || computedAge > 80) {
      setError('Please enter your valid date of birth.');
      return;
    }

    const phoneRes = validateAndNormalizeEgyptianPhone(phone, countryCode);
    if (!phoneRes.valid) {
      setError(phoneRes.error || 'Please enter a valid Egyptian mobile number.');
      return;
    }

    setLoading(true);
    try {
      let firebaseIdToken: string | undefined;
      if (bootstrap?.providers?.emailPasswordEnabled !== false) {
        try {
          const fbReg = await registerWithFirebaseEmailPassword(cleanEmail, password);
          firebaseIdToken = fbReg.idToken;
        } catch (fbErr) {
          const code = (fbErr as { code?: string })?.code || '';
          if (code === 'auth/email-already-in-use') {
            throw new Error('An account with this email already exists. Please sign in instead.');
          }
          if (code === 'auth/weak-password') {
            throw new Error('Password is too weak. Please use at least 8 characters.');
          }
          if (code !== 'auth/operation-not-allowed') {
            throw new Error(formatFirebaseAuthClientError(fbErr, 'Could not register account in Firebase Authentication.'));
          }
        }
      }

      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: cleanEmail,
          password,
          dateOfBirth,
          countryCode,
          phone: phoneRes.normalized,
          className,
          avatarUrl,
          aboutMe,
          firebaseIdToken,
        }),
      });
      setAuthToken(res.token);
      if (firebaseIdToken) {
        await syncSignedInProfileToFirestore(res.user);
      }
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  async function completeDirectAppleHandoff(handoffToken: string, registrationProfile?: Record<string, unknown>) {
    setError('');
    setNotice('');
    setAppleLoading(true);
    try {
      const res = await apiRequest<FirebaseAuthBackendResponse>('/api/auth/apple/complete', {
        method: 'POST',
        body: JSON.stringify({
          handoffToken,
          ...(registrationProfile ? { registrationProfile } : {}),
        }),
      });

      if ('needsProfileCompletion' in res && res.needsProfileCompletion) {
        setPendingDirectAppleToken(handoffToken);
        setPendingFirebaseToken('');
        setPendingFirebaseEmail(res.firebaseEmail);
        setPendingProviderLabel('Apple');
        setPendingIsPrivateRelay(Boolean(res.isPrivateRelay || res.firebaseEmail.endsWith('@privaterelay.appleid.com')));
        setPendingIsSuperAdmin(false);
        if (res.firebaseName && !fullName.trim()) {
          setFullName(res.firebaseName);
        }
        setNotice(
          res.isPrivateRelay || res.firebaseEmail.endsWith('@privaterelay.appleid.com')
            ? 'Apple ID verified with Private Email Relay. No personal Apple email is required — complete your Year 10 Class 10 D profile below.'
            : 'Apple Account verified! Enter your date of birth and Egyptian mobile number to complete registration.'
        );
        return;
      }

      if ('token' in res && 'user' in res) {
        setAuthToken(res.token);
        setPendingDirectAppleToken('');
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.needsAccountLinking) {
        setPendingLinkConflict({
          email: String(err.data.email || ''),
          existingMethods: Array.isArray(err.data.existingMethods) ? (err.data.existingMethods as string[]) : ['password'],
          directAppleToken: String(err.data.directAppleToken || handoffToken),
        });
        setNotice('Existing Class 10 D account detected. Verify your existing method below to link Apple cleanly.');
        return;
      }
      setError(formatFirebaseAuthClientError(err, 'Apple Sign-In failed.'));
    } finally {
      setAppleLoading(false);
    }
  }

  async function processFirebaseTokenResult(idToken: string, providerLabel: 'Google' | 'Apple') {
    let res: FirebaseAuthBackendResponse;
    try {
      res = await verifyFirebaseSessionWithBackend(idToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.needsAccountLinking) {
        setPendingLinkConflict({
          email: String(err.data.email || ''),
          existingMethods: Array.isArray(err.data.existingMethods) ? (err.data.existingMethods as string[]) : ['password'],
          firebaseIdToken: idToken,
        });
        setNotice('Existing Class 10 D account detected. Confirm your existing sign-in method below to link Apple without duplicates.');
        return;
      }
      throw err;
    }

    if ('needsProfileCompletion' in res && res.needsProfileCompletion) {
      const restored = await fetchReturningUserProfileFromFirestore();
      if (restored?.dateOfBirth && restored?.phone && restored?.className) {
        const restoredRes = await verifyFirebaseSessionWithBackend(idToken, {
          fullName: restored.fullName || res.firebaseName || 'Student',
          dateOfBirth: restored.dateOfBirth,
          countryCode: EGYPT_COUNTRY_CODE,
          phone: restored.phone,
          className: restored.className,
          avatarUrl: restored.avatarUrl,
          aboutMe: restored.aboutMe,
          birthdayVisibility: restored.birthdayVisibility,
          themePreference: restored.themePreference,
          emailNotifications: restored.emailNotifications,
          whatsappNotifications: restored.whatsappNotifications,
          whatsappConsent: restored.whatsappConsent,
        });
        if ('token' in restoredRes && 'user' in restoredRes) {
          setAuthToken(restoredRes.token);
          await syncSignedInProfileToFirestore(restoredRes.user);
          onAuthenticated(restoredRes.user, restoredRes.token);
          return;
        }
      }
      setPendingFirebaseToken(idToken);
      setPendingDirectAppleToken('');
      setPendingFirebaseEmail(res.firebaseEmail);
      setPendingProviderLabel(providerLabel);
      setPendingIsPrivateRelay(Boolean(res.isPrivateRelay || res.firebaseEmail.endsWith('@privaterelay.appleid.com')));
      setPendingIsSuperAdmin(Boolean(res.isSuperAdmin));
      if (res.firebaseName && !fullName.trim()) {
        setFullName(res.firebaseName);
      }
      setNotice(
        res.isSuperAdmin
          ? 'Verified Primary Super Administrator Firebase account detected. Complete your profile below to activate the Super Admin Control Panel.'
          : providerLabel === 'Apple' &&
              (res.isPrivateRelay || res.firebaseEmail.endsWith('@privaterelay.appleid.com'))
            ? 'Apple ID verified with Private Email Relay. No personal Apple email is required — complete your Class 10 D profile below.'
            : `${providerLabel} account verified! Enter your date of birth and Egyptian mobile number to complete registration.`
      );
      return;
    }

    if ('token' in res && 'user' in res) {
      if (res.claimsRefreshed) {
        await forceRefreshFirebaseIdToken();
      }
      setAuthToken(res.token);
      await syncSignedInProfileToFirestore(res.user).catch((syncErr) =>
        console.error('Firestore profile sync error:', syncErr)
      );
      onAuthenticated(res.user, res.token);
    }
  }

  async function handleGoogleSignIn() {
    setError('');
    setNotice('');
    setPendingLinkConflict(null);
    setAppleSetupGuideOpen(false);
    setGoogleLoading(true);
    try {
      const { idToken } = await signInWithGooglePopup();
      await processFirebaseTokenResult(idToken, 'Google');
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Google Sign-In failed.'));
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleAppleSignIn() {
    setError('');
    setNotice('');
    setPendingLinkConflict(null);
    setAppleSetupGuideOpen(false);
    setAppleLoading(true);
    try {
      const firebaseAppleReady = bootstrap?.providers?.appleSignInEnabled === true;
      const directAppleReady = bootstrap?.providers?.appleDirectOAuthEnabled === true;

      if (!firebaseAppleReady && directAppleReady) {
        const { handoffToken } = await signInWithDirectApplePopup();
        await completeDirectAppleHandoff(handoffToken);
        return;
      }

      try {
        const { idToken } = await signInWithApplePopup();
        await processFirebaseTokenResult(idToken, 'Apple');
      } catch (err) {
        if (err instanceof AppleCredentialConflictError) {
          setPendingLinkConflict({
            email: err.email,
            existingMethods: err.existingMethods.length > 0 ? err.existingMethods : ['google.com', 'password'],
            firebaseCredential: err.pendingCredential,
          });
          setNotice(
            `An existing account (${err.email || 'verified email'}) was found. Confirm your existing sign-in method below to link your Apple ID cleanly.`
          );
          return;
        }
        const fbCode = String((err as { code?: unknown })?.code || '');
        if (fbCode === 'auth/operation-not-allowed') {
          if (directAppleReady) {
            const { handoffToken } = await signInWithDirectApplePopup();
            await completeDirectAppleHandoff(handoffToken);
            return;
          }
          setAppleSetupGuideOpen(true);
        }
        throw err;
      }
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Apple Sign-In failed.'));
    } finally {
      setAppleLoading(false);
    }
  }

  async function handleConfirmLinkWithGoogle() {
    if (!pendingLinkConflict?.firebaseCredential) return;
    setError('');
    setLinkSubmitting(true);
    try {
      const { idToken } = await completeCredentialLinkWithGoogle(pendingLinkConflict.firebaseCredential);
      setPendingLinkConflict(null);
      await processFirebaseTokenResult(idToken, 'Apple');
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Could not link Apple with your Google account.'));
    } finally {
      setLinkSubmitting(false);
    }
  }

  async function handleConfirmLinkWithPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingLinkConflict) return;
    setError('');
    setLinkSubmitting(true);
    try {
      if (pendingLinkConflict.firebaseCredential) {
        const { idToken } = await completeCredentialLinkWithPassword(
          pendingLinkConflict.email,
          linkPasswordInput,
          pendingLinkConflict.firebaseCredential
        );
        setPendingLinkConflict(null);
        setLinkPasswordInput('');
        await processFirebaseTokenResult(idToken, 'Apple');
        return;
      }

      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/link-firebase-provider', {
        method: 'POST',
        body: JSON.stringify({
          ...(pendingLinkConflict.firebaseIdToken ? { idToken: pendingLinkConflict.firebaseIdToken } : {}),
          ...(pendingLinkConflict.directAppleToken ? { directAppleToken: pendingLinkConflict.directAppleToken } : {}),
          email: pendingLinkConflict.email,
          password: linkPasswordInput,
        }),
      });
      setPendingLinkConflict(null);
      setLinkPasswordInput('');
      setAuthToken(res.token);
      if (res.user.firebase_uid) {
        await syncSignedInProfileToFirestore(res.user).catch(() => {});
      }
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Account linking failed. Please verify your password and try again.'));
    } finally {
      setLinkSubmitting(false);
    }
  }

  const [passkeyLoading, setPasskeyLoading] = useState(false);

  async function handlePasskeySignIn() {
    setError('');
    setNotice('');
    setPasskeyLoading(true);
    try {
      const res = await authenticatePasskeyWithServer(loginEmail.trim() || undefined);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey authentication failed.');
    } finally {
      setPasskeyLoading(false);
    }
  }

  async function handleGoogleProfileCompletion(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!pendingFirebaseToken && !pendingDirectAppleToken) {
      setError('Verification expired. Please click Continue with Google or Apple again.');
      return;
    }
    if (fullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!dateOfBirth || computedAge === null || computedAge < 10 || computedAge > 80) {
      setError('Please enter your valid date of birth.');
      return;
    }

    const phoneRes = validateAndNormalizeEgyptianPhone(phone, countryCode);
    if (!phoneRes.valid) {
      setError(phoneRes.error || 'Please enter a valid Egyptian mobile number.');
      return;
    }

    const registrationProfilePayload = {
      fullName: fullName.trim(),
      dateOfBirth,
      countryCode,
      phone: phoneRes.normalized,
      className,
      avatarUrl,
      aboutMe,
    };

    if (pendingDirectAppleToken) {
      await completeDirectAppleHandoff(pendingDirectAppleToken, registrationProfilePayload);
      return;
    }

    setGoogleLoading(true);
    setAppleLoading(true);
    try {
      const res = await verifyFirebaseSessionWithBackend(pendingFirebaseToken, registrationProfilePayload);
      if ('token' in res && 'user' in res) {
        setAuthToken(res.token);
        await syncSignedInProfileToFirestore(res.user).catch((syncErr) =>
          console.error('Firestore profile sync error:', syncErr)
        );
        setPendingFirebaseToken('');
        setPendingFirebaseEmail('');
        setPendingIsPrivateRelay(false);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Could not complete registration.'));
    } finally {
      setGoogleLoading(false);
      setAppleLoading(false);
    }
  }

  const heroAmbientGlow =
    globalTheme === 'christmas'
      ? 'radial-gradient(ellipse 65% 55% at 22% 18%, rgba(21,128,61,0.10), transparent 70%), radial-gradient(ellipse 50% 45% at 85% 25%, rgba(185,28,28,0.08), transparent 70%)'
      : globalTheme === 'ramadan'
        ? 'radial-gradient(ellipse 65% 55% at 22% 18%, rgba(15,76,70,0.12), transparent 70%), radial-gradient(ellipse 55% 45% at 85% 25%, rgba(212,175,55,0.12), transparent 70%)'
        : globalTheme === 'birthday'
          ? 'radial-gradient(ellipse 65% 55% at 22% 18%, rgba(236,72,153,0.10), transparent 70%), radial-gradient(ellipse 55% 45% at 85% 25%, rgba(245,158,11,0.10), transparent 70%)'
          : 'radial-gradient(ellipse 65% 55% at 20% 20%, rgba(212,175,55,0.11), transparent 70%), radial-gradient(ellipse 55% 50% at 85% 30%, rgba(31,49,35,0.08), transparent 70%)';

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] flex flex-col transition-colors duration-300 relative z-10">
      {/* 12-Second Apple-Inspired Editorial Introduction */}
      <AppleIntroSequence
        active={showIntro}
        globalTheme={globalTheme}
        onComplete={handleIntroComplete}
      />

      {/* Sticky Top Navigation Bar (Clean 3-Zone Header) */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-color)]/70 bg-[var(--bg-card)]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 lg:gap-8">
          {/* Zone 1: Brand (shrinks cleanly so right CTA never clips) */}
          <button
            type="button"
            onClick={() => scrollToSection('hero-top')}
            className="text-left min-w-0 shrink overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
          >
            <SchoolIdentity variant="topbar" />
          </button>

          {/* Zone 2: Clean Single-Line Nav Links (Desktop lg+) */}
          <nav className="hidden lg:flex items-center gap-6 text-xs font-medium text-[var(--text-secondary)] shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('class-memories')}
              className="hover:text-[var(--text-heading)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Memories
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('curriculum-section')}
              className="hover:text-[var(--text-heading)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Subjects
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('countdown-panel')}
              className="hover:text-[var(--text-heading)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Countdown
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('portal-section', 'login')}
              className="hover:text-[var(--text-heading)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Student Portal
            </button>
          </nav>

          {/* Zone 3: Theme Toggle + Prominent Primary Action */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 sm:px-3.5 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-xs font-medium text-[var(--text-main)] hover:bg-[var(--bg-secondary)] transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--text-heading)] shrink-0" />
              )}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('portal-section', 'login')}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 sm:px-4 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-heading)] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('portal-section', 'register')}
              className="group inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 sm:px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[#D4AF37]/65 ring-1 ring-[#D4AF37]/25 text-xs sm:text-[13px] font-bold tracking-[0.01em] shadow-[0_6px_18px_-6px_rgba(16,28,50,0.4)] hover:shadow-[0_10px_24px_-6px_rgba(212,175,55,0.45)] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-200 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <span>Create Account</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Luminous Editorial Hero (No Blue Background Box) */}
      <section
        id="hero-top"
        className="relative overflow-hidden border-b border-[var(--border-color)]/70 bg-[var(--bg-main)]"
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: heroAmbientGlow }}
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            {/* Left Editorial Typography & Actions */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-7 space-y-6"
            >
              <div className="flex items-center gap-3 text-xs font-mono tracking-[0.18em] text-[var(--text-secondary)]">
                <span>SAINT FATIMA INTERNATIONAL SCHOOL</span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-link)]">EGYPT</span>
              </div>

              <div className="flex items-start gap-4 sm:gap-5">
                <SchoolCrest size="lg" />
                <div className="min-w-0 space-y-1">
                  <h1
                    className="font-display font-bold tracking-tight text-[var(--text-heading)] leading-[1.02]"
                    style={{ fontSize: 'clamp(2.25rem, 5.2vw, 4.25rem)' }}
                  >
                    <span>YEAR 10</span>{' '}
                    <span className="editorial-outline-text">CLASS 10 D</span>
                  </h1>
                  <p className="font-mono text-xs sm:text-sm tracking-[0.16em] text-[var(--text-secondary)] pt-1">
                    IGCSE MAY/JUNE 2027 · COHORT ARCHIVE &amp; ACADEMIC HUB
                  </p>
                </div>
              </div>

              <div className="h-px max-w-lg bg-gradient-to-r from-[#D4AF37]/65 via-[var(--border-color)] to-transparent" />

              <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
                A dedicated home for Class 10 D — bringing together authentic classroom memories, live study groups, interactive quizzes, and the official 2027 examination countdown.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => scrollToSection('portal-section', 'login')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[#D4AF37]/40 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shadow-sm"
                >
                  <span>Sign In to Portal</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('portal-section', 'register')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-[var(--text-main)] border border-[var(--border-color)] text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                >
                  <span>Create Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('class-memories')}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs sm:text-sm font-medium text-[var(--text-link)] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>Class Memories ↓</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowIntro(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-heading)] transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>Replay Intro</span>
                </button>
              </div>
            </motion.div>

            {/* Right Editorial Exam Countdown Panel */}
            <motion.div
              id="countdown-panel"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-5 scroll-mt-24"
            >
              <div className="relative sfis-seasonal-surface rounded-2xl border p-5 sm:p-7 space-y-5 shadow-sm">
                <SeasonalSectionCornerAccents activeTheme={globalTheme} />
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-mono tracking-[0.16em] text-[var(--text-link)]">
                      IGCSE EXAMINATION COUNTDOWN
                    </div>
                    <h2 className="font-display text-base sm:text-lg font-bold text-[var(--text-heading)] mt-1 leading-snug">
                      {examConfig?.final_exam_label || 'Final IGCSE May/June 2027 Examinations'}
                    </h2>
                  </div>
                  <Calendar className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
                </div>

                {!countdown.configured ? (
                  <div className="space-y-3 sm:space-y-4">
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {['Days', 'Hours', 'Minutes', 'Seconds'].map((unit) => (
                        <div
                          key={unit}
                          className="rounded-xl bg-[var(--bg-secondary)]/65 border border-[var(--border-color)] py-3 px-1.5"
                        >
                          <div className="font-mono text-xl sm:text-2xl font-bold text-[var(--text-heading)] tabular-nums">
                            --
                          </div>
                          <div className="text-[10px] font-medium text-[var(--text-secondary)] mt-0.5">
                            {unit}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Official May/June 2027 examination start date is configured by the Class Administrator once published by the examination board.
                    </p>
                  </div>
                ) : countdown.reachedZero ? (
                  <div className="rounded-xl border border-[#D4AF37]/40 bg-[var(--bg-secondary)]/70 p-4 sm:p-5 text-center space-y-1.5">
                    <div className="font-display text-base sm:text-lg font-bold text-[var(--text-heading)]">
                      {examConfig?.final_exam_zero_message}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                      Target reached: {new Date(examConfig!.final_exam_target_iso).toLocaleString()}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { unit: 'Days', value: countdown.days },
                        { unit: 'Hours', value: countdown.hours },
                        { unit: 'Minutes', value: countdown.minutes },
                        { unit: 'Seconds', value: countdown.seconds },
                      ].map((block) => (
                        <div
                          key={block.unit}
                          className="rounded-xl bg-[var(--bg-secondary)]/70 border border-[var(--border-color)] py-3 px-1.5"
                        >
                          <div className="font-mono text-xl sm:text-2xl font-bold text-[var(--text-heading)] tabular-nums">
                            {String(block.value).padStart(2, '0')}
                          </div>
                          <div className="text-[10px] font-semibold text-[var(--text-link)] mt-0.5">
                            {block.unit}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      Official Start Target: {new Date(examConfig!.final_exam_target_iso).toLocaleString()}
                    </p>
                  </div>
                )}

                <div className="pt-4 border-t border-[var(--border-color)] grid grid-cols-3 gap-3 text-xs text-center sm:text-left">
                  <div>
                    <div className="font-display text-base sm:text-lg font-bold text-[var(--text-heading)] tabular-nums">7</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">Core Subjects</div>
                  </div>
                  <div>
                    <div className="font-display text-base sm:text-lg font-bold text-[var(--text-link)] tabular-nums">
                      10 D
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">Year 10 Cohort</div>
                  </div>
                  <div>
                    <div className="font-display text-base sm:text-lg font-bold text-[var(--text-heading)] tabular-nums">2027</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">May/June Session</div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Our Class Memories Editorial Scroll Gallery */}
      <ClassMemoriesGallery globalTheme={globalTheme} />

      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
        <SeasonalSectionDivider
          activeTheme={globalTheme}
          label={
            globalTheme === 'ramadan'
              ? 'Ramadan Mubarak · Class 10 D Portal'
              : globalTheme === 'christmas'
                ? 'Christmas Season · Class 10 D Portal'
                : globalTheme === 'birthday'
                  ? 'Birthday Edition · Class 10 D Portal'
                  : 'Student Portal & Curriculum'
          }
        />
      </div>

      {/* Main Content: Curriculum Overview & Student Portal Form */}
      <main
        id="portal-section"
        className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 scroll-mt-16"
      >
        <SeasonalThemeTransitionWrapper activeTheme={globalTheme} pageKey="portal" className="space-y-6">
          <AuthFestiveShowcase activeTheme={globalTheme} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Curriculum & Class Platform Capabilities */}
          <div id="curriculum-section" className="lg:col-span-5 space-y-6 scroll-mt-24">
            <div className="sfis-seasonal-surface rounded-2xl border p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-heading)]">
                    Year 10 Subjects &amp; Boards
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Official Class 10 D syllabus mapping for Egypt May/June 2027
                  </p>
                </div>
                <BookOpen className="w-4 h-4 text-[var(--text-link)] shrink-0" />
              </div>

              <div className="divide-y divide-[var(--border-color)]">
                {CLASS_SUBJECTS.map((subj) => (
                  <button
                    key={subj.code}
                    type="button"
                    onClick={() => scrollToSection('auth-form-card', 'login')}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-secondary)]/70 rounded-lg px-2 -mx-2 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: subj.color }}
                      />
                      <span className="text-sm font-medium text-[var(--text-main)] truncate">{subj.name}</span>
                    </div>
                    <span className="text-xs font-mono text-[var(--text-secondary)] tabular-nums shrink-0">
                      {subj.board} · {subj.code}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3.5">
              {[
                {
                  icon: HelpCircle,
                  title: 'Timed Pop Quizzes & Instant Grading',
                  desc: 'Practice MCQ, true/false, and short-answer assessments linked to class points and badges.',
                  accent: 'text-[var(--text-heading)]',
                },
                {
                  icon: Trophy,
                  title: 'Class 10 D Leaderboard & Badges',
                  desc: 'Earn points for completed homework, quiz mastery, and study group participation.',
                  accent: 'text-[#D4AF37]',
                },
                {
                  icon: Sparkles,
                  title: 'Material-Grounded AI Tutor',
                  desc: 'Ask syllabus questions and generate revision notes directly from uploaded PDFs.',
                  accent: 'text-purple-600 dark:text-purple-400',
                },
                {
                  icon: Users,
                  title: 'Live Study Groups & Timetables',
                  desc: 'Real-time classmate collaboration, file sharing, live homework countdowns, and exams.',
                  accent: 'text-[var(--text-link)]',
                },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <button
                    key={feat.title}
                    type="button"
                    onClick={() => scrollToSection('auth-form-card', 'login')}
                    className="text-left rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] hover:border-[#D4AF37]/70 p-4 flex items-start gap-3.5 transition-colors shadow-sm"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-center shrink-0">
                      <Icon className={`w-4 h-4 ${feat.accent}`} />
                    </div>
                    <div className="min-w-0">
                      <div className="font-display text-sm font-semibold text-[var(--text-main)]">{feat.title}</div>
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                        {feat.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Column: Student Authentication Card */}
          <div id="auth-form-card" className="lg:col-span-7 scroll-mt-24">
            <div className="relative sfis-seasonal-surface border rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
              <SeasonalSectionCornerAccents activeTheme={globalTheme} />
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-color)] pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[var(--text-heading)]">
                    {mode === 'login' ? 'Sign In to Portal' : 'Create Student Account'}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    {mode === 'login'
                      ? 'YEAR 10 – CLASS 10 D · Students, Admins & Super Administrator'
                      : 'YEAR 10 – CLASS 10 D · Official Student Registration'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => scrollToSection('hero-top')}
                    className="hidden sm:inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-heading)] transition-colors py-1 px-2.5 rounded-lg hover:bg-[var(--bg-secondary)]"
                  >
                    <span>↑ Public Site</span>
                  </button>
                  <div className="flex items-center gap-1 p-1 bg-[var(--bg-secondary)] rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError('');
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError('');
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        mode === 'register'
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      Register
                    </button>
                  </div>
                </div>
              </div>

              {error && (
                <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {notice && (
                <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-700 dark:text-blue-300">
                  {notice}
                </div>
              )}

              {pendingLinkConflict ? (
                <div className="rounded-2xl border border-[#D4AF37]/50 bg-[var(--bg-secondary)]/55 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-heading)] flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
                        <span>Link Apple ID to Existing Account</span>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                        We found an existing Class 10 D profile for{' '}
                        <span className="font-mono font-semibold text-[var(--text-main)]">
                          {pendingLinkConflict.email || 'this verified email'}
                        </span>
                        . Verify your original sign-in method once to merge Apple access cleanly—your student number, points, badges, and saved work stay intact.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingLinkConflict(null);
                        setLinkPasswordInput('');
                        setError('');
                        setNotice('');
                      }}
                      className="text-xs font-medium text-[var(--text-link)] hover:underline shrink-0"
                    >
                      Cancel
                    </button>
                  </div>

                  {pendingLinkConflict.firebaseCredential &&
                    pendingLinkConflict.existingMethods.includes('google.com') && (
                      <button
                        type="button"
                        disabled={linkSubmitting}
                        onClick={() => void handleConfirmLinkWithGoogle()}
                        className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] hover:bg-[var(--bg-card)] text-[var(--text-main)] text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                      >
                        <span>{linkSubmitting ? 'Verifying & Linking...' : 'Verify with Google & Link Apple'}</span>
                      </button>
                    )}

                  {(pendingLinkConflict.existingMethods.includes('password') ||
                    pendingLinkConflict.firebaseIdToken ||
                    pendingLinkConflict.directAppleToken) && (
                    <form onSubmit={handleConfirmLinkWithPassword} className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                          Existing Account Password for {pendingLinkConflict.email}
                        </label>
                        <input
                          type="password"
                          required
                          value={linkPasswordInput}
                          onChange={(e) => setLinkPasswordInput(e.target.value)}
                          placeholder="Enter your existing password to confirm ownership"
                          className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={linkSubmitting || !linkPasswordInput}
                        className="w-full py-2.5 px-4 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors disabled:opacity-60"
                      >
                        {linkSubmitting ? 'Linking Apple Account...' : 'Verify Password & Link Apple Account'}
                      </button>
                    </form>
                  )}
                </div>
              ) : pendingFirebaseToken || pendingDirectAppleToken ? (
                <form onSubmit={handleGoogleProfileCompletion} className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
                        {pendingIsSuperAdmin
                          ? 'Primary Super Administrator Verified'
                          : `${pendingProviderLabel} Account Verified`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingFirebaseToken('');
                          setPendingDirectAppleToken('');
                          setPendingFirebaseEmail('');
                          setPendingIsPrivateRelay(false);
                          setPendingIsSuperAdmin(false);
                          setNotice('');
                        }}
                        className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="text-xs text-blue-800 dark:text-blue-300 font-mono truncate">
                      {pendingFirebaseEmail}
                    </p>
                    {pendingIsPrivateRelay && (
                      <p className="text-[11px] text-blue-700 dark:text-blue-300">
                        Apple Private Email Relay active — your personal Apple email remains completely private.
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Full Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Enter your full name"
                        className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Class Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={className}
                        onChange={(e) => setClassName(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Date of Birth (Protected) *
                      </label>
                      <input
                        type="date"
                        required
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                        className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Age (Calculated from Date of Birth)
                      </label>
                      <div className="px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 text-[var(--text-main)]">
                        {computedAge !== null ? `${computedAge} years` : 'Select date of birth'}
                      </div>
                    </div>
                  </div>

                  <EgyptianPhoneInput
                    id="google-complete-phone"
                    label="Egyptian Mobile Number (Private)"
                    countryCode={countryCode}
                    onCountryCodeChange={setCountryCode}
                    value={phone}
                    onChange={setPhone}
                    required
                  />

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                      Personal Description / About Me
                    </label>
                    <textarea
                      rows={2}
                      value={aboutMe}
                      onChange={(e) => setAboutMe(e.target.value)}
                      placeholder="Target IGCSE subjects, study goals, or hobbies..."
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={googleLoading || appleLoading}
                    className="w-full py-2.5 px-4 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 text-[var(--btn-primary-text)] border border-[#D4AF37]/40 text-sm font-semibold transition-colors"
                  >
                    {googleLoading || appleLoading
                      ? 'Completing Profile...'
                      : pendingIsSuperAdmin
                      ? 'Activate Primary Super Admin Account'
                      : `Complete ${pendingProviderLabel} Registration`}
                  </button>
                </form>
              ) : (
                <>
                  <div className="space-y-3">
                      {bootstrap?.providers?.googleSignInEnabled !== false && (
                        <button
                          type="button"
                          onClick={() => void handleGoogleSignIn()}
                          disabled={googleLoading || appleLoading || passkeyLoading || loading}
                          className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] hover:bg-[var(--bg-secondary)]/70 text-[var(--text-main)] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="#4285F4"
                              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                            />
                            <path
                              fill="#34A853"
                              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                            />
                          </svg>
                          <span>{googleLoading ? 'Verifying with Google...' : 'Continue with Google'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleAppleSignIn()}
                        disabled={googleLoading || appleLoading || passkeyLoading || loading}
                        className="w-full py-2.5 px-4 rounded-xl border border-black/20 dark:border-white/20 bg-black text-white hover:bg-zinc-900 dark:bg-white dark:text-black dark:hover:bg-zinc-100 text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
                      >
                        <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 5.75c.67-.82 1.12-1.96.99-3.1-.97.04-2.16.65-2.86 1.47-.62.72-1.16 1.89-1 3.02 1.08.08 2.18-.57 2.87-1.39Z" />
                        </svg>
                        <span>{appleLoading ? 'Verifying with Apple...' : 'Continue with Apple'}</span>
                      </button>

                      {appleSetupGuideOpen && (
                        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5 leading-relaxed">
                          <div className="font-semibold">
                            External Apple Developer &amp; Firebase Console Setup Required
                          </div>
                          <p>
                            Apple OAuth is wired in both Firebase and the server, but external Apple credentials have not yet been added to Firebase project{' '}
                            <span className="font-mono">{bootstrap?.providers?.projectId || 'hopeful-cinema-nlw5c'}</span>.
                          </p>
                          <ul className="list-disc pl-4 space-y-0.5 font-mono text-[10px]">
                            <li>Apple Developer Services ID, Team ID, Key ID &amp; .p8 Private Key</li>
                            <li>
                              Firebase Apple Callback:{' '}
                              {bootstrap?.providers?.appleDiagnostics?.firebaseAppleCallbackUrl ||
                                'https://hopeful-cinema-n1w5c.firebaseapp.com/__/auth/handler'}
                            </li>
                            <li>
                              Or set server env vars: APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY
                            </li>
                          </ul>
                        </div>
                      )}

                      {bootstrap?.providers?.passkeysEnabled === true && isWebAuthnSupported() && (
                        <button
                          type="button"
                          onClick={() => void handlePasskeySignIn()}
                          disabled={googleLoading || appleLoading || passkeyLoading || loading}
                          className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-card)] text-[var(--text-main)] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60 shadow-xs"
                        >
                          <ShieldCheck className="w-4 h-4 text-[var(--text-link)] shrink-0" />
                          <span>{passkeyLoading ? 'Verifying Passkey...' : 'Sign in with Passkey (WebAuthn)'}</span>
                        </button>
                      )}

                      <div className="flex items-center gap-3 pt-1">
                        <div className="h-px flex-1 bg-[var(--border-color)]" />
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          OR USE EMAIL & PASSWORD
                        </span>
                        <div className="h-px flex-1 bg-[var(--border-color)]" />
                      </div>
                  </div>

              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-main)] mb-1.5">
                      Email address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-3" />
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="student@school.edu.eg"
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-main)] mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-3" />
                      <input
                        type={showPw ? 'text' : 'password'}
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-9 pr-10 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((v) => !v)}
                        className="absolute right-3 top-2.5 text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                      >
                        {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 text-[var(--btn-primary-text)] border border-[#D4AF37]/40 text-sm font-semibold transition-colors"
                  >
                    {loading ? 'Signing in...' : 'Sign In to Class 10 D'}
                  </button>


                </form>
              )}

              {mode === 'register' && (
                <form onSubmit={handleRegister} className="space-y-4">

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Full Name *
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-3" />
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Enter your full name"
                          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Class Name *
                      </label>
                      <div className="relative">
                        <BookOpen className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-2.5" />
                        <input
                          type="text"
                          required
                          value={className}
                          onChange={(e) => setClassName(e.target.value)}
                          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Email Address (Private) *
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-3" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="student@email.com"
                          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Password (8+ chars) *
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create a strong password"
                        className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Date of Birth (Protected) *
                      </label>
                      <div className="relative">
                        <Calendar className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-2.5 pointer-events-none" />
                        <input
                          type="date"
                          required
                          value={dateOfBirth}
                          onChange={(e) => setDateOfBirth(e.target.value)}
                          className="w-full pl-9 pr-2 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                        Age (Calculated from Date of Birth)
                      </label>
                      <div className="px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 text-[var(--text-main)]">
                        {computedAge !== null ? `${computedAge} years` : 'Select date of birth'}
                      </div>
                    </div>
                  </div>

                  <EgyptianPhoneInput
                    id="register-phone"
                    label="Egyptian Mobile Number (Private)"
                    countryCode={countryCode}
                    onCountryCodeChange={setCountryCode}
                    value={phone}
                    onChange={setPhone}
                    required
                  />


                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[var(--text-main)]">
                      Profile Picture
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      <img
                        src={avatarUrl}
                        alt="Selected student avatar"
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-xl object-cover border border-[var(--border-color)]"
                      />
                      {PRESET_AVATARS.map((preset) => (
                        <button
                          key={preset.url}
                          type="button"
                          onClick={() => setAvatarUrl(preset.url)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            avatarUrl === preset.url
                              ? 'border-[var(--accent-primary)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                              : 'border-[var(--border-color)] hover:bg-[var(--bg-secondary)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-color)] hover:bg-[var(--bg-secondary)] cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{uploadingAvatar ? 'Uploading...' : 'Upload Photo'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleAvatarSelect}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-main)] mb-1">
                      Personal Description / About Me
                    </label>
                    <textarea
                      rows={2}
                      value={aboutMe}
                      onChange={(e) => setAboutMe(e.target.value)}
                      placeholder="Target IGCSE subjects, study goals, or hobbies..."
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || uploadingAvatar}
                    className="w-full py-2.5 px-4 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 text-[var(--btn-primary-text)] border border-[#D4AF37]/40 text-sm font-semibold transition-colors"
                  >
                    {loading ? 'Creating Account...' : 'Complete Student Registration'}
                  </button>
                </form>
              )}
                </>
              )}
            </div>
          </div>
          </div>
        </SeasonalThemeTransitionWrapper>
      </main>

      {/* Footer Strip */}
      <footer className="sfis-seasonal-surface border-t py-5 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--text-secondary)]">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-[#D4AF37]" />
            <span>
              YEAR 10 – CLASS 10 D · SAINT FATIMA INTERNATIONAL SCHOOL · IGCSE MAY/JUNE 2027 · EGYPT
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
