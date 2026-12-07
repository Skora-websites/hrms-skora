import "server-only";
import { createMongoService } from "@/lib/hrm/mongo";
import type { Job, Candidate, Application, Interview, Offer } from "@/types";

// ══════════════════════════════════════════════════════════════════
// Recruitment Module Service — MongoDB backed
// ══════════════════════════════════════════════════════════════════

const jobsService = createMongoService<Job>("jobs");
const candidatesService = createMongoService<Candidate>("candidates");
const applicationsService = createMongoService<Application>("applications");

// ── Jobs ───────────────────────────────────────────────

export async function getJobs(tenantId: string): Promise<Job[]> {
  return jobsService.findManyInTenant(tenantId, {
    orderByField: "createdAt",
    orderByDirection: "desc",
  });
}

export async function getJobById(id: string): Promise<Job | null> {
  return jobsService.findById(id);
}

export async function createJob(tenantId: string, data: Partial<Job>): Promise<Job> {
  return jobsService.create({
    ...data,
    tenantId,
    title: data.title || "",
    department: data.department || "",
    location: data.location || "",
    type: data.type || "full-time",
    status: data.status || "draft",
    description: data.description || "",
    requirements: data.requirements || "",
    applicants: 0,
    interviews: 0,
    offers: 0,
  } as any);
}

export async function updateJob(id: string, data: Partial<Job>): Promise<Job | null> {
  return jobsService.update(id, data as any);
}

export async function deleteJob(id: string): Promise<boolean> {
  return jobsService.delete(id);
}

export async function getJobsDashboard(tenantId: string): Promise<{
  totalJobs: number;
  openPositions: number;
  totalCandidates: number;
  interviewsScheduled: number;
  offersExtended: number;
}> {
  const jobs = await getJobs(tenantId);
  const candidates = await candidatesService.findManyInTenant(tenantId);

  return {
    totalJobs: jobs.length,
    openPositions: jobs.filter((j) => j.status === "open").length,
    totalCandidates: candidates.length,
    interviewsScheduled: jobs.reduce((sum, j) => sum + (j.interviews || 0), 0),
    offersExtended: jobs.reduce((sum, j) => sum + (j.offers || 0), 0),
  };
}

// ── Candidates ─────────────────────────────────────────

export async function getCandidates(tenantId: string): Promise<Candidate[]> {
  return candidatesService.findManyInTenant(tenantId, {
    orderByField: "createdAt",
    orderByDirection: "desc",
  });
}

export async function createCandidate(tenantId: string, data: Partial<Candidate>): Promise<Candidate> {
  const candidate = await candidatesService.create({
    ...data,
    tenantId,
    name: data.name || "",
    email: data.email || "",
    phone: data.phone || "",
    position: data.position || "",
    jobId: data.jobId || "",
    location: data.location || "",
    status: "new",
  } as any);

  // Update job applicant count
  if (data.jobId) {
    const job = await jobsService.findById(data.jobId);
    if (job) {
      await jobsService.update(data.jobId, {
        applicants: (job.applicants || 0) + 1,
      } as any);
    }
  }

  return candidate;
}


// ── Hiring handoff (G14) ───────────────────────────────

/**
 * Mark a candidate as hired (offer accepted). Idempotent.
 *
 * The recruitment → onboarding handoff works WITHOUT pre-creating an
 * onboarding task: the candidate's own registration form submission
 * (POST /api/hrm/v2/auth action=request-invite) is the authoritative PII
 * source and is idempotent per email, so pre-creating a task here would
 * shadow their real form. Instead we flip the pipeline state, bump the
 * job's offer counter, notify every HR-band account in-app, and email the
 * candidate their registration link.
 */
export async function hireCandidate(
  tenantId: string,
  candidateId: string,
  hiredById: string
): Promise<Candidate | null> {
  const candidate = await candidatesService.findById(candidateId);
  if (!candidate) return null;
  if ((candidate as any).status === "hired" || (candidate as any).stage === "hired") return candidate; // idempotent

  const updated = await candidatesService.update(candidateId, {
    status: "hired",
    stage: "hired",
  } as any);

  if (candidate.jobId) {
    const job = await jobsService.findById(candidate.jobId);
    if (job) {
      await jobsService.update(candidate.jobId, {
        offers: (job.offers || 0) + 1,
      } as any);
    }
  }

  // In-app notification for HR-band accounts (best-effort).
  try {
    const { hrmUsersService, notificationsService } = await import("@/lib/hrm/firestore");
    const hrAccounts = await hrmUsersService.findManyInTenant(tenantId, {
      where: [{ field: "role", op: "in", value: ["super_admin", "hr_admin", "admin"] }],
    });
    for (const hr of hrAccounts.slice(0, 20)) {
      await notificationsService.create({
        tenantId,
        userId: hr.id,
        title: "Candidate hired — awaiting onboarding registration",
        body: `${candidate.name} (${candidate.email}) accepted the offer${candidate.position ? ` for ${candidate.position}` : ""}. They will appear in the onboarding queue once they submit the registration form.`,
        type: "recruitment" as any,
        referenceId: candidateId,
        referenceType: "candidate",
        isRead: false,
      } as any);
    }
  } catch (e) {
    console.error("[recruitment] HR notification failed:", e);
  }

  // Email the candidate their registration link (best-effort).
  try {
    const { sendMail } = await import("@/lib/email");
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
    const registerUrl = siteUrl ? `${siteUrl}/hrms/register` : "";
    await sendMail({
      to: candidate.email,
      subject: "Welcome to SKORA — complete your onboarding registration",
      html: `<p>Hi ${candidate.name || "there"},</p>
<p>Your offer has been accepted and your onboarding is ready to begin.</p>
${registerUrl ? `<p>Please complete your registration form here: <a href="${registerUrl}">${registerUrl}</a></p>` : "<p>Please visit the registration page on the HRMS portal to complete your onboarding form.</p>"}
<p>Once submitted, HR will verify your details and create your account.</p>`,
    });
  } catch (e) {
    console.error("[recruitment] candidate email failed:", e);
  }

  return updated;
}

// ── Applications ───────────────────────────────────────

export async function getApplications(tenantId: string): Promise<Application[]> {
  return applicationsService.findManyInTenant(tenantId, {
    orderByField: "createdAt",
    orderByDirection: "desc",
  });
}
