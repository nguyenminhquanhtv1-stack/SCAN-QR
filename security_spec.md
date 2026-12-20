# Security Specification — KiểmKêQR

## 1. Data Invariants
1. **Workspace ownership**: Every `Workspace` document must have `ownerId == request.auth.uid` on creation and immutable `ownerId`/`createdAt`.
2. **Master Gate on subcollections**: No `Asset`, `ScanRecord`, or `WorkspaceMember` document can be read, listed, created, updated, or deleted unless the caller is the owner of the parent `Workspace` or holds an active member record under `/workspaces/{workspaceId}/members/{request.auth.uid}`.
3. **Role separation**: Only the workspace owner can delete the workspace or manage `joinCodes`. Both owners and `editor` members can upload/manage `assets` and record `scans`. `viewer` members have read-only access.
4. **Join-code integrity**: `joinCodes` can only be fetched directly via `get` (never `list`). Joining a workspace requires a valid, active `joinCode` matching the target `workspaceId`, and the caller's role must match the code's assigned role.
5. **PII isolation**: Member documents never store email addresses, phone numbers, or addresses—only `userId`, `displayName`, `role`, and `inviteCode`.
6. **Strict schema & size bounds**: All document IDs match `^[a-zA-Z0-9_\-]+$` (max 128 chars). Every string field has explicit `.size()` bounds. `extraFields` maps are capped at 20 keys. `scanColumns` list is capped at 25 items.
7. **Temporal integrity**: `createdAt` and `updatedAt` must equal `request.time` on creation; `updatedAt == request.time` and `createdAt` immutable on update.
8. **Verified accounts only**: All write operations require `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on Workspace Create**: `{ "id": "ws_1", "ownerId": "victim_uid", ... }` -> Denied (`ownerId != request.auth.uid`).
2. **Shadow Field Injection**: Workspace create payload with extra key `"isAdmin": true` -> Denied (`hasOnly`).
3. **Unverified Email Write**: Signed-in user with `email_verified: false` attempts to create a `ScanRecord` -> Denied.
4. **Blanket JoinCode Enumeration**: User calls `list` on `/joinCodes` -> Denied (`allow list: if false`).
5. **ID Poisoning**: Creating an asset with document ID `"bad/id$with spaces"` or 200-char string -> Denied (`isValidId`).
6. **Cross-Tenant Asset Read**: User B attempts `get` or `list` on `/workspaces/ws_userA/assets` -> Denied (Master Gate).
7. **Viewer Write Escalation**: Member with `role: "viewer"` attempts to create a `ScanRecord` -> Denied (`isWorkspaceEditor`).
8. **Role Self-Escalation on Join**: User joins with a `viewer` invite code while sending `"role": "editor"` -> Denied (checked against `joinCodes/{code}.data.role`).
9. **Immutable Owner Tampering**: Owner updates workspace attempting to change `ownerId` -> Denied (`affectedKeys().hasOnly(...)` + immutability check).
10. **Fake Client Timestamp**: Creating a `ScanRecord` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> Denied.
11. **Oversized Note / Map Poisoning**: Creating a `ScanRecord` with `note` length > 500 or `extraFields.size() > 20` -> Denied.
12. **Cross-Workspace Reference Mismatch**: Creating a `ScanRecord` at `/workspaces/ws_A/scans/sc_1` with payload `workspaceId: "ws_B"` -> Denied (`incoming().workspaceId == workspaceId`).
