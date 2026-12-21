-- The Fynora statement summary PDF is a Plus feature (owner decision 2026-12-21, design note
-- docs/superpowers/specs/2026-12-21-statement-names-and-summary-pdf-design.md). Granted to PLUS
-- and PREMIUM. FREE gets no row, and EntitlementService.hasEntitlement fails closed, so Free is
-- refused. Statement names, the Fynora file names and "Download original" stay free for everyone;
-- only the summary PDF is gated.
--
-- Idempotent: feature_entitlements is UNIQUE (plan_id, feature_key) (V99).
INSERT INTO feature_entitlements (plan_id, feature_key, enabled)
    SELECT id, 'STATEMENT_SUMMARY_PDF', true FROM plans WHERE code IN ('PLUS', 'PREMIUM')
ON CONFLICT (plan_id, feature_key) DO NOTHING;
