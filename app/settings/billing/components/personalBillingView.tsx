"use client";

import { useEffect, useState } from "react";
import { usePersonalBilling } from "@/lib/hooks/usePersonalBilling";
import { getPersonalInvoices } from "@/lib/api/personalBillingApi";
import { getAccessToken } from "@/lib/auth/authSession";
import { audMoney } from "@/lib/format/audMoney";
import type { PersonalInvoice } from "@/lib/types/personalBilling";
import { Button } from "@/components/ui/button";
import { PersonalPaymentDialog } from "@/components/billing/personalPaymentDialog";
import { PaymentReturnBanner } from "@/components/billing/paymentReturnBanner";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { OrganisationBillingView } from "./organisation/organisationBillingView";

export const PersonalBillingView = () => {
  const { status, error, loading, refresh } = usePersonalBilling();
  const { can } = usePermissions();
  const canManageBilling = can(PERMISSIONS.manageBilling);
  // Personal TECH subscriptions only exist when REQUIRE_USER_SUBSCRIPTION is
  // on; otherwise this page is the organisation's billing, for its admins.
  const personalRequired = status?.userSubscriptionRequired === true;
  const [showPayment, setShowPayment] = useState(false);
  const [invoices, setInvoices] = useState<PersonalInvoice[] | null>(null);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) return;
    let live = true;
    getPersonalInvoices(token).then((items) => {
      if (live) { setInvoices(items); setInvoiceError(null); }
    }).catch((cause) => {
      if (live) setInvoiceError(cause instanceof Error ? cause.message : "Unable to load invoices.");
    });
    return () => { live = false; };
  }, [status?.invoiceStatus, reload]);

  return (
    <>
      <h1 className="text-[22px] font-medium text-ink">Billing &amp; subscription</h1>
      <PaymentReturnBanner paymentRequired={status?.paymentRequired} refresh={refresh} />
      {canManageBilling && <OrganisationBillingView />}
      {status && !personalRequired && !canManageBilling && (
        <section className="rounded-xl border border-borderGray bg-surface p-5">
          <h2 className="text-lg font-medium text-ink">Billing is handled by your organisation</h2>
          <p className="mt-2 text-sm text-bodyGray">
            FIELD is billed to your organisation for its active machines. There&apos;s nothing for you to pay. Your
            organisation&apos;s administrators manage billing.
          </p>
        </section>
      )}
      {loading && <div role="status" className="h-36 animate-pulse rounded-xl bg-surface">Loading subscription…</div>}
      {error && <div role="alert" className="rounded-xl border border-borderGray bg-surface p-5"><p>{error}</p><Button onClick={() => void refresh()}>Try again</Button></div>}
      {status && personalRequired && (
        <section className="rounded-xl border border-borderGray bg-surface p-5">
          <h2 className="text-lg font-medium text-ink">{status.exempt ? "Owner account" : "FIELD Technician"}</h2>
          {status.exempt ? <p className="mt-2 text-bodyGray">Owners are exempt from the personal monthly subscription.</p> : <>
            <p className="mt-2 text-2xl font-medium text-ink">{audMoney(status.monthlyCents)} <span className="text-sm font-normal text-bodyGray">per month ex GST</span></p>
            <p className="mt-2 text-sm text-bodyGray">Billing month: {status.periodStart} to the day before {status.periodEnd} · {status.timezone}</p>
            <p className="mt-2 text-sm text-bodyGray">Status: {status.paymentRequired ? "Payment required" : status.coveredByOrganisation ? "Paid by your organisation this month" : "Paid for this month"}</p>
            {status.gstCents !== null && <p className="mt-2 text-sm text-bodyGray">GST: {audMoney(status.gstCents)} · Total: {status.totalCents === null ? "Pending" : audMoney(status.totalCents)}</p>}
            {status.paymentRequired && <Button className="mt-4" onClick={() => setShowPayment(true)}>Review and pay</Button>}
            <p className="mt-3 text-xs text-bodyGray">Your subscription is individual, including when your organisation already pays. Payments are made through Stripe. Automatic monthly charging is not enabled; the next calendar month needs a new payment. No trial or part-month discount applies.</p>
          </>}
        </section>
      )}
      {(personalRequired || (invoices?.length ?? 0) > 0) && <section className="overflow-hidden rounded-xl border border-borderGray bg-surface">
        <h2 className="border-b border-borderGray p-4 font-medium text-ink">Your invoices</h2>
        {invoiceError ? <div role="alert" className="p-4"><p>{invoiceError}</p><Button onClick={() => setReload((value) => value + 1)}>Retry invoices</Button></div> : invoices === null ? <p role="status" className="p-4 text-bodyGray">Loading invoices…</p> : invoices.length === 0 ? <p className="p-4 text-bodyGray">No invoices yet.</p> : <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surfaceGray text-bodyGray max-md:hidden"><tr>{["Month", "Status", "Ex GST", "GST", "Total", "Payment"].map((label) => <th key={label} className="p-3 font-medium">{label}</th>)}</tr></thead>
            <tbody className="max-md:block">{invoices.map((invoice) => <tr key={invoice.invoiceId} className="border-t border-borderGray text-ink max-md:block max-md:py-2">
              <td data-label="Month" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{invoice.periodStart.slice(0, 7)}</td>
              <td data-label="Status" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{invoice.status.replaceAll("_", " ")}</td>
              <td data-label="Ex GST" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{audMoney(invoice.totalExGstCents)}</td>
              <td data-label="GST" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{invoice.gstCents === null ? "Pending" : audMoney(invoice.gstCents)}</td>
              <td data-label="Total" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{invoice.totalCents === null ? "Pending" : audMoney(invoice.totalCents)}</td>
              <td data-label="Payment" className="p-3 max-md:flex max-md:justify-between max-md:gap-3 max-md:py-1 max-md:before:text-bodyGray max-md:before:content-[attr(data-label)]">{invoice.hostedInvoiceUrl && <a href={invoice.hostedInvoiceUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">{invoice.status === "paid" ? "View" : "View / pay"}</a>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>}
      {showPayment && status?.paymentRequired && <PersonalPaymentDialog status={status} refresh={refresh} onClose={() => setShowPayment(false)} />}
    </>
  );
};
