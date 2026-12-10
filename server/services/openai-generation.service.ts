import OpenAI from "openai";
import type { ChatCompletionParams, ChatCompletionResult } from "./ai-gateway.service.js";

const OPENAI_API_BASE_URL = "https://api.openai.com/v1";
const OPENAI_TEXT_MODEL = "gpt-5.4-mini";
const OPENAI_TEXT_TIMEOUT_MS = 45_000;

export type OpenAIChatCompletionParams = Pick<
  ChatCompletionParams,
  "apiKey" | "messages" | "maxTokens" | "responseFormat" | "signal"
> & Partial<Pick<ChatCompletionParams, "model" | "temperature" | "callClass" | "fallbackModels">>;

export function createDirectOpenAIClient(apiKey: string, timeout: number): OpenAI {
  if (!apiKey.trim()) throw new Error("OpenAI API key is required.");
  return new OpenAI({
    apiKey,
    baseURL: OPENAI_API_BASE_URL,
    maxRetries: 0,
    timeout,
  });
}

export function directOpenAIError(error: unknown, operation: string, signal?: AbortSignal): Error {
  if (signal?.aborted) return new DOMException("OpenAI request canceled.", "AbortError");
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new Error(`OpenAI ${operation} timed out. Try again.`);
  }

  const status = error instanceof OpenAI.APIError ? error.status : undefined;
  switch (status) {
    case 401:
    case 403:
      return new Error("OpenAI rejected this API key or its permissions. Check your OpenAI API settings.");
    case 402:
      return new Error("OpenAI requires billing to be active on your API account.");
    case 429:
      return new Error("OpenAI API quota or rate limit reached. Check your account limits or try again.");
    default:
      return new Error(`OpenAI ${operation} failed. Check model access or try again.`);
  }
}

export async function openAIChatCompletion(params: OpenAIChatCompletionParams): Promise<ChatCompletionResult> {
  const client = createDirectOpenAIClient(params.apiKey, OPENAI_TEXT_TIMEOUT_MS);
  let completion: OpenAI.Chat.ChatCompletion;
  try {
    // The direct provider uses its own model and reasoning settings. Existing
    // OpenRouter schema envelopes and image_url blocks match this API.
    completion = await client.chat.completions.create({
      model: OPENAI_TEXT_MODEL,
      messages: params.messages as OpenAI.Chat.ChatCompletionMessageParam[],
      max_completion_tokens: params.maxTokens,
      reasoning_effort: "none",
      response_format: params.responseFormat as OpenAI.Chat.ChatCompletionCreateParams["response_format"],
      store: false,
    }, { signal: params.signal });
  } catch (error) {
    throw directOpenAIError(error, "text generation", params.signal);
  }

  const choice = completion.choices[0];
  const text = choice?.message.content;
  if (!choice || !text?.trim() || choice.finish_reason === "length" || choice.finish_reason === "content_filter") {
    throw new Error("OpenAI returned no complete text.");
  }
  return {
    text,
    usage: {
      promptTokenCount: completion.usage?.prompt_tokens,
      candidatesTokenCount: completion.usage?.completion_tokens,
    },
    modelUsed: completion.model || OPENAI_TEXT_MODEL,
  };
}
