import { MachineAccessLevel } from '../../machineSharing/access/machineAccess';
import { MachineGroupRef } from '../../machineSharing/types/machineGroupTypes';
import { LifecycleState } from '../../machineLifecycle/lifecycleTransitions';
import { AssignedTechnician } from '../../machineAssignments/assignedTechnicianMapper';
import { MachineDocumentType } from '../dto/machineDocumentDtos';

export interface MachineSummary {
  id: string;
  serialNumber: string;
  fleetNumber: string | null;
  // What people call the machine: asset number, else fleet, else serial.
  label: string;
  site: string | null;
  operatingHours: number | null;
  manufacturer: string;
  model: string;
  status: string;
}

export interface MachineDetail extends MachineSummary {
  // The machine model's id, e.g. to find its manuals in the knowledge library.
  modelId: string;
  // The customer's Plant ID / asset number, exactly as entered.
  plantId: string | null;
  hoursReadAt: string | null;
  // registered / active / archived / sold. Anything but active shows
  // identity and summary only.
  lifecycleState: LifecycleState;
  // Whoever registered the machine.
  owner: { id: string; name: string; avatarUrl: string | null } | null;
  // Open or in-progress support cases about the machine.
  openCaseCount: number;
  // Its machine groups the caller may know about.
  groups: MachineGroupRef[];
  // The organisation that owns it; isShared when that isn't the caller's.
  // A shared machine's people (owner, technicians) are left out.
  owningOrganisationName: string;
  isShared: boolean;
  // 'owner', or a shared machine's 'view' / 'contribute'.
  accessLevel: MachineAccessLevel;
  // Signed for 15 minutes: the cover photo, else the newest gallery photo.
  photoUrl: string | null;
  assignedTechnicians: AssignedTechnician[];
}

export interface MachinePhoto {
  id: string;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedAt: string;
  // Signed on read, valid 15 minutes; the database only holds the key.
  signedUrl: string;
}

export interface HistoryEntry {
  id: string;
  entryType: string;
  description: string;
  isAmendment: boolean;
  createdAt: string;
  // Null once the author's account has been deleted.
  author: { id: string; name: string } | null;
  // On a shared machine, an author in another organisation shows as that
  // organisation instead of the person.
  authorOrganisationName: string | null;
  // The installed component the entry is about, if one was named.
  component: { id: string; name: string; systemName: string } | null;
  operatingHours: number | null;
  downtimeHours: number | null;
  photos: MachinePhoto[];
  documents: MachineDocumentFile[];
  // Set on a 'remote_session' entry. Playback and the transcript come from
  // /machines/:machineId/remote-sessions/:id/recording and /transcript.
  remoteSession: RemoteSessionSummary | null;
  // Set on a 'file_transfer' entry: files sent to the machine's tablet.
  fileTransfer: FileTransferSummary | null;
}

export interface FileTransferSummary {
  status: string;
  error: string | null;
  cancelled: boolean;
  files: { name: string; sizeBytes: number }[];
}

export interface RemoteSessionSummary {
  id: string;
  requesterName: string;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  endReason: string | null;
  recordingStatus: string;
  transcriptStatus: string;
}

export interface MachineDocumentFile {
  id: string;
  historyEntryId: string | null;
  documentType: MachineDocumentType;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
  // Both signed on read, valid 15 minutes. signedUrl opens the file in the
  // browser where it can; downloadUrl saves it under its original name.
  signedUrl: string;
  downloadUrl: string;
}

// A row on the machine's Documents tab.
export interface MachineDocument extends MachineDocumentFile {
  // The person, or their organisation on a shared machine. Null once the
  // account has been deleted.
  uploadedByName: string | null;
  // The owning organisation can delete any file; a share only its own uploads.
  canDelete: boolean;
  // Sent from the machine's paired tablet (Send to Portal).
  fromTablet: boolean;
}

export interface GalleryPhoto {
  id: string;
  caption: string | null;
  contentType: string | null;
  uploadedAt: string;
  // Signed on read, valid 15 minutes.
  signedUrl: string;
  // Whether the caller may delete it: the owner any, a 'contribute' share its own.
  canDelete: boolean;
  // The machine's chosen cover photo.
  isCover: boolean;
}
