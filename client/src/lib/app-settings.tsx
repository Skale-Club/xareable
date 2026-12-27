import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react";
import type { AppSettings } from "@shared/schema";

const GTM_CONTAINER_ID_REGEX = /^GTM-[A-Z0-9]+$/i;
const GTM_SCRIPT_ID = "gtm-script";
const GTM_NOSCRIPT_ID = "gtm-noscript";
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_PRIMARY_COLOR = "#8b5cf6";

function normalizeGtmContainerId(value: string | null | undefined): string | null {
    const trimmed = value?.trim() || "";
    if (!trimmed) {
        return null;
    }
    return trimmed.toUpperCase();
}

function removeGtmElements() {
    document.getElementById(GTM_SCRIPT_ID)?.remove();
    document.getElementById(GTM_NOSCRIPT_ID)?.remove();
}

function normalizeHexColor(value: string | null | undefined, fallback: string): string {
    if (!value) {
        return fallback;
    }
    return HEX_COLOR_REGEX.test(value.trim()) ? value.trim() : fallback;
}

interface AppSettingsContextType {
    settings: AppSettings | null;
    loading: boolean;
    refresh: () => Promise<void>;
    applySettings: (nextSettings: AppSettings) => void;
}

const AppSettingsContext = createContext<AppSettingsContextType>({
    settings: null,
    loading: true,
    refresh: async () => { },
    applySettings: () => { },
});

export function AppSettingsProvider({ children }: { children: ReactNode }) {
    const [settings, setSettings] = useState<AppSettings | null>(null);
    const [loading, setLoading] = useState(true);

    const applySettings = useCallback((nextSettings: AppSettings) => {
        setSettings({ ...nextSettings, primary_color: normalizeHexColor(nextSettings.primary_color, DEFAULT_PRIMARY_COLOR) });
    }, []);

    const fetchSettings = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/settings?t=${Date.now()}`, {
                cache: "no-store",
                headers: {
                    "Cache-Control": "no-cache, no-store, max-age=0",
                    Pragma: "no-cache",
                },
            });
            if (res.status === 304) {
                return;
            }

            if (res.ok) {
                const data = await res.json() as AppSettings;
                applySettings(data);
            }
        } catch (err) {
            console.error("Failed to fetch app settings:", err);
        } finally {
            setLoading(false);
        }
    }, [applySettings]);

    useEffect(() => {
        fetchSettings();
    }, [fetchSettings]);

    useEffect(() => {
        if (!settings?.favicon_url) {
            return;
        }

        const favicon = document.querySelector('link[rel="icon"]');
        if (favicon) {
            favicon.setAttribute("href", settings.favicon_url);
        }
    }, [settings?.favicon_url]);

    useEffect(() => {
        const containerId = normalizeGtmContainerId(settings?.gtm_container_id);
        const shouldEnable = Boolean(settings?.gtm_enabled && containerId && GTM_CONTAINER_ID_REGEX.test(containerId));

        if (!shouldEnable || !containerId) {
            removeGtmElements();
            return;
        }

        const existingScript = document.getElementById(GTM_SCRIPT_ID) as HTMLScriptElement | null;
        if (existingScript?.dataset.gtmId === containerId) {
            return;
        }

        removeGtmElements();

        const windowWithDataLayer = window as typeof window & {
            dataLayer?: Array<Record<string, unknown>>;
        };
        windowWithDataLayer.dataLayer = windowWithDataLayer.dataLayer || [];
        windowWithDataLayer.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });

        const script = document.createElement("script");
        script.id = GTM_SCRIPT_ID;
        script.async = true;
        script.dataset.gtmId = containerId;
        script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`;
        document.head.appendChild(script);

        const noscript = document.createElement("noscript");
        noscript.id = GTM_NOSCRIPT_ID;
        noscript.dataset.gtmId = containerId;

        const iframe = document.createElement("iframe");
        iframe.src = `https://www.googletagmanager.com/ns.html?id=${encodeURIComponent(containerId)}`;
        iframe.height = "0";
        iframe.width = "0";
        iframe.style.display = "none";
        iframe.style.visibility = "hidden";

        noscript.appendChild(iframe);
        document.body.prepend(noscript);
    }, [settings?.gtm_enabled, settings?.gtm_container_id]);

    return (
        <AppSettingsContext.Provider value={{
            settings,
            loading,
            refresh: fetchSettings,
            applySettings,
        }}>
            {children}
        </AppSettingsContext.Provider>
    );
}

export const useAppSettings = () => useContext(AppSettingsContext);

// Convenience hook for just the app name
export const useAppName = () => {
    const { settings } = useAppSettings();
    return settings?.app_name || "";
};

// Convenience hook for just the logo URL
export const useAppLogo = () => {
    const { settings } = useAppSettings();
    return settings?.logo_url;
};
