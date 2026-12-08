import { apiRequest } from "./httpClient";
import type {
  ActivationQuote,
  BulkLifecycleResult,
  FinalChargePayment,
  LifecycleAction,
  LifecycleChangeResult,
  MachineDeletionCheck,
  MachineLifecycle,
  MachineTransfer,
} from "../types/machineLifecycle";
import type { PromoPreview, PromoRedemption } from "../types/paymentTerms";

// Activating, deactivating, archiving or reactivating a machine. Needs the
// machine.lifecycle permission and a billing account on the organisation.
const authorizationHeader = (accessToken: string) => ({ Authorization: `Bearer ${accessToken}` });

export const applyLifecycleActionRequest = (
  accessToken: string,
  machineId: string,
  action: LifecycleAction,
  reason?: string,
): Promise<LifecycleChangeResult> =>
  apiRequest<LifecycleChangeResult>(`/machines/${machineId}/lifecycle`, {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify(reason ? { action, reason } : { action }),
  });

export const getMachineLifecycleRequest = (accessToken: string, machineId: string) =>
  apiRequest<MachineLifecycle>(`/machines/${machineId}/lifecycle`, { headers: authorizationHeader(accessToken) });

export const getMachineDeletionCheckRequest = (accessToken: string, machineId: string) =>
  apiRequest<MachineDeletionCheck>(`/machines/${machineId}/deletion-check`, { headers: authorizationHeader(accessToken) });

// Raises the days-used charge for a machine being deleted and returns the
// Stripe Checkout URL to pay it, which comes back to the machine's page on
// returnOrigin (only a portal origin is accepted). Safe to repeat.
// "online" (the default) returns Stripe Checkout's paymentUrl; "bank_transfer"
// emails the invoice with the bank details instead, settled once an
// administrator marks it paid.
export const payMachineFinalChargeRequest = (
  accessToken: string,
  machineId: string,
  returnOrigin: string,
  paymentMethod: "online" | "bank_transfer" = "online",
) =>
  apiRequest<FinalChargePayment>(`/machines/${machineId}/final-charge`, {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify({ returnOrigin, paymentMethod }),
  });

// Soft delete; 409 until it's out of active and its billing is settled.
export const deleteMachineRequest = (accessToken: string, machineId: string, reason: string) =>
  apiRequest<null>(`/machines/${machineId}`, {
    method: "DELETE",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify({ reason }),
  });

// Up to 200 machines at once; each one succeeds or fails on its own.
export const applyBulkLifecycleActionRequest = (
  accessToken: string,
  machineIds: string[],
  action: LifecycleAction,
): Promise<BulkLifecycleResult> =>
  apiRequest<BulkLifecycleResult>("/machines/lifecycle/bulk", {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify({ machineIds, action }),
  });

// Sale to another organisation, which must approve it (its organisation ID is the slug it shares).
export const requestTransferRequest = (
  accessToken: string,
  machineId: string,
  input: { receivingOrganisationSlug: string; reason: string; moveAllData: boolean },
) =>
  apiRequest<MachineTransfer>(`/machines/${machineId}/transfers`, {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify(input),
  });

// A received machine: bill your organisation from the day its cover ends.
export const keepMachineActiveRequest = (accessToken: string, machineId: string) =>
  apiRequest<{ machineId: string; billedFrom: string }>(`/machines/${machineId}/keep-active`, {
    method: "POST",
    headers: authorizationHeader(accessToken),
  });

export const listTransfersRequest = (accessToken: string, direction: "incoming" | "outgoing") =>
  apiRequest<MachineTransfer[]>(`/machine-transfers?direction=${direction}`, {
    headers: authorizationHeader(accessToken),
  });

export const decideTransferRequest = (
  accessToken: string,
  transferId: string,
  decision: "approve" | "reject" | "cancel",
  note?: string,
) =>
  apiRequest<MachineTransfer>(`/machine-transfers/${transferId}/${decision}`, {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify(note ? { note } : {}),
  });

export const getChainOfCustodyRequest = (accessToken: string, machineId: string) =>
  apiRequest<MachineTransfer[]>(`/machines/${machineId}/custody`, { headers: authorizationHeader(accessToken) });

// The price shown before activating `count` machines; nothing is charged now.
export const getActivationQuoteRequest = (accessToken: string, count = 1): Promise<ActivationQuote> =>
  apiRequest<ActivationQuote>(`/machines/lifecycle/activation-quote?count=${count}`, {
    headers: authorizationHeader(accessToken),
  });

// Promo codes in the Activate dialog (machine.lifecycle): the organisation's
// current promo, checking a code, and applying it just before activating.
export const getActivationPromoRequest = (accessToken: string) =>
  apiRequest<PromoRedemption | null>("/machines/lifecycle/activation-promo", { headers: authorizationHeader(accessToken) });

export const validateActivationPromoRequest = (accessToken: string, code: string) =>
  apiRequest<PromoPreview>("/machines/lifecycle/activation-promo/validate", {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify({ code }),
  });

export const redeemActivationPromoRequest = (accessToken: string, code: string) =>
  apiRequest<PromoRedemption>("/machines/lifecycle/activation-promo", {
    method: "POST",
    headers: authorizationHeader(accessToken),
    body: JSON.stringify({ code }),
  });
