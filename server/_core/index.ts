import "dotenv/config";
import express from "express";
import fs from "fs";
import { createServer } from "http";
import path from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { clearLegacySessionCookie } from "./cookies";
import { requestErrorLoggingMiddleware, requestLoggingMiddleware } from "./observability";
import { checkReadiness } from "../readiness";
import { getFirebaseAdmin } from "../firebase-admin";
import { resolveFirebaseIdToken } from "./firebase-auth";
import { TRPCError } from "@trpc/server";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(requestLoggingMiddleware());
  app.use(createCorsMiddleware());
  app.use(clearLegacySessionCookie());

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  const legalPage = (title: string, content: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Elaka</title><style>
body{margin:0;background:#f8fafc;color:#172033;font-family:Arial,sans-serif;line-height:1.6}
main{max-width:760px;margin:0 auto;padding:32px 20px 56px}header{background:#2c99d6;color:#fff;padding:24px;border-radius:16px;margin-bottom:20px}
h1{margin:0 0 6px;font-size:28px}h2{color:#176a9b;margin-top:28px}section{background:#fff;border:1px solid #dbe5ee;border-radius:14px;padding:18px;margin:14px 0}
a{color:#176a9b}small{color:#5d6b7a}.brand{font-size:18px;font-weight:700}
</style></head><body><main><header><div class="brand">Elaka (এলাকা)</div><h1>${title}</h1><small style="color:#eaf6ff">Bangladesh hyper-local marketplace and community</small></header>${content}<p><a href="/legal">Privacy, Terms &amp; Safety</a></p></main></body></html>`;

  app.get(["/legal", "/privacy"], (_req, res) => {
    res.type("html").send(legalPage("Privacy Policy", `
      <section><h2>Privacy Policy &amp; Data Safety</h2>
      <p>Elaka collects the minimum information needed to run a trusted hyper-local marketplace in Bangladesh: your verified Bangladeshi mobile number, display name, up to two nearby neighborhoods, and the listings, community posts, photos, and messages you choose to publish.</p>
      <p>Your full phone number is not shown publicly to other users. Data is encrypted in transit over HTTPS. Elaka does not sell personal information to third-party brokers.</p></section>
      <section><h2>Location and Media</h2>
      <p>With your permission, Elaka uses approximate device location for nearby neighborhood and map discovery. Photos and messages are stored to provide the marketplace, community, and chat features.</p></section>
      <section><h2>Account and Data Deletion</h2>
      <p>You can permanently delete your Elaka account and associated listings, saved items, community posts, comments, chats, and device binding from <strong>My Elaka → Delete Account &amp; Unbind This Device</strong>. Deletion takes effect immediately.</p></section>
    `));
  });

  app.get("/terms", (_req, res) => {
    res.type("html").send(legalPage("Terms & Safety", `
      <section><h2>Community and Marketplace Terms</h2>
      <p>Elaka is for real neighbors. Each device is limited to one verified phone number. Commercial bulk spam, counterfeit goods, illegal items, harassment, fraudulent listings, and misleading content are prohibited and may result in permanent removal.</p></section>
      <section><h2>Neighborhood Meetup Safety</h2>
      <p>Meet at bright public landmarks during daytime. Inspect electronics, IMEI numbers, and appliances before paying with cash, bKash, or Nagad. Never send advance booking fees to unknown accounts.</p></section>
    `));
  });

  app.get("/account-deletion", (_req, res) => {
    res.type("html").send(legalPage("Account Deletion", `
      <section><h2>Delete your Elaka account</h2>
      <p>Open the Elaka app and go to <strong>My Elaka → Delete Account &amp; Unbind This Device</strong>. Follow the confirmation steps. Account deletion is immediate and removes your associated listings, saved items, community posts, comments, chats, and device binding.</p>
      <p>If you cannot access the app, reinstall it and verify the same phone number to recover access, then use the deletion option.</p></section>
    `));
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get("/api/chat-media/:threadId/:messageId", (req, res, next) => {
    void (async () => {
      const threadId = Number(req.params.threadId);
      const messageId = Number(req.params.messageId);
      if (!Number.isSafeInteger(threadId) || threadId < 1 ||
          !Number.isSafeInteger(messageId) || messageId < 1) {
        res.sendStatus(404);
        return;
      }

      let firebaseAuthUser;
      try {
        firebaseAuthUser = await resolveFirebaseIdToken(req.headers);
      } catch (error) {
        if (error instanceof TRPCError && error.code === "UNAUTHORIZED") {
          res.sendStatus(401);
          return;
        }
        throw error;
      }
      if (!firebaseAuthUser) {
        res.sendStatus(401);
        return;
      }

      const rawDeviceId = req.headers["x-elaka-device-id"];
      const deviceId = Array.isArray(rawDeviceId) ? rawDeviceId[0] : rawDeviceId;
      if (!deviceId) {
        res.sendStatus(401);
        return;
      }

      const firestore = getFirebaseAdmin().firestore;
      const [userSnapshot, threadSnapshot, messageSnapshot] = await Promise.all([
        firestore.collection("elaka_users").doc(firebaseAuthUser.uid).get(),
        firestore.collection("chat_threads").doc(String(threadId)).get(),
        firestore.collection("chat_messages").doc(String(messageId)).get(),
      ]);
      if (!userSnapshot.exists || !threadSnapshot.exists || !messageSnapshot.exists) {
        res.sendStatus(404);
        return;
      }

      const user = userSnapshot.data()!;
      const thread = threadSnapshot.data()!;
      const message = messageSnapshot.data()!;
      const isParticipant =
        user.authUid === firebaseAuthUser.uid &&
        user.deviceId === deviceId &&
        Array.isArray(thread.memberAuthUids) &&
        thread.memberAuthUids.includes(firebaseAuthUser.uid) &&
        (
          (thread.buyerAuthUid === firebaseAuthUser.uid && thread.buyerId === user.id) ||
          (thread.sellerAuthUid === firebaseAuthUser.uid && thread.sellerId === user.id)
        );
      if (!isParticipant) {
        res.sendStatus(403);
        return;
      }
      if (message.threadId !== threadId) {
        res.sendStatus(404);
        return;
      }
      if (!Number.isSafeInteger(thread.requestId) || thread.requestId < 1) {
        res.sendStatus(403);
        return;
      }
      const request = await firestore.collection("chat_requests")
        .doc(String(thread.requestId))
        .get();
      if (
        !request.exists ||
        request.get("status") !== "accepted" ||
        request.get("requesterId") !== thread.buyerId ||
        request.get("recipientId") !== thread.sellerId ||
        request.get("requesterAuthUid") !== thread.buyerAuthUid ||
        request.get("recipientAuthUid") !== thread.sellerAuthUid ||
        (request.get("listingId") ?? null) !== (thread.listingId ?? null)
      ) {
        res.sendStatus(403);
        return;
      }
      const expectedPath = `media/chat/${threadId}/${message.senderAuthUid}/${message.id}.jpg`;
      if (message.imageUrl !== expectedPath) {
        res.sendStatus(404);
        return;
      }

      const file = getFirebaseAdmin().storage.bucket().file(expectedPath);
      const [metadata] = await file.getMetadata();
      const contentType = metadata.contentType;
      if (!contentType || !["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
        res.sendStatus(404);
        return;
      }
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const stream = file.createReadStream();
      stream.once("error", next);
      stream.pipe(res);
    })().catch(next);
  });

  const readiness = async (_req: express.Request, res: express.Response) => {
    const result = await checkReadiness();
    res.status(result.ready ? 200 : 503).json(result);
  };
  app.get(["/api/readiness", "/api/ready"], readiness);

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  const webDist = path.join(process.cwd(), "web-dist");
  app.use(express.static(webDist, { extensions: ["html"], index: "index.html" }));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/") || req.path.startsWith("/media/")) {
      next();
      return;
    }
    const indexFile = path.join(webDist, "index.html");
    if (fs.existsSync(indexFile)) {
      res.sendFile(indexFile);
      return;
    }
    next();
  });

  app.use(requestErrorLoggingMiddleware);
  return app;
}

export async function startServer() {
  const app = createApp();
  const server = createServer(app);
  const port = parseInt(process.env.PORT || "3000");

  const shutdown = (signal: string) => {
    console.log(`[api] received ${signal}; draining requests`);
    const forceExit = setTimeout(() => {
      console.error("[api] graceful shutdown timed out");
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    server.close(async (error) => {
      clearTimeout(forceExit);
      if (error) {
        console.error("[api] graceful shutdown failed", error);
        process.exitCode = 1;
      } else {
        console.log("[api] shutdown complete");
      }
    });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  server.listen(port, () => {
    console.log("[api] server listening");
  });
  return server;
}

if (process.env.NODE_ENV !== "test") {
  startServer().catch(() => {
    console.error("[api] server failed to start");
  });
}
