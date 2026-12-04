"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { httpStore } from "@/lib/data/http-store.ts";
import type { Store } from "@/lib/data/store.ts";
import type { Business } from "@/lib/types.ts";

export interface SessionUser {
  id: string;
  email?: string;
  wallet?: string;
  accountType: "buyer" | "supplier";
  authMethod: "passkey" | "wallet" | "email";
  isAdmin: boolean;
}

interface MeResponse {
  configured: boolean;
  emailLogin: boolean;
  user: SessionUser | null;
}

interface AppState {
  ready: boolean;
  store: Store;
  /** A database is connected, so sign-in is available. */
  configured: boolean;
  emailLogin: boolean;
  user: SessionUser | null;
  business: Business | null;
  /** The business lookup for the current user has finished at least once. */
  businessLoaded: boolean;
  refreshUser(): Promise<SessionUser | null>;
  refreshBusiness(): Promise<Business | null>;
  setBusiness(business: Business): void;
  signOut(): Promise<void>;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [emailLogin, setEmailLogin] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [businessLoaded, setBusinessLoaded] = useState(false);

  const store = httpStore;

  const refreshUser = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      const me = (await response.json()) as MeResponse;
      setConfigured(Boolean(me.configured));
      setEmailLogin(Boolean(me.emailLogin));
      setUser(me.user ?? null);
      return me.user ?? null;
    } catch {
      setConfigured(false);
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refreshUser().then(() => undefined);
      localStorage.removeItem("emporos.mode");
      localStorage.removeItem("emporos.demo.v4");
      setReady(true);
    })();
  }, [refreshUser]);

  const refreshBusiness = useCallback(async () => {
    if (!user) {
      setBusiness(null);
      setBusinessLoaded(true);
      return null;
    }
    setBusinessLoaded(false);
    try {
      const next = await store.getBusiness();
      setBusiness(next);
      return next;
    } catch {
      setBusiness(null);
      return null;
    } finally {
      setBusinessLoaded(true);
    }
  }, [store, user]);

  useEffect(() => {
    if (ready) void refreshBusiness();
  }, [ready, refreshBusiness]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setUser(null);
    setBusiness(null);
  }, []);

  const value: AppState = {
    ready,
    store,
    configured,
    emailLogin,
    user,
    business,
    businessLoaded,
    refreshUser,
    refreshBusiness,
    setBusiness,
    signOut,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider.");
  return value;
}
