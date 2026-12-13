import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';

export interface ContactSubmissionInput {
  name: string;
  email: string;
  message: string;
}

export async function saveContactMessage(
  input: ContactSubmissionInput
): Promise<void> {
  const contactRef = doc(collection(db, 'contactMessages'));
  const docPath = `contactMessages/${contactRef.id}`;

  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 100),
    email: input.email.trim().toLowerCase().slice(0, 254),
    message: input.message.trim().slice(0, 2000),
    status: 'new',
    createdAt: serverTimestamp(),
  };

  if (auth.currentUser?.uid) {
    payload.submittedByUid = auth.currentUser.uid;
  }

  try {
    await setDoc(contactRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}
