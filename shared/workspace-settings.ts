import { z } from "zod";

export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  website_url: z.string().trim().max(500).refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Enter an HTTP or HTTPS website URL."),
  company_type: z.string().trim().max(120),
  language: z.enum(["en", "pt", "es"]),
  timezone: z.string().trim().min(1).max(100).refine(value => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return !/^[+-]/.test(value);
    } catch {
      return false;
    }
  }, "Enter a valid time zone."),
  brand_colors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(4),
  style_description: z.string().trim().max(1400),
}).strict();

export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>;

export const workspaceLogoSchema = z.object({
  logo_url: z.string().max(2048).url().startsWith("https://").refine(value => {
    try {
      const url = new URL(value);
      return !url.username && !url.password;
    } catch {
      return false;
    }
  }).nullable(),
}).strict();
