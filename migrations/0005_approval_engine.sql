-- =========================================================================
-- Migration: 0005_approval_engine
-- Created: Phase 2 of the post-audit program (docs/implementation-plan.md)
--
-- Generic approval-chain engine (G6): one mechanism for leave, expense,
-- timesheet, exit settlement and payroll-run approvals, with delegation and
-- SLA due dates. Steps are ordered; each step names either a set of ROLES or
-- a specific USER who may decide at that step.
--
-- Rollback: DROP TABLE approval_actions; DROP TABLE approval_instances;
--            DROP TABLE approval_delegations; DROP TABLE approval_chains;
-- (additive only — no existing data touched)
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- ── Chain templates: ordered steps per entity type ──────────────────────
CREATE TABLE IF NOT EXISTS `approval_chains` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `legacyId` char(24) DEFAULT NULL,
  `tenantId` varchar(64) NOT NULL,
  `createdAt` datetime(3) DEFAULT current_timestamp(3),
  `updatedAt` datetime(3) DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `deletedAt` datetime(3) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `entityType` varchar(50) NOT NULL COMMENT 'payroll_run | expense | leave | timesheet | exit_settlement | ...',
  `name` varchar(150) NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `steps` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'JSON array: [{level, roles?, userId?, slaDays?}]' CHECK (json_valid(`steps`)),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_approval_chains_legacyId` (`legacyId`),
  KEY `ix_approval_chains_tenantId` (`tenantId`),
  KEY `ix_approval_chains_entityType` (`entityType`),
  CONSTRAINT `ck_approval_chains_steps_json` CHECK (`steps` is null or json_valid(`steps`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ── One instance per approvable entity ──────────────────────────────────
CREATE TABLE IF NOT EXISTS `approval_instances` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `legacyId` char(24) DEFAULT NULL,
  `tenantId` varchar(64) NOT NULL,
  `createdAt` datetime(3) DEFAULT current_timestamp(3),
  `updatedAt` datetime(3) DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `deletedAt` datetime(3) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `chainId` varchar(64) NOT NULL,
  `entityType` varchar(50) NOT NULL,
  `entityId` varchar(64) NOT NULL,
  `initiatorId` varchar(64) DEFAULT NULL,
  `currentStep` int(11) NOT NULL DEFAULT 1,
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending | approved | rejected | cancelled',
  `dueAt` datetime(3) DEFAULT NULL COMMENT 'SLA deadline of the current step',
  `decidedAt` datetime(3) DEFAULT NULL,
  `decidedById` varchar(64) DEFAULT NULL,
  `decisionNote` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_approval_instances_legacyId` (`legacyId`),
  UNIQUE KEY `uq_approval_instance_entity` (`tenantId`,`entityType`,`entityId`),
  KEY `ix_approval_instances_tenantId` (`tenantId`),
  KEY `ix_approval_instances_status` (`status`),
  KEY `ix_approval_instances_dueAt` (`dueAt`),
  CONSTRAINT `ck_approval_instances_payload_json` CHECK (`payload` is null or json_valid(`payload`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ── Immutable decision log per step ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS `approval_actions` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `legacyId` char(24) DEFAULT NULL,
  `tenantId` varchar(64) NOT NULL,
  `createdAt` datetime(3) DEFAULT current_timestamp(3),
  `updatedAt` datetime(3) DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `deletedAt` datetime(3) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `instanceId` varchar(64) NOT NULL,
  `step` int(11) NOT NULL,
  `actorId` varchar(64) NOT NULL,
  `actorName` varchar(200) DEFAULT NULL,
  `decision` varchar(20) NOT NULL COMMENT 'approve | reject',
  `note` text DEFAULT NULL,
  `wasDelegate` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_approval_actions_legacyId` (`legacyId`),
  KEY `ix_approval_actions_instanceId` (`instanceId`),
  KEY `ix_approval_actions_actorId` (`actorId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ── Delegation: backup approvers for a date range ───────────────────────
CREATE TABLE IF NOT EXISTS `approval_delegations` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `legacyId` char(24) DEFAULT NULL,
  `tenantId` varchar(64) NOT NULL,
  `createdAt` datetime(3) DEFAULT current_timestamp(3),
  `updatedAt` datetime(3) DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `deletedAt` datetime(3) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `managerId` varchar(64) NOT NULL,
  `delegateId` varchar(64) NOT NULL,
  `fromDate` date NOT NULL,
  `toDate` date NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_approval_delegations_legacyId` (`legacyId`),
  KEY `ix_approval_delegations_managerId` (`managerId`),
  KEY `ix_approval_delegations_delegateId` (`delegateId`),
  CONSTRAINT `ck_approval_delegations_range` CHECK (`toDate` >= `fromDate`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

SET FOREIGN_KEY_CHECKS = 1;
