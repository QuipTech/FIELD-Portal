# FIELD Machine app (Windows tablet): reconnect without asking to share the screen again

You are working in the **FIELD Machine app** repository (Windows tablet). Fix
the remote-session reconnect below. **Do not change the backend or the
Portal.** If an endpoint or signaling message behaves differently from this
document, stop and report the request, status and response body.

## Problem

During an active remote session the Portal viewer presses **Reconnect** (or
reconnects by itself after the connection was disconnected for 8 s). The Portal
then opens a new signaling connection and sends a fresh `SDP_OFFER` every 3 s
until it gets an `SDP_ANSWER`.

Today the tablet does not answer until the operator picks the screen to share
again. The Portal stays on "Connecting to the tablet…" and the operator on the
tablet has to click **Share screen** again. It must not. While the session is
`active` and consent is still valid, a Reconnect must resume the picture with
no action on the tablet.

## Before writing code

1. Read the repo's agent and contributor instructions and follow them,
   including branch and commit rules.
2. Find the remote-session code: the signaling WebSocket, the WebRTC peer, the
   screen capture start, the screen picker, heartbeats, `remote:*` socket
   handling. Reuse existing patterns.
3. Read `docs/machine-control/remote-support-contract.md` and
   `docs/machine-control/windows-remote-session-handoff.md` in the Portal repo
   (sections "WebRTC signaling" and "Run and stop the connection").
4. Post a short plan listing the files you will change, then implement.

## What the Portal does on every Reconnect

- Calls `POST /machines/{machineId}/remote-sessions/{id}/connection` and gets a
  new signed viewer URL, with the same `viewerClientId` role.
- Closes its old peer and creates a **new** `RTCPeerConnection`.
- Sends a new `SDP_OFFER` (plus ICE candidates) as `senderClientId =
  viewerClientId`, repeated every 3 s until an answer arrives. Only the first
  answer is applied; later ones are ignored.

So the tablet will receive **a new offer for a session it is already
sharing**, possibly several copies of the same offer, possibly before it has
noticed the old peer died.

## Required behaviour

1. **Capture belongs to the session, not to the peer.** Start screen capture
   once when the session becomes `active` (after consent). Keep the capture
   source and its track alive across peer connection drops. Do not stop capture
   or forget the chosen screen when the peer fails, disconnects or is replaced.
   Stop capture only when the session is no longer `active` (`remote:ended`, a
   heartbeat or end response, `401 DEVICE_TOKEN_REVOKED`, unpairing, local End),
   as the contract already requires.
2. **The screen picker is shown at most once per session.** Remember the chosen
   display/window for the session. A reconnect, a new offer, a new signaling
   connection, or a socket reconnect must never show the picker again. If the
   saved source has gone (monitor unplugged, window closed), fall back to the
   primary display automatically; ask the operator only if there is no display
   at all, and tell them why.
3. **Every new valid offer gets a new peer.** On an `SDP_OFFER` from the
   designated `viewerClientId`:
   - Close the previous peer connection (keep the capture track and microphone).
   - Create a new peer, add the existing screen track, microphone track and
     the viewer's `control` data channel handling, apply the offer, create and
     send the `SDP_ANSWER` to `viewerClientId`, then exchange ICE candidates.
   - Never answer an offer from any other client id.
4. **Duplicate offers are idempotent.** The Portal repeats the same offer every
   3 s. Remember the SDP of the offer in progress; if the same SDP arrives
   again, ignore it. Only an offer with a different SDP replaces the current
   peer. Never tear down a peer that is still negotiating or connected because
   of a repeat.
5. **Keep the signaling socket (MASTER) open and recover it.** Keep the
   presigned WebSocket open while the session is `active`. If it closes, or on
   `GO_AWAY`, call `POST /mc/device/remote-sessions/{id}/connection` for a
   fresh URL and reopen it (backoff 1, 2, 4, 8, max 30 s; `503
   remote_support_unavailable` also backs off). Do this silently, with no
   operator action, and do not touch capture. Refresh the URL before
   `expiresAt` is a problem: the URL only has to be valid when the socket is
   opened.
6. **Peer drops recover without the operator.** If the peer becomes
   `disconnected` or `failed`, close it, keep capture, and wait for the next
   offer. Do not show an error or a picker.
7. **Session and consent rules still apply.** Reconnect never bypasses consent.
   Answer offers only while the session is `active` and the operator's consent
   (view only vs control) is unchanged. `controlAllowed` and the scope stay as
   decided; a reconnect never upgrades view only to control. After a restart of
   the app, reconcile with `GET /mc/device/remote-sessions/current`; resume
   capture only if the session is `active` and consent for this session is
   still on record locally, otherwise end it.
8. **Keep the operator informed, quietly.** The Recording indicator and **End
   session** stay visible throughout. Show a small "Reconnecting…" state while
   there is no peer, and go back to normal when connected. No dialog and no
   click needed.
9. **Heartbeats continue** every 15 s during the reconnect. The session ends
   after 60 s without a heartbeat from either side.

## Logging

Log (no tokens, signed URLs or ICE credentials): offer received (new / duplicate),
old peer closed, new peer created, answer sent, peer state changes, signaling
socket closed / reopened with attempt number, picker shown (should be once per
session), capture source reused or replaced.

## Tests

Add unit tests with the repo's existing tools for:

- a second, different offer replaces the peer and the capture track is reused;
- the same offer repeated three times creates one peer and one answer;
- an offer from another client id is ignored;
- the picker is requested once per session, not after a peer drop or a new offer;
- a closed signaling socket reopens with a fresh `connection` call and capture
  keeps running;
- capture stops when the session is no longer `active`.

## Test on a real Windows tablet with the Portal on staging

Staging API: `https://staging-api.quiptechfield.com.au` (no `/api` prefix).

| # | Test | Expected |
| --- | --- | --- |
| 1 | Start a session, allow, share once | Picture in the Portal |
| 2 | Press **Reconnect** in the Portal | Picture back within a few seconds; the tablet shows no picker and no click is needed |
| 3 | Press Reconnect five times in a row | Always recovers; one picker at most, at the start |
| 4 | Turn the tablet's Wi-Fi off 20 s, then on | Picture returns by itself; no picker |
| 5 | Close the Portal tab and open a new session window for the same session | Picture returns without the picker |
| 6 | View-only session, then Reconnect | Still view only |
| 7 | End from the tablet and from the Portal | Capture stops at once, indicator hides |
| 8 | Unplug or change the shared monitor, then Reconnect | Falls back to the primary display, no picker |
| 9 | Send a file from the Portal during and after a Reconnect | Still arrives; session stays connected |

Finish with: what you built, what you tested on which tablet and Windows
build, what was not tested, and anything in this document that did not match
the API or the signaling behaviour.
