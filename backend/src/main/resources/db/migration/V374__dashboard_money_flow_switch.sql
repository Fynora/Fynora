-- The way back for the phone's redesigned dashboard. An app release cannot be undone in minutes, so the phone
-- keeps its earlier dashboard for one release and asks this switch which one to show (DashboardSummaryDto
-- .moneyFlowEnabled, read by DashboardService.summarize).
--
-- On by default: nothing reads the value until the phone release that has both dashboards, so adding the row
-- changes nothing on the day.
INSERT INTO feature_flags (key, description, enabled) VALUES
    ('DASHBOARD_MONEY_FLOW',
     'Shows the money flow dashboard in the phone app. When off, the phone app shows the earlier dashboard at its '
     'next refresh. Web is not affected.',
     true);
