import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

function buildGoogleProvider(forceConsent = false): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: forceConsent ? 'consent select_account' : 'select_account',
  });
  return provider;
}

// Keep Workspace OAuth access tokens strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let connectedGoogleEmail: string | null = null;
let isSigningIn = false;

type TokenListener = (token: string | null, googleEmail: string | null) => void;
const listeners = new Set<TokenListener>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(cachedAccessToken, connectedGoogleEmail);
  }
}

export function subscribeWorkspaceAuth(listener: TokenListener): () => void {
  listeners.add(listener);
  listener(cachedAccessToken, connectedGoogleEmail);
  return () => {
    listeners.delete(listener);
  };
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        connectedGoogleEmail = null;
        notifyListeners();
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      connectedGoogleEmail = null;
      notifyListeners();
      onAuthFailure?.();
    }
  });
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function getConnectedGoogleEmail(): string | null {
  return connectedGoogleEmail;
}

export function clearWorkspaceToken(): void {
  cachedAccessToken = null;
  connectedGoogleEmail = null;
  notifyListeners();
}

export async function googleSignIn(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const provider = buildGoogleProvider(false);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in succeeded, but no Workspace access token was returned.');
    }
    cachedAccessToken = credential.accessToken;
    connectedGoogleEmail = result.user.email || null;
    notifyListeners();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function connectGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const currentUser = auth.currentUser;
    const provider = buildGoogleProvider(true);

    if (!currentUser) {
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to get Google Workspace access token.');
      }
      cachedAccessToken = credential.accessToken;
      connectedGoogleEmail = result.user.email || null;
      notifyListeners();
      return { user: result.user, accessToken: cachedAccessToken };
    }

    const hasGoogleProvider = currentUser.providerData.some(
      (p) => p.providerId === 'google.com'
    );

    if (hasGoogleProvider) {
      const result = await reauthenticateWithPopup(currentUser, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to refresh Google Workspace access token.');
      }
      cachedAccessToken = credential.accessToken;
      connectedGoogleEmail = result.user.email || currentUser.email || null;
      notifyListeners();
      return { user: result.user, accessToken: cachedAccessToken };
    }

    try {
      const result = await linkWithPopup(currentUser, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to retrieve Google Sheets access token after linking.');
      }
      cachedAccessToken = credential.accessToken;
      connectedGoogleEmail = result.user.email || currentUser.email || null;
      notifyListeners();
      return { user: result.user, accessToken: cachedAccessToken };
    } catch (linkError) {
      const code =
        typeof linkError === 'object' && linkError !== null && 'code' in linkError
          ? String((linkError as { code: unknown }).code)
          : '';
      if (code === 'auth/provider-already-linked') {
        const result = await reauthenticateWithPopup(currentUser, provider);
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (!credential?.accessToken) {
          throw new Error('Failed to retrieve Google Workspace access token.');
        }
        cachedAccessToken = credential.accessToken;
        connectedGoogleEmail = result.user.email || currentUser.email || null;
        notifyListeners();
        return { user: result.user, accessToken: cachedAccessToken };
      }
      if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
        throw new Error(
          `That Google account is already registered separately. Please select the Google account matching ${currentUser.email || 'your Wayfare email'}, or sign out and click "Sign in with Google".`
        );
      }
      throw linkError;
    }
  } finally {
    isSigningIn = false;
  }
}
