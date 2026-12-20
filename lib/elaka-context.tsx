import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  clearElakaSessionToken,
  getOrCreateDeviceId,
  saveElakaSessionToken,
} from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";

export type HydratedNeighborhood = {
  id: number;
  slug: string;
  nameEn: string;
  nameBn: string;
  city: string;
  zone: string;
  lat: number;
  lng: number;
  landmark: string;
};

export type ElakaUserProfile = {
  id: number;
  phone: string;
  maskedPhone: string;
  deviceId: string;
  displayName: string;
  avatarColor: string;
  trustScoreTenths: number;
  primaryNeighborhoodId: number;
  secondaryNeighborhoodId: number | null;
  activeScope: "primary" | "secondary" | "both";
  firstBadgeUnlocked: boolean;
  verifiedAt: Date | string;
  primaryNeighborhood: HydratedNeighborhood | null;
  secondaryNeighborhood: HydratedNeighborhood | null;
};

type ElakaContextValue = {
  deviceId: string | null;
  user: ElakaUserProfile | null;
  deviceBound: boolean;
  boundMaskedPhone: string | null;
  isReady: boolean;
  setVerifiedSession: (token: string, profile: ElakaUserProfile) => Promise<void>;
  updateLocalUser: (profile: ElakaUserProfile) => void;
  refreshSession: () => Promise<void>;
  resetDeletedSession: () => Promise<void>;
};

const ElakaContext = createContext<ElakaContextValue | null>(null);

export function ElakaProvider({ children }: { children: React.ReactNode }) {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [overrideUser, setOverrideUser] = useState<ElakaUserProfile | null>(null);
  const [hasExplicitlyCleared, setHasExplicitlyCleared] = useState(false);

  useEffect(() => {
    let mounted = true;
    getOrCreateDeviceId().then((id) => {
      if (mounted) setDeviceId(id);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const utils = trpc.useUtils();

  const statusQuery = trpc.elaka.auth.deviceStatus.useQuery(
    { deviceId: deviceId ?? "pending_device_id" },
    {
      enabled: Boolean(deviceId),
      retry: 1,
    },
  );

  const setVerifiedSession = useCallback(
    async (token: string, profile: ElakaUserProfile) => {
      await saveElakaSessionToken(token);
      setHasExplicitlyCleared(false);
      setOverrideUser(profile);
      await utils.elaka.invalidate();
    },
    [utils],
  );

  const updateLocalUser = useCallback(
    (profile: ElakaUserProfile) => {
      setOverrideUser(profile);
      utils.elaka.invalidate();
    },
    [utils],
  );

  const refreshSession = useCallback(async () => {
    await statusQuery.refetch();
  }, [statusQuery]);

  const resetDeletedSession = useCallback(async () => {
    await clearElakaSessionToken();
    setOverrideUser(null);
    setHasExplicitlyCleared(true);
    await utils.elaka.invalidate();
    await statusQuery.refetch();
  }, [statusQuery, utils]);

  const queryUser = (statusQuery.data?.user as ElakaUserProfile | null | undefined) ?? null;
  const user = hasExplicitlyCleared ? null : (overrideUser ?? queryUser);
  const isReady = Boolean(deviceId) && (!statusQuery.isLoading || Boolean(overrideUser));

  return (
    <ElakaContext.Provider
      value={{
        deviceId,
        user,
        deviceBound: hasExplicitlyCleared ? false : Boolean(user || statusQuery.data?.deviceBound),
        boundMaskedPhone: hasExplicitlyCleared
          ? null
          : (user?.maskedPhone ?? statusQuery.data?.boundMaskedPhone ?? null),
        isReady,
        setVerifiedSession,
        updateLocalUser,
        refreshSession,
        resetDeletedSession,
      }}
    >
      {children}
    </ElakaContext.Provider>
  );
}

export function useElaka() {
  const ctx = useContext(ElakaContext);
  if (!ctx) {
    throw new Error("useElaka must be used inside ElakaProvider");
  }
  return ctx;
}
