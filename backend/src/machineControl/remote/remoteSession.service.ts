import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../auth/types/authenticatedUser';
import { hashToken } from '../../common/security/tokenHasher';
import { DatabaseService } from '../../database/database.service';
import { requireMachineAccess } from '../../machineSharing/access/machineAccess';
import { IncomingFile } from '../../storage/types/storedFile';
import {
  findDeviceByTokenHash,
  findSessionState,
} from '../session/deviceSession.repository';
import {
  PairedDevice,
  revokedTokenError,
} from '../session/deviceSession.service';
import { assertFullMachineAccess } from '../../machineLifecycle/activeMachine/activeMachine.repository';
import { ACCESSIBLE_MACHINES } from '../../machineSharing/access/machineScope';
import { ConnectByFieldIdDto } from '../tablets/tabletAccess.dtos';
import { findMachineFieldId } from '../tablets/tabletAccess.repository';
import { TabletCredentialsService } from '../tablets/tabletCredentials.service';
import { KvsSignalingService } from './kvsSignaling.service';
import { RemoteDebugLog, describeError } from './remoteDebugLog';
import { RemoteRecordingService } from './remoteRecording.service';
import * as repository from './remoteSession.repository';
import {
  CreateRemoteSessionDto,
  REMOTE_MAX_PART_BYTES,
  REMOTE_MAX_PARTS,
  REMOTE_CONVERT_ATTEMPTS,
  REMOTE_CONVERT_SEEN_SECONDS,
  REMOTE_CONVERT_STALE_SECONDS,
  REMOTE_RECORDING_GRACE_SECONDS,
  REMOTE_REQUEST_SECONDS,
  RemoteDecisionDto,
  RemoteSession,
  RemoteSessionRow,
  RequestRemoteHelpDto,
  RemoteSignalingConnection,
  toRemoteSession,
} from './remoteSession.types';

const sessionSummary = (session: RemoteSession) => ({
  status: session.status,
  endReason: session.endReason,
  endedBy: session.endedBy,
  control: session.scope.control,
});

const connectionSummary = (connection: RemoteSignalingConnection) => ({
  channelArn: connection.channelArn,
  clientId: connection.clientId,
  viewerClientId: connection.viewerClientId,
  controlAllowed: connection.controlAllowed,
  iceServers: connection.iceServers.length,
  turnServers: connection.iceServers.filter((server) =>
    server.urls.some((url) => url.startsWith('turn')),
  ).length,
  expiresAt: connection.expiresAt,
});

const notActive = () =>
  new ConflictException({
    code: 'remote_session_not_active',
    message: 'This remote session is not running.',
  });

const notFound = () =>
  new NotFoundException({
    code: 'remote_session_not_found',
    message: 'Remote session not found.',
  });

const notRequester = () =>
  new ForbiddenException({
    code: 'remote_session_not_requester',
    message: 'Only the person who started this remote session can do that.',
  });

// Remote support sessions (migration 0139) for both sides: the Portal
// person who asks, views and records, and the tablet that answers and
// streams. Access to the media is a presigned signaling connection per
// side (KvsSignalingService), issued only while the session is active.
@Injectable()
export class RemoteSessionService {
  private readonly logger = new Logger(RemoteSessionService.name);
  private readonly debug = new RemoteDebugLog(RemoteSessionService.name);
  // Debug only: last session/status each tablet saw on /current, so the
  // log shows changes rather than every poll.
  private readonly lastSeenByDevice = new Map<string, string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly kvs: KvsSignalingService,
    private readonly recordings: RemoteRecordingService,
    private readonly credentials: TabletCredentialsService,
  ) {}

  // ── Portal ──────────────────────────────────────────────────────────

  create = (
    actor: AuthenticatedUser,
    machineId: string,
    dto: CreateRemoteSessionDto,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'portal create (Connect)',
      {
        machineId,
        userId: actor.userId,
        control: dto.control ?? true,
        kvsEnabled: this.kvs.isEnabled(),
      },
      () => this.createSession(actor, machineId, dto),
      (session) => ({
        sessionId: session.id,
        deviceId: session.deviceId,
        ...sessionSummary(session),
      }),
    );

  // A tablet with a FIELD ID needs its password and starts at once; one
  // paired with a code asks its operator to Allow.
  private createSession = async (
    actor: AuthenticatedUser,
    machineId: string,
    dto: CreateRemoteSessionDto,
  ): Promise<RemoteSession> => {
    this.kvs.requireEnabled();
    const fieldId = await this.db.withActor(actor, async (client) => {
      await requireMachineAccess(client, machineId, 'contribute');
      return findMachineFieldId(client, machineId);
    });
    if (fieldId) {
      if (!dto.password) {
        throw new BadRequestException({
          code: 'remote_password_required',
          message: "Enter this tablet's password.",
        });
      }
      await this.credentials.verify(actor, {
        fieldId,
        password: dto.password,
        machineId,
      });
    }
    return this.openSession(actor, machineId, dto.control ?? true, !!fieldId);
  };

  // Connect from anywhere in the Portal with only the tablet's ID and password.
  connectByFieldId = (
    actor: AuthenticatedUser,
    dto: ConnectByFieldIdDto,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'portal connect by FIELD ID',
      { userId: actor.userId, control: dto.control ?? true },
      async () => {
        this.kvs.requireEnabled();
        const { machineId } = await this.credentials.verify(actor, {
          fieldId: dto.fieldId,
          password: dto.password,
          machineId: null,
        });
        if (!machineId) {
          throw new ConflictException({
            code: 'tablet_not_assigned',
            message: 'Add this tablet to a machine first.',
          });
        }
        await this.db.withActor(actor, async (client) => {
          await requireMachineAccess(client, machineId, 'contribute');
          await assertFullMachineAccess(
            client,
            actor.tenantId,
            machineId,
            ACCESSIBLE_MACHINES,
          );
        });
        return this.openSession(actor, machineId, dto.control ?? true, true);
      },
      (session) => ({
        sessionId: session.id,
        deviceId: session.deviceId,
        ...sessionSummary(session),
      }),
    );

  private openSession = (
    actor: AuthenticatedUser,
    machineId: string,
    control: boolean,
    unattended: boolean,
  ): Promise<RemoteSession> =>
    this.db.withActor(actor, async (client) => {
      const state = await findSessionState(client, machineId);
      this.debug.info('portal create: tablet state', {
        machineId,
        hasPairedTablet: Boolean(state),
        tabletOnline: state?.tabletOnline ?? null,
      });
      if (state && !state.tabletOnline) {
        throw new ConflictException({
          code: 'remote_tablet_offline',
          message:
            "This machine's tablet is offline. Remote support needs the FIELD Machine app open and online.",
        });
      }
      const params = {
        machineId,
        control,
        viewerClientId: `viewer-${randomBytes(16).toString('hex')}`,
      };
      const row = unattended
        ? await repository.startUnattended(client, params)
        : await repository.requestSession(client, {
            ...params,
            requestSeconds: REMOTE_REQUEST_SECONDS,
          });
      return toRemoteSession(row);
    });

  get = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSession> =>
    toRemoteSession(await this.portalRow(actor, machineId, sessionId, 'read'));

  pendingHelp = (actor: AuthenticatedUser, machineId: string) =>
    this.db.withActor(actor, async (client) => {
      await requireMachineAccess(client, machineId, 'contribute');
      const row = await repository.findPendingHelp(client, machineId);
      return { session: row ? toRemoteSession(row) : null };
    });

  claimHelp = (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ) =>
    this.debug.trace(
      'portal claim help',
      { machineId, sessionId, userId: actor.userId },
      () => {
        this.kvs.requireEnabled();
        return this.db.withActor(actor, async (client) => {
          await requireMachineAccess(client, machineId, 'contribute');
          return toRemoteSession(
            await repository.claimHelp(client, machineId, sessionId),
          );
        });
      },
      sessionSummary,
    );

  // The viewer's presigned way onto the channel; the requester only.
  viewerConnection = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSignalingConnection> =>
    this.debug.trace(
      'portal VIEWER connection',
      { machineId, sessionId, userId: actor.userId },
      async () => {
        const row = await this.portalRow(actor, machineId, sessionId, 'read');
        if (row.requester_id !== actor.userId) throw notRequester();
        return this.connection(row, 'VIEWER');
      },
      connectionSummary,
    );

  viewerHeartbeat = (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
    interacted: boolean,
  ): Promise<RemoteSession> =>
    this.db
      .withActor(actor, async (client) => {
        await requireMachineAccess(client, machineId, 'read');
        const row = await repository.findForMachine(
          client,
          machineId,
          sessionId,
        );
        if (!row) throw notFound();
        if (row.requester_id !== actor.userId) throw notRequester();
        return toRemoteSession(
          await repository.touch(client, {
            sessionId,
            side: 'viewer',
            interacted,
            deviceId: null,
          }),
        );
      })
      .then(
        (session) => {
          if (session.status !== 'active') {
            this.debug.info('portal heartbeat: session not active', {
              sessionId,
              ...sessionSummary(session),
            });
          }
          return session;
        },
        (error: unknown) => {
          this.debug.warn('portal heartbeat FAILED', {
            sessionId,
            ...describeError(error),
          });
          throw error;
        },
      );

  // The requester, or anyone allowed to add to the machine, ends it.
  endFromPortal = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'portal end',
      { machineId, sessionId, userId: actor.userId },
      () => this.endPortalSession(actor, machineId, sessionId),
      sessionSummary,
    );

  private endPortalSession = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSession> => {
    const row = await this.db.withActor(actor, async (client) => {
      const current = await repository.findForMachine(
        client,
        machineId,
        sessionId,
      );
      if (!current) throw notFound();
      if (current.requester_id !== actor.userId) {
        await requireMachineAccess(client, machineId, 'contribute');
      }
      return repository.endSession(client, {
        sessionId,
        reason: current.status === 'requested' ? 'cancelled' : 'portal_ended',
        by: 'portal',
        deviceId: null,
      });
    });
    await this.releaseChannel(row);
    return toRemoteSession(row);
  };

  // One part of the recording, in order from 1; the requester only.
  uploadRecordingPart = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
    partNumber: number,
    file: IncomingFile | undefined,
  ): Promise<{ part: number; bytes: number }> => {
    if (
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      partNumber > REMOTE_MAX_PARTS
    ) {
      throw new BadRequestException('Part number must be 1 to 2000.');
    }
    if (!file?.buffer?.length) throw new BadRequestException('Part is empty.');
    if (file.buffer.length > REMOTE_MAX_PART_BYTES) {
      throw new PayloadTooLargeException('Recording part is too large.');
    }
    const row = await this.portalRow(actor, machineId, sessionId, 'read');
    if (row.requester_id !== actor.userId) throw notRequester();
    this.debug.info('recording part received', {
      sessionId,
      partNumber,
      bytes: file.buffer.length,
      status: row.status,
      recordingStatus: row.recording_status,
    });
    this.assertRecordingOpen(row);

    let current = row;
    if (current.recording_status === 'pending' && !current.recording_key) {
      const key = this.recordings.recordingKey(row);
      const uploadId = await this.recordings.createUpload(key);
      current = await repository.recordingStart(
        this.db,
        sessionId,
        key,
        uploadId,
      );
      if (current.recording_upload_id !== uploadId) {
        await this.recordings.abort(key, uploadId);
      }
    }
    if (current.recording_status !== 'recording') {
      this.debug.warn('recording upload could not start (database refused)', {
        sessionId,
        status: current.status,
        recordingStatus: current.recording_status,
      });
      throw notActive();
    }
    const etag = await this.recordings.uploadPart(
      current.recording_key!,
      current.recording_upload_id!,
      partNumber,
      file.buffer,
    );
    await repository.recordingPart(
      this.db,
      sessionId,
      partNumber,
      etag,
      file.buffer.length,
    );
    return { part: partNumber, bytes: file.buffer.length };
  };

  // The viewer's recording is complete (or failed on its side).
  completeRecording = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
    failed: boolean,
  ): Promise<RemoteSession> => {
    const row = await this.portalRow(actor, machineId, sessionId, 'read');
    if (row.requester_id !== actor.userId) throw notRequester();
    this.debug.info('recording complete requested by viewer', {
      sessionId,
      viewerFailed: failed,
      recordingStatus: row.recording_status,
      parts: row.recording_parts.length,
    });
    return toRemoteSession(
      await this.finishRecording(
        sessionId,
        failed ? 'The viewer could not record this session.' : null,
      ),
    );
  };

  recordingUrl = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ) => {
    const row = await this.portalRow(actor, machineId, sessionId, 'read');
    if (row.recording_status !== 'completed' || !row.recording_key) {
      throw new NotFoundException({
        code: 'remote_recording_unavailable',
        message: 'This session has no recording to play.',
      });
    }
    return this.recordings.playbackUrl(row);
  };

  transcript = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ) => {
    const row = await this.portalRow(actor, machineId, sessionId, 'read');
    return {
      status: row.transcript_status,
      text:
        row.transcript_status === 'completed'
          ? (row.transcript_text ?? '')
          : null,
      error: row.transcript_status === 'failed' ? row.transcript_error : null,
    };
  };

  // Deletes a closed session's recording and transcript (files and the
  // session's pointers to them). The session stays in History.
  deleteRecording = (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'portal delete recording',
      { machineId, sessionId, userId: actor.userId },
      () => this.deleteWith(actor, machineId, sessionId, repository.deleteRecording),
      sessionSummary,
    );

  // Deletes the recording and removes the session from the machine's
  // History (its history entry is soft-deleted for audit).
  deleteSession = (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'portal delete session',
      { machineId, sessionId, userId: actor.userId },
      () => this.deleteWith(actor, machineId, sessionId, repository.deleteSession),
      sessionSummary,
    );

  private deleteWith = async (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
    remove: (client: PoolClient, sessionId: string) => Promise<RemoteSessionRow | undefined>,
  ): Promise<RemoteSession> => {
    const before = await this.db.withActor(actor, async (client) => {
      await requireMachineAccess(client, machineId, 'contribute');
      const row = await repository.findForMachine(client, machineId, sessionId);
      if (!row) throw notFound();
      if (['requested', 'active'].includes(row.status)) {
        throw new ConflictException({
          code: 'remote_session_open',
          message: 'End the remote session before deleting it.',
        });
      }
      const removed = await remove(client, sessionId);
      if (!removed) {
        throw new ForbiddenException({
          code: 'remote_session_not_owner',
          message: "Only the machine's organisation can delete its remote sessions.",
        });
      }
      return removed;
    });
    await this.recordings.deleteFiles(before);
    return toRemoteSession({
      ...before,
      recording_status: 'none',
      recording_key: null,
      transcript_status: 'none',
    });
  };

  // ── Tablet ──────────────────────────────────────────────────────────

  requestHelp = (
    device: PairedDevice,
    token: string,
    dto: RequestRemoteHelpDto,
  ) =>
    this.debug.trace(
      'tablet request help',
      {
        deviceId: device.deviceId,
        machineId: device.machineId,
        requestId: dto.requestId,
        control: dto.control,
      },
      () => {
        this.kvs.requireEnabled();
        return this.withDevice(device, token, async (client) =>
          toRemoteSession(
            await repository.requestHelp(
              client,
              device.deviceId,
              dto.requestId,
              dto.control,
              `viewer-${randomBytes(16).toString('hex')}`,
            ),
          ),
        );
      },
      sessionSummary,
    );

  // The tablet's open session (requested or active), if any: for start-up,
  // reconnects, and a missed remote:requested event.
  currentForDevice = (device: PairedDevice, token: string) =>
    this.withDevice(device, token, async (client) => {
      const row = await repository.findForDevice(client, device.deviceId, null);
      return { session: row ? toRemoteSession(row) : null };
    }).then(
      (result) => {
        const seen = result.session
          ? `${result.session.id}:${result.session.status}`
          : 'none';
        if (this.lastSeenByDevice.get(device.deviceId) !== seen) {
          this.lastSeenByDevice.set(device.deviceId, seen);
          this.debug.info('tablet /current: tablet now sees', {
            deviceId: device.deviceId,
            machineId: device.machineId,
            sessionId: result.session?.id ?? null,
            ...(result.session ? sessionSummary(result.session) : {}),
          });
        }
        return result;
      },
      (error: unknown) => {
        this.debug.warn('tablet /current FAILED', {
          deviceId: device.deviceId,
          ...describeError(error),
        });
        throw error;
      },
    );

  getForDevice = (device: PairedDevice, token: string, sessionId: string) =>
    this.withDevice(device, token, async (client) => {
      const row = await repository.findForDevice(
        client,
        device.deviceId,
        sessionId,
      );
      if (!row) throw notFound();
      return toRemoteSession(row);
    });

  decide = (
    device: PairedDevice,
    token: string,
    sessionId: string,
    dto: RemoteDecisionDto,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'tablet decision',
      {
        deviceId: device.deviceId,
        sessionId,
        decision: dto.decision,
        allowControl: dto.allowControl ?? true,
      },
      () => this.decideSession(device, token, sessionId, dto),
      sessionSummary,
    );

  private decideSession = (
    device: PairedDevice,
    token: string,
    sessionId: string,
    dto: RemoteDecisionDto,
  ): Promise<RemoteSession> =>
    this.withDevice(device, token, async (client) => {
      const row = await repository.findForDevice(
        client,
        device.deviceId,
        sessionId,
      );
      if (!row) throw notFound();
      if (row.initiated_by === 'tablet') {
        throw new ConflictException({
          code: 'remote_session_claim_required',
          message: 'A Portal support user must join this help request.',
        });
      }
      return toRemoteSession(
        await repository.decide(client, {
          deviceId: device.deviceId,
          sessionId,
          allow: dto.decision === 'allow',
          allowControl: dto.allowControl ?? true,
        }),
      );
    });

  tabletConnection = async (
    device: PairedDevice,
    token: string,
    sessionId: string,
  ): Promise<RemoteSignalingConnection> =>
    this.debug.trace(
      'tablet MASTER connection',
      { deviceId: device.deviceId, machineId: device.machineId, sessionId },
      async () => {
        const row = await this.withDevice(device, token, (client) =>
          repository.findForDevice(client, device.deviceId, sessionId),
        );
        if (!row) throw notFound();
        return this.connection(row, 'MASTER');
      },
      connectionSummary,
    );

  tabletHeartbeat = (
    device: PairedDevice,
    token: string,
    sessionId: string,
    interacted: boolean,
  ): Promise<RemoteSession> =>
    this.withDevice(device, token, async (client) =>
      toRemoteSession(
        await repository.touch(client, {
          sessionId,
          side: 'tablet',
          interacted,
          deviceId: device.deviceId,
        }),
      ),
    ).then(
      (session) => {
        if (session.status !== 'active') {
          this.debug.info('tablet heartbeat: session not active', {
            sessionId,
            ...sessionSummary(session),
          });
        }
        return session;
      },
      (error: unknown) => {
        this.debug.warn('tablet heartbeat FAILED', {
          deviceId: device.deviceId,
          sessionId,
          ...describeError(error),
        });
        throw error;
      },
    );

  endFromTablet = async (
    device: PairedDevice,
    token: string,
    sessionId: string,
  ): Promise<RemoteSession> =>
    this.debug.trace(
      'tablet end',
      { deviceId: device.deviceId, sessionId },
      () => this.endTabletSession(device, token, sessionId),
      sessionSummary,
    );

  private endTabletSession = async (
    device: PairedDevice,
    token: string,
    sessionId: string,
  ): Promise<RemoteSession> => {
    const row = await this.withDevice(device, token, (client) =>
      repository.endSession(client, {
        sessionId,
        reason: 'tablet_ended',
        by: 'tablet',
        deviceId: device.deviceId,
      }),
    );
    await this.releaseChannel(row);
    return toRemoteSession(row);
  };

  // ── Shared ──────────────────────────────────────────────────────────

  // Closes the upload once, whoever gets there first (the viewer at the end,
  // or the worker after the grace period): the recording then waits for its
  // MP4, or has failed, or never existed.
  finishRecording = (
    sessionId: string,
    viewerError: string | null,
  ): Promise<RemoteSessionRow> =>
    this.db.transaction(async (client) => {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 39))',
        [sessionId],
      );
      const { rows } = await client.query<RemoteSessionRow>(
        'SELECT * FROM mc_remote_sessions_by_id($1)',
        [sessionId],
      );
      const row = rows[0];
      if (!row) throw notFound();
      if (!['pending', 'recording'].includes(row.recording_status)) return row;
      // Already uploaded: convertNextRecording takes it from here.
      if (row.recording_status === 'pending' && row.recording_key) return row;

      const abortUpload = async () => {
        if (row.recording_key && row.recording_upload_id) {
          await this.recordings.abort(
            row.recording_key,
            row.recording_upload_id,
          );
        }
      };
      const fail = async (message: string) => {
        await abortUpload();
        return repository.recordingFinish(
          client,
          sessionId,
          'failed',
          message,
          null,
        );
      };
      // Nothing was ever uploaded: there is no recording to have failed,
      // whatever the viewer reported.
      if (row.recording_parts.length === 0) {
        this.debug.warn(
          'no recording: no part was uploaded (the Portal never got video, or every upload was refused)',
          { sessionId, recordingStatus: row.recording_status, viewerError },
        );
        await abortUpload();
        return repository.recordingFinish(
          client,
          sessionId,
          'none',
          null,
          null,
        );
      }
      if (viewerError) {
        this.debug.warn('recording failed: viewer reported a failure', { sessionId, viewerError });
        return fail(viewerError);
      }
      try {
        await this.recordings.complete(row);
      } catch (error) {
        this.logger.warn(
          `Completing recording ${sessionId} failed: ${String(error)}`,
        );
        return fail('The recording could not be saved.');
      }
      this.debug.info('recording uploaded; waiting for its MP4', {
        sessionId,
        parts: row.recording_parts.length,
      });
      return (await repository.recordingUploaded(client, sessionId))!;
    });

  // Makes the MP4 of one uploaded recording and completes it. False when
  // none is waiting.
  convertNextRecording = async (): Promise<boolean> => {
    const row = await repository.convertClaim(
      this.db,
      REMOTE_CONVERT_STALE_SECONDS,
    );
    if (!row) return false;
    const giveUp = () =>
      repository.recordingFinish(
        this.db,
        row.id,
        'failed',
        'The recording could not be converted.',
        null,
      );
    // Every earlier try died without reporting (the container restarted).
    if (row.recording_convert_attempts > REMOTE_CONVERT_ATTEMPTS) {
      await giveUp();
      return true;
    }
    const seen = setInterval(() => {
      repository.convertSeen(this.db, row.id).catch(() => undefined);
    }, REMOTE_CONVERT_SEEN_SECONDS * 1000);
    try {
      const key = await this.recordings.createMp4(row);
      const job = await this.recordings.startTranscription(row);
      const done = await repository.convertFinish(this.db, row.id, key, job);
      // Deleted while it was converting: take the new file away too.
      if (done?.recording_status !== 'completed') {
        await this.recordings.deleteFiles(row);
      }
      this.debug.info('recording completed', {
        sessionId: row.id,
        transcriptJob: job,
      });
    } catch (error) {
      // Tried again once the claim goes stale.
      this.logger.warn(
        `Converting recording ${row.id} failed (try ${row.recording_convert_attempts}): ${String(error)}`,
      );
      if (row.recording_convert_attempts >= REMOTE_CONVERT_ATTEMPTS) {
        await giveUp();
      }
    } finally {
      clearInterval(seen);
    }
    return true;
  };

  // Deletes a closed session's channel; the worker retries any failure.
  releaseChannel = async (row: RemoteSessionRow): Promise<void> => {
    if (['requested', 'active'].includes(row.status) || !row.channel_arn)
      return;
    if (row.channel_deleted_at) return;
    try {
      await this.kvs.deleteChannel(row.channel_arn);
      await repository.channelDeleted(this.db, row.id);
    } catch (error) {
      this.logger.warn(
        `Deleting channel for ${row.id} failed: ${String(error)}`,
      );
    }
  };

  private connection = async (
    row: RemoteSessionRow,
    role: 'MASTER' | 'VIEWER',
  ): Promise<RemoteSignalingConnection> => {
    this.debug.info(`${role} connection: session row`, {
      sessionId: row.id,
      status: row.status,
      channelName: row.channel_name,
      channelArn: row.channel_arn,
      viewerClientId: row.viewer_client_id,
      controlGranted: row.control_granted,
    });
    if (row.status !== 'active' || !row.channel_name) {
      this.debug.warn(
        `${role} connection refused: session is not active (operator has not allowed yet, or it already ended)`,
        {
          sessionId: row.id,
          status: row.status,
        },
      );
      throw notActive();
    }
    const channelArn =
      row.channel_arn ?? (await this.kvs.ensureChannel(row.channel_name));
    if (!row.channel_arn)
      await repository.setChannel(this.db, row.id, channelArn);

    // The session may have closed while the channel was being made.
    const { rows } = await this.db.query<RemoteSessionRow>(
      'SELECT * FROM mc_remote_sessions_by_id($1)',
      [row.id],
    );
    if (rows[0]?.status !== 'active') {
      this.debug.warn(
        `${role} connection: session closed while the channel was being made`,
        {
          sessionId: row.id,
          status: rows[0]?.status,
        },
      );
      await this.releaseChannel({ ...rows[0], channel_arn: channelArn });
      throw notActive();
    }
    const clientId = role === 'VIEWER' ? row.viewer_client_id : null;
    const access = await this.kvs.access({ channelArn, role, clientId });
    return {
      sessionId: row.id,
      role,
      region: this.kvs.region,
      channelArn,
      clientId,
      viewerClientId: row.viewer_client_id,
      controlAllowed: row.control_granted,
      ...access,
    };
  };

  private assertRecordingOpen(row: RemoteSessionRow) {
    if (!row.record) throw notActive();
    if (row.status === 'active') return;
    const endedAt = row.ended_at ? new Date(row.ended_at).getTime() : 0;
    const withinGrace =
      row.status === 'ended' &&
      Date.now() - endedAt < REMOTE_RECORDING_GRACE_SECONDS * 1000;
    // 'pending' too: a short session's first and only part arrives as it
    // ends (migration 0141 lets that upload start within the grace period).
    if (!withinGrace || !['pending', 'recording'].includes(row.recording_status)) {
      this.debug.warn('recording part refused: session closed and outside the grace period', {
        sessionId: row.id,
        status: row.status,
        recordingStatus: row.recording_status,
        endedAt: row.ended_at,
      });
      throw notActive();
    }
  }

  private portalRow = (
    actor: AuthenticatedUser,
    machineId: string,
    sessionId: string,
    need: 'read' | 'contribute',
  ): Promise<RemoteSessionRow> =>
    this.db.withActor(actor, async (client) => {
      await requireMachineAccess(client, machineId, need);
      const row = await repository.findForMachine(client, machineId, sessionId);
      if (!row) throw notFound();
      return row;
    });

  // As design delivery: the token is still this tablet's, and the machine
  // is active with Machine Control on.
  private withDevice<T>(
    device: PairedDevice,
    token: string,
    work: (client: PoolClient) => Promise<T>,
  ) {
    return this.db.withTenant(device.tenantId, async (client) => {
      const current = await findDeviceByTokenHash(client, hashToken(token));
      if (current?.device_id !== device.deviceId) throw revokedTokenError();
      const { rowCount } = await client.query(
        `SELECT 1 FROM machines m JOIN tenants t ON t.id = m.tenant_id
         WHERE m.id = $1 AND m.tenant_id = $2 AND m.deleted_at IS NULL
           AND m.lifecycle_state = 'active' AND t.deleted_at IS NULL AND t.machine_control_enabled`,
        [device.machineId, device.tenantId],
      );
      if (!rowCount) {
        throw new ForbiddenException({
          code: 'remote_support_unavailable_for_machine',
          message: 'Remote support is unavailable for this machine.',
        });
      }
      return work(client);
    });
  }
}
