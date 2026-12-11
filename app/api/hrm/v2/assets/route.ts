import { NextRequest, NextResponse } from "next/server";
import {
  getAssets,
  getAssetById,
  createAsset,
  updateAsset,
  deleteAsset,
  getAssetCategories,
  createAssetCategory,
  updateAssetCategory,
  getAssetTypes,
  createAssetType,
  updateAssetType,
  assignAsset,
  returnAsset,
  getAssignments,
  getAssetsDashboard,
} from "@/services/hrm/assets";
import { requireAuth, requireAdmin, requireHrLevel, isErrorResponse } from "@/lib/api-auth";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const type = searchParams.get("type");
    const categoryId = searchParams.get("categoryId");
    const dashboard = searchParams.get("dashboard");
    const userId = searchParams.get("userId");

    if (dashboard === "true") {
      // Only admins can view the dashboard
      if (auth.role === "employee") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const dashData = await getAssetsDashboard(tenantId);
      return NextResponse.json({ data: dashData });
    }

    if (type === "categories") {
      const categories = await getAssetCategories(tenantId);
      return NextResponse.json({ data: categories });
    }

    if (type === "types") {
      const types = await getAssetTypes(tenantId, categoryId || undefined);
      return NextResponse.json({ data: types });
    }

    if (type === "assignments") {
      const assetId = searchParams.get("assetId") || undefined;
      const targetUserId = auth.role === "employee" ? auth.userId : (userId || undefined);
      const assignments = await getAssignments(assetId, targetUserId);
      return NextResponse.json({ data: assignments });
    }

    if (id) {
      const asset = await getAssetById(id);
      if (!asset) {
        return NextResponse.json({ error: "Asset not found" }, { status: 404 });
      }
      // IDOR guard: employees may only view assets assigned to them.
      if (auth.role === "employee") {
        const assignedTo = (asset as any).assignedToUserId || (asset as any).assignedTo || null;
        if (assignedTo !== auth.userId) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }
      return NextResponse.json({ data: asset });
    }

    // Employees can only view their assigned assets
    const filterUserId = auth.role === "employee" ? auth.userId : (userId || undefined);
    const assets = await getAssets(tenantId, {
      categoryId: categoryId || undefined,
      assignedToUserId: filterUserId,
    });

    return NextResponse.json({ data: assets });
  } catch (error: any) {
    console.error("GET /api/hrm/v2/assets error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    const body = await request.json();
    const action = body.action;
    const type = body.type;

    let result;

    if (action === "assign") {
      result = await assignAsset(tenantId, body.assetId, body.userId, body.condition);
      return NextResponse.json({ data: result }, { status: 201 });
    }

    if (action === "return") {
      let assignmentId = body.assignmentId;
      if (!assignmentId && body.assetId) {
        const activeList = await getAssignments(body.assetId);
        const active = activeList.find((a) => a.status === "active");
        if (active) assignmentId = active.id;
      }
      if (!assignmentId && body.assetId) {
        await updateAsset(body.assetId, { status: "available", assignedToUserId: null, condition: body.condition || "good" } as any);
        return NextResponse.json({ data: { success: true, message: "Asset marked available" } });
      }
      if (!assignmentId) {
        return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
      }
      result = await returnAsset(assignmentId, body.condition || "good", body.notes);
      if (!result) {
        return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
      }
      return NextResponse.json({ data: result });
    }

    if (type === "category") {
      result = await createAssetCategory(tenantId, body);
    } else if (type === "type") {
      result = await createAssetType(tenantId, body);
    } else {
      result = await createAsset(tenantId, body);
    }

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("POST /api/hrm/v2/assets error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }

    const body = await request.json();
    const type = body.type;

    let result;
    if (type === "category") {
      result = await updateAssetCategory(id, body);
    } else if (type === "type") {
      result = await updateAssetType(id, body);
    } else {
      result = await updateAsset(id, body);
    }

    if (!result) {
      return NextResponse.json({ error: "Record not found" }, { status: 404 });
    }

    return NextResponse.json({ data: result });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("PATCH /api/hrm/v2/assets error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }

    const deleted = await deleteAsset(id);
    if (!deleted) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/hrm/v2/assets error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
