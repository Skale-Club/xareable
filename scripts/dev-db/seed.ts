/** Fictional sample data: every content type, role and status the screens know. */
import type pg from "pg";
import sharp from "sharp";

export const SAMPLE_USERS = {
  admin: { email: "admin@xareable.test", name: "Alex Admin" },
  creator: { email: "creator@xareable.test", name: "Casey Creator" },
  affiliate: { email: "affiliate@xareable.test", name: "Avery Affiliate" },
  referred: { email: "referred@xareable.test", name: "Riley Referred" },
  viewer: { email: "viewer@xareable.test", name: "Vic Viewer" },
  // No brand, so signing in shows the first-run setup.
  newcomer: { email: "newcomer@xareable.test", name: "Noa Newcomer" },
} as const;

interface SeedContext {
  db: pg.Client;
  users: Record<string, string>;
  id: (key: string) => string;
  upload: (key: string, body: Buffer, contentType?: string) => Promise<string>;
}

type Row = Record<string, unknown>;

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

function picture(label: string, from: string, to: string, width = 1080, height = 1080): Promise<Buffer> {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width * 0.78}" cy="${height * 0.24}" r="${width * 0.16}" fill="#fff" opacity=".18"/>
    <text x="50%" y="52%" text-anchor="middle" font-family="sans-serif" font-size="${width / 13}" font-weight="700" fill="#fff">${label}</text>
    <text x="50%" y="60%" text-anchor="middle" font-family="sans-serif" font-size="${width / 30}" fill="#fff" opacity=".85">sample image</text></svg>`)).png().toBuffer();
}

export async function seedSampleData({ db, users, id, upload }: SeedContext) {
  const insert = async (table: string, row: Row) => {
    const keys = Object.keys(row);
    const values = keys.map((key) => {
      const value = row[key];
      return value !== null && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(value) : value;
    });
    await db.query(
      `INSERT INTO public.${table} (${keys.map((key) => `"${key}"`).join(", ")})
       VALUES (${keys.map((_, index) => `$${index + 1}`).join(", ")}) ON CONFLICT DO NOTHING`,
      values,
    );
  };

  await settings(insert, db, id);
  await roles(insert, db, users);
  await brands(insert, users, id, upload);
  await personalPosts(insert, users, id, upload);
  await publishing(insert, users, id);
  await companies(insert, users, id, upload);
  await studio(insert, users, id);
  await billing(insert, db, users, id);
  await operations(insert, users, id);
}

type Insert = (table: string, row: Row) => Promise<void>;
type Id = SeedContext["id"];
type Users = SeedContext["users"];
type Upload = SeedContext["upload"];

/** What the original migrations insert. No provider keys: nothing can reach an outside service. */
async function settings(insert: Insert, db: pg.Client, id: Id) {
  if (!(await db.query("SELECT 1 FROM app_settings LIMIT 1")).rowCount) {
    await insert("app_settings", {
      app_name: "Xareable", app_tagline: "AI-Powered Social Media Content Creation",
      meta_title: "Xareable (development)", meta_description: "Local development copy with fictional data.",
    });
  }
  const platform: Row = {
    markup_regular: { multiplier: 3 }, markup_affiliate: { multiplier: 4 },
    min_recharge_micros: { amount: 10_000_000 }, default_auto_recharge_threshold: { amount: 5_000_000 },
    default_auto_recharge_amount: { amount: 10_000_000 }, default_affiliate_commission_percent: { amount: 50 },
    token_pricing_text_input: { cost_per_million: 0.075, sell_per_million: 0.225 },
    token_pricing_text_output: { cost_per_million: 0.3, sell_per_million: 0.9 },
    token_pricing_image_input: { cost_per_million: 0.075, sell_per_million: 0.225 },
    token_pricing_image_output: { cost_per_million: 0.3, sell_per_million: 0.9 },
    image_fallback_pricing: { cost_micros: 39_000, sell_micros: 117_000 },
    video_fallback_pricing: { cost_micros: 1_200_000, sell_micros: 3_600_000 },
    transcribe_fallback_pricing: { cost_micros: 1_500, sell_micros: 4_500 },
  };
  for (const [setting_key, setting_value] of Object.entries(platform)) await insert("platform_settings", { setting_key, setting_value });
  const billingSettings: Row = {
    default_plan_key: { value: "free" }, overage_billing_cadence_days: { value: 7 },
    overage_min_invoice_micros: { value: 1_000_000 }, billing_model: { value: "subscription_overage" },
  };
  for (const [setting_key, setting_value] of Object.entries(billingSettings)) await insert("billing_settings", { setting_key, setting_value });
  await insert("billing_plans", { id: id("plan:free"), plan_key: "free", display_name: "Free", billing_interval: "month", overage_enabled: false });
  await insert("billing_plans", {
    id: id("plan:core"), plan_key: "core", display_name: "Core", billing_interval: "month",
    included_credits_micros: 10_000_000, base_price_micros: 9_900_000,
  });
}

async function roles(insert: Insert, db: pg.Client, users: Users) {
  // The profile trigger lets only the service role change these columns.
  await db.query("BEGIN");
  await db.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
  await db.query("UPDATE profiles SET is_admin = true WHERE id = $1", [users.admin]);
  await db.query("UPDATE profiles SET is_affiliate = true WHERE id = $1", [users.affiliate]);
  await db.query("UPDATE profiles SET referred_by_affiliate_id = $2 WHERE id = $1", [users.referred, users.affiliate]);
  await db.query("COMMIT");
  await insert("platform_admins", { user_id: users.admin, role: "platform_admin" });
  await insert("affiliate_settings", {
    user_id: users.affiliate, total_commission_earned_micros: 42_500_000,
    total_commission_paid_micros: 30_000_000, pending_commission_micros: 12_500_000,
  });
  await insert("affiliate_links", { affiliate_user_id: users.affiliate, code: "avery" });
}

async function brands(insert: Insert, users: Users, id: Id, upload: Upload) {
  const list: Array<[string, string, string, string[], string]> = [
    ["admin", "Northwind Studio", "Marketing agency", ["#4F46E5", "#0EA5E9", "#F8FAFC", "#111827"], "professional"],
    ["creator", "Bloom & Bean Café", "Coffee shop", ["#7C3F1D", "#E8B86D", "#FFF7EC", "#2F1B10"], "warm"],
    ["affiliate", "Avery Media", "Content creator", ["#DB2777", "#F59E0B", "#FFFFFF", "#1F2937"], "playful"],
    ["referred", "Clínica Boa Visão", "Oftalmologia", ["#0F766E", "#99F6E4", "#FFFFFF", "#134E4A"], "clean"],
  ];
  for (const [key, company_name, company_type, colors, mood] of list) {
    // One brand without a logo.
    const logo_url = key === "referred" ? null : await upload(`${users[key]}/logo.png`, await picture(company_name[0], colors[0], colors[1], 512, 512));
    await insert("brands", {
      id: id(`brand:${key}`), user_id: users[key], company_name, company_type, mood, logo_url,
      color_1: colors[0], color_2: colors[1], color_3: colors[2], color_4: colors[3],
      style_description: `Sample style of ${company_name}.`,
    });
  }
}

async function personalPosts(insert: Insert, users: Users, id: Id, upload: Upload) {
  const caption = (text: string) => `${text}\n\n#sample #xareable`;
  const posts: Array<{ key: string; label: string; size?: [number, number]; row: Row }> = [
    { key: "latte", label: "Latte Art", row: { content_type: "image", caption: caption("Fresh roast, slow mornings."), feedback: "up", created_at: at(-1), expires_at: at(29) } },
    { key: "portrait", label: "New Menu", size: [1080, 1350], row: { content_type: "image", caption: caption("Our autumn menu is here."), created_at: at(-2), expires_at: at(28) } },
    { key: "long", label: "Long Caption", row: { content_type: "image", caption: caption("A very long caption to test wrapping. ".repeat(40)), feedback: "down", created_at: at(-3), expires_at: at(27) } },
    { key: "nocaption", label: "No Caption", row: { content_type: "image", caption: null, created_at: at(-4), expires_at: at(26) } },
    { key: "carousel", label: "3 Tips", row: { content_type: "carousel", slide_count: 3, caption: caption("Three tips for better coffee at home."), created_at: at(-5), expires_at: at(25) } },
    { key: "enhanced", label: "Enhanced", row: { content_type: "enhancement", caption: caption("Same photo, better light."), created_at: at(-6), expires_at: at(24) } },
    { key: "expiring", label: "Expires Soon", row: { content_type: "image", caption: caption("This one is close to its limit."), created_at: at(-29), expires_at: at(1) } },
    { key: "trashed", label: "In Trash", row: { content_type: "image", caption: caption("Deleted by the user."), created_at: at(-20), expires_at: at(10), trashed_at: at(-3) } },
  ];
  for (const { key, label, size = [1080, 1080], row } of posts) {
    const image = await picture(label, "#7C3F1D", "#E8B86D", ...size);
    const image_url = await upload(`${users.creator}/generated/${key}.png`, image);
    const thumbnail_url = await upload(`${users.creator}/thumbnails/${key}.webp`, await sharp(image).resize(480).webp().toBuffer(), "image/webp");
    await insert("posts", { id: id(`post:${key}`), user_id: users.creator, image_url, thumbnail_url, ai_prompt_used: `Sample prompt: ${label}`, ...row });
  }
  for (let slide = 1; slide <= 3; slide++) {
    const image_url = await upload(`${users.creator}/generated/carousel-${slide}.png`, await picture(`Tip ${slide}`, "#4A2511", "#E8B86D"));
    await insert("post_slides", { id: id(`slide:${slide}`), post_id: id("post:carousel"), slide_number: slide, image_url, thumbnail_url: image_url });
  }
  const versionUrl = await upload(`${users.creator}/generated/latte-v1.png`, await picture("Latte v1", "#2F1B10", "#C98B4B"));
  await insert("post_versions", {
    id: id("version:latte"), post_id: id("post:latte"), version_number: 1,
    image_url: versionUrl, thumbnail_url: versionUrl, edit_prompt: "Make it darker",
  });
}

/** Accounts and publications. The provider ids are invented and there is no publishing key. */
async function publishing(insert: Insert, users: Users, id: Id) {
  for (const platform of ["instagram", "facebook"]) {
    await insert("social_accounts", {
      id: id(`social:${platform}`), user_id: users.creator, zernio_account_id: `sample-${platform}`,
      platform, username: "bloomandbean", display_name: "Bloom & Bean Café",
    });
  }
  const publications: Array<[string, string, string, Row]> = [
    ["latte", "instagram", "published", { published_at: at(-1), platform_post_url: "https://example.com/sample-post" }],
    ["portrait", "instagram", "scheduled", { scheduled_for: at(3) }],
    ["carousel", "facebook", "pending", {}],
    ["enhanced", "facebook", "failed", { error_message: "Sample error: the account must be reconnected." }],
  ];
  for (const [post, platform, status, extra] of publications) {
    await insert("post_publications", {
      id: id(`publication:${post}`), user_id: users.creator, post_id: id(`post:${post}`),
      social_account_id: id(`social:${platform}`), platform, status, ...extra,
    });
  }
  await insert("auto_post_tracks", {
    id: id("track:daily"), user_id: users.creator, name: "Daily coffee tip", system_prompt: "Share one practical coffee tip.",
    cadence: "daily", posting_times: '["09:00"]', approval_mode: "manual", account_ids: '["sample-instagram"]', timezone: "America/New_York",
  });
  await insert("auto_post_tracks", {
    id: id("track:weekly"), user_id: users.creator, name: "Weekend special", system_prompt: "Announce the weekend special.",
    cadence: "weekly", weekly_day: 6, posting_times: '["11:00"]', approval_mode: "auto", account_ids: '["sample-facebook"]',
    is_active: false, paused_reason: "Sample: paused after 3 failures", consecutive_failures: 3, timezone: "America/New_York",
  });
  const items: Array<[string, string | null]> = [
    ["queued", null], ["awaiting_approval", "portrait"], ["approved", "enhanced"], ["published", "latte"], ["rejected", null], ["failed", null],
  ];
  for (const [index, [status, post]] of items.entries()) {
    await insert("auto_post_items", {
      id: id(`item:${status}`), track_id: id("track:daily"), user_id: users.creator, status, scheduled_for: at(2 - index),
      post_id: post && id(`post:${post}`), error_message: status === "failed" ? "Sample error: image generation timed out." : null,
    });
  }
}

/** One company with every role and post state, one empty. */
async function companies(insert: Insert, users: Users, id: Id, upload: Upload) {
  for (const [key, name, slug, language] of [["harbor", "Harbor Fitness", "harbor-fitness", "en"], ["padaria", "Padaria Sol", "padaria-sol", "pt"]]) {
    await insert("workspaces", { id: id(`workspace:${key}`), name, slug, kind: "company", language, created_by: users.admin });
    await insert("workspace_members", { workspace_id: id(`workspace:${key}`), user_id: users.admin, role: "owner" });
    await insert("workspace_generation_settings", { workspace_id: id(`workspace:${key}`) });
  }
  const harbor = id("workspace:harbor");
  for (const [user, role] of [["creator", "creator"], ["affiliate", "manager"], ["viewer", "viewer"]]) {
    await insert("workspace_members", { workspace_id: harbor, user_id: users[user], role });
  }
  await insert("workspace_brand_settings", {
    workspace_id: harbor, company_type: "Gym", brand_colors: ["#0F172A", "#22D3EE", "#F8FAFC"],
    website_url: "https://example.com", style_description: "Bold and energetic.",
    logo_url: await upload(`workspaces/${harbor}/logo/${id("logo:harbor")}.png`, await picture("H", "#0F172A", "#22D3EE", 512, 512)),
  });
  await insert("workspace_invites", { id: id("invite:pending"), workspace_id: harbor, email: "invited@xareable.test", role: "creator", invited_by: users.admin });
  await insert("workspace_invites", {
    id: id("invite:expired"), workspace_id: harbor, email: "expired@xareable.test", role: "viewer",
    invited_by: users.admin, created_at: at(-40), expires_at: at(-10),
  });

  const post = async (key: string, caption: string, slides = 1, extra: Row = {}) => {
    const urls: string[] = [];
    for (let slide = 1; slide <= slides; slide++) {
      const label = slides > 1 ? `${key} ${slide}` : key;
      urls.push(await upload(`workspaces/${harbor}/posts/${key}-${slide}.png`, await picture(label, "#0F172A", "#22D3EE")));
    }
    await insert("workspace_posts", {
      id: id(`company-post:${key}`), workspace_id: harbor, created_by: users.creator, caption,
      image_url: urls[0], image_urls: slides > 1 ? urls : null, ...extra,
    });
  };
  await post("Draft", "New classes start Monday.");
  await post("Carousel", "Four moves for a stronger back.", 4);
  await post("Trashed", "Old promotion.", 1, { trashed_at: at(-2) });
  for (const status of ["submitted", "published", "partial", "failed", "unknown"]) {
    await post(status, `Sample company post with a ${status} publication.`);
    await insert("workspace_post_publications", {
      id: id(`company-publication:${status}`), post_id: id(`company-post:${status}`), workspace_id: harbor,
      profile_id: "sample-profile", provider_post_id: `sample-${status}`, status,
    });
  }
}

async function studio(insert: Insert, users: Users, id: Id) {
  for (const [kind, title, body] of [
    ["note", "Ideas for October", "Pumpkin latte\nLatte art class"],
    ["script", "Reel: how we roast", "Hook: the smell of fresh coffee.\nShow the roaster."],
    ["presentation", "Autumn campaign", ""],
  ]) await insert("studio_documents", { id: id(`studio:${kind}`), user_id: users.creator, kind, title, body });
  await insert("studio_calendar_entries", {
    id: id("calendar:planned"), user_id: users.creator, entry_date: at(2).slice(0, 10),
    title: "Record the roasting reel", document_id: id("studio:script"), platform: "instagram",
  });
  await insert("studio_calendar_entries", {
    id: id("calendar:done"), user_id: users.creator, entry_date: at(-2).slice(0, 10), title: "Post the new menu", platform: "facebook", status: "done",
  });
}

async function billing(insert: Insert, db: pg.Client, users: Users, id: Id) {
  await db.query(
    `UPDATE user_credits SET balance_micros = 18500000, lifetime_purchased_micros = 30000000,
       lifetime_used_micros = 11500000, free_generations_used = 1 WHERE user_id = $1`, [users.creator]);
  await db.query(
    `UPDATE user_billing_profiles SET billing_plan_id = $2, subscription_status = 'active', current_period_start = now() - interval '10 days',
       current_period_end = now() + interval '20 days', included_credits_remaining_micros = 6200000, pending_overage_micros = 750000
     WHERE user_id = $1`, [users.creator, id("plan:core")]);
  for (let day = 0; day < 30; day++) {
    const referred = day % 3 === 2;
    const event_type = ["generate", "generate", "edit", "transcribe"][day % 4];
    const transcribe = event_type === "transcribe";
    const cost = transcribe ? 1_500 : 39_000;
    await insert("usage_events", {
      id: id(`usage:${day}`), user_id: referred ? users.referred : users.creator, event_type, created_at: at(-day),
      cost_usd_micros: cost, charged_amount_micros: cost * 3, markup_multiplier: 3, gross_profit_micros: cost * 2,
      affiliate_commission_micros: referred ? cost : 0, platform_net_micros: referred ? cost : cost * 2,
      text_input_tokens: 1200, text_output_tokens: 300, image_output_tokens: transcribe ? 0 : 1290,
      text_model: "sample-text", image_model: transcribe ? null : "sample-image",
    });
  }
  const ledger: Array<[string, number]> = [
    ["included_credit_grant", 10_000_000], ["included_credit_usage", -117_000], ["overage_accrual", 750_000], ["overage_invoice", 2_000_000],
    ["overage_payment", -2_000_000], ["manual_adjustment", 500_000], ["refund", -300_000],
  ];
  for (const [index, [entry_type, amount_micros]] of ledger.entries()) {
    await insert("billing_ledger", { id: id(`ledger:${entry_type}`), user_id: users.creator, entry_type, amount_micros, created_at: at(-index) });
  }
  let balance = 0;
  const credits: Array<[string, number]> = [["purchase", 20_000_000], ["usage", -1_170_000], ["bonus", 1_000_000], ["refund", -1_330_000]];
  for (const [index, [type, amount]] of credits.entries()) {
    await insert("credit_transactions", {
      id: id(`credit:${type}`), user_id: users.creator, type, amount_micros: amount, balance_before_micros: balance,
      balance_after_micros: balance + amount, description: `Sample ${type}`, created_at: at(index - 12),
    });
    balance += amount;
  }
}

async function operations(insert: Insert, users: Users, id: Id) {
  await insert("generation_logs", {
    id: id("log:failed"), user_id: users.creator, status: "failed", error_type: "safety",
    error_message: "Sample error: the provider refused the prompt.", created_at: at(-1),
  });
  const jobs = ["trash_sweep", "purge_sweep", "overage_batch", "social_publication_status_sweep", "autopost_sweep"];
  for (const [index, job_name] of jobs.entries()) {
    for (const [offset, status] of ["ok", "error", "skipped"].entries()) {
      const started = Date.now() - (index + 1 + offset * 6) * 3_600_000;
      await insert("cron_runs", {
        id: id(`cron:${job_name}:${status}`), job_name, trigger: status === "skipped" ? "http" : "node-cron", status, duration_ms: 1_400,
        started_at: new Date(started).toISOString(), finished_at: new Date(started + 1_400).toISOString(),
        error_message: status === "error" ? "Sample error" : null,
      });
    }
  }
  for (const [index, status] of ["sent", "failed", "skipped"].entries()) {
    await insert("marketing_events", {
      id: id(`marketing:${status}`), event_key: `sample-${status}`, event_name: "CompleteRegistration", user_id: users.creator,
      email: SAMPLE_USERS.creator.email, ga4_status: status, facebook_status: status, processed_at: at(-index), created_at: at(-index),
    });
  }
}
