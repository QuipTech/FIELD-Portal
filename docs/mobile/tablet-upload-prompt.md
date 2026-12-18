# FIELD mobile app: bigger files, upload progress, cancel and resend

You are working in the **FIELD mobile app** repository. Update **Send file to
the machine tablet** to match the Portal. The backend is already deployed. **Do
not change the backend.** If an endpoint does not behave as written here, stop
and report the request, status and response body.

## Before writing code

1. Read the repo's agent and contributor instructions and follow them,
   including the branch and commit rules.
2. Find the existing send-to-tablet screen, API client, upload code, token
   refresh and tests. Reuse them. If the screen does not exist yet, build Task 3
   of the earlier brief (`mobile-app-prompt.md` in the Portal's `docs/mobile/`)
   with the changes below.
3. Post a short plan listing the files you will change, then implement.

## API

- Staging: `https://staging-api.quiptechfield.com.au`
- Production: `https://api.quiptechfield.com.au`
- No `/api` prefix. Send `Authorization: Bearer <accessToken>` and
  `X-Field-Client: mobile`.

`POST /machines/{id}/tablet-files`, `multipart/form-data`: `sendId` (UUID made
by the app), `names` (JSON array of file names, same order as the files) and one
`files` part per file. Returns `201` with the send. The request and response are
unchanged.

## 1. New limits

| | Old | New |
| --- | --- | --- |
| Per file | 5 MiB | **50 MiB** (52,428,800 bytes) |
| Per send | 20 MiB | **100 MiB** (104,857,600 bytes) |
| Files per send | 32 | 32 |

Update the checks, hint text and error messages. `413` with
`tablet_file_too_large` or `tablet_send_too_large` still applies.

Files this large must be **streamed from disk**. Do not read whole files into
memory or convert them to base64. Allow the upload at least 15 minutes before a
client timeout.

## 2. Upload progress

While uploading show:

- a progress bar and percent;
- "12 MB of 48 MB uploaded · 36 MB left";
- per file: "Uploaded", or how much of it has gone (files go up in order, so
  fill them one after another from the total bytes sent);
- the button reads "Uploading 26%".

At 100% the server is still saving. Show "Upload complete. Saving on the
server…" and "Saving…" on the button until the `201` arrives. Tell the user to
keep the app open. Use progress from the real request body, not a timer. Stop
the user sending twice or changing the file list while uploading.

After the `201`, poll `GET /machines/{id}/tablet-files` every 3 s while a send
is `waiting` or `downloading`, with a spinner: "Uploaded. Waiting for the tablet
to start…" or "The tablet is downloading…". The tablet reports no byte
progress, so **do not show a percent for the download**.

## 3. Cancel

- Show **Cancel** while uploading. It aborts the HTTP request.
- After cancelling show "Upload cancelled. Nothing was sent to the tablet." and
  keep the chosen files.
- **Hide Cancel once all bytes are sent** ("Saving…"): the server may already be
  creating the send, so cancelling could not be promised.
- There is no API to cancel a send that is `waiting` or `downloading`. Do not
  offer it.

## 4. Resend

- After a cancel or a failed upload the button reads **Resend** and sends the
  same files without picking them again.
- **Reuse the same `sendId`** for the same files, including after an app
  restart if the app keeps the draft, so nothing is delivered twice. Make a new
  `sendId` when the file set changes.
- `409 tablet_send_id_reused`: make a new `sendId` and let the user resend.
- A token that expired during the upload: refresh it and send once more.

## 5. App going to the background

Use the platform's background-capable upload if the app already has one. If not,
say in your report what happens on iOS and Android when the app is backgrounded
mid-upload, show a failed state with **Resend**, and never leave a spinner that
does not end.

## Also check: remote session recordings

If the app plays remote session recordings
(`GET /machines/{id}/remote-sessions/{sid}/recording`):

- the URL is now an **MP4**, which iOS plays;
- `recordingStatus` `pending` or `recording` means not ready yet: show
  "Recording is being saved" and refetch later;
- `none` and `failed`: show "No recording";
- recordings made before this change may still be WebM and will not play on
  iOS: show a clear message instead of a broken player.

## Tests

Add unit tests with the repo's existing tools for: the new limits, per-file
progress, cancel keeping the files, resend reusing `sendId`, a new `sendId` when
files change, and Cancel hidden at 100%.

Test on a real device on staging (Android and iOS if both ship): send a 45 MB
file; cancel halfway and resend; turn the network off mid-upload and resend;
confirm the tablet receives it **once**.

Finish with: what was built, what was tested on which device, what was not
tested, and anything here that did not match the API.
