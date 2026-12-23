import type { Express } from "express";
import { storageGetSignedUrl } from "../storage";

export function registerMediaRoutes(app: Express) {
  app.get("/media/*", async (req, res) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key || key.includes("..")) {
      res.status(400).send("Invalid media key");
      return;
    }

    try {
      const signedUrl = await storageGetSignedUrl(key);
      res.set("Cache-Control", "private, max-age=300");
      res.redirect(307, signedUrl);
    } catch (error) {
      console.error("[Media] signed URL failed", error instanceof Error ? error.message : "unknown error");
      res.status(502).send("Media storage unavailable");
    }
  });
}
