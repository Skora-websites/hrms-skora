-- =========================================================================
-- Migration: 0006_crm_removal_archive
-- Created: Phase 2 of the post-audit program (docs/implementation-plan.md,
-- approved by the product owner on 2026-12-07 — "continue" after the audit
-- sign-off round).
--
-- The CRM module (leads / customers / contacts / deals / milestones) was
-- removed from the product long ago: no pages, no API routes, no service
-- callers remain (verified: only /api/dashboard/stats read these tables and
-- it now returns 410). This migration is NON-DESTRUCTIVE: tables are renamed
-- to _archive_crm_* so every row is preserved and the change is fully
-- reversible. Each rename is guarded so the migration is idempotent and
-- tolerates databases where some CRM tables never existed.
--
-- Rollback (if ever needed):
--   RENAME TABLE _archive_crm_leads TO leads; ... (one per table)
--
-- Final physical DROP requires a separate, explicitly approved migration
-- after one release with zero incidents.
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- Guarded rename: leads
SET @s = (SELECT IF(
  EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'leads'),
  'RENAME TABLE `leads` TO `_archive_crm_leads`',
  'SELECT "leads already archived or absent" AS note'
));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Guarded rename: customers
SET @s = (SELECT IF(
  EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'customers'),
  'RENAME TABLE `customers` TO `_archive_crm_customers`',
  'SELECT "customers already archived or absent" AS note'
));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Guarded rename: contacts
SET @s = (SELECT IF(
  EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'contacts'),
  'RENAME TABLE `contacts` TO `_archive_crm_contacts`',
  'SELECT "contacts already archived or absent" AS note'
));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Guarded rename: deals
SET @s = (SELECT IF(
  EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'deals'),
  'RENAME TABLE `deals` TO `_archive_crm_deals`',
  'SELECT "deals already archived or absent" AS note'
));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Guarded rename: milestones
SET @s = (SELECT IF(
  EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'milestones'),
  'RENAME TABLE `milestones` TO `_archive_crm_milestones`',
  'SELECT "milestones already archived or absent" AS note'
));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET FOREIGN_KEY_CHECKS = 1;
