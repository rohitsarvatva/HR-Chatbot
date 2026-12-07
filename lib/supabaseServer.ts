import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type EmployeeProfile = {
  id: string;
  full_name: string;
  email: string;
  department: string | null;
  designation: string | null;
  employment_type: string | null;
  work_location: string | null;
  role_title: string | null;
  role: string | null;
};

export type ResolvedAuthContext = {
  userId: string | null;
  employee: EmployeeProfile | null;
  ownedSessionId: string | null;
  authSource: "supabase_jwt" | "employee_email" | "chatbot_session" | null;
};

const PROFILE_SELECT_FIELDS =
  "id, full_name, email, department, designation, employment_type, work_location, role_title, role";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cachedClient: SupabaseClient | null = null;

export function hasSupabaseServerConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function getSupabaseServerClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment configuration."
    );
  }

  if (!cachedClient) {
    cachedClient = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedClient;
}

export async function getEmployeeByEmail(
  email: string
): Promise<EmployeeProfile> {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error("A registered Archemist employee email is required.");
  }

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .select(PROFILE_SELECT_FIELDS)
    .ilike("email", normalizedEmail)
    .maybeSingle();

  if (error) {
    throw new Error(`Employee lookup failed: ${error.message}`);
  }
  if (!data) {
    throw new Error("Unauthorized: email not found in Archemist staff profiles.");
  }

  return data as EmployeeProfile;
}

export async function getEmployeeById(
  userId: string
): Promise<EmployeeProfile | null> {
  if (!isUuid(userId)) {
    return null;
  }

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .select(PROFILE_SELECT_FIELDS)
    .eq("id", userId.trim())
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as EmployeeProfile;
}

function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key) {
      cookies.set(key, val);
    }
  }
  return cookies;
}

function decodeSupabaseAuthCookieValue(rawValue: string): string | null {
  if (!rawValue) return null;

  let decoded = rawValue;
  try {
    decoded = decodeURIComponent(rawValue);
  } catch {
    decoded = rawValue;
  }

  // @supabase/ssr encodes JSON session values with a "base64-" prefix
  if (decoded.startsWith("base64-")) {
    try {
      const b64 = decoded.slice("base64-".length).replace(/-/g, "+").replace(/_/g, "/");
      decoded = Buffer.from(b64, "base64").toString("utf-8");
    } catch {
      return null;
    }
  }

  // Raw JWT directly stored in cookie
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(decoded.trim())) {
    return decoded.trim();
  }

  // JSON object { access_token } or legacy JSON tuple [access_token, refresh_token]
  try {
    const parsed = JSON.parse(decoded);
    if (typeof parsed === "string" && parsed.includes(".")) {
      return parsed;
    }
    if (Array.isArray(parsed) && typeof parsed[0] === "string") {
      return parsed[0];
    }
    if (parsed && typeof parsed === "object" && typeof parsed.access_token === "string") {
      return parsed.access_token;
    }
  } catch {
    // Not JSON
  }

  return null;
}

function extractAccessTokenFromRequest(request: Request): string | null {
  const authHeader = request.headers.get("authorization") || "";
  if (/^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (token) return token;
  }

  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (cookies.size === 0) return null;

  // Direct access token cookie
  const direct = cookies.get("sb-access-token");
  if (direct) {
    const token = decodeSupabaseAuthCookieValue(direct);
    if (token) return token;
  }

  // Standard Supabase SSR / browser auth-token cookie (single or chunked .0, .1, ...)
  const chunkGroups = new Map<string, Array<{ index: number; value: string }>>();
  for (const [name, value] of cookies.entries()) {
    if (/^sb-[a-z0-9-]+-auth-token$/i.test(name)) {
      const token = decodeSupabaseAuthCookieValue(value);
      if (token) return token;
    }

    const chunkMatch = name.match(/^(sb-[a-z0-9-]+-auth-token)\.(\d+)$/i);
    if (chunkMatch) {
      const baseName = chunkMatch[1];
      const idx = Number(chunkMatch[2]);
      const list = chunkGroups.get(baseName) || [];
      list.push({ index: idx, value });
      chunkGroups.set(baseName, list);
    }
  }

  for (const chunks of chunkGroups.values()) {
    chunks.sort((a, b) => a.index - b.index);
    const joined = chunks.map((c) => c.value).join("");
    const token = decodeSupabaseAuthCookieValue(joined);
    if (token) return token;
  }

  return null;
}

/**
 * Strictly resolves the authenticated employee's `user_id` (UUID from `auth.users` / `user_profiles`).
 * Priority:
 *  1. Verified Supabase Auth JWT (Authorization Bearer header or Supabase auth cookie via `auth.getUser`)
 *  2. Verified Archemist staff email (`user_profiles.email`)
 *  3. Verified `chatbot_sessions.user_id` ownership lookup (when a valid UUID `sessionId` is provided)
 *
 * NEVER returns a shared or global fallback ID. If no valid user can be verified, returns `userId: null`.
 */
export async function resolveAuthenticatedUser(
  request: Request,
  options: { userEmail?: string | null; sessionId?: string | null } = {}
): Promise<ResolvedAuthContext> {
  const empty: ResolvedAuthContext = {
    userId: null,
    employee: null,
    ownedSessionId: null,
    authSource: null,
  };

  if (!hasSupabaseServerConfig()) {
    return empty;
  }

  try {
    const supabase = getSupabaseServerClient();
    const rawEmail = String(options.userEmail || "").trim();
    const rawSessionId = String(options.sessionId || "").trim();
    const validSessionUuid = isUuid(rawSessionId) ? rawSessionId : null;

    let userId: string | null = null;
    let employee: EmployeeProfile | null = null;
    let authSource: ResolvedAuthContext["authSource"] = null;

    // 1. Cryptographically verified Supabase Auth session cookie or Bearer token
    const accessToken = extractAccessTokenFromRequest(request);
    if (accessToken) {
      const { data: authData, error: authError } =
        await supabase.auth.getUser(accessToken);
      if (!authError && authData?.user?.id && isUuid(authData.user.id)) {
        userId = authData.user.id;
        authSource = "supabase_jwt";
        employee = await getEmployeeById(userId);
      }
    }

    // 2. Fallback to verified employee email lookup in user_profiles
    if (!userId && rawEmail) {
      try {
        employee = await getEmployeeByEmail(rawEmail);
        userId = employee.id;
        authSource = "employee_email";
      } catch {
        // Invalid or unregistered email -> do not fall back to global ID
      }
    }

    // 3. Fallback to verified chatbot_sessions.user_id lookup (only for valid UUID sessions)
    if (!userId && validSessionUuid) {
      const { data: sessionRow, error: sessionErr } = await supabase
        .from("chatbot_sessions")
        .select("id, user_id")
        .eq("id", validSessionUuid)
        .maybeSingle();

      if (!sessionErr && sessionRow?.user_id && isUuid(sessionRow.user_id)) {
        userId = sessionRow.user_id;
        authSource = "chatbot_session";
        employee = await getEmployeeById(userId);
      }
    }

    if (!userId) {
      return empty;
    }

    // Verify session ownership whenever a UUID sessionId was supplied
    let ownedSessionId: string | null = null;
    if (validSessionUuid) {
      const { data: ownedSession, error: ownershipErr } = await supabase
        .from("chatbot_sessions")
        .select("id")
        .eq("id", validSessionUuid)
        .eq("user_id", userId)
        .maybeSingle();

      if (!ownershipErr && ownedSession?.id) {
        ownedSessionId = ownedSession.id;
      }
    }

    return {
      userId,
      employee,
      ownedSessionId,
      authSource,
    };
  } catch (err) {
    console.warn(
      "[AuthResolver] Failed to resolve authenticated user:",
      err instanceof Error ? err.message : err
    );
    return empty;
  }
}

/**
 * Formats non-empty `user_profiles` fields into a clean EMPLOYEE_CONTEXT prompt block.
 */
export function formatEmployeeProfileContext(
  employee: EmployeeProfile | null | undefined
): string {
  if (!employee) return "";

  const lines: string[] = [];
  if (employee.full_name) lines.push(`Name: ${employee.full_name}`);
  if (employee.department) lines.push(`Department: ${employee.department}`);
  if (employee.designation) lines.push(`Designation: ${employee.designation}`);
  if (employee.role_title) lines.push(`Role Title: ${employee.role_title}`);
  if (employee.role) lines.push(`Role: ${employee.role}`);
  if (employee.employment_type) {
    lines.push(`Employment Type: ${employee.employment_type}`);
  }
  if (employee.work_location) {
    lines.push(`Work Location: ${employee.work_location}`);
  }

  if (lines.length === 0) return "";

  return `\n\nEMPLOYEE_CONTEXT:\n${lines.join("\n")}\nTailor workflow examples and role applicability to this employee's profile while remaining grounded exclusively in <retrieved_policy_context>.`;
}
