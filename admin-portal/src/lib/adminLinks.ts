/**
 * Links that open an admin page straight on one thing: an upload's trace, an upload in Layout
 * Studio, or a layout in Layout Intelligence. The pages read the same parameters back, so a link
 * from an alert email, the review queue or another page lands on the thing it names.
 *
 * The backend's alert emails build the same addresses (LayoutReviewAlertService,
 * StuckCustomerAlertService and HeldItemAdminAlertService); change both together.
 */

/** Import Trace, traced by an analysis reference (SA-…). */
export function importTracePath(reference: string): string {
  return `/import-trace?ref=${encodeURIComponent(reference)}`;
}

/** Layout Studio, with this upload's detail open. */
export function layoutStudioPath(reference: string): string {
  return `/layout-studio?ref=${encodeURIComponent(reference)}`;
}

/** Layout Intelligence, showing this layout: its review-queue row when it is flagged, else its row
 *  in All layouts. */
export function layoutIntelligencePath(fingerprint: string): string {
  return `/layout-intelligence?layout=${encodeURIComponent(fingerprint)}`;
}
