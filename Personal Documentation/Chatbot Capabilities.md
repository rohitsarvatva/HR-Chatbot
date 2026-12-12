# Chatbot Capabilities — Planned Live Read & Write Operations

> **Status Note (2026-12-12):** Rohit AI currently handles **5 unified HR policy documents** (`54` chunks) + **isolated `https://archemist.co.in/` public website knowledge** (`6` chunks including structured Sectors & `#gallery?sector=...` Project Gallery deep links, `0` cross-source leakage), 5-class Naive Bayes routing (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`), zero-cost fast-paths including accidental-keypress detection (`0/475` FP), per-user adaptive feedback memory, K-Means++ Policy Gaps analytics, and an automated Agile Quality Gate (`scripts/verify-all.js`). The capabilities below represent the consolidated roadmap for connecting `DB_LOOKUP` and future tool-calling workflows to live Studio OS / HRIS endpoints.

---

## 1. Read & Lookup Operations (Queries)

- **Attendance & Shifts**
  - **Capabilities:** Check late status, view historical check-in/check-out timestamps, and count monthly late marks or overtime (OT) days.
  - **Backing Data / API:** `attendance_records`, `user_login_history`, `/api/hr/attendance`
  - **Access:** Self (`employee.id`), or any employee for `hr`, `executive`, and `super_admin`.

- **Leave Balance & Status**
  - **Capabilities:** Check remaining annual leave quota, track leave request statuses, and identify duty delegates for specific dates.
  - **Backing Data / API:** `user_profiles`, `leave_requests`
  - **Access:** Self, plus pending approval queues for `designated_approver`, `hr`, and `ceo`.

- **Daily Tasks & Reminders**
  - **Capabilities:** List pending daily tasks, overdue tasks, and upcoming weekly deadlines.
  - **Backing Data / API:** `/api/tasks/daily`
  - **Access:** Self (`employee.id`).

- **Notes & Meeting Action Items**
  - **Capabilities:** Summarize recent meeting notes and extract assigned action items.
  - **Backing Data / API:** `/api/notes`, `note_links`, `action_items`
  - **Access:** Strictly notes owned by or shared with the caller.

- **Projects & Pipeline Lookup**
  - **Capabilities:** Check project status, priority, deadlines, critical project queues, and scrum updates.
  - **Backing Data / API:** `projects`, `ceo_pipeline_projects`, `/api/projects/[id]/scrum`, `/api/project-details`
  - **Access:** Filtered via `lib/projectAccess.ts`.

- **Notifications & Mentions**
  - **Capabilities:** Check unread mentions and system alerts.
  - **Backing Data / API:** `/api/notifications`, `/api/notifications/mention` (plus `/api/ceo-notifications` for executives).
  - **Access:** Self.

- **Procurement & Site BOQ**
  - **Capabilities:** Look up project vendors and inspect site Bill of Quantities (BOQ) items.
  - **Backing Data / API:** `/api/procurement/vendors`, `/api/site/boq`
  - **Access:** `procurement`, `site_engineering`, `executive`, and `super_admin`.

- **Executive Daily Digest**
  - **Capabilities:** Generate a daily operations briefing with key studio metrics.
  - **Backing Data / API:** `workflows/executiveBriefing.ts` (`handleExecutiveDigestWorkflow`)
  - **Access:** Strictly `ceo`, `executive`, `super_admin`, and `it`.

---

## 2. Write & Action Operations (Mutations)

- **Apply for Leave**
  - **Action:** Submit a leave application with dates, reason, approver, and duty cover.
  - **API:** `POST /api/hr/leave` + `verifyDelegatePresence()`
  - **Guardrails:** Validates remaining leave balance, blocks submission if the selected delegate is absent/on leave, and enforces the `PENDING_DESIGNATED -> PENDING_HR -> hr_verified -> APPROVED` workflow.

- **Accept / Decline Delegation**
  - **Action:** Respond to incoming duty handover requests.
  - **API:** `POST /api/hr/delegation`
  - **Guardrails:** Restricted exclusively to the designated `delegated_to_id`.

- **Create / Update / Complete Daily Task**
  - **Action:** Add new tasks with priority/due times or mark existing tasks as completed.
  - **API:** `POST` / `PATCH /api/tasks/daily`
  - **Guardrails:** Scoped to `employee.id` (cross-user assignment requires elevated role authorization).

- **Create Note or Convert Action Item to Task**
  - **Action:** Draft personal/shared meeting notes or convert specific note action items into tracked daily tasks.
  - **API:** `POST /api/notes`, `POST /api/notes/[id]/action-items/create-task`
  - **Guardrails:** Enforces ownership verification via `getAuthenticatedNoteClient`.

- **Send `@mention` / Project Chat Update**
  - **Action:** Post project chat updates and dispatch real-time notifications to tagged team members.
  - **API:** `POST /api/notifications/mention`, `POST /api/project-chat`
  - **Guardrails:** Requires explicit user confirmation before dispatching real notifications.

- **Trigger Google Calendar / ICS Sync**
  - **Action:** Sync personal tasks and shift schedules to Google Calendar or export an ICS feed.
  - **API:** `POST /api/calendar/google-sync`, `GET /api/calendar/ics`
  - **Guardrails:** Self-scoped.
