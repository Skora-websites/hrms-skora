import "server-only";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { logEmailDelivery } from "@/lib/email-delivery-log";

interface ResetEmailInput {
  to: string;
  resetUrl: string;
}

// ── Transport resolution ──────────────────────────────────────────
// SMTP is primary (any provider: Gmail/Workspace, Outlook, Zoho, Hostinger,
// cPanel webmail). Resend HTTP API is the fallback if SMTP is not configured.

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || process.env.RESEND_FROM_EMAIL;
  if (!host || !user || !pass || !from) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  // Port 465 uses implicit TLS; everything else uses STARTTLS (or none for 25).
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
  return { host, port, secure, user, pass, from };
}

let transporterCache: Transporter | null = null;

async function getTransporter(): Promise<Transporter | null> {
  const cfg = getSmtpConfig();
  if (!cfg) return null;
  if (transporterCache) return transporterCache;
  transporterCache = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    // Serverless-safe timeouts so a dead SMTP host can't hang a request.
    // Generous enough for cold-start + PDF attachments over STARTTLS.
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return transporterCache;
}

export interface MailAttachment {
  /** File name shown to the recipient, e.g. "payslip-Priya.pdf" */
  filename: string;
  /** Raw file bytes */
  content: Buffer;
  /** MIME type, e.g. "application/pdf" */
  contentType: string;
}

export interface MailOptions {
  to: string;
  subject: string;
  html: string;
  attachments?: MailAttachment[];
}

/**
 * Describe the currently configured mail transport for admin UI / diagnostics.
 * Returns null when neither SMTP nor Resend is configured.
 */
export function getMailTransportInfo(): { provider: "smtp" | "resend"; host: string | null; from: string } | null {
  const smtp = getSmtpConfig();
  if (smtp) {
    return { provider: "smtp", host: `${smtp.host}:${smtp.port}`, from: smtp.from };
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (apiKey && from) {
    return { provider: "resend", host: null, from };
  }
  return null;
}

/**
 * Send an email via SMTP if configured, otherwise via the Resend API.
 * Returns true only when a transport actually accepted the message.
 */
export async function sendMail({ to, subject, html, attachments }: MailOptions): Promise<boolean> {
  const hasAttachment = Boolean(attachments?.length);
  let lastError: unknown;

  // Transient-failure retry (Phase 6): one immediate retry per provider with
  // a short backoff. SMTP/Resend hiccups (timeouts, 429/5xx) are the common
  // failure mode; a queue-based retry would need the full body stored in the
  // delivery log, which it deliberately does not keep.
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // ── 1. SMTP (primary) — supports attachments natively ──
  const transporter = await getTransporter();
  if (transporter) {
    const cfg = getSmtpConfig()!;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await transporter.sendMail({
          from: cfg.from,
          to,
          subject,
          html,
          attachments: attachments?.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: a.contentType,
          })),
        });
        await logEmailDelivery({ to, subject, status: "sent", provider: "smtp", hasAttachment });
        return true;
      } catch (err) {
        console.error(`SMTP send failed (attempt ${attempt}/2), falling back to Resend:`, err);
        lastError = err;
        if (attempt === 1) await sleep(400);
        // fall through to Resend after the final SMTP attempt
      }
    }
  }

  // ── 2. Resend HTTP API (fallback) — attachments are base64-encoded ──
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    await logEmailDelivery({
      to, subject, status: "failed", provider: "none", hasAttachment,
      error: lastError ?? new Error("No mail transport configured"),
    });
    return false;
  }

  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject,
            html,
            attachments: attachments?.map((a) => ({
              filename: a.filename,
              content: a.content.toString("base64"),
              content_type: a.contentType,
            })),
          }),
        });
        // 429/5xx are transient — one retry; 4xx validation errors are not.
        if (!response.ok && response.status >= 500 || response.status === 429) {
          if (attempt === 1) {
            await sleep(400);
            continue;
          }
        }
        await logEmailDelivery({
          to, subject,
          status: response.ok ? "sent" : "failed",
          provider: "resend",
          hasAttachment,
          error: response.ok ? undefined : new Error(`Resend HTTP ${response.status}`),
        });
        return response.ok;
      } catch (err) {
        lastError = err;
        if (attempt === 1) {
          await sleep(400);
          continue; // network hiccup — retry once
        }
        throw err;
      }
    }
    return false;
  } catch (err) {
    console.error("Resend send failed:", err);
    await logEmailDelivery({ to, subject, status: "failed", provider: "resend", hasAttachment, error: err });
    return false;
  }
}

export async function sendPasswordResetEmail({ to, resetUrl }: ResetEmailInput): Promise<boolean> {
  return sendMail({
    to,
    subject: "Reset your Skora HRMS password",
    html: `<p>We received a request to reset your Skora HRMS password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 1 hour. If you did not request this, you can ignore this email.</p>`,
  });
}

interface PayslipEmailInput {
  to: string;
  employeeName: string;
  periodLabel: string;
  netPay: number;
  companyName?: string;
  pdfAttachment: { filename: string; content: Buffer };
}

/**
 * Send a payslip email to an employee when HR marks the payslip paid.
 * The generated PDF is attached directly. Returns false when no transport
 * is configured or sending failed.
 */
export async function sendPayslipEmail({
  to,
  employeeName,
  periodLabel,
  netPay,
  companyName = "SKORA",
  pdfAttachment,
}: PayslipEmailInput): Promise<boolean> {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; border-bottom: 3px double #0F766E; padding-bottom: 16px; margin-bottom: 20px;">
        <h1 style="color: #0F766E; letter-spacing: 2px; margin: 0;">${companyName}</h1>
        <p style="color: #666; font-size: 12px; margin-top: 5px;">Payroll Notification</p>
      </div>
      <p>Dear <strong>${employeeName}</strong>,</p>
      <p>Your salary for <strong>${periodLabel}</strong> has been processed and paid.</p>
      <p style="font-size:15px;"><strong>Net Pay:</strong> Rs. ${Number(netPay).toLocaleString("en-IN")}</p>
      <p><strong>Your payslip is attached</strong> as <em>${pdfAttachment.filename}</em>.</p>
      <p>If you notice any discrepancy, please reach out to HR within 7 days.</p>
      <p style="margin-top:24px;">Warm regards,<br><strong>HR Team</strong><br>${companyName}</p>
      <div style="border-top: 1px solid #ddd; padding-top: 15px; margin-top: 30px; font-size: 11px; color: #999; text-align: center;">
        <p>This is a confidential payroll document. Unauthorized distribution is prohibited.</p>
      </div>
    </div>`;

  return sendMail({
    to,
    subject: `Your payslip for ${periodLabel} — ${companyName}`,
    html,
    attachments: [
      { filename: pdfAttachment.filename, content: pdfAttachment.content, contentType: "application/pdf" },
    ],
  });
}

interface WelcomeEmailInput {
  to: string;
  employeeName: string;
  tempPassword: string;
  employeeCode?: string;
  companyName?: string;
}

/**
 * Welcome + credentials email sent when HR approves an account request.
 * The temporary password must be changed at first login (mustChangePassword
 * fence forces /hrms/force-change-password). Returns false when no transport
 * is configured or sending failed.
 */
export async function sendWelcomeEmail({
  to,
  employeeName,
  tempPassword,
  employeeCode,
  companyName = "SKORA",
}: WelcomeEmailInput): Promise<boolean> {
  // E2E test hook: with E2E_TEST_PASSWORD set, all welcome emails report a
  // fixed password so the API test suite can complete the invite lifecycle
  // (SMTP is configured in dev, so the fallback "email failed → surface the
  // temp password" branch never runs there). Never set this in production.
  const e2ePassword = process.env.E2E_TEST_PASSWORD;
  const effectivePassword = e2ePassword || tempPassword;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "";
  const loginUrl = siteUrl ? `${siteUrl.replace(/\/$/, "")}/hrms/login` : "/hrms/login";
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; border-bottom: 3px double #0F766E; padding-bottom: 16px; margin-bottom: 20px;">
        <h1 style="color: #0F766E; letter-spacing: 2px; margin: 0;">${companyName}</h1>
        <p style="color: #666; font-size: 12px; margin-top: 5px;">Welcome Aboard</p>
      </div>
      <p>Dear <strong>${employeeName}</strong>,</p>
      <p>Your account request has been <strong style="color:#16a34a;">approved</strong> — welcome to ${companyName}!</p>
      <div style="background:#F0FDFA;border:1px solid #CCF2F1;border-radius:8px;padding:14px 18px;margin:18px 0;">
        <p style="margin:0 0 8px 0;font-size:14px;">Here are your login details:</p>
        <p style="margin:0;font-size:14px;"><strong>Login Email:</strong> ${to}</p>
        <p style="margin:0;font-size:14px;"><strong>Temporary Password:</strong> <span style="font-family:monospace;font-size:15px;font-weight:bold;color:#0F766E;">${effectivePassword}</span></p>
        ${employeeCode ? `<p style="margin:8px 0 0 0;font-size:13px;color:#555;">Your Employee Code: <strong>${employeeCode}</strong></p>` : ""}
      </div>
      <p style="font-size:14px;"><a href="${loginUrl}" style="display:inline-block;background:#0F766E;color:#fff;text-decoration:none;padding:10px 22px;border-radius:8px;font-weight:bold;">Sign in to ${companyName} HRMS</a></p>
      <p style="color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;font-size:13px;margin-top:16px;">
        <strong>Security Notice:</strong> You will be asked to <strong>create your own password</strong> the first time you sign in. This temporary password works only once for that purpose.
      </p>
      <p style="margin-top:24px;">Warm regards,<br><strong>HR Team</strong><br>${companyName}</p>
      <div style="border-top: 1px solid #ddd; padding-top: 15px; margin-top: 30px; font-size: 11px; color: #999; text-align: center;">
        <p>Please do not share these credentials with anyone. HR will never ask for your password.</p>
      </div>
    </div>`;

  return sendMail({
    to,
    subject: `Welcome to ${companyName} HRMS — your login credentials`,
    html,
  });
}

interface ExperienceLetterEmailInput {
  to: string;
  employeeName: string;
  lastWorkingDate: string;
  companyName?: string;
  pdfAttachment: { filename: string; content: Buffer };
}

/**
 * Send the experience letter PDF when an employee's exit is completed.
 * Returns false when no transport is configured or sending failed.
 */
export async function sendExperienceLetterEmail({
  to,
  employeeName,
  lastWorkingDate,
  companyName = "SKORA",
  pdfAttachment,
}: ExperienceLetterEmailInput): Promise<boolean> {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; border-bottom: 3px double #0F766E; padding-bottom: 16px; margin-bottom: 20px;">
        <h1 style="color: #0F766E; letter-spacing: 2px; margin: 0;">${companyName}</h1>
        <p style="color: #666; font-size: 12px; margin-top: 5px;">Offboarding Confirmation</p>
      </div>
      <p>Dear <strong>${employeeName}</strong>,</p>
      <p>Your exit process with ${companyName} is now complete. Your <strong>Experience Letter</strong> is attached as <em>${pdfAttachment.filename}</em>.</p>
      <p style="color:#555;font-size:13px;">Last working date: <strong>${lastWorkingDate}</strong></p>
      <p>We thank you for your contributions and wish you success ahead.</p>
      <p style="margin-top:24px;">Warm regards,<br><strong>HR Team</strong><br>${companyName}</p>
      <div style="border-top: 1px solid #ddd; padding-top: 15px; margin-top: 30px; font-size: 11px; color: #999; text-align: center;">
        <p>This is a confidential document. Unauthorized distribution is prohibited.</p>
      </div>
    </div>`;

  return sendMail({
    to,
    subject: `Your Experience Letter — ${companyName}`,
    html,
    attachments: [
      { filename: pdfAttachment.filename, content: pdfAttachment.content, contentType: "application/pdf" },
    ],
  });
}

interface RoleChangeEmailInput {
  to: string;
  employeeName: string;
  oldRoleLabel: string;
  newRoleLabel: string;
  companyName?: string;
}

/**
 * Notification email sent to a user when the CEO changes their role.
 * Sessions are invalidated server-side at the same moment, so the email
 * tells the user what happened and that they must sign in again — no
 * credentials ride this message.
 */
export async function sendRoleChangeEmail({
  to,
  employeeName,
  oldRoleLabel,
  newRoleLabel,
  companyName = "SKORA",
}: RoleChangeEmailInput): Promise<boolean> {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "";
  const loginUrl = siteUrl ? `${siteUrl.replace(/\/$/, "")}/hrms/login` : "/hrms/login";
  const changed = oldRoleLabel !== newRoleLabel;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; border-bottom: 3px double #0F766E; padding-bottom: 16px; margin-bottom: 20px;">
        <h1 style="color: #0F766E; letter-spacing: 2px; margin: 0;">${companyName}</h1>
        <p style="color: #666; font-size: 12px; margin-top: 5px;">Account Update</p>
      </div>
      <p>Dear <strong>${employeeName}</strong>,</p>
      <p>Your ${companyName} HRMS account role has been <strong>updated</strong>${changed ? ` from <strong>${oldRoleLabel}</strong> to <strong style="color:#0F766E;">${newRoleLabel}</strong>` : ` (access level: ${newRoleLabel})`}.</p>
      <div style="background:#F0FDFA;border:1px solid #CCF2F1;border-radius:8px;padding:14px 18px;margin:18px 0;">
        <p style="margin:0;font-size:14px;">For security, all active sessions were signed out. Please sign in again to continue with your new access level.</p>
      </div>
      <p style="font-size:14px;"><a href="${loginUrl}" style="display:inline-block;background:#0F766E;color:#fff;text-decoration:none;padding:10px 22px;border-radius:8px;font-weight:bold;">Sign in to ${companyName} HRMS</a></p>
      <p style="color:#555;font-size:12px;margin-top:18px;">If you did not expect this change, contact your administrator immediately.</p>
      <p style="margin-top:24px;">Warm regards,<br><strong>HR Team</strong><br>${companyName}</p>
    </div>`;

  return sendMail({
    to,
    subject: `Your ${companyName} HRMS role has been updated`,
    html,
  });
}
