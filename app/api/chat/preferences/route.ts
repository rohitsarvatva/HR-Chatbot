import { NextResponse } from "next/server";
import {
  getUserMemory,
  resetUserMemory,
  updateUserPreferences,
} from "@/lib/feedback-memory";
import { resolveAuthenticatedUser } from "@/lib/supabaseServer";

/**
 * GET /api/chat/preferences
 * Returns the authenticated employee's own isolated `chatbot_user_memory` preferences.
 * Never returns another user's preferences and never uses a shared fallback ID.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const userEmail = url.searchParams.get("userEmail") || "";
    const sessionId = url.searchParams.get("sessionId") || "";

    const authContext = await resolveAuthenticatedUser(request, {
      userEmail,
      sessionId,
    });

    if (!authContext.userId) {
      return NextResponse.json({
        authenticated: false,
        employeeName: null,
        preferences: [],
        positiveCount: 0,
        negativeCount: 0,
        updatedAt: null,
      });
    }

    const memory = await getUserMemory(authContext.userId);

    return NextResponse.json({
      authenticated: true,
      employeeName: authContext.employee?.full_name || null,
      employeeEmail: authContext.employee?.email || null,
      preferences: memory?.preferences || [],
      positiveCount: memory?.positive_count || 0,
      negativeCount: memory?.negative_count || 0,
      updatedAt: memory?.updated_at || null,
    });
  } catch (error) {
    console.error("Error in GET /api/chat/preferences:", error);
    return NextResponse.json(
      { error: "Failed to load user preferences." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/chat/preferences
 * Allows the authenticated employee to flexibly add, edit, or delete individual rules
 * in their own `chatbot_user_memory.preferences` array (capped at 5).
 */
export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const url = new URL(request.url);
    const userEmail =
      (typeof body?.userEmail === "string" && body.userEmail.trim()) ||
      url.searchParams.get("userEmail") ||
      "";
    const sessionId =
      (typeof body?.sessionId === "string" && body.sessionId.trim()) ||
      url.searchParams.get("sessionId") ||
      "";

    const authContext = await resolveAuthenticatedUser(request, {
      userEmail,
      sessionId,
    });

    if (!authContext.userId) {
      return NextResponse.json(
        {
          error:
            "Authenticated employee session required to edit personal preferences.",
        },
        { status: 401 }
      );
    }

    if (!Array.isArray(body?.preferences)) {
      return NextResponse.json(
        { error: "Please provide a 'preferences' array of rule strings." },
        { status: 400 }
      );
    }

    const updated = await updateUserPreferences(
      authContext.userId,
      body.preferences
    );
    if (!updated) {
      return NextResponse.json(
        { error: "Unable to update preferences right now." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      preferences: updated,
    });
  } catch (error) {
    console.error("Error in PATCH /api/chat/preferences:", error);
    return NextResponse.json(
      { error: "Failed to update user preferences." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/chat/preferences
 * Resets ONLY the currently authenticated employee's `chatbot_user_memory`.
 */
export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    let userEmail = url.searchParams.get("userEmail") || "";
    let sessionId = url.searchParams.get("sessionId") || "";

    if (!userEmail && !sessionId) {
      try {
        const body = await request.json();
        if (typeof body?.userEmail === "string") userEmail = body.userEmail;
        if (typeof body?.sessionId === "string") sessionId = body.sessionId;
      } catch {
        // Optional JSON body
      }
    }

    const authContext = await resolveAuthenticatedUser(request, {
      userEmail,
      sessionId,
    });

    if (!authContext.userId) {
      return NextResponse.json(
        {
          error:
            "Authenticated employee session required to reset personal preferences.",
        },
        { status: 401 }
      );
    }

    const ok = await resetUserMemory(authContext.userId);
    if (!ok) {
      return NextResponse.json(
        { error: "Unable to reset preferences right now." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      preferences: [],
      positiveCount: 0,
      negativeCount: 0,
    });
  } catch (error) {
    console.error("Error in DELETE /api/chat/preferences:", error);
    return NextResponse.json(
      { error: "Failed to reset user preferences." },
      { status: 500 }
    );
  }
}
