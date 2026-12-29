import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { googleRedirectPending } from "@/lib/identity/google";

export type AuthDialogTab = "signin" | "signup" | "reset";

interface AuthDialogState {
  isOpen: boolean;
  initialTab: AuthDialogTab;
  redirectPath: string;
  openDialog: (tab?: AuthDialogTab, redirectPath?: string) => void;
  closeDialog: () => void;
}

const AuthDialogContext = createContext<AuthDialogState | null>(null);

export function AuthDialogProvider({ children }: { children: ReactNode }) {
  // Back from a Google redirect: reopen the window so it can finish the sign-in.
  const [isOpen, setIsOpen] = useState(() => typeof window !== "undefined" && googleRedirectPending());
  const [initialTab, setInitialTab] = useState<AuthDialogTab>("signin");
  const [redirectPath, setRedirectPath] = useState<string>("/dashboard");

  const openDialog = useCallback((tab: AuthDialogTab = "signin", redirect?: string) => {
    setInitialTab(tab);
    setRedirectPath(redirect || "/dashboard");
    setIsOpen(true);
  }, []);

  const closeDialog = useCallback(() => setIsOpen(false), []);

  return (
    <AuthDialogContext.Provider
      value={{ isOpen, initialTab, redirectPath, openDialog, closeDialog }}
    >
      {children}
    </AuthDialogContext.Provider>
  );
}

export function useAuthDialog() {
  const context = useContext(AuthDialogContext);
  if (!context) {
    throw new Error("useAuthDialog must be used within AuthDialogProvider");
  }
  return context;
}
