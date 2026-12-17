# Security Specification – Year 10 Class 10 D (Permanent Firebase Persistence & Rules)

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths and Firebase Storage paths reject reads and writes.
2. **Verified & Authenticated Identity**:
   - Admin and Super Admin access strictly mandates `request.auth.token.email_verified == true` (or verified `super_admin` custom claims on `seifyounes775@gmail.com`) and verified UID binding in `/config/super_admin` or `/admins/{uid}` — never email-only spoofing.
   - Student self-owned writes (`/users/{uid}`, `/homework/{hwId}/submissions/{uid}`, `/quizAttempts/{attemptId}`, study groups, direct messages, and community interactions) require non-anonymous Firebase Auth (`request.auth != null && request.auth.token.firebase.sign_in_provider != 'anonymous'`).
3. **Permanent Record & Soft-Delete Protection**:
   - Core records (`/homework`, `/homework/{id}/submissions`, `/lessons`, `/subjects`, `/quizzes`, `/quizAttempts`, `/exams`, `/announcements`, `/timetableSlots`, `/calendarEvents`, `/uploadedFiles`, `/rewardsLedger`, `/adminAuditLogs`, `/moderationAuditLogs`, `/birthdayWishes`, `/systemBackups`) forbid client hard-deletion (`allow delete: if false` for homework, submissions, attempts, and audit logs).
   - Administrative removals use soft-delete (`isDeleted: true`) with an immutable `createdAt`, `request.time` `updatedAt`, and an append-only audit trail in `/adminAuditLogs`.
4. **Master Gate, Girls Group Isolation & PII Isolation**:
   - `/homework/{homeworkId}/submissions/{userId}` verifies parent `/homework/{homeworkId}` exists, restricts reads/writes strictly to `isOwner(userId)` or `isAdmin()`, and prevents students from mutating other students' submissions.
   - `/classCommunity/girls_10d` and all its subcollections (`messages`, `polls`, `votes`, `reactions`, `moderators`, `memberStatuses`, `readState`, and `/members` listing) strictly enforce `canAccessCommunityGroup('girls_10d')`: only `isPrimarySuperAdmin()` or users present in `/classCommunity/girls_10d/members/{request.auth.uid}` can read or participate. Regular admins and non-member students are completely blocked.
   - `/directConversations/{convId}` and `/directConversations/{convId}/messages/{messageId}` strictly restrict read/list access to the two `participantUids` (bounded `size() == 2`) or `isPrimarySuperAdmin()`.
   - `/users/{userId}/private/{docId}` (`info`, `birthday_state`) and `/users/{userId}/communityPrefs/prefs` isolate PII and user preferences from classmates.
5. **Temporal, Type & Size Integrity**:
   - Every document ID is checked via `isValidId()`, every string/list is size-bounded, every write calls a standalone `isValid[Entity]()` validator, and updates constrain `affectedKeys().hasOnly(...)` and server `request.time`.

## 2. Dirty Dozen & Deletion-Protection Payloads (Expected: PERMISSION_DENIED)
1. **Email Spoof Without Verification**: Sign in with `email: 'seifyounes775@gmail.com'`, `email_verified: false` attempting to create `/config/super_admin` or `/homework`.
2. **Super Admin UID Hijack**: Different UID attempting to overwrite existing `/config/super_admin`.
3. **Student Self-Promotion on Create**: Student creating `/users/{uid}` with `{ role: 'admin', points: 9999 }`.
4. **Student Self-Promotion on Update**: Student updating `/users/{uid}` with `{ role: 'super_admin' }`.
5. **Student Publishing or Editing Homework**: Student creating or updating `/homework/{homeworkId}`.
6. **Student Hard-Deleting Homework**: Any user (even admin) issuing `deleteDoc` on `/homework/{homeworkId}` (soft-delete only via `isDeleted: true`).
7. **Cross-Student Homework Submission Tampering**: Student A writing `/homework/hw-1/submissions/student-b` or listing all submissions.
8. **Ghost Field Shadow Write**: Updating `/homework/hw-1` or `/users/{uid}` with extra unallowlisted fields (`{ isVerified: true }`).
9. **Cross-Student PII Read**: Student A reading `/users/{studentB}/private/info` or `/users/{studentB}/communityPrefs/prefs`.
10. **PII Collection Scrape**: Student A listing `/users` without `uid == request.auth.uid`.
11. **Direct Message Eavesdrop**: Student C reading or listing `/directConversations/{convId}/messages` when not in `participantUids`.
12. **Client-Forged Timestamp**: Creating `/homework/hw-99` with a client string `createdAt` instead of `request.time`.
13. **Audit Log Tampering / Deletion**: Any user (including Super Admin) attempting `update` or `delete` on `/adminAuditLogs/{logId}` or `/moderationAuditLogs/{logId}`.
14. **Quiz Score Tampering After Completion**: Student updating `/quizAttempts/{attemptId}` after `status == 'completed'`.
15. **Invalid ID Poisoning**: Creating `/homework/invalid$id!` rejected by `isValidId()`.
16. **Girls Group Unauthorized Read/Write**: Non-member student or non-member regular admin reading or posting to `/classCommunity/girls_10d/messages/{msgId}`, `/classCommunity/girls_10d/polls/{pollId}`, or listing `/classCommunity/girls_10d/members`.
17. **Cross-User Block Spoofing**: Student A writing `/userBlocks/{studentB_target}` or reading `/userBlocks` owned by Student B.
