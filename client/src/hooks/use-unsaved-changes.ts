import { useCallback, useEffect } from "react";
import { useBrowserLocation } from "wouter/use-browser-location";
import { useTranslation } from "@/hooks/useTranslation";

const prompts = new Set<() => boolean>();
export function confirmNavigation() {
  return prompts.values().next().value?.() ?? true;
}

export function useUnsavedChanges(dirty: boolean) {
  const { t } = useTranslation();
  const confirmDiscard = useCallback(() => !dirty || window.confirm(t("Discard unsaved changes?")), [dirty, t]);
  useEffect(() => {
    if (!dirty) return;
    prompts.add(confirmDiscard);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      prompts.delete(confirmDiscard);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty, confirmDiscard]);
  return confirmDiscard;
}

export const useGuardedLocation: typeof useBrowserLocation = options => {
  const [path, navigate] = useBrowserLocation(options);
  return [path, (to, opts) => {
    const switching = (opts?.state as { workspaceSwitch?: boolean } | undefined)?.workspaceSwitch;
    if (switching || new URL(to, location.href).pathname === location.pathname || confirmNavigation()) navigate(to, opts);
  }];
};

/** Wouter has already observed a history traversal by the time a page effect runs. */
export function useBackGuard() {
  useEffect(() => {
    let previous = location.href;
    const remember = () => { previous = location.href; };
    const check = (event: PopStateEvent) => {
      if (new URL(previous).pathname !== location.pathname && !confirmNavigation()) {
        event.stopImmediatePropagation();
        history.pushState(null, "", previous);
      } else remember();
    };
    window.addEventListener("popstate", check, true);
    window.addEventListener("pushState", remember);
    window.addEventListener("replaceState", remember);
    return () => {
      window.removeEventListener("popstate", check, true);
      window.removeEventListener("pushState", remember);
      window.removeEventListener("replaceState", remember);
    };
  }, []);
}
