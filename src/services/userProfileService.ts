import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { AuthUser } from '../types/navigation';

interface PendingProfileDraft {
  name?: string;
  homeAirport?: string;
}

const PENDING_PROFILE_PREFIX = 'wayfare_pending_profile_';

export function savePendingProfileDraft(
  email: string,
  draft: PendingProfileDraft
): void {
  try {
    window.localStorage.setItem(
      `${PENDING_PROFILE_PREFIX}${email.toLowerCase()}`,
      JSON.stringify(draft)
    );
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}

export function consumePendingProfileDraft(
  email: string
): PendingProfileDraft | null {
  try {
    const key = `${PENDING_PROFILE_PREFIX}${email.toLowerCase()}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    window.localStorage.removeItem(key);
    return JSON.parse(raw) as PendingProfileDraft;
  } catch {
    return null;
  }
}

export async function syncVerifiedUserProfile(
  firebaseUser: User
): Promise<AuthUser> {
  const email = (firebaseUser.email || '').trim().toLowerCase();
  const draft = email ? consumePendingProfileDraft(email) : null;
  const fallbackName = email ? email.split('@')[0] : 'Traveller';
  const resolvedName = (
    firebaseUser.displayName ||
    draft?.name ||
    fallbackName
  )
    .trim()
    .slice(0, 100);

  const docPath = `users/${firebaseUser.uid}`;
  const userRef = doc(db, 'users', firebaseUser.uid);

  let snapshot;
  try {
    snapshot = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  if (!snapshot.exists()) {
    const payload: Record<string, unknown> = {
      uid: firebaseUser.uid,
      name: resolvedName,
      email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (draft?.homeAirport) {
      payload.homeAirport = draft.homeAirport.trim().toUpperCase().slice(0, 10);
    }

    try {
      await setDoc(userRef, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }

    return {
      name: resolvedName,
      email,
      homeAirport: draft?.homeAirport,
    };
  }

  const data = snapshot.data();
  const existingName =
    typeof data.name === 'string' && data.name.trim()
      ? data.name.trim()
      : resolvedName;
  const existingAirport =
    typeof data.homeAirport === 'string' && data.homeAirport.trim()
      ? data.homeAirport.trim()
      : draft?.homeAirport;

  if (draft?.homeAirport && !data.homeAirport) {
    try {
      await updateDoc(userRef, {
        homeAirport: draft.homeAirport.trim().toUpperCase().slice(0, 10),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  }

  return {
    name: existingName,
    email,
    homeAirport: existingAirport,
  };
}

export async function updateCurrentUserProfile(updates: {
  name: string;
  homeAirport?: string;
}): Promise<AuthUser> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('No authenticated user session found.');
  }

  const docPath = `users/${currentUser.uid}`;
  const cleanName = updates.name.trim().slice(0, 100);
  const cleanAirport = (updates.homeAirport || '').trim().toUpperCase().slice(0, 10);

  try {
    await updateDoc(doc(db, 'users', currentUser.uid), {
      name: cleanName,
      homeAirport: cleanAirport,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }

  return {
    name: cleanName,
    email: (currentUser.email || '').trim().toLowerCase(),
    homeAirport: cleanAirport || undefined,
  };
}
