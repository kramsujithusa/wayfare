import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';

export type DestinationScope = 'dubai' | 'singapore' | 'both';

export interface KnowledgeDocRecord {
  id: string;
  title: string;
  fileName: string;
  destinationScope: DestinationScope;
  summary: string;
  chunkCount: number;
  createdAtMs: number;
}

export interface RetrievedKnowledgeChunk {
  id: string;
  docId: string;
  docTitle: string;
  sectionTitle: string;
  destinationTag: DestinationScope;
  text: string;
  score: number;
}

interface StoredChunk {
  id: string;
  docId: string;
  docTitle: string;
  sectionTitle: string;
  destinationTag: DestinationScope;
  text: string;
  embedding: number[];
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

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      if (commaIndex === -1) {
        reject(new Error('Failed to encode PDF file.'));
        return;
      }
      resolve(result.slice(commaIndex + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read PDF file.'));
    reader.readAsDataURL(file);
  });
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function computeKeywordBoost(queryText: string, chunk: StoredChunk): number {
  const words = queryText
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return 0;
  const haystack = `${chunk.docTitle} ${chunk.sectionTitle} ${chunk.text}`.toLowerCase();
  let matches = 0;
  for (const word of words) {
    if (haystack.includes(word)) {
      matches += 1;
    }
  }
  return Math.min(0.25, (matches / words.length) * 0.25);
}

export async function fetchKnowledgeDocs(): Promise<KnowledgeDocRecord[]> {
  const path = 'knowledgeDocs';
  try {
    const q = query(
      collection(db, path),
      where('chunkCount', '>=', 1),
      limit(100)
    );
    const snapshot = await getDocs(q);
    const docs = snapshot.docs.map((d) => {
      const data = d.data();
      const scope: DestinationScope =
        data.destinationScope === 'dubai' || data.destinationScope === 'singapore'
          ? data.destinationScope
          : 'both';
      return {
        id: d.id,
        title: typeof data.title === 'string' ? data.title : '',
        fileName: typeof data.fileName === 'string' ? data.fileName : '',
        destinationScope: scope,
        summary: typeof data.summary === 'string' ? data.summary : '',
        chunkCount: typeof data.chunkCount === 'number' ? data.chunkCount : 0,
        createdAtMs: timestampToMs(data.createdAt),
      };
    });
    docs.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return docs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function uploadPdfKnowledgeDocument(params: {
  file: File;
  destinationScope: DestinationScope;
  customTitle?: string;
  onProgress?: (stage: string) => void;
}): Promise<KnowledgeDocRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Admin authentication required to upload PDF knowledge.');
  }

  const { file, destinationScope, customTitle, onProgress } = params;

  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Only PDF files are supported.');
  }

  if (file.size > 14 * 1024 * 1024) {
    throw new Error('PDF file must be smaller than 14 MB.');
  }

  onProgress?.('Reading PDF file...');
  const pdfBase64 = await readFileAsBase64(file);

  onProgress?.('Extracting and embedding knowledge chunks...');
  const response = await fetch('/api/rag/ingest-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      title: customTitle?.trim() || undefined,
      destinationScope,
      pdfBase64,
    }),
  });

  const payload = (await response.json()) as {
    title?: string;
    summary?: string;
    chunks?: {
      sectionTitle: string;
      destinationTag: DestinationScope;
      text: string;
      embedding: number[];
    }[];
    error?: string;
  };

  if (!response.ok || !payload.chunks || payload.chunks.length === 0) {
    throw new Error(
      payload.error || 'Failed to extract chunks from the uploaded PDF.'
    );
  }

  onProgress?.('Saving indexed chunks to Firestore...');
  const docRef = doc(collection(db, 'knowledgeDocs'));
  const docPath = `knowledgeDocs/${docRef.id}`;
  const cleanTitle = (payload.title || file.name.replace(/\.pdf$/i, '')).slice(0, 150);
  const cleanSummary = (payload.summary || file.name).slice(0, 1000);

  try {
    await setDoc(docRef, {
      title: cleanTitle,
      fileName: file.name.slice(0, 200),
      destinationScope,
      summary: cleanSummary,
      chunkCount: payload.chunks.length,
      uploadedByUid: uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  try {
    const batch = writeBatch(db);
    for (const chunk of payload.chunks) {
      const chunkRef = doc(collection(db, 'knowledgeChunks'));
      batch.set(chunkRef, {
        docId: docRef.id,
        docTitle: cleanTitle,
        sectionTitle: chunk.sectionTitle.slice(0, 150),
        destinationTag: chunk.destinationTag,
        text: chunk.text.slice(0, 4000),
        embedding: chunk.embedding.slice(0, 4096),
        uploadedByUid: uid,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'knowledgeChunks');
  }

  return {
    id: docRef.id,
    title: cleanTitle,
    fileName: file.name,
    destinationScope,
    summary: cleanSummary,
    chunkCount: payload.chunks.length,
    createdAtMs: Date.now(),
  };
}

export async function deleteKnowledgeDoc(docId: string): Promise<void> {
  const chunksPath = 'knowledgeChunks';
  try {
    const q = query(
      collection(db, chunksPath),
      where('docId', '==', docId),
      limit(150)
    );
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      const batch = writeBatch(db);
      snapshot.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, chunksPath);
  }

  const docPath = `knowledgeDocs/${docId}`;
  try {
    await deleteDoc(doc(db, 'knowledgeDocs', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function retrieveRelevantKnowledgeChunks(
  queryText: string
): Promise<RetrievedKnowledgeChunk[]> {
  const chunksPath = 'knowledgeChunks';
  let snapshot;
  try {
    const q = query(
      collection(db, chunksPath),
      where('destinationTag', 'in', ['dubai', 'singapore', 'both']),
      limit(250)
    );
    snapshot = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }

  if (snapshot.empty) {
    return [];
  }

  const storedChunks: StoredChunk[] = snapshot.docs.map((d) => {
    const data = d.data();
    const tag: DestinationScope =
      data.destinationTag === 'dubai' || data.destinationTag === 'singapore'
        ? data.destinationTag
        : 'both';
    return {
      id: d.id,
      docId: typeof data.docId === 'string' ? data.docId : '',
      docTitle: typeof data.docTitle === 'string' ? data.docTitle : '',
      sectionTitle:
        typeof data.sectionTitle === 'string' ? data.sectionTitle : '',
      destinationTag: tag,
      text: typeof data.text === 'string' ? data.text : '',
      embedding: Array.isArray(data.embedding)
        ? data.embedding.filter((n): n is number => typeof n === 'number')
        : [],
    };
  });

  let queryEmbedding: number[] = [];
  try {
    const embedResponse = await fetch('/api/rag/embed-query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: queryText }),
    });
    if (embedResponse.ok) {
      const data = (await embedResponse.json()) as { embedding?: number[] };
      if (Array.isArray(data.embedding)) {
        queryEmbedding = data.embedding;
      }
    }
  } catch {
    // Fall back to lexical overlap if embedding request is temporarily unavailable.
  }

  const scored: RetrievedKnowledgeChunk[] = storedChunks.map((chunk) => {
    const vectorScore =
      queryEmbedding.length > 0 && chunk.embedding.length > 0
        ? cosineSimilarity(queryEmbedding, chunk.embedding)
        : 0;
    const keywordScore = computeKeywordBoost(queryText, chunk);
    return {
      id: chunk.id,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      sectionTitle: chunk.sectionTitle,
      destinationTag: chunk.destinationTag,
      text: chunk.text,
      score: vectorScore + keywordScore,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6);
}
