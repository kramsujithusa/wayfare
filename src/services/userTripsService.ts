import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';

export type TripStatus = 'planning' | 'booked';

export interface SavedTripRecord {
  id: string;
  uid: string;
  destination: string;
  originAirport: string;
  maxFlightUsd: number;
  maxHostelUsd: number;
  targetMonth: string;
  notes: string;
  status: TripStatus;
  createdAtMs: number;
}

export interface CreateTripInput {
  destination: string;
  originAirport: string;
  maxFlightUsd: number;
  maxHostelUsd: number;
  targetMonth?: string;
  notes?: string;
}

function timestampToMs(value: unknown): number {
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as Timestamp).toMillis === 'function'
  ) {
    return (value as Timestamp).toMillis();
  }
  return 0;
}

export async function fetchUserSavedTrips(): Promise<SavedTripRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];

  const path = `users/${uid}/trips`;
  try {
    const q = query(
      collection(db, 'users', uid, 'trips'),
      where('uid', '==', uid),
      limit(50)
    );
    const snapshot = await getDocs(q);
    const items = snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        uid: typeof data.uid === 'string' ? data.uid : uid,
        destination:
          typeof data.destination === 'string' ? data.destination : '',
        originAirport:
          typeof data.originAirport === 'string' ? data.originAirport : '',
        maxFlightUsd:
          typeof data.maxFlightUsd === 'number' ? data.maxFlightUsd : 0,
        maxHostelUsd:
          typeof data.maxHostelUsd === 'number' ? data.maxHostelUsd : 0,
        targetMonth:
          typeof data.targetMonth === 'string' ? data.targetMonth : '',
        notes: typeof data.notes === 'string' ? data.notes : '',
        status: (data.status === 'booked' ? 'booked' : 'planning') as TripStatus,
        createdAtMs: timestampToMs(data.createdAt),
      };
    });

    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createUserSavedTrip(
  input: CreateTripInput
): Promise<SavedTripRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required to save trips.');
  }

  const tripRef = doc(collection(db, 'users', uid, 'trips'));
  const path = `users/${uid}/trips/${tripRef.id}`;

  const cleanDestination = input.destination.trim().slice(0, 100);
  const cleanOrigin = input.originAirport.trim().toUpperCase().slice(0, 10);
  const cleanMonth = (input.targetMonth || '').trim().slice(0, 40);
  const cleanNotes = (input.notes || '').trim().slice(0, 500);

  const payload: Record<string, unknown> = {
    uid,
    destination: cleanDestination,
    originAirport: cleanOrigin,
    maxFlightUsd: input.maxFlightUsd,
    maxHostelUsd: input.maxHostelUsd,
    status: 'planning',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanMonth) {
    payload.targetMonth = cleanMonth;
  }
  if (cleanNotes) {
    payload.notes = cleanNotes;
  }

  try {
    await setDoc(tripRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: tripRef.id,
    uid,
    destination: cleanDestination,
    originAirport: cleanOrigin,
    maxFlightUsd: input.maxFlightUsd,
    maxHostelUsd: input.maxHostelUsd,
    targetMonth: cleanMonth,
    notes: cleanNotes,
    status: 'planning',
    createdAtMs: Date.now(),
  };
}

export async function updateUserSavedTripStatus(
  tripId: string,
  status: TripStatus
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required to update trips.');
  }

  const path = `users/${uid}/trips/${tripId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'trips', tripId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserSavedTrip(tripId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required to delete trips.');
  }

  const path = `users/${uid}/trips/${tripId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'trips', tripId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
