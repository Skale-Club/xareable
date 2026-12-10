import { AsyncLocalStorage } from "node:async_hooks";
import type {
    GenerationProviderSettings,
    UpdateGenerationProviderSettings,
} from "../../shared/schema.js";
import { config } from "../config/index.js";
import { decryptSecret, encryptSecret } from "../lib/secret-crypto.js";
import { createAdminSupabase } from "../supabase.js";
import { getCallRouting } from "./ai-gateway-settings.service.js";

const TABLE = "user_generation_settings";
const openAIConnection = new AsyncLocalStorage<{ userId: string; key: string } | undefined>();
const platformUsers = config.GENERATION_PLATFORM_USER_IDS?.split(",").map(id => id.trim().toLowerCase());
const openAIUsers = new Set(config.GENERATION_OPENAI_BYOK_USER_IDS?.split(",").map(id => id.trim().toLowerCase()));

export class GenerationSettingsError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

function getProviders(userId: string, openAIReady: boolean): GenerationProviderSettings["providers"] {
    const id = userId.toLowerCase();
    const providers: GenerationProviderSettings["providers"] = [];
    if (!platformUsers || platformUsers.includes(id)) providers.push("default");
    if (openAIReady && openAIUsers.has(id)) providers.push("openai");
    return providers;
}

function requireProvider(userId: string, provider: GenerationProviderSettings["provider"], openAIReady: boolean) {
    if (provider === "openai" && openAIUsers.has(userId.toLowerCase()) && !openAIReady) {
        throw new GenerationSettingsError(503, "OpenAI API connection is unavailable.");
    }
    if (!getProviders(userId, openAIReady).includes(provider)) {
        throw new GenerationSettingsError(403, "This generation provider is disabled for your account. Choose an available provider in Settings.");
    }
}

async function readRow(userId: string) {
    const { data, error } = await createAdminSupabase()
        .from(TABLE)
        .select("provider, openai_key_ciphertext")
        .eq("user_id", userId)
        .maybeSingle();
    if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") {
            return { row: null, available: false };
        }
        throw new GenerationSettingsError(503, "AI generation settings are temporarily unavailable.");
    }
    return { row: data, available: Boolean(config.CREDENTIALS_ENCRYPTION_KEY) };
}

export async function readGenerationSettings(userId: string): Promise<GenerationProviderSettings> {
    const { row, available } = await readRow(userId);
    return {
        provider: row?.provider === "openai" ? "openai" : "default",
        has_openai_key: Boolean(row?.openai_key_ciphertext),
        providers: getProviders(userId, available),
    };
}

export async function updateGenerationSettings(
    userId: string, input: UpdateGenerationProviderSettings,
): Promise<GenerationProviderSettings> {
    const { row, available } = await readRow(userId);
    requireProvider(userId, input.provider, available);
    if (input.provider === "openai" && !input.openai_api_key && !row?.openai_key_ciphertext) {
        throw new GenerationSettingsError(400, "Enter an OpenAI API key first.");
    }

    const admin = createAdminSupabase();
    if (input.openai_api_key) {
        const { error } = await admin.from(TABLE).upsert({
            user_id: userId,
            provider: input.provider,
            openai_key_ciphertext: encryptSecret(input.openai_api_key),
        }, { onConflict: "user_id" });
        if (error) throw new GenerationSettingsError(503, "Could not save the OpenAI API connection.");
    } else if (row) {
        const { data, error } = await admin.from(TABLE).update({ provider: input.provider })
            .eq("user_id", userId).select("provider").maybeSingle();
        if (error) throw new GenerationSettingsError(503, "Could not update the generation provider.");
        if (!data && input.provider === "openai") {
            throw new GenerationSettingsError(409, "The OpenAI API connection was removed. Enter a key to reconnect.");
        }
    }
    return readGenerationSettings(userId);
}

export async function deleteGenerationSettings(userId: string): Promise<GenerationProviderSettings> {
    const { row, available } = await readRow(userId);
    if (row) {
        const { error } = await createAdminSupabase().from(TABLE).delete().eq("user_id", userId);
        if (error) throw new GenerationSettingsError(503, "Could not remove the OpenAI API connection.");
    }
    return { provider: "default", has_openai_key: false, providers: getProviders(userId, available) };
}

export function getSelectedOpenAIKey(): string | undefined {
    return openAIConnection.getStore()?.key;
}

export function isOpenAIGenerationFor(userId: string): boolean {
    return openAIConnection.getStore()?.userId === userId;
}

// The direct OpenAI path uses the canonical chat request shape in the
// shared gateway. Its credential is read there, never passed to OpenRouter.
export async function getCreativeChatRoute(): Promise<boolean> {
    return Boolean(getSelectedOpenAIKey()) || await getCallRouting("planning") === "openrouter";
}

export async function withGenerationProvider<T>(
    userId: string, run: () => Promise<T>, useSelectedProvider = true,
): Promise<T> {
    if (!useSelectedProvider) return openAIConnection.run(undefined, run);
    const { row, available } = await readRow(userId);
    requireProvider(userId, row?.provider === "openai" ? "openai" : "default", available);
    if (row?.provider !== "openai") return openAIConnection.run(undefined, run);
    let key: string | null;
    try {
        key = decryptSecret(row.openai_key_ciphertext);
    } catch {
        throw new GenerationSettingsError(503, "OpenAI API connection could not be read. Reconnect it in Settings.");
    }
    if (!key) throw new GenerationSettingsError(409, "Reconnect the OpenAI API in Settings.");
    return openAIConnection.run({ userId, key }, run);
}
