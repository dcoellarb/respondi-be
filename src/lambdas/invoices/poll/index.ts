/**
 * Scheduled (EventBridge, every 5 minutes): moves every pending invoice
 * forward: sends queued ones, checks submitted ones with Asapp, re-queries
 * the SRI on Timeout, and hands stuck ones to a person.
 */
import { asappConfig } from "../../utils/invoices/asapp";
import { advanceInvoice } from "../../utils/invoices/service";
import { listPendingInvoices } from "../../utils/invoices/store";

export const handler = async (): Promise<{ processed: number; failed: number }> => {
  const config = asappConfig();
  const pending = await listPendingInvoices();
  let failed = 0;
  for (const ref of pending) {
    try {
      const status = await advanceInvoice(ref.accountId, ref.clientTransactionId, { config });
      console.log(`[invoice-poll] ${ref.accountId}#${ref.clientTransactionId} -> ${status}`);
    } catch (error) {
      failed += 1;
      console.error(`[invoice-poll] Failed on ${ref.accountId}#${ref.clientTransactionId}:`, error);
    }
  }
  return { processed: pending.length, failed };
};
