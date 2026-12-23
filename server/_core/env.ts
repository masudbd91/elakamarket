export const ENV = {
  databaseUrl: process.env.DATABASE_URL ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  isProduction: process.env.NODE_ENV === "production",
  adminElakaUserIds: new Set(
    (process.env.ADMIN_ELAKA_USER_IDS ?? "")
      .split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0),
  ),
  storageBucket: process.env.STORAGE_BUCKET ?? "",
  storageRegion: process.env.STORAGE_REGION ?? "auto",
  storageEndpoint: process.env.STORAGE_ENDPOINT ?? "",
  storagePublicBaseUrl: process.env.STORAGE_PUBLIC_BASE_URL ?? "",
  storageAccessKeyId: process.env.STORAGE_ACCESS_KEY_ID ?? "",
  storageSecretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY ?? "",
  storageForcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE === "true",
};
