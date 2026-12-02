# Tablet access by FIELD ID and password

Replaces the 6-digit pairing code (migration `0143`). A tablet has a permanent
9-digit **FIELD ID** and a password. A Portal user adds it to a machine once,
then connects with the password. Nothing is accepted on the tablet.

Read with the [remote support contract](remote-support-contract.md), which
covers signaling, media, control messages and recording.

## Staging

| | |
| --- | --- |
| API | `https://staging-api.quiptechfield.com.au` (no `/api` prefix) |
| Portal | `https://staging.quiptechfield.com.au` |
| Deployed | 26 November 2026, build `4f8984b` (check with `GET /build`) |

Checked on staging: the build SHA, and the error responses marked
**(staging)** below. The other responses and samples are taken from the code
and its automated tests. On 26 November a test tablet registered, was added in
the Portal and showed Online. Streaming has not been checked on staging yet.

**Test account:** not included here. It needs an organisation with Machine
Control on and remote sessions in its plan, a user who is Owner or
Organisation Admin (`mc.manage_devices` and `mc.remote`), and an active machine
with no tablet. Credentials are shared separately.

## Tokens

| Token | Format | Used for | Ends when |
| --- | --- | --- | --- |
| `tabletToken` | 43 characters, base64url | `/mc/device/registration…` only | No expiry. Removal does **not** end it. Only registering again with the tablet's device token replaces it |
| `deviceToken` | 43 characters, base64url | Socket.IO, remote sessions, files, designs | No expiry. Removal, replacement, a newer `…/registration/session` call, or rotation |

Neither token can be read back. Store both with Windows DPAPI and keep them,
passwords, signed URLs and ICE credentials out of logs.

## Common rules

- JSON bodies, `Content-Type: application/json`, up to 100 KB.
- **Unknown fields are rejected** with `400`.
- Validation errors **(staging)**:
  `{"message":["…"],"error":"Bad Request","statusCode":400}`.
- Error bodies don't all have the same keys. Branch on the HTTP status and
  `code`, never on `message`.
- On a network failure or `5xx`, retry with backoff (1, 2, 4, 8, max 30 s),
  subject to the notes on each call. Don't retry other `4xx`.

## POST /mc/device/register

No sign-in. `Authorization` is sent **only** to upgrade a tablet already paired
with a code (`Bearer <deviceToken>`).

```json
{ "password": "Rk7-pQ2m-Wx9t", "serialNumber": "TAB-0042", "platform": "windows", "appVersion": "2.0.0" }
```

| Field | Required | Limits |
| --- | --- | --- |
| `password` | yes | String, 8 to 128 characters. No other rules; not trimmed |
| `serialNumber` | no | String, up to 120 |
| `platform` | no | `windows` or `android` |
| `appVersion` | no | String, up to 40 |

`201`:

```json
{ "fieldId": "482915307", "tabletToken": "9bQm3…43 characters" }
```

`fieldId` is a string of 9 digits, the first 1 to 9, unique. Show it grouped
(`482 915 307`) if you like; the Portal accepts spaces and dashes.

| Status | Body | When |
| --- | --- | --- |
| `400` **(staging)** | `{"message":["password must be shorter than or equal to 128 characters","The password must be at least 8 characters.","password must be a string"],"error":"Bad Request","statusCode":400}` | Invalid body (this one: `{}`) |
| `403` | `{"code":"tablet_device_token_invalid","message":"That device token no longer works. Register without it."}` | Upgrade call with a dead device token |
| `429` | `{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}` | Over the rate limit |

**Rate limit:** 5 requests per minute per client IP, counted per API instance.
Invalid requests count. Responses carry `X-RateLimit-Limit-devicePairing`,
`-Remaining-devicePairing` and `-Reset-devicePairing` **(staging)**; a `429`
carries `Retry-After-devicePairing` in seconds. Tablets behind one site router
share the limit.

**Repeat register**

| Call | Result |
| --- | --- |
| Without `Authorization` | **Not idempotent.** Always a new FIELD ID and tablet token. The earlier registration stays unused (or stays on its machine, if it was added) |
| With a live `deviceToken` of a tablet that already has a FIELD ID | Same FIELD ID. New `tabletToken` (the old one stops working), the password is replaced and any lockout cleared |

So persist the reply before doing anything else. If the reply to a first
registration is lost, register again. Reinstalling without the stored tokens
gives a new FIELD ID; if the old one is still on the machine, remove it in the
Portal before adding the new one.

### Upgrading a tablet already paired with a code

Send `Authorization: Bearer <deviceToken>`. The tablet **keeps its machine and
its device token**; its socket stays connected. This is covered by an automated
test, not yet tried on staging. A retry with the same header is safe (same
FIELD ID); save the latest `tabletToken`.

Two things change the moment this call succeeds:

- Sessions to this tablet become **unattended** and need the password. Only
  upgrade from an app build that handles them.
- The password can no longer be changed from the tablet. Whoever connects
  needs it: show it to the installer before discarding it, or set a new one in
  the Portal (**Change password** on the machine).

## GET /mc/device/registration

`Authorization: Bearer <tabletToken>`. No body. No rate limit. Safe to repeat.

`200`, waiting to be added, **and also after removal** (the two look the same):

```json
{ "fieldId": "482915307", "assigned": false, "machine": null }
```

`200`, on a machine:

```json
{ "fieldId": "482915307", "assigned": true, "machine": { "id": "3f0c9a52-8f4e-4d57-9d0b-5a1c2e7b9f10", "label": "EX-204" } }
```

`label` is the machine's asset number, else fleet number, else serial number.

`401` **(staging)**, missing or replaced tablet token:

```json
{ "statusCode": 401, "error": "Unauthorized", "code": "TABLET_TOKEN_INVALID", "message": "This tablet registration is no longer valid. Register again." }
```

Poll every 5 s while `assigned` is `false`.

## PUT /mc/device/registration/password

`Authorization: Bearer <tabletToken>`.

```json
{ "password": "new-password-here" }
```

8 to 128 characters. `204`, no body; clears any lockout. Repeating it is safe.

| Status | Body |
| --- | --- |
| `400` | Validation error |
| `401` | `TABLET_TOKEN_INVALID` |
| `409` | `{"code":"tablet_password_managed_in_portal","message":"This password is now changed from the FIELD Portal."}` |

**Not allowed after the tablet has ever been added**, even once removed.

> **Known limitation.** The Portal can change the password only while the
> tablet is on a machine. If a tablet is removed and nobody knows its password,
> neither side can set one. Recovery: discard the `tabletToken` and register
> again, which gives a new FIELD ID. Offer that as an installer action.

## POST /mc/device/registration/session

`Authorization: Bearer <tabletToken>`. No body. No rate limit.

`200`:

```json
{ "deviceId": "b71d4c0e-2a95-4f3a-8c61-0d9e5b4a7c22", "deviceToken": "Zr8k1…43 characters", "machine": { "id": "3f0c9a52-8f4e-4d57-9d0b-5a1c2e7b9f10", "label": "EX-204" } }
```

Same keys as the pairing response of `POST /mc/device/pair`; the status is
`200`, where pairing answers `201`.

| Status | Body |
| --- | --- |
| `401` **(staging)** | `TABLET_TOKEN_INVALID` |
| `409` | `{"code":"tablet_not_assigned","message":"This tablet hasn't been added to a machine yet."}` |

Can be called any number of times, including after removal and re-adding (which
gives a new `deviceId`). **Each call revokes every earlier device token**, so
never run two at once. If the reply is lost, call again.

## Removal and DEVICE_TOKEN_REVOKED

A tablet is removed by the Portal, by its own `DELETE /mc/device/session`, or
replaced by a code pairing on the same machine.

| Signal | Meaning |
| --- | --- |
| Socket event `session:ended` `{ deviceId, machineId, reason }` | The connection ended. `reason`: `portal_disconnected`, `tablet_disconnected`, `replaced`, or `null` |
| `401` `DEVICE_TOKEN_REVOKED` on REST | This device token is dead |
| Socket `connect_error` with message `DEVICE_TOKEN_REVOKED` | Same |

```json
{ "statusCode": 401, "error": "Unauthorized", "code": "DEVICE_TOKEN_REVOKED", "message": "This tablet is no longer connected to a machine." }
```

(**staging**; sent for any missing or dead device token.)

No reason is special: `DEVICE_TOKEN_REVOKED` carries none, and a token also
dies when it is replaced rather than removed. In every case:

1. Stop any session and capture, and drop the `deviceToken` only.
2. Call `GET /mc/device/registration` with the `tabletToken`.
3. `assigned: true`: call `…/session` again. `false`: show **Waiting to be
   added** and poll.

The server closes the socket after `session:ended`, and Socket.IO clients don't
reconnect by themselves after a server disconnect: connect again with the new
token. **Removal keeps the `tabletToken`, FIELD ID and password.**

## Device-token calls that carry over

`Authorization: Bearer <deviceToken>`. Rejected token: `401`
`DEVICE_TOKEN_REVOKED`.

| Call | Response |
| --- | --- |
| `GET /mc/device/session` | `200 { deviceId, machine: { id, label }, status: "active" \| "pending", tabletOnline, portalOnline }` |
| `POST /mc/device/session/refresh` | `200 { deviceToken }`. Optional. The old token works for 5 more minutes |
| `DELETE /mc/device/session` | `204`. The tablet removes itself; a retry is safe |

Socket.IO: namespace `/machine-app`, path `/socket.io`, auth `{ deviceToken }`.
**The socket must be connected for anyone to connect to the tablet.**

## Unattended sessions

- `access` is on the session object and every `remote:*` payload:
  `"unattended"` or `"prompt"`.
- A Portal user starting a session on a tablet with a FIELD ID gets
  `"unattended"`. It is **`active` immediately**: no `requested` state, no
  decision, no countdown. `startedAt` is set and `expiresAt` equals the creation
  time, so ignore `expiresAt`.
- The tablet receives `remote:accepted` (never `remote:requested`).
- **A Request help session from the same tablet is still `"prompt"`** with
  `initiatedBy: "tablet"`. Decide behaviour from `access` and `status`, not from
  whether the tablet has a FIELD ID.
- Events are best-effort: also call `GET /mc/device/remote-sessions/current` on
  start, on every reconnect and every 10 s while idle.
- On an `active` session call `…/{id}/connection` at once, answer the viewer's
  offer, and heartbeat every 15 s starting within 60 s.

Event `remote:accepted`:

```json
{
  "sessionId": "6f1c0c1e-3b8f-4f7a-9d55-2a1f6c3b7e10",
  "deviceId": "b71d4c0e-2a95-4f3a-8c61-0d9e5b4a7c22",
  "machineId": "3f0c9a52-8f4e-4d57-9d0b-5a1c2e7b9f10",
  "status": "active",
  "access": "unattended",
  "reason": null,
  "requester": { "name": "Sam Support" },
  "expiresAt": "2026-11-26T11:40:00.000+00:00",
  "startedAt": "2026-11-26T11:40:00.000+00:00",
  "endedAt": null,
  "scope": { "view": true, "control": true, "record": true },
  "recording": "pending"
}
```

### Control

The Portal user picks **View only** or full control when connecting. It is
`scope.control` on the session and `controlAllowed` on `…/connection`: the same
stored value, fixed for the session. Enforce `controlAllowed`; when `false`,
ignore every message on the `control` channel.

### Recording

- The Portal viewer records. The tablet uploads nothing.
- For unattended sessions recording **starts by itself** once the tablet's
  picture arrives. The viewer can pause and resume. The browser may need one
  click before it can record sound.
- `scope.record` is `true`. Show **Recording** whenever the session is `active`
  and `scope.record` is `true`, even while `recording.status` is still
  `pending`.
- `recording.status`: `pending` → `recording` (first upload) → `completed` or
  `failed`, announced by `remote:recording`. The first upload may come late,
  near the end of a short session.

### When it ends

| `endReason` | Cause |
| --- | --- |
| `inactive` | **10 minutes** with no interaction from either side. The clock starts when the session starts and resets on a heartbeat with `"interacted": true` from the tablet or the Portal viewer |
| `viewer_lost`, `tablet_lost` | 60 s without that side's heartbeat |
| `max_duration` | 4 hours |
| `portal_ended`, `tablet_ended` | Someone ended it |
| `unpaired` | The tablet was removed |

The server checks every 15 s, so allow that much delay. Set `interacted: true`
only for real local touch or keyboard input, not injected input. Watching
without touching anything counts as inactivity.

`POST …/{id}/decision` is not used for unattended sessions: `allow` returns the
session unchanged and `decline` gets `409 remote_session_closed`. Stop one with
`POST …/{id}/end`.

> **Known limitation.** `POST /mc/remote-access/connect` doesn't check the
> organisation's plan. Without remote sessions in the plan it creates an
> `active` session whose viewer is then refused, so no offer ever arrives. It
> ends as `viewer_lost` or `portal_ended`. Treat "no offer" as normal and stop
> when the session stops being `active`.

## Portal endpoints (for testing)

Portal sign-in, Machine Control on, and `contribute` access to the machine.
No per-IP rate limit; wrong passwords are limited per tablet.

| Call | Permission | Success |
| --- | --- | --- |
| `POST /machines/{id}/app-connection/tablet` `{ fieldId, password }` | `mc.manage_devices` | `204`. Repeating for the same machine is safe |
| `PUT /machines/{id}/app-connection/tablet/password` `{ password }` (8–128) | `mc.manage_devices` | `204` |
| `DELETE /machines/{id}/app-connection` | `mc.manage_devices` | `204`, also if nothing was connected |
| `POST /machines/{id}/remote-sessions` `{ password, control? }` | `mc.remote` | `201`, session |
| `POST /mc/remote-access/connect` `{ fieldId, password, control? }` | `mc.remote` | `201`, session |

`fieldId`: 9 digits after removing spaces and dashes. `control` defaults to
`true`. Connecting is not idempotent: a second call gets `remote_session_busy`.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `tablet_credentials_invalid` | Wrong ID, wrong password or another organisation's tablet |
| `400` | `remote_password_required` | No password on the machine route |
| `429` | `tablet_locked` | Five wrong passwords in a row: locked 15 minutes. A Portal password change unlocks |
| `409` | `tablet_assigned` | Already on another machine |
| `409` | `machine_has_tablet` | The machine has a tablet |
| `409` | `machine_has_no_registered_tablet` | Password change with no FIELD ID tablet |
| `409` | `tablet_not_assigned` | Connect by ID before adding |
| `409` | `remote_tablet_offline` | The tablet's socket isn't connected |
| `409` | `remote_session_busy` | A session is already open |
| `503` | `remote_support_unavailable` | Remote support is off or AWS is unavailable |

The first organisation to add a tablet keeps it. Moving one to another
organisation needs a database change.

The old `pairing-code` and `/mc/device/pair` routes still work for tablets not
yet updated. The Portal no longer offers codes.
