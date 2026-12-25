import { TRPCError } from "@trpc/server";
import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { allocateNumericId, dateValue, requireFirestore, type FirestoreElakaUser } from "./firestore-repositories";

const reportStatus = z.enum(["open", "reviewing", "resolved", "dismissed"]);
export type FirestoreReportStatus = z.infer<typeof reportStatus>;

type ReportDoc = {
  id: number;
  reporterId: number;
  targetType: "user" | "listing" | "post" | "chat";
  targetId: number;
  reason: string;
  details: string | null;
  status: FirestoreReportStatus;
  createdAt: unknown;
  updatedAt: unknown;
};

type PublicUser = Pick<
  FirestoreElakaUser,
  "id" | "publicUserId" | "displayName" | "avatarColor" | "trustScoreTenths"
>;

function transition(
  from: FirestoreReportStatus,
  to: FirestoreReportStatus,
): "change" | "idempotent" | "invalid" {
  if (from === to) return "idempotent";
  if (from === "open" && ["reviewing", "resolved", "dismissed"].includes(to)) return "change";
  if (from === "reviewing" && ["resolved", "dismissed"].includes(to)) return "change";
  return "invalid";
}

function publicUser(data: DocumentData | undefined): PublicUser | null {
  if (!data) return null;
  return {
    id: data.id,
    publicUserId: data.publicUserId,
    displayName: data.displayName,
    avatarColor: data.avatarColor,
    trustScoreTenths: data.trustScoreTenths,
  };
}

async function usersById(
  firestore: Firestore,
  ids: number[],
): Promise<Map<number, PublicUser>> {
  const found = await Promise.all([...new Set(ids)].map(async (id) => {
    const snapshot = await firestore.collection("elaka_users").where("id", "==", id).limit(1).get();
    return snapshot.empty ? null : snapshot.docs[0]!.data();
  }));
  return new Map(found.filter((row): row is DocumentData => Boolean(row))
    .map((row) => [Number(row.id), publicUser(row)!]));
}

function reportResponse(
  report: ReportDoc,
  users: Map<number, PublicUser>,
  includeDetails: boolean,
) {
  return {
    id: report.id,
    targetType: report.targetType,
    targetId: report.targetId,
    reason: report.reason,
    status: report.status,
    createdAt: dateValue(report.createdAt),
    updatedAt: dateValue(report.updatedAt),
    ...(includeDetails ? { details: report.details } : {}),
    reporter: users.get(report.reporterId) ?? null,
    target: report.targetType === "user" ? users.get(report.targetId) ?? null : null,
  };
}

export const firestoreAdminRouter = router({
  reports: router({
    list: adminProcedure
      .input(z.object({
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(25),
        status: reportStatus.optional(),
      }).default({ page: 1, limit: 25 }))
      .query(async ({ input }) => {
        const firestore = requireFirestore();
        const statuses = input.status ? [input.status] : ["open", "reviewing"] as const;
        const snapshot = await firestore.collection("user_reports")
          .where("status", "in", statuses)
          .get();
        const reports = snapshot.docs
          .map((document) => document.data() as ReportDoc)
          .sort((a, b) => dateValue(b.createdAt).getTime() - dateValue(a.createdAt).getTime())
          .slice((input.page - 1) * input.limit, input.page * input.limit);
        const ids = reports.flatMap((report) =>
          report.targetType === "user" ? [report.reporterId, report.targetId] : [report.reporterId],
        );
        const users = await usersById(firestore, ids);
        return {
          page: input.page,
          limit: input.limit,
          statuses,
          reports: reports.map((report) => reportResponse(report, users, false)),
        };
      }),

    get: adminProcedure
      .input(z.object({ reportId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const firestore = requireFirestore();
        const snapshot = await firestore.collection("user_reports").doc(String(input.reportId)).get();
        if (!snapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
        const report = snapshot.data() as ReportDoc;
        const users = await usersById(
          firestore,
          report.targetType === "user" ? [report.reporterId, report.targetId] : [report.reporterId],
        );
        return reportResponse(report, users, true);
      }),

    updateStatus: adminProcedure
      .input(z.object({
        reportId: z.number().int().positive(),
        status: reportStatus,
      }))
      .mutation(async ({ ctx, input }) => {
        const firestore = requireFirestore();
        const reportRef = firestore.collection("user_reports").doc(String(input.reportId));
        const idempotencyKey = `report:${input.reportId}:status:${input.status}`;
        const auditRef = firestore.collection("moderation_audit_logs").doc(
          idempotencyKey.replace(/[^A-Za-z0-9_-]/g, "_"),
        );
        const auditId = await allocateNumericId(firestore, "moderation_audit_logs");
        let idempotent = false;
        await firestore.runTransaction(async (transaction) => {
          const [reportSnapshot, auditSnapshot] = await Promise.all([
            transaction.get(reportRef),
            transaction.get(auditRef),
          ]);
          if (!reportSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
          const report = reportSnapshot.data() as ReportDoc;
          if (auditSnapshot.exists) {
            idempotent = true;
            return;
          }
          const decision = transition(report.status, input.status);
          if (decision === "invalid") {
            throw new TRPCError({
              code: "CONFLICT",
              message: `Cannot change a ${report.status} report to ${input.status}.`,
            });
          }
          const now = new Date();
          if (decision === "change") {
            transaction.update(reportRef, { status: input.status, updatedAt: now });
          }
          transaction.create(auditRef, {
            id: auditId,
            idempotencyKey,
            adminUserId: ctx.user.id,
            targetType: report.targetType,
            targetId: report.targetId,
            reportId: input.reportId,
            action: decision === "change" ? "report_status_changed" : "report_status_idempotent",
            fromStatus: report.status,
            toStatus: input.status,
            createdAt: now,
          });
          idempotent = decision === "idempotent";
        });
        return { reportId: input.reportId, status: input.status, idempotent };
      }),
  }),
});
