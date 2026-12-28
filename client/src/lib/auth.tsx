import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { queryClient } from "./queryClient";
import { APP_BASE } from "./app-path";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { confirmNavigation } from "@/hooks/use-unsaved-changes";
import type { Profile, Brand, ClaimAffiliateReferralResponse } from "@shared/schema";
import {
  captureAffiliateRefFromCurrentUrl,
  clearStoredAffiliateRef,
  getStoredAffiliateRef,
} from "./affiliate-ref";

interface AuthState {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  brand: Brand | null;
  loading: boolean;
  accountFailed: boolean;
  retryAccount: () => void;
  refreshProfile: () => Promise<void>;
  refreshBrand: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [loading, setLoading] = useState(true);
  const [accountFailed, setAccountFailed] = useState(false);
  const generation = useRef(0);
  const owner = useRef<string | null>(null);
  const { toast } = useToast();
  const { t } = useTranslation();
  const signingOut = useRef(false);

  const tryClaimAffiliateReferral = useCallback(
    async (accessToken: string, userId: string, currentProfile: Profile | null): Promise<Profile | null> => {
      const storedRef = getStoredAffiliateRef();
      if (storedRef && storedRef === userId) {
        clearStoredAffiliateRef();
        return currentProfile;
      }

      if (currentProfile?.referred_by_affiliate_id) {
        clearStoredAffiliateRef();
        return currentProfile;
      }

      try {
        const response = await fetch("/api/affiliate/claim", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(storedRef ? { ref: storedRef } : {}),
          credentials: "include",
        });

        if (!response.ok) {
          return currentProfile;
        }

        const payload = (await response.json()) as ClaimAffiliateReferralResponse;

        if (
          payload.reason === "claimed" ||
          payload.reason === "already_referred" ||
          payload.reason === "invalid_referrer" ||
          payload.reason === "self_referral"
        ) {
          clearStoredAffiliateRef();
        }

        if (payload.referred_by_affiliate_id) {
          return {
            ...(currentProfile || ({} as Profile)),
            id: currentProfile?.id || userId,
            api_key: currentProfile?.api_key ?? null,
            is_admin: currentProfile?.is_admin ?? false,
            is_affiliate: currentProfile?.is_affiliate ?? false,
            created_at: currentProfile?.created_at || new Date().toISOString(),
            referred_by_affiliate_id: payload.referred_by_affiliate_id,
          };
        }
      } catch (err) {
        console.error("Affiliate claim failed:", err);
      }

      return currentProfile;
    },
    [],
  );

  const notifyTelegramOnSignup = useCallback(async (accessToken: string) => {
    try {
      await fetch("/api/telegram/notify-signup", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } catch (err) {
      console.error("Telegram signup notification failed:", err);
    }
  }, []);

  const fetchUserData = useCallback(async (userId: string, session: Session | null = null) => {
    const request = ++generation.current;
    setAccountFailed(false);
    const sb = supabase();
    const normalizedEmail = session?.user?.email?.trim().toLowerCase() || null;
    try {
      const [profileRes, brandRes] = await Promise.all([
        sb.from("profiles").select("*").eq("id", userId).maybeSingle(),
        sb.from("brands").select("*").eq("user_id", userId).maybeSingle(),
      ]);

      if (request !== generation.current) return;
      if (profileRes.error || brandRes.error) throw new Error("Account unavailable");
      let profileData = profileRes.data || null;

      if (profileRes.data) {
        const profileEmail =
          typeof (profileRes.data as any).email === "string"
            ? (profileRes.data as any).email.trim().toLowerCase()
            : null;

        if (normalizedEmail && profileEmail !== normalizedEmail) {
          const { error: profileEmailError } = await sb
            .from("profiles")
            .update({ email: normalizedEmail })
            .eq("id", userId);

          if (!profileEmailError) {
            profileData = { ...profileRes.data, email: normalizedEmail };
          }
        }

        if (session?.access_token) {
          profileData = await tryClaimAffiliateReferral(session.access_token, userId, profileData);
        }
      } else {
        const insertProfilePayload: Record<string, unknown> = { id: userId };
        if (normalizedEmail) {
          insertProfilePayload.email = normalizedEmail;
        }

        const { data: newProfile } = await sb
          .from("profiles")
          .insert(insertProfilePayload)
          .select()
          .single();
        if (!newProfile) throw new Error("Profile unavailable");
        profileData = newProfile;

        if (session?.access_token) {
          profileData = await tryClaimAffiliateReferral(session.access_token, userId, newProfile);
          await notifyTelegramOnSignup(session.access_token);
        }

      }
      if (request !== generation.current) return;
      setProfile(profileData);
      setBrand(brandRes.data);
    } catch {
      if (request === generation.current) setAccountFailed(true);
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [notifyTelegramOnSignup, tryClaimAffiliateReferral]);

  const applySession = useCallback((next: Session | null, force = false) => {
    const id = next?.user.id ?? null;
    setSession(next);
    if (id === owner.current && id && !force) return;
    generation.current++;
    if (id !== owner.current) {
      if (owner.current) queryClient.clear();
      setProfile(null);
      setBrand(null);
      setLoading(!!id);
      owner.current = id;
    }
    setUser(next?.user ?? null);
    if (next) void fetchUserData(next.user.id, next);
    else { setAccountFailed(false); setLoading(false); }
  }, [fetchUserData]);

  const retryAccount = useCallback(() => {
    const request = ++generation.current;
    setLoading(true);
    setAccountFailed(false);
    void supabase().auth.getSession().then(({ data, error }) => {
      if (request !== generation.current) return;
      if (error) throw error;
      applySession(data.session, true);
    }).catch(() => {
      if (request === generation.current) { setAccountFailed(true); setLoading(false); }
    });
  }, [applySession]);

  useEffect(() => {
    captureAffiliateRefFromCurrentUrl();
    retryAccount();
    const { data: { subscription } } = supabase().auth.onAuthStateChange((event, next) => {
      applySession(next, event === "USER_UPDATED");
    });
    return () => { generation.current++; subscription.unsubscribe(); };
  }, [applySession, retryAccount]);

  useEffect(() => {
    if (!accountFailed) return;
    window.addEventListener("online", retryAccount);
    return () => window.removeEventListener("online", retryAccount);
  }, [accountFailed, retryAccount]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const sb = supabase();
    const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).single();
    if (owner.current !== user.id) return;
    if (!error) setProfile(data);
    else toast({ title: t("Could not refresh account details."), variant: "destructive" });
  }, [user, toast, t]);

  const refreshBrand = useCallback(async () => {
    if (!user) return;
    const sb = supabase();
    const { data, error } = await sb.from("brands").select("*").eq("user_id", user.id).single();
    if (owner.current !== user.id) return;
    if (!error) setBrand(data);
    else if (!brand) setAccountFailed(true);
    else toast({ title: t("Could not refresh account details."), variant: "destructive" });
  }, [user, toast, t, brand]);

  const signOut = useCallback(async () => {
    if (signingOut.current || !confirmNavigation()) return;
    signingOut.current = true;
    const sb = supabase();
    try {
      const { error } = await sb.auth.signOut();
      if (error) throw error;
      applySession(null);
      window.location.replace(`${APP_BASE}/`);
    } catch {
      signingOut.current = false;
      toast({ title: t("Sign out failed. Try again."), variant: "destructive" });
    }
  }, [applySession, toast, t]);

  return (
    <AuthContext.Provider
      value={{ session, user, profile, brand, loading, accountFailed, retryAccount, refreshProfile, refreshBrand, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
