import { doc, getDoc } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  saveFileBlobFallbackToFirestore,
  saveUploadedFileToFirestore,
  toSafeFirestoreId,
} from './cloudPersistence';
import { auth, db, forceRefreshFirebaseIdToken, getActiveFirebaseIdToken, storage } from './firebase';

// In-memory session token (kept strictly in JS memory, never in localStorage/sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  category?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, category?: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.category = category;
    this.data = data;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  allowTokenRetry = true
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (!headers.has('X-Firebase-Id-Token')) {
    const fbToken = await getActiveFirebaseIdToken();
    if (fbToken) {
      headers.set('X-Firebase-Id-Token', fbToken);
    }
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof data === 'object' && data ? (data as Record<string, unknown>) : null;
    const errCode = errObj && typeof errObj.code === 'string' ? errObj.code : undefined;
    const errCategory = errObj && typeof errObj.category === 'string' ? errObj.category : undefined;
    const msg =
      errObj && 'error' in errObj
        ? String(errObj.error)
        : `Request failed (${res.status})`;

    // Automatically refresh an expired Firebase ID token once and retry
    if (res.status === 401 && errCode === 'token_expired' && allowTokenRetry) {
      const refreshedToken = await forceRefreshFirebaseIdToken();
      if (refreshedToken) {
        const retryHeaders = new Headers(options.headers || {});
        if (retryHeaders.has('Authorization') && path === '/api/auth/firebase') {
          retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
        }
        retryHeaders.set('X-Firebase-Id-Token', refreshedToken);
        return apiRequest<T>(path, { ...options, headers: retryHeaders }, false);
      }
    }

    throw new ApiError(msg, res.status, errCode, errCategory, errObj ?? undefined);
  }

  return data as T;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function uploadFile(file: File): Promise<{
  fileId?: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  extractedText: string;
  storageProvider?: 'firebase_storage' | 'firestore_fallback' | 'server_uploads';
}> {
  const form = new FormData();
  form.append('file', file);
  const uploaded = await apiRequest<{
    fileId: string;
    fileName: string;
    storagePath: string;
    fileUrl: string;
    mimeType: string;
    size: number;
    extractedText: string;
  }>('/api/upload', {
    method: 'POST',
    body: form,
  });

  let finalUrl = uploaded.fileUrl;
  let storageProvider: 'firebase_storage' | 'firestore_fallback' | 'server_uploads' = 'server_uploads';
  let storagePath = uploaded.storagePath || uploaded.fileUrl.replace('/api/files/', '');

  if (auth.currentUser && !auth.currentUser.isAnonymous && uploaded.fileId) {
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const cloudPath = `class-10-d/uploads/${uploaded.fileId}/${safeName}`;
      const fRef = storageRef(storage, cloudPath);
      await uploadBytes(fRef, file, { contentType: file.type || 'application/octet-stream' });
      const downloadUrl = await getDownloadURL(fRef);
      finalUrl = downloadUrl;
      storageProvider = 'firebase_storage';
      storagePath = cloudPath;
      await apiRequest(`/api/uploaded-files/${encodeURIComponent(uploaded.fileId)}/cloud`, {
        method: 'PATCH',
        body: JSON.stringify({
          downloadUrl,
          storagePath: uploaded.storagePath,
          storageProvider: 'firebase_storage',
        }),
      }).catch(() => {});
    } catch {
      // Fallback for small files when Storage bucket is not yet initialized in Firebase Console
      if (file.size <= 480_000) {
        try {
          const base64Data = await fileToBase64(file);
          if (base64Data.length <= 700_000) {
            await saveFileBlobFallbackToFirestore({
              fileId: uploaded.fileId,
              mimeType: uploaded.mimeType || 'application/octet-stream',
              base64Data,
            });
            storageProvider = 'firestore_fallback';
            await apiRequest(`/api/uploaded-files/${encodeURIComponent(uploaded.fileId)}/cloud`, {
              method: 'PATCH',
              body: JSON.stringify({
                downloadUrl: uploaded.fileUrl,
                storagePath: uploaded.storagePath,
                storageProvider: 'firestore_fallback',
              }),
            }).catch(() => {});
          }
        } catch {
          // keep server_uploads
        }
      }
    }

    await saveUploadedFileToFirestore({
      fileId: uploaded.fileId,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType || 'application/octet-stream',
      sizeBytes: uploaded.size,
      storagePath,
      downloadUrl: finalUrl,
      storageProvider,
      isDeleted: false,
    }).catch(() => {});
  }

  return {
    ...uploaded,
    fileUrl: finalUrl,
    storageProvider,
  };
}

export async function uploadCommunityFileWithProgress(
  file: File | Blob,
  fileName: string,
  kind: 'file' | 'voice',
  onProgress?: (percent: number) => void,
  groupId = 'main_10d'
): Promise<{
  fileId: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  category: 'image' | 'pdf' | 'word' | 'powerpoint' | 'excel' | 'document';
  groupId?: string;
  storageProvider?: 'firebase_storage' | 'firestore_fallback' | 'server_uploads';
}> {
  const fbToken = await getActiveFirebaseIdToken();
  const safeGroupId = groupId || 'main_10d';

  const uploaded = await new Promise<{
    fileId: string;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    size: number;
    category: 'image' | 'pdf' | 'word' | 'powerpoint' | 'excel' | 'document';
    groupId?: string;
  }>((resolve, reject) => {
    const form = new FormData();
    form.append('file', file, fileName);
    form.append('kind', kind);
    form.append('groupId', safeGroupId);

    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `/api/class-community/upload?groupId=${encodeURIComponent(safeGroupId)}`,
      true
    );
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }
    if (fbToken) {
      xhr.setRequestHeader('X-Firebase-Id-Token', fbToken);
    }
    xhr.setRequestHeader('X-Community-Group-Id', safeGroupId);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.min(85, Math.round((evt.loaded / evt.total) * 85)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(90);
          resolve(parsed);
        } else {
          reject(new ApiError(parsed.error || `Upload failed (${xhr.status})`, xhr.status));
        }
      } catch {
        reject(new ApiError(`Upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error while uploading file.', 0));
    };

    xhr.send(form);
  });

  let downloadUrl = uploaded.fileUrl;
  let storageProvider: 'firebase_storage' | 'firestore_fallback' | 'server_uploads' = 'server_uploads';
  let storagePath = `community/${safeGroupId}/${uploaded.fileId}`;

  if (auth.currentUser && !auth.currentUser.isAnonymous && uploaded.fileId) {
    try {
      const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const cloudPath = `class-10-d/community/${safeGroupId}/${uploaded.fileId}/${safeName}`;
      const fRef = storageRef(storage, cloudPath);
      await uploadBytes(fRef, file, {
        contentType: uploaded.mimeType || 'application/octet-stream',
      });
      downloadUrl = await getDownloadURL(fRef);
      storageProvider = 'firebase_storage';
      storagePath = cloudPath;
      await apiRequest(`/api/uploaded-files/${encodeURIComponent(uploaded.fileId)}/cloud`, {
        method: 'PATCH',
        body: JSON.stringify({
          downloadUrl,
          storagePath: cloudPath,
          storageProvider: 'firebase_storage',
        }),
      }).catch(() => {});
    } catch {
      if (file.size <= 480_000) {
        try {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          const base64Data = btoa(binary);
          if (base64Data.length <= 700_000) {
            await saveFileBlobFallbackToFirestore({
              fileId: uploaded.fileId,
              mimeType: uploaded.mimeType || 'application/octet-stream',
              base64Data,
            });
            storageProvider = 'firestore_fallback';
            await apiRequest(`/api/uploaded-files/${encodeURIComponent(uploaded.fileId)}/cloud`, {
              method: 'PATCH',
              body: JSON.stringify({
                downloadUrl: uploaded.fileUrl,
                storagePath,
                storageProvider: 'firestore_fallback',
              }),
            }).catch(() => {});
          }
        } catch {
          // keep server_uploads
        }
      }
    }

    await saveUploadedFileToFirestore({
      fileId: uploaded.fileId,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType || 'application/octet-stream',
      sizeBytes: uploaded.size,
      storagePath,
      downloadUrl,
      storageProvider,
      isDeleted: false,
    }).catch(() => {});
  }

  onProgress?.(100);
  return {
    ...uploaded,
    storageProvider,
  };
}

const authenticatedBlobCache = new Map<string, string>();

async function resolveCommunityFallbackUrlFromFirestore(fileUrl: string): Promise<string | null> {
  const match = fileUrl.match(/\/api\/class-community\/files\/([^/?#]+)/);
  if (!match || !auth.currentUser || auth.currentUser.isAnonymous) return null;
  const fileId = toSafeFirestoreId(decodeURIComponent(match[1]));
  try {
    const metaSnap = await getDoc(doc(db, 'uploadedFiles', fileId));
    if (metaSnap.exists()) {
      const data = metaSnap.data();
      const cloudUrl = String(data.downloadUrl || '');
      if (/^https:\/\//i.test(cloudUrl)) {
        return cloudUrl;
      }
    }
    const blobSnap = await getDoc(doc(db, 'fileBlobs', fileId));
    if (blobSnap.exists()) {
      const b = blobSnap.data();
      const base64 = String(b.base64Data || '');
      if (base64) {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: String(b.mimeType || 'application/octet-stream') });
        return URL.createObjectURL(blob);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchAuthenticatedBlobUrl(fileUrl: string): Promise<string> {
  if (!fileUrl) return '';
  if (!fileUrl.startsWith('/api/class-community/files/')) {
    return fileUrl;
  }
  const cached = authenticatedBlobCache.get(fileUrl);
  if (cached) return cached;

  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const fbToken = await getActiveFirebaseIdToken();
  if (fbToken) {
    headers.set('X-Firebase-Id-Token', fbToken);
  }
  try {
    const res = await fetch(fileUrl, { headers });
    if (res.ok) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      authenticatedBlobCache.set(fileUrl, objUrl);
      return objUrl;
    }
    if (res.status === 403) {
      throw new ApiError('Access to this file is restricted.', 403);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) throw err;
  }

  const cloudUrl = await resolveCommunityFallbackUrlFromFirestore(fileUrl);
  if (cloudUrl) {
    authenticatedBlobCache.set(fileUrl, cloudUrl);
    return cloudUrl;
  }
  throw new ApiError('Failed to load protected file.', 404);
}

export async function downloadAuthenticatedCommunityFile(fileUrl: string, fileName: string): Promise<void> {
  const separator = fileUrl.includes('?') ? '&' : '?';
  const targetUrl = fileUrl.startsWith('/api/class-community/files/')
    ? `${fileUrl}${separator}download=1`
    : fileUrl;
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const fbToken = await getActiveFirebaseIdToken();
  if (fbToken) {
    headers.set('X-Firebase-Id-Token', fbToken);
  }
  const res = await fetch(targetUrl, { headers });
  if (res.ok) {
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    return;
  }
  if (res.status === 403) {
    throw new ApiError('Access to this file is restricted.', 403);
  }
  const cloudUrl = await resolveCommunityFallbackUrlFromFirestore(fileUrl);
  if (cloudUrl) {
    const a = document.createElement('a');
    a.href = cloudUrl;
    a.download = fileName || 'download';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  throw new ApiError('Unable to download file.', res.status);
}

export function formatCountdown(deadlineDate: string, deadlineTime: string, nowMs: number): {
  label: string;
  urgent: boolean;
  overdue: boolean;
} {
  const target = new Date(`${deadlineDate}T${deadlineTime || '23:59'}:00`).getTime();
  if (Number.isNaN(target)) {
    return { label: 'Invalid date', urgent: false, overdue: false };
  }
  const diff = target - nowMs;
  if (diff <= 0) {
    const abs = Math.abs(diff);
    const hrs = Math.floor(abs / 3600_000);
    const days = Math.floor(hrs / 24);
    return {
      label: days > 0 ? `${days}d ${hrs % 24}h overdue` : `${hrs}h overdue`,
      urgent: true,
      overdue: true,
    };
  }
  const days = Math.floor(diff / 86400_000);
  const hours = Math.floor((diff % 86400_000) / 3600_000);
  const mins = Math.floor((diff % 3600_000) / 60_000);
  const secs = Math.floor((diff % 60_000) / 1000);

  if (days > 0) {
    return {
      label: `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`,
      urgent: days === 0,
      overdue: false,
    };
  }
  return {
    label: `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`,
    urgent: true,
    overdue: false,
  };
}

export function formatShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatMonthDay(mmdd: string | null): string {
  if (!mmdd || !mmdd.includes('-')) return 'Hidden';
  const [m, d] = mmdd.split('-').map(Number);
  const date = new Date(2027, (m || 1) - 1, d || 1);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
}
