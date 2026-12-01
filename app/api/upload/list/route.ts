import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/mysql";
import { requireAuth, isErrorResponse } from "@/lib/api-auth";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth();
    if (isErrorResponse(auth)) return auth;

    // HR-level only: this lists ALL onboarding documents org-wide, which is
    // an HR/CEO capability — managers must not enumerate them.
    if (!["super_admin", "hr_admin", "admin"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const db = await getDb();
    const docs = await db.collection("onboarding_documents").find({}).sort({ uploadedAt: -1 }).toArray();
    return NextResponse.json({ success: true, documents: docs });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to fetch documents" }, { status: 500 });
  }
}
