# FIELD mobile app: machine transfer, machine list, tablet file transfer

You are working in the **FIELD mobile app** repository. Build the three tasks
below against the existing FIELD API. The backend is deployed on staging. **Do
not change the backend.** If an endpoint does not behave as written here, stop
and report the request, status and response body.

## Before writing code

1. Read the repo's agent and contributor instructions and follow them,
   including the branch and commit rules.
2. Find the stack and the existing patterns: API client, auth and token
   refresh, navigation, data fetching and caching, permission checks, file
   picking and viewing, tests. Reuse them. Add a library only if nothing in
   the app can do the job, and say which and why.
3. Find what already exists for: the Machines list, the machine detail screen,
   activate / deactivate, machine documents, the Machine app (tablet) screen,
   and remote sessions.
4. Post a short plan listing the screens and files you will change, then do
   Task 1, Task 2, Task 3 in that order.

## Shared API rules

- Staging base URL: `https://staging-api.quiptechfield.com.au` (no `/api`
  prefix). `GET /build` returns the deployed commit; it must be `13a6744` or
  later.
- `Authorization: Bearer <accessToken>` and `X-Field-Client: mobile` on every
  call.
- `GET /auth/me` gives `permissions` (string codes), `tenant.slug`,
  `tenant.name` and `machineControlEnabled`.
- Hide an action the user has no permission for. The API enforces it anyway.
- Errors have `statusCode` and `message`, and some have `code`. Branch on the
  status and `code`; show `message` to the user.
- Signed file URLs expire after 15 minutes. Never persist them and never send
  the bearer token to them. On a failed load, refetch the API resource.
- Dates such as `activeUntil` are plain `YYYY-MM-DD`. Do not shift them by the
  device time zone.

---

## Task 1: Machine transfer

A machine moves from one organisation to another. The sender requests, the
receiver approves. Every route in this task except `GET …/lifecycle` needs
`machine.lifecycle` (Owner, Organisation Admin by default).

### Endpoints

| Call | Body | Success |
| --- | --- | --- |
| `GET /machines/{id}/lifecycle` (`machine.view`) | | lifecycle object |
| `POST /machines/{id}/transfers` | `{ receivingOrganisationSlug, reason, moveAllData }` | transfer |
| `GET /machine-transfers?direction=incoming\|outgoing` | | `transfer[]`, pending first |
| `POST /machine-transfers/{transferId}/approve` | `{ note? }` | transfer (receiver only) |
| `POST /machine-transfers/{transferId}/reject` | `{ note? }` | transfer (receiver only) |
| `POST /machine-transfers/{transferId}/cancel` | `{ note? }` | transfer (sender only) |
| `POST /machines/{id}/keep-active` | none | `{ machineId, billedFrom }` |

`receivingOrganisationSlug` is the receiver's `tenant.slug` (max 100),
`reason` is required (max 500), `moveAllData` is an optional boolean (default
`false`), `note` max 500. Unknown fields are rejected.

```ts
type Transfer = {
  id: string; machineId: string;
  machine: { label: string; serialNumber: string; manufacturer: string; model: string };
  fromOrganisation: { id: string; name: string };
  toOrganisation: { id: string; name: string };
  status: "requested" | "rejected" | "cancelled" | "completed";
  reason: string; moveAllData: boolean;
  requestedAt: string; decidedAt: string | null; decisionNote: string | null;
};

type Lifecycle = {
  machineId: string;
  lifecycleState: "registered" | "active" | "archived" | "sold";
  availableActions: ("activate" | "deactivate" | "archive" | "reactivate")[];
  canRequestTransfer: boolean;      // true only for an active machine you own
  activeUntil: string | null;       // set while a received machine is free
  events: { id: string; fromState: string; toState: string; reason: string | null;
            occurredAt: string; actorName: string | null; transferId: string | null }[];
};
```

### Screens

1. **Machine detail:** a **Sell or transfer** action when
   `canRequestTransfer` is true. The form has *Receiving organisation ID*,
   *Reason* and a **Move all machine data** switch, off by default.
   - Off: components and configuration move. History, photos, documents and
     support cases stay with the sender.
   - On (machine set up in the wrong organisation): plant ID, site, history,
     photos, documents and support cases move too, and the sender stops seeing
     them. AI chats never move.
   - Always say: the receiver must approve, the machine's tablet is
     disconnected, and the sender's billing stops from the 1st of next month.
2. **Transfers screen**, reached from the Machines list: show "To receive a
   machine, give the sender your organisation ID: `{tenant.slug}`" with a copy
   button, and two tabs, **To approve** and **Sent**. Confirm every approve,
   reject and cancel. On approve, say the machine stays active at no charge
   until the end of the month, and whether all data comes with it
   (`moveAllData`).
3. **Received machine:** when `activeUntil` is set, show "Active until
   {activeUntil minus one day} at no charge. It goes inactive on {activeUntil}
   unless you keep it active." with a **Keep active** button. Confirm with
   "Your organisation is billed for this machine from {activeUntil}", then
   call `keep-active`.

After approve or keep-active, invalidate the machine list, that machine, its
lifecycle and the transfer lists. A transferred machine returns `404` to the
sender: leave its screen cleanly, including from deep links and caches.

### Errors to handle

| Call | Status | Meaning |
| --- | --- | --- |
| request | `400` | Unknown organisation ID, or the sender's own |
| request | `409` | Machine not active, or a transfer is already waiting |
| approve | `409` | Already decided, machine no longer active, or the receiver already has this serial number |
| keep-active | `409` / `403` | Nothing to keep / account suspended |

---

## Task 2: Machines list

`GET /machines` (`machine.view`).

| Query | Notes |
| --- | --- |
| `page` | From 1 |
| `pageSize` | 1 to 100, default 25. Use 25 |
| `search` | Asset, fleet or serial number, make, model, site |
| `site`, `make` (id), `machineClass`, `groupId` | Filters |
| `status` | `running`, `down`, `service_due` |
| `lifecycleState` | `registered`, `active`, `archived`, `sold` |
| `source` | `own`, `shared` |
| `assignedToMe` | boolean |

```ts
type MachineList = {
  items: {
    id: string; label: string; serialNumber: string; manufacturer: string; model: string;
    site: string | null; operatingHours: number | null;
    photoUrl: string | null; photoUrls?: string[];
    status: string; lifecycleState: string; isShared: boolean; appConnected: boolean;
  }[];
  total: number; page: number; pageSize: number;
  facets: { sites: string[]; makes: { id: string; name: string }[]; classes: string[] };
  featuredDown: object | null;
};
```

Use **infinite scroll**, not page buttons:

- Load the next page near the end while `loaded < total`. Never run two
  requests for the same page.
- Append and de-duplicate by `id`; results can shift between pages.
- Changing search (debounce about 300 ms) or any filter goes back to page 1,
  scrolls to the top and ignores late responses from the old query.
- Pull to refresh reloads from page 1.
- Show separate states for first load, next-page loading, next-page error with
  retry (keep what is loaded), no machines, and no matches.
- Keep the scroll position and loaded pages when returning from a machine.
- Use the platform's virtualised list.

**Photos:** show `photoUrls[0]`, else `photoUrl`. If there is none, or it
fails to load (expired link, unsupported format), show the **QuipTech FIELD
logo** centred on a neutral tile, never an empty box or a broken image. The
tile is the same size as a photo. Use the app's existing logo asset (the
Portal's is `public/quiptechFieldLogo.png`), tinted white in dark mode. Cache
images by machine and position, not by the signed URL, which changes on every
request. Apply the same fallback on the machine detail screen.

---

## Task 3: File transfer between the machine tablet and the mobile app

This is the most important task. The "machine app" is the Windows tablet on
the machine. Files go through the API in both directions; there is **no
phone-to-tablet direct link**, and none is needed. Both directions work with
or without an open remote session.

Needs `machineControlEnabled` and an active machine. Put a **Files** panel on
the machine's Machine app screen. If the app has a remote session screen, open
the same panel from it without ending or reconnecting the session. If it has
no remote session screen, do not build a remote viewer; report that.

Tablet state: `GET /machines/{id}/app-connection` (`mc.view`) returns
`{ connected, device: { id, platform, appVersion, pairedAt, online?, fieldId? } | null }`.
With no device, explain that a tablet must be added first. An offline tablet
can still be sent files; say they arrive when it reconnects.

### A. Phone to tablet

`POST /machines/{id}/tablet-files` (`mc.deliver`), `multipart/form-data`:

| Part | Content |
| --- | --- |
| `sendId` | UUID made by the app, one per send |
| `names` | JSON array of file names, same order as the `files` parts |
| `files` | One part per file |

No other fields. Returns `201` with a send. `GET
/machines/{id}/tablet-files` (`mc.view`) returns `{ sends: Send[] }`, newest
first, at most 20.

```ts
type Send = {
  id: string; sendId: string;
  status: "waiting" | "downloading" | "arrived" | "failed";
  error: string | null; senderName: string; createdAt: string; updatedAt: string;
  files: { name: string; sizeBytes: number }[];
};
```

Limits, checked in the app before uploading:

- Any file type. 1 byte to 50 MiB (52,428,800) per file; 100 MiB (104,857,600) and
  32 files per send.
- Names up to 200 characters, no folders, none of `< > : " / \ | ? *` or
  control characters, no leading space, no trailing dot or space, no Windows
  reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…, `LPT1`…), unique
  ignoring case. Offer to fix a bad name (phones often produce them).

Behaviour:

- Pick from files, photos and camera. Show the list and sizes, then confirm.
- Create `sendId` once per send and **reuse it on every retry**, including
  after an app restart, so nothing is sent twice. A changed file set needs a
  new `sendId`.
- Show upload progress. Then poll the list every 3 s while any send is
  `waiting` or `downloading`; stop when the panel is closed or the app is in
  the background.
- `409 machine_has_no_tablet` or `tablet_removed`: ask to add the tablet.
  `409 tablet_send_id_reused`: new `sendId`. `413`: too large.
  `403 machine_control_disabled` or `machine_inactive`: explain it.

### B. Tablet to phone

The operator uses **Send to Portal** on the tablet. The file becomes a machine
document, so the phone reads it with `GET /machines/{id}/documents`
(`machine.view`):

```ts
type MachineDocument = {
  id: string; fileName: string; contentType: string; sizeBytes: number; uploadedAt: string;
  documentType: "service_report" | "inspection" | "certificate" | "other";
  signedUrl: string;    // open
  downloadUrl: string;  // save under its original name
  fromTablet: boolean; uploadedByName: string | null; canDelete: boolean;
};
```

- Show items with `fromTablet: true` under **From the tablet**.
- There is no event or push for this yet: refetch every 10 s while the panel
  is visible, and on pull to refresh. Highlight files that arrive while it is
  open.
- Open, save and share each file. Refetch for a fresh URL if it has expired.
- The tablet can send PDF, DOC, DOCX, JPG, PNG, HEIC, DXF, LOC, XML and CFG up
  to 50 MiB. DXF, LOC, XML and CFG have `contentType`
  `application/octet-stream`: offer save and share, not a preview.

---

## Tests and report

Add unit tests with the repo's existing tools for: paging (append,
de-duplicate, reset on filter change, stale response ignored), the photo
fallback, the file limit and name checks, and `sendId` reuse on retry.

Test on staging on a real device, Android and iOS if the app ships both. Use
two organisations, A and B, with an Owner or Organisation Admin each.

| # | Test | Expected |
| --- | --- | --- |
| 1 | A requests a transfer on mobile, B approves on the Portal | Machine appears for B and disappears for A |
| 2 | A requests on the Portal, B approves on mobile | Same |
| 3 | Transfer with **Move all machine data** | B sees plant ID, site, history, photo, document, support case |
| 4 | Transfer without it | B sees none of A's history, photos, documents or cases |
| 5 | Received machine | "Active until" notice; Keep active removes it |
| 6 | Reject, cancel, wrong organisation ID, machine not active | Clear message, nothing moves |
| 7 | Machine had a tablet | Disconnected; B can add it with its FIELD ID and password |
| 8 | More than 25 machines | Next page loads on scroll, no duplicates; search resets |
| 9 | Machine with no photo, and with a broken photo | FIELD logo |
| 10 | Send a DXF from phone to tablet | Waiting, Downloading, Arrived; file on the tablet |
| 11 | Send with the network dropped, then retry | One send only |
| 12 | Tablet offline when sending | Arrives after it reconnects |
| 13 | Send to Portal from the tablet | Appears on the phone within about 10 s and opens |
| 14 | Both directions during a remote session | Session stays connected |

Before sending a second file in test 10, check whether the first one is still
in the tablet's Files folder. Each send is a new version of one project, and
the tablet may remove files missing from the newest version. Report what you
see; it is a tablet or backend decision, not something to work around in the
mobile app.

Finish with: what was built, what was tested on which device, what was not
tested, and anything in this document that did not match the API.
