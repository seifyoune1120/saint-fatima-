import { apiRequest } from './api';
import type { UserProfile } from '../types';

function base64UrlToUint8Array(base64url: string): Uint8Array {
  const clean = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const binary = atob(clean + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export interface EnrolledPasskey {
  id: string;
  credential_id: string;
  device_name: string;
  counter: number;
  created_at: string;
  last_used_at: string | null;
}

export async function listEnrolledPasskeys(): Promise<EnrolledPasskey[]> {
  const res = await apiRequest<{ credentials: EnrolledPasskey[] }>('/api/auth/webauthn/credentials');
  return res.credentials || [];
}

export async function deleteEnrolledPasskey(id: string): Promise<void> {
  await apiRequest(`/api/auth/webauthn/credentials/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function registerPasskeyWithServer(deviceName?: string): Promise<{
  id: string;
  credentialId: string;
  deviceName: string;
  createdAt: string;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys (WebAuthn) are not supported in this browser context.');
  }

  const opts = await apiRequest<{
    challenge: string;
    rp: { id: string; name: string };
    user: { id: string; name: string; displayName: string };
    pubKeyCredParams: PublicKeyCredentialParameters[];
    timeout: number;
    attestation: AttestationConveyancePreference;
    authenticatorSelection: AuthenticatorSelectionCriteria;
    excludeCredentials: Array<{ id: string; type: 'public-key' }>;
  }>('/api/auth/webauthn/register/options', {
    method: 'POST',
  });

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
      rp: opts.rp,
      user: {
        id: base64UrlToUint8Array(opts.user.id) as BufferSource,
        name: opts.user.name,
        displayName: opts.user.displayName,
      },
      pubKeyCredParams: opts.pubKeyCredParams,
      timeout: opts.timeout,
      attestation: opts.attestation,
      authenticatorSelection: opts.authenticatorSelection,
      excludeCredentials: (opts.excludeCredentials || []).map((c) => ({
        id: base64UrlToUint8Array(c.id) as BufferSource,
        type: 'public-key',
      })),
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Passkey registration was cancelled.');
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : undefined;

  const verifyRes = await apiRequest<{
    credential: { id: string; credentialId: string; deviceName: string; createdAt: string };
  }>('/api/auth/webauthn/register/verify', {
    method: 'POST',
    body: JSON.stringify({
      clientDataJSON: arrayBufferToBase64Url(response.clientDataJSON),
      attestationObject: arrayBufferToBase64Url(response.attestationObject),
      transports,
      deviceName: deviceName || 'Browser Passkey',
    }),
  });

  return verifyRes.credential;
}

export async function authenticatePasskeyWithServer(emailHint?: string): Promise<{
  token: string;
  user: UserProfile;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys (WebAuthn) are not supported in this browser context.');
  }

  const opts = await apiRequest<{
    challenge: string;
    rpId: string;
    timeout: number;
    userVerification: UserVerificationRequirement;
    allowCredentials: Array<{ id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }>;
  }>('/api/auth/webauthn/login/options', {
    method: 'POST',
    body: JSON.stringify({ email: emailHint || undefined }),
  });

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
      rpId: opts.rpId,
      timeout: opts.timeout,
      userVerification: opts.userVerification,
      ...(opts.allowCredentials?.length
        ? {
            allowCredentials: opts.allowCredentials.map((c) => ({
              id: base64UrlToUint8Array(c.id) as BufferSource,
              type: 'public-key',
              ...(c.transports ? { transports: c.transports } : {}),
            })),
          }
        : {}),
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error('Passkey sign-in was cancelled.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  return apiRequest<{ token: string; user: UserProfile }>('/api/auth/webauthn/login/verify', {
    method: 'POST',
    body: JSON.stringify({
      credentialId: arrayBufferToBase64Url(assertion.rawId),
      clientDataJSON: arrayBufferToBase64Url(response.clientDataJSON),
      authenticatorData: arrayBufferToBase64Url(response.authenticatorData),
      signature: arrayBufferToBase64Url(response.signature),
    }),
  });
}
