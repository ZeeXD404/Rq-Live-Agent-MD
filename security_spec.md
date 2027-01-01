# Security Specification — Red Queen Long-Term Memory (Firestore)

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`messages`, `memories`) strictly belongs to `request.auth.uid == userId` and `data.ownerId == request.auth.uid`.
2. Writes require a verified email (`request.auth.token.email_verified == true`).
3. Subcollection writes require the parent `/users/{userId}` document to exist (`exists(...)`), preventing orphaned records.
4. `createdAt` and `ownerId` are immutable after creation and validated against `request.time`.
5. No user-list enumeration (`allow list: if false` on `/users`), and subcollection `list` explicitly enforces `existing().ownerId == request.auth.uid`.
6. Messages are append-only (`allow update: if false`), bounded to 4,000 characters, and strictly enumerated roles/emotions.
7. Facts are bounded to 300 characters with enumerated categories.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Cross-user read**: Authenticated user B reads `/users/userA`. -> DENIED.
2. **Cross-user message list**: Authenticated user B lists `/users/userA/messages`. -> DENIED.
3. **Unverified email write**: User A with `email_verified: false` creates `/users/userA`. -> DENIED.
4. **Owner ID spoofing**: User A creates `/users/userA/memories/m1` with `ownerId: "userB"`. -> DENIED.
5. **Ghost / shadow field**: User A creates `/users/userA` with extra field `isAdmin: true`. -> DENIED.
6. **Message role injection**: User A creates message with `role: "system"`. -> DENIED.
7. **Oversized message payload**: User A creates message with `text` length `4001`. -> DENIED.
8. **Oversized memory fact**: User A creates memory with `fact` length `301`. -> DENIED.
9. **Spoofed timestamp**: User A creates `/users/userA` with client timestamp instead of `serverTimestamp()`. -> DENIED.
10. **Immutable field tampering**: User A updates `/users/userA` attempting to change `createdAt` or `ownerId`. -> DENIED.
11. **Message mutation**: User A attempts to update an existing `/users/userA/messages/m1`. -> DENIED.
12. **Path ID poisoning**: User A attempts to create `/users/userA/memories/../../bad` or 200-char ID. -> DENIED.
