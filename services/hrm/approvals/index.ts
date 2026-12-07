import "server-only";
import { createMySQLService } from "@/lib/hrm/db-service";
import { getDb } from "@/lib/db/mongo-helper";
import { ObjectId } from "@/lib/db/mysql";
import { recordAuditLog } from "@/services/hrm/audit";
import { normalizeRole } from "@/lib/rbac";

// Engine record shapes. NOTE: these are deliberately NOT the legacy
// `ApprovalChain` type in types/index.ts (an older, unused approval
// abstraction with a different step model). The engine owns its schema
// (migration 0005_approval_engine).
export interface ApprovalChainRecord {
  id?: string;
  tenantId?: string;
  entityType?: string;
  name?: string;
  active?: boolean;
  steps?: ChainStep[];
  createdAt?: unknown;
  updatedAt?: unknown;
}
export interface ApprovalInstanceRecord {
  id?: string;
  tenantId?: string;
  chainId?: string;
  entityType?: string;
  entityId?: string;
  initiatorId?: string;
  currentStep?: number;
  status?: string;
  dueAt?: Date | null;
  decidedAt?: Date | null;
  decidedById?: string | null;
  decisionNote?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: unknown;
  updatedAt?: unknown;
}
export interface ApprovalActionRecord {
  id?: string;
  tenantId?: string;
  instanceId?: string;
  step?: number;
  actorId?: string;
  actorName?: string | null;
  decision?: string;
  note?: string | null;
  wasDelegate?: boolean;
  createdAt?: unknown;
}
export interface ApprovalDelegationRecord {
  id?: string;
  tenantId?: string;
  managerId?: string;
  delegateId?: string;
  fromDate?: string;
  toDate?: string;
  active?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const approvalChainsService = createMySQLService<ApprovalChainRecord>("approval_chains");
const approvalInstancesService = createMySQLService<ApprovalInstanceRecord>("approval_instances");
const approvalActionsService = createMySQLService<ApprovalActionRecord>("approval_actions");
const approvalDelegationsService = createMySQLService<ApprovalDelegationRecord>("approval_delegations");

// ══════════════════════════════════════════════════════════════════
// Generic Approval-Chain Engine (G6)
// ══════════════════════════════════════════════════════════════════
// One mechanism for every approvable entity. Steps are ordered; a step may
// name ROLES (any holder may decide) or a specific USER. Each step carries an
// optional SLA (days) → dueAt on the instance. Delegation lets a named step
// owner hand decisions to a backup for a date range.
//
// Invariants (enforced here, not by callers):
//   I1  Decisions are atomic — only one caller can move a pending instance.
//   I2  Self-approval is banned (actor === initiator).
//   I3  The actor identity comes from the session, never from the client.
//   I4  Every decision writes an immutable approval_actions row + audit log.
//   I5  Instances are unique per (tenant, entityType, entityId).

export type ApprovalDecision = "approve" | "reject";

export interface ChainStep {
  level: number;
  /** Any of these roles may decide this step. */
  roles?: string[];
  /** A specific user who must decide (delegable). */
  userId?: string;
  /** SLA in days for this step → dueAt on the instance. */
  slaDays?: number;
}

export interface StartApprovalInput {
  tenantId: string;
  entityType: string;
  entityId: string;
  initiatorId: string;
  metadata?: Record<string, unknown>;
}

export interface DecideApprovalInput {
  instanceId: string;
  actorId: string;
  actorRole: string;
  actorName?: string;
  decision: ApprovalDecision;
  note?: string;
}

// ── Default chains (seed-on-first-use) ────────────────────────────────

const DEFAULT_CHAINS: Record<string, ChainStep[]> = {
  // Money movement: HR/finance processes, finance approves, CEO for large sums
  // is handled by the roles list — dual control via the self-approval ban.
  payroll_run: [{ level: 1, roles: ["finance_admin", "super_admin"], slaDays: 3 }],
  expense: [{ level: 1, roles: ["manager", "hr_admin", "admin", "super_admin"], slaDays: 5 }],
  timesheet: [{ level: 1, roles: ["manager", "team_lead", "hr_admin", "admin", "super_admin"], slaDays: 7 }],
  exit_settlement: [
    { level: 1, roles: ["hr_admin", "admin", "super_admin"], slaDays: 5 },
    { level: 2, roles: ["finance_admin", "super_admin"], slaDays: 3 },
  ],
};

export async function getOrCreateChain(
  tenantId: string,
  entityType: string
): Promise<{ id: string; steps: ChainStep[] }> {
  const existing = await approvalChainsService.findManyInTenant(tenantId, {
    where: [
      { field: "entityType", op: "==", value: entityType },
      { field: "active", op: "==", value: true },
    ],
    limitCount: 1,
  });
  if (existing[0]) {
    return { id: existing[0].id!, steps: (existing[0] as any).steps as ChainStep[] };
  }
  const steps = DEFAULT_CHAINS[entityType];
  if (!steps) throw new Error(`No approval chain configured for entity type "${entityType}"`);
  const created = await approvalChainsService.create({
    tenantId,
    entityType,
    name: `${entityType} default chain`,
    active: true,
    steps,
  } as any);
  return { id: created.id!, steps };
}

// ── Start ──────────────────────────────────────────────────────────────

export async function startApproval(
  input: StartApprovalInput
): Promise<{ id: string; status: string; dueAt: Date | null }> {
  const chain = await getOrCreateChain(input.tenantId, input.entityType);
  const firstStep = chain.steps[0];
  const dueAt = firstStep?.slaDays
    ? new Date(Date.now() + firstStep.slaDays * 86_400_000)
    : null;

  // Idempotent: an instance already exists for this entity → return it.
  const existing = await approvalInstancesService.findManyInTenant(input.tenantId, {
    where: [
      { field: "entityType", op: "==", value: input.entityType },
      { field: "entityId", op: "==", value: input.entityId },
    ],
    limitCount: 1,
  });
  if (existing[0]) {
    return {
      id: existing[0].id!,
      status: (existing[0] as any).status,
      dueAt: (existing[0] as any).dueAt ?? null,
    };
  }

  const instance = await approvalInstancesService.create({
    tenantId: input.tenantId,
    chainId: chain.id,
    entityType: input.entityType,
    entityId: input.entityId,
    initiatorId: input.initiatorId,
    currentStep: 1,
    status: "pending",
    dueAt,
    metadata: input.metadata || {},
  } as any);

  return { id: instance.id!, status: "pending", dueAt };
}

// ── Decide ─────────────────────────────────────────────────────────────

function dueDateFor(steps: ChainStep[], nextLevel: number): Date | null {
  const step = steps.find((s) => s.level === nextLevel);
  return step?.slaDays ? new Date(Date.now() + step.slaDays * 86_400_000) : null;
}

export async function decideApproval(
  input: DecideApprovalInput
): Promise<{
  ok: boolean;
  status?: string;
  error?: string;
  code?: "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" | "SELF_APPROVAL";
}> {
  const db = await getDb();
  if (!db) return { ok: false, error: "Database unavailable", code: "NOT_FOUND" };

  const instanceFilter = ObjectId.isValid(input.instanceId)
    ? { _id: new ObjectId(input.instanceId) }
    : { legacyId: input.instanceId };

  // I2: self-approval ban — check before mutating.
  const existing: any = await db
    .collection("approval_instances")
    .findOne(instanceFilter);
  if (!existing) return { ok: false, error: "Approval instance not found", code: "NOT_FOUND" };
  if (existing.status !== "pending") {
    return { ok: false, error: `This approval was already ${existing.status}`, code: "CONFLICT" };
  }
  if (existing.initiatorId === input.actorId) {
    return { ok: false, error: "You cannot approve an item you initiated", code: "SELF_APPROVAL" };
  }

  // Step authorization: actor's role is in the step's roles, or actor is the
  // step's named user, or actor is that user's active delegate.
  const chain: any = await approvalChainsService.findById(existing.chainId);
  const steps: ChainStep[] = chain?.steps || [];
  const currentStep = steps.find((s) => s.level === Number(existing.currentStep)) || steps[0];
  if (!currentStep) return { ok: false, error: "Chain has no steps", code: "NOT_FOUND" };

  const role = normalizeRole(input.actorRole);
  let authorized =
    (currentStep.roles && currentStep.roles.some((r) => normalizeRole(r) === role)) ||
    (currentStep.userId && currentStep.userId === input.actorId);

  let wasDelegate = false;
  if (!authorized && currentStep.userId) {
    const delegate = await getActiveDelegate(existing.tenantId, currentStep.userId);
    if (delegate === input.actorId) {
      authorized = true;
      wasDelegate = true;
    }
  }
  if (!authorized) {
    return { ok: false, error: "You are not the approver for this step", code: "FORBIDDEN" };
  }

  // I1: atomic transition — the filter re-applies `status: pending` inside
  // the SQL UPDATE, so two concurrent deciders race and exactly one wins
  // (same pattern as approveLeave). Rejections and final-step approvals end
  // the instance; intermediate approvals advance currentStep + dueAt.
  const isFinal = input.decision === "reject" || Number(existing.currentStep) >= steps.length;
  const nextStep = isFinal ? Number(existing.currentStep) : Number(existing.currentStep) + 1;
  const newStatus = input.decision === "reject" ? "rejected" : isFinal ? "approved" : "pending";

  const rawDb = await getDb();
  if (!rawDb) return { ok: false, error: "Database unavailable", code: "NOT_FOUND" };
  const decidedFilter = {
    ...(ObjectId.isValid(input.instanceId)
      ? { _id: new ObjectId(input.instanceId) }
      : { legacyId: input.instanceId }),
    status: "pending",
  };
  const decided: any = await rawDb
    .collection("approval_instances")
    .findOneAndUpdate(
      decidedFilter,
      {
        $set: {
          status: newStatus,
          currentStep: nextStep,
          dueAt: newStatus === "pending" ? dueDateFor(steps, nextStep) : null,
          decidedAt: newStatus === "pending" ? null : new Date(),
          decidedById: newStatus === "pending" ? null : input.actorId,
          decisionNote: newStatus === "pending" ? null : input.note ?? null,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
  if (!decided) {
    return { ok: false, error: "This approval was already decided", code: "CONFLICT" };
  }

  // I4: immutable decision row + audit log.
  await approvalActionsService.create({
    tenantId: existing.tenantId,
    instanceId: String(existing._id ?? existing.id),
    step: Number(existing.currentStep),
    actorId: input.actorId,
    actorName: input.actorName ?? null,
    decision: input.decision,
    note: input.note ?? null,
    wasDelegate,
  } as any);

  await recordAuditLog({
    tenantId: existing.tenantId,
    action: input.decision === "approve" ? ("approval_approve" as const) : ("approval_reject" as const),
    performedById: input.actorId,
    performedByName: input.actorName ?? undefined,
    details: `${existing.entityType} ${existing.entityId} step ${existing.currentStep}: ${input.decision}`,
    metadata: {
      entityType: existing.entityType,
      entityId: existing.entityId,
      instanceId: String(existing._id ?? existing.id),
      step: existing.currentStep,
      wasDelegate,
    },
  }).catch(() => undefined); // audit must not block the decision path

  return { ok: true, status: newStatus };
}

// ── Reads ──────────────────────────────────────────────────────────────

export async function getApprovalInstance(
  tenantId: string,
  entityType: string,
  entityId: string
) {
  const rows = await approvalInstancesService.findManyInTenant(tenantId, {
    where: [
      { field: "entityType", op: "==", value: entityType },
      { field: "entityId", op: "==", value: entityId },
    ],
    limitCount: 1,
  });
  return rows[0] ?? null;
}

export async function getApprovalActions(instanceId: string) {
  return approvalActionsService.findMany({
    where: [{ field: "instanceId", op: "==", value: instanceId }],
    orderByField: "createdAt",
    orderByDirection: "asc",
  });
}

/** Instances waiting at a step the given actor can decide (role or delegation). */
export async function listPendingForApprover(
  tenantId: string,
  actorId: string,
  actorRole: string
) {
  const pending = await approvalInstancesService.findManyInTenant(tenantId, {
    where: [{ field: "status", op: "==", value: "pending" }],
    orderByField: "createdAt",
    orderByDirection: "desc",
  });
  const role = normalizeRole(actorRole);
  const delegations = await approvalDelegationsService.findManyInTenant(tenantId, {
    where: [{ field: "delegateId", op: "==", value: actorId }, { field: "active", op: "==", value: true }],
  });
  const today = new Date().toISOString().slice(0, 10);
  const delegatedManagerIds = new Set(
    delegations
      .filter((d: any) => String(d.fromDate) <= today && String(d.toDate) >= today)
      .map((d: any) => d.managerId)
  );

  const out: any[] = [];
  for (const inst of pending as any[]) {
    const chain: any = await approvalChainsService.findById(inst.chainId).catch(() => null);
    const steps: ChainStep[] = chain?.steps || [];
    const step = steps.find((s) => s.level === Number(inst.currentStep)) || steps[0];
    if (!step) continue;
    if (step.roles?.some((r) => normalizeRole(r) === role)) out.push(inst);
    else if (step.userId === actorId) out.push(inst);
    else if (step.userId && delegatedManagerIds.has(step.userId)) out.push(inst);
  }
  return out;
}

// ── Delegation ─────────────────────────────────────────────────────────

export async function setDelegation(input: {
  tenantId: string;
  managerId: string;
  delegateId: string;
  fromDate: string;
  toDate: string;
}): Promise<unknown> {
  if (input.managerId === input.delegateId) {
    throw new Error("You cannot delegate approvals to yourself");
  }
  if (input.toDate < input.fromDate) {
    throw new Error("Delegation end date must be on or after the start date");
  }
  // Supersede existing active delegations for this manager.
  const existing = await approvalDelegationsService.findManyInTenant(input.tenantId, {
    where: [
      { field: "managerId", op: "==", value: input.managerId },
      { field: "active", op: "==", value: true },
    ],
  });
  for (const d of existing as any[]) {
    await approvalDelegationsService.update(d.id, { active: false } as any);
  }
  return approvalDelegationsService.create({
    tenantId: input.tenantId,
    managerId: input.managerId,
    delegateId: input.delegateId,
    fromDate: input.fromDate,
    toDate: input.toDate,
    active: true,
  } as any);
}

export async function getActiveDelegate(
  tenantId: string,
  managerId: string
): Promise<string | null> {
  const rows = await approvalDelegationsService.findManyInTenant(tenantId, {
    where: [
      { field: "managerId", op: "==", value: managerId },
      { field: "active", op: "==", value: true },
    ],
    limitCount: 1,
  });
  const d: any = rows[0];
  if (!d) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (String(d.fromDate) <= today && String(d.toDate) >= today) return d.delegateId;
  return null;
}

export async function cancelDelegation(tenantId: string, managerId: string): Promise<boolean> {
  const rows = await approvalDelegationsService.findManyInTenant(tenantId, {
    where: [
      { field: "managerId", op: "==", value: managerId },
      { field: "active", op: "==", value: true },
    ],
  });
  for (const d of rows as any[]) {
    await approvalDelegationsService.update(d.id, { active: false } as any);
  }
  return rows.length > 0;
}
