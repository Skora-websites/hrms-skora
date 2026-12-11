import "server-only";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { getDb } from "@/lib/db/mysql";
import {
  hrmUsersService,
  employeeJobsService,
  employeeDetailsService,
  employeeJobEventsService,
  familyDetailsService,
  pastEmployersService,
  employeeEducationsService,
  employeeCertificationsService,
  employeeSalariesService,
  reportingManagersService,
} from "@/lib/hrm/firestore";
import type {
  HRMUser,
  EmployeeJob,
  EmployeeDetail,
  EmployeeJobEvent,
  FamilyDetail,
  PastEmployer,
  EmployeeEducation,
  EmployeeCertification,
  EmployeeSalary,
  ReportingManager,
} from "@/types";

// ══════════════════════════════════════════════════════════════════
// Employee Service
// ══════════════════════════════════════════════════════════════════

// ── Users ──────────────────────────────────────────────

function sanitizeEmployee<T extends Record<string, any>>(u: T): T {
  const { passwordHash: _ph, password: _pw, ...rest } = u as any;
  return rest as T;
}

/** 13-char unambiguous temporary password (no 0/O/1/l/I). */
function generateTempPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const rand = crypto.randomBytes(10);
  return "Sk-" + Array.from(rand, (b) => alphabet[b % alphabet.length]).join("");
}

export async function getEmployees(tenantId: string): Promise<HRMUser[]> {
  const users = await hrmUsersService.findManyInTenant(tenantId, {
    orderByField: "displayName",
    orderByDirection: "asc",
  });
  return users
    .filter((u: any) => {
      const r = (u.role || "").toLowerCase();
      return r !== "super_admin" && r !== "superadmin" && r !== "ceo";
    })
    .map((u: any) => sanitizeEmployee({
      ...u,
      id: u.id || u._id || "",
      name: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
      displayName: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
      department: u.department || u.departmentName || "General",
      designation: u.designation || u.designationName || "Staff",
    }));
}

export interface PaginatedResult<T> {
  data: T[];
  totalItems: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface GetEmployeesOptions {
  page?: number;
  pageSize?: number;
  search?: string;
  sortKey?: string;
  sortDir?: "asc" | "desc";
  status?: string;
}

/** Allowed sort fields for employees — prevents injection of arbitrary field names */
const EMPLOYEE_SORT_FIELDS = new Set([
  "displayName", "email", "employeeCode", "firstName", "lastName",
  "departmentName", "designationName", "role", "status",
  "joiningDate", "createdAt", "updatedAt",
]);

/** Fields to search across */
const EMPLOYEE_SEARCH_FIELDS = [
  "displayName", "email", "employeeCode", "firstName", "lastName",
  "departmentName", "designationName", "phone",
];

/** Escape regex metacharacters for safe SQL regex queries */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function getEmployeesPaginated(
  tenantId: string,
  options: GetEmployeesOptions = {}
): Promise<PaginatedResult<HRMUser>> {
  const {
    page = 0,
    pageSize = 10,
    search = "",
    sortKey = "displayName",
    sortDir = "asc",
  } = options;

  const db = await getDb();
  if (!db) {
    return { data: [], totalItems: 0, page: 0, pageSize, totalPages: 1 };
  }

  const usersCollection = db.collection("users");

  // Base filter: scope to tenantId and exclude Super Admin / CEO accounts
  const andConditions: any[] = [
    { tenantId },
    { role: { $nin: ["super_admin", "superadmin", "ceo"] } },
  ];

  // Status filter
  if (options.status) {
    andConditions.push({ status: options.status });
  }

  // Search filter across relevant fields using SQL regex
  const trimmedSearch = search.trim();
  if (trimmedSearch) {
    const escaped = escapeRegex(trimmedSearch);
    andConditions.push({
      $or: [
        { displayName: { $regex: escaped } },
        { name: { $regex: escaped } },
        { email: { $regex: escaped } },
        { employeeCode: { $regex: escaped } },
        { departmentName: { $regex: escaped } },
        { department: { $regex: escaped } },
        { designationName: { $regex: escaped } },
        { designation: { $regex: escaped } },
        { firstName: { $regex: escaped } },
        { lastName: { $regex: escaped } },
        { phone: { $regex: escaped } },
      ],
    });
  }

  const filter = andConditions.length === 1 ? andConditions[0] : { $and: andConditions };

  // ── Database COUNT query (native SELECT COUNT(*) ... at SQL level) ──
  const totalItems = await usersCollection.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));

  // ── Database Sort & Pagination (native LIMIT ? OFFSET ? at SQL level) ──
  const safeSortKey = EMPLOYEE_SORT_FIELDS.has(sortKey) ? sortKey : "displayName";
  const dir: 1 | -1 = sortDir === "desc" ? -1 : 1;

  const rawUsers = await usersCollection
    .find(filter)
    .sort({ [safeSortKey]: dir })
    .skip(safePage * pageSize)
    .limit(pageSize)
    .toArray();

  const data = rawUsers.map((u: any) =>
    sanitizeEmployee({
      ...u,
      id: u.id || u._id || "",
      name: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
      displayName: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
      department: u.department || u.departmentName || "General",
      designation: u.designation || u.designationName || "Staff",
    })
  );

  return { data, totalItems, page: safePage, pageSize, totalPages };
}

export async function getEmployeeById(id: string): Promise<HRMUser | null> {
  const user = await hrmUsersService.findById(id);
  if (!user) return null;
  const u = user as any;
  return sanitizeEmployee({
    ...u,
    id: u.id || u._id || id,
    name: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
    displayName: u.displayName || u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
    department: u.department || u.departmentName || "General",
    designation: u.designation || u.designationName || "Staff",
  });
}

export async function createEmployee(
  tenantId: string,
  data: {
    email: string;
    password?: string;
    displayName?: string;
    name?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    role?: HRMUser["role"];
    status?: HRMUser["status"];
    departmentId?: string;
    department?: string;
    departmentName?: string;
    designationId?: string;
    designation?: string;
    designationName?: string;
    joiningDate?: Date;
    employeeCode?: string;
    address?: string;
    emergencyContact?: string;
    emergencyPhone?: string;
    reportingManager?: string;
    employmentType?: string;
    /** Pre-hashed credential — skips the internal bcrypt pass. */
    passwordHash?: string;
    /** Force a password change at first login (fence). */
    mustChangePassword?: boolean;
    passwordChangedAt?: Date;
  }
): Promise<HRMUser> {
  const rawName = data.displayName || data.name || `${data.firstName || ""} ${data.lastName || ""}`.trim() || data.email;
  const nameParts = rawName.trim().split(" ");
  const firstName = data.firstName || nameParts[0] || "";
  const lastName = data.lastName || nameParts.slice(1).join(" ") || "";
  const displayName = rawName;
  const employeeCode = data.employeeCode || `EMP-${String(Date.now()).slice(-4)}`;
  // F1 fix: no shared default password. Callers pass either a plaintext
  // password (hashed here at cost 12) or a precomputed passwordHash. When
  // neither is provided, a unique random temporary password is generated —
  // never a hard-coded shared value.
  const passwordHash =
    data.passwordHash ??
    (await bcrypt.hash(data.password || generateTempPassword(), 12));
  const department = data.department || data.departmentName || "Engineering";
  const designation = data.designation || data.designationName || "Staff";

  const userDoc = {
    tenantId,
    email: data.email,
    emailVerified: false,
    displayName,
    name: displayName,
    firstName,
    lastName,
    phone: data.phone || "",
    role: data.role || "employee",
    status: data.status || "active",
    loginStatus: "enabled",
    allowMobileLogin: false,
    department,
    departmentId: data.departmentId || "",
    departmentName: department,
    designation,
    designationId: data.designationId || "",
    designationName: designation,
    joiningDate: data.joiningDate || new Date(),
    employeeCode,
    address: data.address || "",
    emergencyContact: data.emergencyContact || "",
    emergencyPhone: data.emergencyPhone || "",
    reportingManager: data.reportingManager || "",
    employmentType: data.employmentType || "permanent",
    passwordHash,
    // Persist the fence flag — it was previously dropped here, so accounts
    // created via createEmployee (bulk import, HR single-create) were never
    // actually fenced behind a password change.
    mustChangePassword:
      data.mustChangePassword === true ||
      (!data.password && !data.passwordHash),
    passwordChangedAt: data.passwordChangedAt || new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const created = await hrmUsersService.create(userDoc as any);
  return sanitizeEmployee(created);
}

export async function updateEmployee(
  id: string,
  data: Partial<HRMUser> & {
    name?: string;
    department?: string;
    designation?: string;
    reportingManager?: string;
    status?: string;
  }
): Promise<HRMUser | null> {
  const updateData: any = {
    ...data,
    updatedAt: new Date(),
  };

  if (data.name && !data.displayName) {
    updateData.displayName = data.name;
    const parts = data.name.trim().split(" ");
    updateData.firstName = parts[0] || "";
    updateData.lastName = parts.slice(1).join(" ") || "";
  }
  if (data.displayName) {
    const parts = data.displayName.trim().split(" ");
    updateData.firstName = parts[0] || "";
    updateData.lastName = parts.slice(1).join(" ") || "";
  }
  if (data.department) {
    updateData.departmentName = data.department;
    updateData.department = data.department;
  }
  if (data.designation) {
    updateData.designationName = data.designation;
    updateData.designation = data.designation;
  }

  const updated = await hrmUsersService.update(id, updateData);
  return updated ? sanitizeEmployee(updated) : null;
}

export async function deleteEmployee(id: string): Promise<boolean> {
  return hrmUsersService.delete(id);
}

export async function disableEmployeeLogin(userId: string): Promise<HRMUser | null> {
  return hrmUsersService.update(userId, { loginStatus: "login_disabled" } as any);
}

export async function enableEmployeeLogin(userId: string): Promise<HRMUser | null> {
  return hrmUsersService.update(userId, { loginStatus: "enabled" } as any);
}

// ── Employee Jobs ──────────────────────────────────────

export async function getEmployeeJobs(tenantId: string, userId?: string): Promise<EmployeeJob[]> {
  const where = userId ? [{ field: "userId", op: "==" as const, value: userId }] : [];
  return employeeJobsService.findManyInTenant(tenantId, {
    where,
    orderByField: "joiningDate",
    orderByDirection: "desc",
  });
}

export async function getEmployeeJobById(id: string): Promise<EmployeeJob | null> {
  return employeeJobsService.findById(id);
}

export async function createEmployeeJob(
  tenantId: string,
  data: Partial<EmployeeJob>
): Promise<EmployeeJob> {
  const job = await employeeJobsService.create({ ...data, tenantId } as any);

  // Create job event
  await employeeJobsService.create({
    userId: data.userId,
    tenantId,
    type: "joining",
    eventDate: data.joiningDate || new Date(),
    details: `Joined as ${data.employmentType || "permanent"}`,
  } as any);

  return job;
}

export async function updateEmployeeJob(
  id: string,
  data: Partial<EmployeeJob>
): Promise<EmployeeJob | null> {
  const oldJob = await employeeJobsService.findById(id);
  const updated = await employeeJobsService.update(id, data as any);

  // Log job change event
  if (oldJob && updated && (oldJob.departmentId !== data.departmentId || oldJob.designationId !== data.designationId)) {
    await employeeJobsService.create({
      userId: data.userId || oldJob.userId,
      tenantId: oldJob.tenantId,
      type: "transfer",
      eventDate: new Date(),
      details: `Department/Designation changed`,
    } as any);
  }

  return updated;
}

// ── Employee Details ───────────────────────────────────

export async function getEmployeeDetail(userId: string): Promise<EmployeeDetail | null> {
  return employeeDetailsService.findOne("userId", userId);
}

export async function upsertEmployeeDetail(
  userId: string,
  tenantId: string,
  data: Partial<EmployeeDetail>
): Promise<EmployeeDetail> {
  const existing = await employeeDetailsService.findOne("userId", userId);
  if (existing) {
    return (await employeeDetailsService.update(existing.id, data as any))!;
  }
  return employeeDetailsService.create({ ...data, userId, tenantId } as any);
}

// ── Family Details ─────────────────────────────────────

export async function getFamilyDetails(userId: string): Promise<FamilyDetail[]> {
  return familyDetailsService.findMany({
    where: [{ field: "userId", op: "==", value: userId }],
    orderByField: "name",
    orderByDirection: "asc",
  });
}

export async function createFamilyDetail(
  tenantId: string,
  data: Partial<FamilyDetail>
): Promise<FamilyDetail> {
  return familyDetailsService.create({ ...data, tenantId } as any);
}

export async function updateFamilyDetail(
  id: string,
  data: Partial<FamilyDetail>
): Promise<FamilyDetail | null> {
  return familyDetailsService.update(id, data as any);
}

export async function deleteFamilyDetail(id: string): Promise<boolean> {
  return familyDetailsService.delete(id);
}

// ── Education ──────────────────────────────────────────

export async function getEmployeeEducations(userId: string): Promise<EmployeeEducation[]> {
  return employeeEducationsService.findMany({
    where: [{ field: "userId", op: "==", value: userId }],
    orderByField: "endDate",
    orderByDirection: "desc",
  });
}

export async function createEmployeeEducation(
  tenantId: string,
  data: Partial<EmployeeEducation>
): Promise<EmployeeEducation> {
  return employeeEducationsService.create({ ...data, tenantId } as any);
}

export async function updateEmployeeEducation(
  id: string,
  data: Partial<EmployeeEducation>
): Promise<EmployeeEducation | null> {
  return employeeEducationsService.update(id, data as any);
}

export async function deleteEmployeeEducation(id: string): Promise<boolean> {
  return employeeEducationsService.delete(id);
}

// ── Certifications ─────────────────────────────────────

export async function getEmployeeCertifications(userId: string): Promise<EmployeeCertification[]> {
  return employeeCertificationsService.findMany({
    where: [{ field: "userId", op: "==", value: userId }],
    orderByField: "issueDate",
    orderByDirection: "desc",
  });
}

export async function createEmployeeCertification(
  tenantId: string,
  data: Partial<EmployeeCertification>
): Promise<EmployeeCertification> {
  return employeeCertificationsService.create({ ...data, tenantId } as any);
}

export async function updateEmployeeCertification(
  id: string,
  data: Partial<EmployeeCertification>
): Promise<EmployeeCertification | null> {
  return employeeCertificationsService.update(id, data as any);
}

export async function deleteEmployeeCertification(id: string): Promise<boolean> {
  return employeeCertificationsService.delete(id);
}

// ── Past Employers ─────────────────────────────────────

export async function getPastEmployers(userId: string): Promise<PastEmployer[]> {
  return pastEmployersService.findMany({
    where: [{ field: "userId", op: "==", value: userId }],
    orderByField: "fromDate",
    orderByDirection: "desc",
  });
}

export async function createPastEmployer(
  tenantId: string,
  data: Partial<PastEmployer>
): Promise<PastEmployer> {
  return pastEmployersService.create({ ...data, tenantId } as any);
}

// ── Reporting Managers ─────────────────────────────────

export async function getReportingManager(userId: string): Promise<ReportingManager | null> {
  const managers = await reportingManagersService.findMany({
    where: [
      { field: "employeeId", op: "==", value: userId },
      { field: "isActive", op: "==", value: true },
    ],
    limitCount: 1,
  });
  return managers[0] || null;
}

export async function setReportingManager(
  tenantId: string,
  employeeId: string,
  managerId: string
): Promise<ReportingManager> {
  // Deactivate old reporting relationships
  const oldManagers = await reportingManagersService.findMany({
    where: [
      { field: "employeeId", op: "==", value: employeeId },
      { field: "isActive", op: "==", value: true },
    ],
  });
  for (const old of oldManagers) {
    await reportingManagersService.update(old.id, { isActive: false, toDate: new Date() } as any);
  }

  return reportingManagersService.create({
    tenantId,
    managerId,
    employeeId,
    fromDate: new Date(),
    isActive: true,
  } as any);
}

// ── Full Employee Profile ──────────────────────────────

export interface EmployeeProfile {
  user: HRMUser | null;
  job: EmployeeJob | null;
  detail: EmployeeDetail | null;
  family: FamilyDetail[];
  education: EmployeeEducation[];
  certifications: EmployeeCertification[];
  pastEmployers: PastEmployer[];
  salary: EmployeeSalary | null;
  reportingManager: ReportingManager | null;
}

export async function getEmployeeProfile(userId: string): Promise<EmployeeProfile> {
  const [user, job, detail, family, education, certifications, pastEmployers, reportingManager] =
    await Promise.all([
      hrmUsersService.findById(userId),
      getEmployeeJobs(userId, userId).then((jobs) => jobs[0] || null),
      getEmployeeDetail(userId),
      getFamilyDetails(userId),
      getEmployeeEducations(userId),
      getEmployeeCertifications(userId),
      getPastEmployers(userId),
      getReportingManager(userId),
    ]);

  const salary = user
    ? await employeeSalariesService.findOneInTenant(user.tenantId, "userId", userId)
    : null;

  return {
    user: user ? sanitizeEmployee(user) : null,
    job,
    detail,
    family,
    education,
    certifications,
    pastEmployers,
    salary,
    reportingManager,
  };
}

// ── Employee Job Events ────────────────────────────────

export async function getEmployeeJobEvents(userId: string): Promise<EmployeeJobEvent[]> {
  return employeeJobEventsService.findMany({
    where: [{ field: "userId", op: "==", value: userId }],
    orderByField: "eventDate",
    orderByDirection: "desc",
  });
}

export async function createEmployeeJobEvent(
  tenantId: string,
  data: {
    userId: string;
    type: "joining" | "transfer" | "promotion" | "resignation" | "termination" | "rehire";
    eventDate: Date;
    details: string;
    previousValue?: string;
    newValue?: string;
  }
): Promise<EmployeeJobEvent> {
  return employeeJobEventsService.create({ ...data, tenantId } as any);
}
