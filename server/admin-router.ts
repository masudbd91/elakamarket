import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { elakaUsers, moderationAuditLogs, userReports } from "../drizzle/schema";
import { adminProcedure, router } from "./_core/trpc";
import { getDb } from "./db";

const reportStatus = z.enum(["open", "reviewing", "resolved", "dismissed"]);
export type ReportStatus = z.infer<typeof reportStatus>;
const publicUserColumns = {
  id: elakaUsers.id,
  publicUserId: elakaUsers.publicUserId,
  displayName: elakaUsers.displayName,
  avatarColor: elakaUsers.avatarColor,
  trustScoreTenths: elakaUsers.trustScoreTenths,
};

type PublicUser = {
  id: number;
  publicUserId: string;
  displayName: string;
  avatarColor: string;
  trustScoreTenths: number;
};

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Database connection unavailable.",
    });
  }
  return db;
}

async function publicUsersById(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  ids: number[],
): Promise<Map<number, PublicUser>> {
  if (ids.length === 0) return new Map();
  const users = await db
    .select(publicUserColumns)
    .from(elakaUsers)
    .where(inArray(elakaUsers.id, ids));
  return new Map(users.map((user) => [user.id, user]));
}

export function reportStatusTransition(
  from: ReportStatus,
  to: ReportStatus,
): "change" | "idempotent" | "invalid" {
  if (from === to) return "idempotent";
  if (from === "open" && (to === "reviewing" || to === "resolved" || to === "dismissed")) return "change";
  if (from === "reviewing" && (to === "resolved" || to === "dismissed")) return "change";
  return "invalid";
}

export function moderationAuditIdempotencyKey(reportId: number, status: ReportStatus): string {
  return `report:${reportId}:status:${status}`;
}

function redactReport(
  report: typeof userReports.$inferSelect,
  users: Map<number, PublicUser>,
  includeDetails: boolean,
) {
  return {
    id: report.id,
    targetType: report.targetType,
    targetId: report.targetId,
    reason: report.reason,
    status: report.status,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    ...(includeDetails ? { details: report.details } : {}),
    reporter: users.get(report.reporterId) ?? null,
    target:
      report.targetType === "user" ? users.get(report.targetId) ?? null : null,
  };
}

export const adminRouter = router({
  reports: router({
    list: adminProcedure
      .input(
        z
          .object({
            page: z.number().int().min(1).default(1),
            limit: z.number().int().min(1).max(50).default(25),
            status: reportStatus.optional(),
          })
          .default({ page: 1, limit: 25 }),
      )
      .query(async ({ input }) => {
        const db = await requireDb();
        const statuses = input.status ? [input.status] : (["open", "reviewing"] as const);
        const conditions = [inArray(userReports.status, statuses)];
        const rows = await db
          .select()
          .from(userReports)
          .where(and(...conditions))
          .orderBy(desc(userReports.createdAt))
          .limit(input.limit)
          .offset((input.page - 1) * input.limit);
        const ids = rows.flatMap((row) =>
          row.targetType === "user" ? [row.reporterId, row.targetId] : [row.reporterId],
        );
        const users = await publicUsersById(db, [...new Set(ids)]);
        return {
          page: input.page,
          limit: input.limit,
          statuses,
          reports: rows.map((row) => redactReport(row, users, false)),
        };
      }),

    get: adminProcedure
      .input(z.object({ reportId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(userReports)
          .where(eq(userReports.id, input.reportId))
          .limit(1);
        const report = rows[0];
        if (!report) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
        }
        const ids = report.targetType === "user"
          ? [report.reporterId, report.targetId]
          : [report.reporterId];
        const users = await publicUsersById(db, [...new Set(ids)]);
        return redactReport(report, users, true);
      }),

    updateStatus: adminProcedure
      .input(
        z.object({
          reportId: z.number().int().positive(),
          status: reportStatus,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const existing = await db
          .select({
            id: userReports.id,
            targetType: userReports.targetType,
            targetId: userReports.targetId,
            status: userReports.status,
          })
          .from(userReports)
          .where(eq(userReports.id, input.reportId))
          .limit(1);
        const report = existing[0];
        if (!report) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
        }
        const transition = reportStatusTransition(report.status, input.status);
        if (transition === "invalid") {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Cannot change a ${report.status} report to ${input.status}.`,
          });
        }
        const idempotencyKey = moderationAuditIdempotencyKey(input.reportId, input.status);
        const action = transition === "change"
          ? "report_status_changed"
          : "report_status_idempotent";

        // The unique operation key makes retries and double-clicks return the same decision.
        const auditRows = await db
          .select({ id: moderationAuditLogs.id })
          .from(moderationAuditLogs)
          .where(eq(moderationAuditLogs.idempotencyKey, idempotencyKey))
          .limit(1);
        if (auditRows.length) {
          return { reportId: input.reportId, status: input.status, idempotent: true };
        }

        await db.transaction(async (tx) => {
          if (transition === "change") {
            await tx
              .update(userReports)
              .set({ status: input.status })
              .where(and(eq(userReports.id, input.reportId), eq(userReports.status, report.status)));
          }
          await tx.insert(moderationAuditLogs).values({
            idempotencyKey,
            adminUserId: ctx.user.id,
            reportId: input.reportId,
            targetType: report.targetType,
            targetId: report.targetId,
            action,
            fromStatus: report.status,
            toStatus: input.status,
          });
        });
        return { reportId: input.reportId, status: input.status, idempotent: transition === "idempotent" };
      }),
  }),
});
