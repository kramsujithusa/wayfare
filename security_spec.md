# Firestore Security Specification

## 1. Data Invariants
### Admin Identity (`isAdmin()`)
- Admin access is granted strictly when `request.auth != null`, `request.auth.token.email_verified == true`, and either `request.auth.token.email == 'ramsujithkandula8177@gmail.com'` or an explicit document exists at `/admins/{request.auth.uid}`.

### `/users/{userId}` and `/users/{userId}/trips/{tripId}`
- Single-document `get` on `/users/{userId}` is permitted only for the verified owner (`request.auth.uid == userId`) or `isAdmin()`. `list` on `/users` is restricted strictly to `isAdmin()`.
- `/users/{userId}/trips/{tripId}` belongs strictly to the verified owner, checks parent `/users/{userId}` existence on `get` and `create`, and checks `resource.data.uid == request.auth.uid` on `list`.

### `/contactMessages/{messageId}`
- Visitors can `create` contact messages with `name`, `email`, `message`, optional `status: 'new'`, optional `submittedByUid == request.auth.uid`, and `createdAt == request.time`.
- Only `isAdmin()` can `get`, `list`, `update` (`status`), or `delete`.

### `/knowledgeDocs/{docId}` and `/knowledgeChunks/{chunkId}`
- Public non-PII travel guide metadata and chunks are readable (`get`, `list`) by the Travel Assistant.
- Only `isAdmin()` can `create` or `delete` knowledge documents and chunks.
- Every `/knowledgeChunks/{chunkId}` create enforces `exists(/databases/$(database)/documents/knowledgeDocs/$(incoming().docId))`, `uploadedByUid == request.auth.uid`, `destinationTag in ['dubai', 'singapore', 'both']`, bounded `text` (1..4000 chars), and bounded `embedding` list (`size >= 1 && size <= 4096 && embedding[0] is number`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated user profile read**: `GET /users/user123` with `auth = null`.
2. **Unverified admin email spoof**: `CREATE /knowledgeDocs/doc1` with `auth.token.email = 'ramsujithkandula8177@gmail.com'` and `email_verified = false`.
3. **Non-admin PDF knowledge upload**: `CREATE /knowledgeDocs/doc1` as regular authenticated user.
4. **Non-admin deleting knowledge chunk**: `DELETE /knowledgeChunks/chunk1` as regular authenticated user.
5. **Orphan knowledge chunk create**: `CREATE /knowledgeChunks/chunk1` referencing a nonexistent `docId`.
6. **Invalid destination tag on knowledge chunk**: `CREATE /knowledgeChunks/chunk1` with `destinationTag: 'paris'`.
7. **Shadow field injection on knowledge doc**: `CREATE /knowledgeDocs/doc1` with `{ ..., isPublic: true }`.
8. **Mutating immutable `uid` on trip update**: `UPDATE /users/user123/trips/t1` changing `uid`.
9. **Spoofed `uploadedByUid` on knowledge chunk**: `CREATE /knowledgeChunks/chunk1` with `uploadedByUid: 'otherAdmin'`.
10. **Client-forged timestamp**: `CREATE /knowledgeDocs/doc1` with `createdAt: "2020-01-01T00:00:00Z"` instead of server `request.time`.
11. **Invalid embedding array type**: `CREATE /knowledgeChunks/chunk1` with `embedding: ["not-a-number"]`.
12. **Non-admin reading contact messages**: `LIST /contactMessages` as non-admin user.
