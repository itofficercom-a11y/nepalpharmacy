import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOutFirebase = () => signOut(auth);

// In-memory bearer session token for Staff/Owner password login (never stored in localStorage/sessionStorage)
let inMemoryStaffToken: string | null = null;

export function setStaffSessionToken(token: string | null) {
  inMemoryStaffToken = token;
}

export function getStaffSessionToken(): string | null {
  return inMemoryStaffToken;
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  if (code === 'auth/popup-blocked') {
    return 'Google sign-in popup was blocked by your browser. Please allow popups for this site, or sign in with your Owner password below.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in window was closed before completing sign-in. Please try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain is not authorized for Google popup sign-in. Please sign in with your Owner password or contact the administrator.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while contacting Google authentication. Check your internet connection and try again.';
  }
  return err instanceof Error ? err.message : 'Google sign-in failed. Please try again.';
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const buildHeaders = (token: string): Headers => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return headers;
  };

  if (inMemoryStaffToken) {
    return fetch(input, { ...init, headers: buildHeaders(inMemoryStaffToken) });
  }

  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }

  const token = await user.getIdToken();
  const res = await fetch(input, { ...init, headers: buildHeaders(token) });

  // Retry once with a force-refreshed Firebase ID token if a stale token returned 401
  if (res.status === 401 && !inMemoryStaffToken && auth.currentUser) {
    const freshToken = await auth.currentUser.getIdToken(true);
    return fetch(input, { ...init, headers: buildHeaders(freshToken) });
  }

  return res;
}
