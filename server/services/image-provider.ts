/**
 * Image Provider Abstraction (Phase 12 — PROV-01)
 * Pluggable image-generation backend. Default: Gemini.
 */

import { generateImage, editImage } from "./image-generation.service.js";

// ── Canonical types (provider-agnostic) ───────────────────────────────────

export interface ReferenceImage {
  mimeType: string;  // e.g. "image/png", "image/webp", "image/jpeg"
  data: string;      // base64-encoded (no data: prefix)
}

export interface ImageGenerationInput {
  prompt: string;
  aspectRatio: string;      // "1:1" | "4:5" | "9:16" | "16:9"
  apiKey: string;
  resolution?: string;
  model?: string;
  referenceImages?: ReferenceImage[];
  logoImageData?: ReferenceImage | null;
  /** Phase 24 (CRIT-04): real cancellation. Honored by OpenRouter and OpenAI. */
  signal?: AbortSignal;
}

export interface ImageEditInput {
  prompt: string;
  currentImage: ReferenceImage;          // base image being edited
  apiKey: string;
  model?: string;
  logoImageData?: ReferenceImage | null;
  additionalRefs?: ReferenceImage[];     // extra refs (carousel style consistency)
  aspectRatio?: string;                  // pin output ratio (carousel slides 2..N)
  signal?: AbortSignal;
}

export interface ImageProviderResult {
  buffer: Buffer;
  mimeType: string;
  model?: string;
  usage?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
  costUsdMicros?: number; // Phase 21 GATE-05: OpenRouter usage.cost in micros; undefined on direct-Gemini/OpenAI paths
}

export interface ImageProvider {
  readonly name: "gemini" | "openai" | "openrouter";
  generate(input: ImageGenerationInput): Promise<ImageProviderResult>;
  edit(input: ImageEditInput): Promise<ImageProviderResult>;
}

// ── GeminiImageProvider (default, thin wrapper) ───────────────────────────
// Phase 24 (CRIT-04) SCOPE FENCE: this phase threads a real AbortSignal only
// through the OpenRouter path (OpenRouterImageProvider below). When
// ai_gateway_routing.image is flipped to "direct" (GATE-07 emergency
// rollback), this provider runs image-generation.service.ts's raw fetch()
// calls, which receive NO signal — a fired safety timer will notify the
// user and stop the pipeline cooperatively but will NOT cancel the in-flight
// Gemini request. This is a deliberate, 24-CONTEXT.md-scoped omission (the
// critic call class is OpenRouter-only and has no direct rollback path), not
// an oversight. image-generation.service.ts is NOT touched in this phase.

export class GeminiImageProvider implements ImageProvider {
  readonly name = "gemini" as const;

  async generate(input: ImageGenerationInput): Promise<ImageProviderResult> {
    const result = await generateImage({
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      model: input.model,
      apiKey: input.apiKey,
      referenceImages: input.referenceImages,
      logoImageData: input.logoImageData ?? null,
    });
    return {
      buffer: result.buffer,
      mimeType: result.mimeType,
      model: result.model,
      usage: result.usage,
    };
  }

  async edit(input: ImageEditInput): Promise<ImageProviderResult> {
    const result = await editImage({
      prompt: input.prompt,
      currentImageBase64: input.currentImage.data,
      currentImageMimeType: input.currentImage.mimeType,
      apiKey: input.apiKey,
      logoImageData: input.logoImageData ?? null,
      model: input.model,
      aspectRatio: input.aspectRatio,
    });
    return {
      buffer: result.buffer,
      mimeType: result.mimeType,
      model: result.model,
      usage: result.usage,
    };
  }
}

// ── OpenAI provider (Responses API + image_generation tool) ───────────────
// NOTE: We use Responses API, NOT images.edit — confirmed SDK bug #1844 rejects
// gpt-image-2 from images.edit. See 12-RESEARCH.md Pitfall 1.

import type OpenAI from "openai";
import { createDirectOpenAIClient, directOpenAIError } from "./openai-generation.service.js";
import { getSelectedOpenAIKey } from "./generation-settings.service.js";
// @ts-ignore - sharp ESM import (mirror pattern from image-generation.service.ts)
import sharp from "sharp";

/**
 * Mainline OpenAI Responses model that supports the image_generation tool.
 * gpt-image-2 is the UNDERLYING image engine — it is NOT set in the top-level
 * `model` field. See 12-RESEARCH.md Open Question 1.
 * `gpt-5.5` per CONTEXT.md D-03 (locked decision) and OpenAI documentation examples.
 */
export const OPENAI_RESPONSES_MODEL = "gpt-5.5";
const OPENAI_IMAGE_MODEL = "gpt-image-2";
const OPENAI_IMAGE_TIMEOUT_MS = 180_000;
const OPENAI_IMAGE_SIZES: Record<string, string> = {
  "1:1": "1024x1024",
  "1:4": "512x1536",
  "1:8": "512x1536",
  "2:3": "1024x1536",
  "3:2": "1536x1024",
  "3:4": "1152x1536",
  "4:1": "1536x512",
  "4:3": "1536x1152",
  "4:5": "1024x1280",
  "5:4": "1280x1024",
  "8:1": "1536x512",
  "9:16": "864x1536",
  "16:9": "1536x864",
  "21:9": "1792x768",
  "1200:628": "1536x800",
};

/**
 * Convert a canonical ReferenceImage to an OpenAI Responses-API
 * `input_image` content block (PROV-03).
 */
export function toOpenAIInputImage(ref: ReferenceImage) {
  return {
    type: "input_image" as const,
    image_url: `data:${ref.mimeType};base64,${ref.data}`,
  };
}

/**
 * Include the intended composition in the prompt alongside the tool size.
 */
export function aspectRatioToOpenAISizeHint(ratio: string): string {
  const map: Record<string, string> = {
    "1:1": "square (1:1)",
    "4:5": "portrait (4:5, slightly taller than wide)",
    "9:16": "portrait (9:16, tall mobile format)",
    "16:9": "landscape (16:9, wide format)",
  };
  return map[ratio] ?? ratio;
}

/**
 * Minimal shape of the OpenAI Responses API response we depend on.
 * The SDK's actual return type is a discriminated union across many output
 * item kinds; we narrow to just the fields extractResponseImage needs.
 */
interface OpenAIResponseLike {
  output?: ReadonlyArray<{ type?: string; result?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Extract the first image_generation_call result from a Responses API
 * response (PROV-02; see Pitfall 2 — never blindly index output[0]).
 *
 * Accepts the wide SDK return type via unknown + internal narrowing so
 * call sites don't need to cast.
 */
export function extractResponseImage(response: unknown): ImageProviderResult {
  const r = response as OpenAIResponseLike;
  const output = r?.output ?? [];
  const imageCalls = output.filter((item) => item?.type === "image_generation_call");
  if (imageCalls.length === 0) {
    throw new Error(
      "OpenAI Responses API returned no image_generation_call in output"
    );
  }
  const base64 = imageCalls[0]?.result;
  if (!base64) {
    throw new Error("OpenAI image_generation_call result is empty");
  }
  return {
    buffer: Buffer.from(base64, "base64"),
    mimeType: "image/png",
    model: OPENAI_IMAGE_MODEL,
    usage: {
      promptTokenCount: r?.usage?.input_tokens,
      candidatesTokenCount: r?.usage?.output_tokens,
    },
  };
}

/**
 * Normalize a reference image to PNG base64 (OpenAI prefers PNG; see Pitfall 6).
 * Re-encodes only when MIME is not already PNG/JPEG/WEBP.
 */
async function normalizeForOpenAI(ref: ReferenceImage): Promise<ReferenceImage> {
  const mt = ref.mimeType.split(";")[0].trim().toLowerCase();
  if (mt === "image/png" || mt === "image/jpeg" || mt === "image/webp") {
    return { mimeType: mt, data: ref.data };
  }
  const png = await sharp(Buffer.from(ref.data, "base64")).png().toBuffer();
  return { mimeType: "image/png", data: png.toString("base64") };
}

export class OpenAIImageProvider implements ImageProvider {
  readonly name = "openai" as const;

  async generate(input: ImageGenerationInput): Promise<ImageProviderResult> {
    return this.run({
      apiKey: input.apiKey,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      action: "generate",
      references: [
        ...(input.logoImageData ? [input.logoImageData] : []),
        ...(input.referenceImages ?? []),
      ],
      signal: input.signal,
    });
  }

  async edit(input: ImageEditInput): Promise<ImageProviderResult> {
    return this.run({
      apiKey: input.apiKey,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      action: "edit",
      references: [
        input.currentImage,
        ...(input.logoImageData ? [input.logoImageData] : []),
        ...(input.additionalRefs ?? []),
      ],
      signal: input.signal,
    });
  }

  private async run(input: {
    apiKey: string;
    prompt: string;
    aspectRatio?: string;
    action: "generate" | "edit";
    references: ReferenceImage[];
    signal?: AbortSignal;
  }): Promise<ImageProviderResult> {
    const client = createDirectOpenAIClient(input.apiKey, OPENAI_IMAGE_TIMEOUT_MS);
    const text = input.aspectRatio
      ? `${input.prompt}\n\nImage format: ${aspectRatioToOpenAISizeHint(input.aspectRatio)}.`
      : input.prompt;

    try {
      const content: OpenAI.Responses.ResponseInputContent[] = [{ type: "input_text", text }];
      for (const ref of input.references) {
        input.signal?.throwIfAborted();
        content.push({
          ...toOpenAIInputImage(await normalizeForOpenAI(ref)),
          detail: "auto",
        });
      }
      // Keep the current image first for edits, followed by logo and style references.
      const size = OPENAI_IMAGE_SIZES[input.aspectRatio ?? ""] ?? "auto";
      const imageTool: OpenAI.Responses.Tool.ImageGeneration = {
        type: "image_generation",
        model: OPENAI_IMAGE_MODEL,
        action: input.action,
        size,
        quality: "medium",
        output_format: "png",
      };
      const response = await client.responses.create({
        model: OPENAI_RESPONSES_MODEL,
        input: [{ role: "user", content }],
        tools: [imageTool],
        tool_choice: { type: "image_generation" },
        store: false,
      }, { signal: input.signal });
      return extractResponseImage(response);
    } catch (error) {
      const operation = input.action === "edit" ? "image edit" : "image generation";
      throw directOpenAIError(error, operation, input.signal);
    }
  }
}

// ── OpenRouterImageProvider (Phase 21 — GATE-02) ──────────────────────────
// Thin wrapper over ai-gateway.service.ts's Image API functions, same
// pattern as GeminiImageProvider wrapping image-generation.service.ts.
// Phase 21.1 (GATE-06): prefers the CALLER-supplied input.apiKey — routes
// resolve it via selectImageApiKey({ providerName: "openrouter", ... }) so an
// affiliate's own OpenRouter key (and therefore their own OpenRouter account
// balance) is used. Falls back to requireOpenRouterKey() — the platform env
// key — for admin/regular/business traffic, which has no per-user key.

import { generateImage as gatewayGenerateImage, editImage as gatewayEditImage } from "./ai-gateway.service.js";
import { config } from "../config/index.js";

const DEFAULT_OPENROUTER_IMAGE_MODEL = "google/gemini-3.1-flash-image";

function requireOpenRouterKey(): string {
  const key = config.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured. Set it in the environment, or flip ai_gateway_routing.image to \"direct\" to use the legacy Gemini path.",
    );
  }
  return key;
}

export class OpenRouterImageProvider implements ImageProvider {
  readonly name = "openrouter" as const;

  async generate(input: ImageGenerationInput): Promise<ImageProviderResult> {
    const refs: ReferenceImage[] = [
      ...(input.logoImageData ? [input.logoImageData] : []),
      ...(input.referenceImages ?? []),
    ];
    const result = await gatewayGenerateImage({
      apiKey: input.apiKey || requireOpenRouterKey(), // Phase 21.1 (GATE-06): affiliate key wins
      model: input.model || DEFAULT_OPENROUTER_IMAGE_MODEL,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      referenceImages: refs,
      signal: input.signal,
    });
    return {
      buffer: result.buffer,
      mimeType: result.mimeType,
      model: result.modelUsed,
      usage: result.usage,
      costUsdMicros: result.costUsdMicros,
    };
  }

  async edit(input: ImageEditInput): Promise<ImageProviderResult> {
    const extraRefs: ReferenceImage[] = [
      ...(input.logoImageData ? [input.logoImageData] : []),
      ...(input.additionalRefs ?? []),
    ];
    const result = await gatewayEditImage({
      apiKey: input.apiKey || requireOpenRouterKey(), // Phase 21.1 (GATE-06): affiliate key wins
      model: input.model || DEFAULT_OPENROUTER_IMAGE_MODEL,
      prompt: input.prompt,
      currentImage: input.currentImage,
      referenceImages: extraRefs,
    });
    return {
      buffer: result.buffer,
      mimeType: result.mimeType,
      model: result.modelUsed,
      usage: result.usage,
      costUsdMicros: result.costUsdMicros,
    };
  }
}

// ── Factory ───────────────────────────────────────────────────────────────
import { getCallRouting } from "./ai-gateway-settings.service.js";

export type ImageProviderName = "gemini" | "openai" | "openrouter";

/**
 * Profile fields needed for per-user provider preference resolution (Phase 12.1).
 * Admin/affiliate users may override the global default via profiles.image_provider.
 */
type ProfileForProvider = {
  is_admin?: boolean | null;
  is_affiliate?: boolean | null;
  image_provider?: "gemini" | "openai" | null;
} | null | undefined;

/**
 * A connected account's explicit selection takes precedence over the
 * platform image routing. The retired profile setting is ignored.
 */
export async function resolveImageProviderName(_profile?: ProfileForProvider): Promise<ImageProviderName> {
  if (getSelectedOpenAIKey()) return "openai";
  const routing = await getCallRouting("image");
  return routing === "direct" ? "gemini" : "openrouter";
}

export async function getActiveImageProvider(profile?: ProfileForProvider): Promise<ImageProvider> {
  const name = await resolveImageProviderName(profile);
  if (name === "openai") return new OpenAIImageProvider();
  return name === "gemini" ? new GeminiImageProvider() : new OpenRouterImageProvider();
}

/** Returns the current account's provider, or the platform default outside its context. */
export async function getActiveImageProviderName(profile?: ProfileForProvider): Promise<ImageProviderName> {
  return resolveImageProviderName(profile);
}
