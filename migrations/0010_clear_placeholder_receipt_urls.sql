-- =========================================================================
-- Migration: 0010_clear_placeholder_receipt_urls
-- Created: 2026-12-11
--
-- Seeded/demo expense rows carry placeholder receipt links
-- (https://example.com/receipt.pdf and similar), which render as dead
-- "View Receipt" links in the expenses UI. Null them out; the UI already
-- shows "No receipt" when receiptUrl is empty. Real uploaded receipts
-- (data: / cdn / company URLs) are untouched.
--
-- Idempotency: reruns match zero rows once cleared.
-- =========================================================================

UPDATE `expenses`
SET `receiptUrl` = NULL
WHERE `receiptUrl` IS NOT NULL
  AND (`receiptUrl` LIKE '%//example.com/%'
    OR `receiptUrl` LIKE '%//example.org/%');
