import { deleteAssetsByUrl } from "../lib/r2.js";
import { retryZernioPost, ZernioApiError } from "../lib/zernio.js";
import { uploadFile } from "../storage.js";
import { createAdminSupabase } from "../supabase.js";
import { NotFoundError, ValidationError } from "../utils/errors.js";
import type { ChampionMode, EditorialDraft, EditorialQueue } from "../../shared/simulagol-editorial.js";
import { publishPost } from "./social-publish.service.js";
import { resolveZernioCredentials } from "./zernio-credentials.service.js";
import {
  articleArtwork, articleIdentity, EditorialError, loadChampionPage, loadSourceArticle,
  loadSourceArtwork, normalizeArtwork, type SourceArticle,
} from "./simulagol-source.js";

type Draft = EditorialDraft & { source_key: string; allow_auto: boolean };
type Settings = { mode: ChampionMode; tracking_since: string; auto_since: string | null };
const draftsTable = "simulagol_editorial_drafts";
const settingsTable = "simulagol_editorial_settings";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function editorialConfig() {
  const editor = process.env.SIMULAGOL_EDITOR_ID?.trim() ?? "";
  if (!uuid.test(editor)) return null;
  const account = process.env.SIMULAGOL_INSTAGRAM_ACCOUNT_ID?.trim() ?? "";
  return {
    editor: editor.toLowerCase(),
    account: uuid.test(account) ? account.toLowerCase() : null,
    autoCompetitions: new Set((process.env.SIMULAGOL_AUTO_COMPETITIONS ?? "")
      .split(",").map(value => value.trim()).filter(Boolean)),
  };
}
type Config = NonNullable<ReturnType<typeof editorialConfig>>;

async function settingsFor(config: Config): Promise<Settings | null> {
  const { data, error } = await createAdminSupabase().from(settingsTable)
    .select("mode, tracking_since, auto_since").eq("user_id", config.editor).maybeSingle();
  if (error) throw error;
  return data;
}

async function instagramAccount(config: Config) {
  if (!config.account) return null;
  const { data, error } = await createAdminSupabase().from("social_accounts")
    .select("id, username, display_name, connection_mode").eq("id", config.account)
    .eq("user_id", config.editor).eq("platform", "instagram").eq("is_active", true).maybeSingle();
  if (error) throw error;
  return data;
}

export async function editorialQueue(config: Config): Promise<EditorialQueue> {
  const sb = createAdminSupabase();
  const [result, settings, account] = await Promise.all([
    sb.from(draftsTable).select("*").eq("user_id", config.editor).order("created_at", { ascending: false }).limit(100),
    settingsFor(config), instagramAccount(config),
  ]);
  if (result.error) throw result.error;
  const drafts = result.data as EditorialDraft[];
  const sentIds = drafts.filter(draft => draft.state === "sending" || draft.state === "submitted").map(draft => draft.id);
  if (sentIds.length) {
    const { data, error } = await sb.from("post_publications")
      .select("post_id, status, platform_post_url, error_message")
      .eq("user_id", config.editor).in("post_id", sentIds);
    if (error) throw error;
    const publications = new Map((data ?? []).map(row => [row.post_id, row]));
    for (const draft of drafts) {
      const publication = publications.get(draft.id);
      if (publication) draft.publication = publication;
    }
  }
  return { drafts, mode: settings?.mode ?? "off", account: account?.username || account?.display_name || account?.id || null,
    autoCompetitions: account ? [...config.autoCompetitions] : [] };
}

export async function setChampionMode(config: Config, mode: ChampionMode) {
  if (mode === "auto" && (!config.autoCompetitions.size || !(await instagramAccount(config)))) {
    throw new EditorialError(409, "Configure a conta oficial e as competições autorizadas antes de ativar o modo automático.");
  }
  const { error } = await createAdminSupabase().rpc("set_simulagol_editorial_mode", { p_user: config.editor, p_mode: mode });
  if (error) throw error;
}

async function updateDraft(config: Config, draft: Draft, values: Record<string, unknown>) {
  const { data, error } = await createAdminSupabase().from(draftsTable)
    .update(values)
    .eq("id", draft.id).eq("user_id", config.editor).eq("updated_at", draft.updated_at).eq("state", draft.state)
    .select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new EditorialError(409, "O rascunho mudou. Atualize a fila e revise novamente.");
  return data as Draft;
}

async function readDraft(config: Config, id: string): Promise<Draft> {
  const { data, error } = await createAdminSupabase().from(draftsTable).select("*")
    .eq("id", id).eq("user_id", config.editor).maybeSingle();
  if (error) throw error;
  if (!data) throw new EditorialError(404, "Rascunho não encontrado.");
  return data as Draft;
}

async function refreshDraft(config: Config, draft: Draft, article: SourceArticle) {
  return updateDraft(config, draft, {
    article_id: article.id, revision: article.version, headline: article.headline,
    artwork_url: articleArtwork(article), competition: article.competition, state: "review", allow_auto: false,
    error_message: "A matéria mudou. Confira a arte e a legenda antes de publicar.",
  });
}

function matchesDraft(draft: Draft, article: SourceArticle) {
  return draft.source_key === articleIdentity(article).source_key && draft.revision === article.version &&
    Boolean(draft.custom_artwork_url || draft.artwork_url === articleArtwork(article));
}

export async function importEditorialArticle(config: Config, article: SourceArticle, allowAuto = false) {
  const sb = createAdminSupabase();
  const identity = articleIdentity(article);
  const { error } = await sb.from(draftsTable).upsert({
    user_id: config.editor, ...identity, article_id: article.id, revision: article.version,
    competition: article.competition, headline: article.headline,
    caption: [article.headline, article.paragraphs[0]].filter(Boolean).join("\n\n").slice(0, 2200),
    artwork_url: articleArtwork(article), allow_auto: allowAuto && identity.category === "champion",
  }, { onConflict: "user_id,source_key", ignoreDuplicates: true });
  if (error) throw error;
  const result = await sb.from(draftsTable).select("*").eq("user_id", config.editor).eq("source_key", identity.source_key).single();
  if (result.error) throw result.error;
  const draft = result.data as Draft;
  if (draft.state === "review" && draft.article_id === article.id && draft.revision < article.version) {
    return refreshDraft(config, draft, article);
  }
  return draft;
}

async function removeArtwork(url: string) {
  try { await deleteAssetsByUrl([url]); } catch { /* A failed cleanup must not invalidate a saved draft. */ }
}

export async function editEditorialDraft(
  config: Config, id: string, timestamp: string, changes: { caption?: string; artwork?: Buffer; dismiss?: boolean },
) {
  const draft = await readDraft(config, id);
  if (draft.state !== "review" || draft.updated_at !== timestamp) {
    throw new EditorialError(409, "O rascunho mudou. Atualize a fila para editar.");
  }
  const custom = changes.artwork
    ? await uploadFile(config.editor + "/simulagol/drafts/" + id, await normalizeArtwork(changes.artwork), "image/jpeg")
    : undefined;
  let saved: Draft;
  try {
    saved = await updateDraft(config, draft, {
      ...(changes.caption !== undefined && { caption: changes.caption }),
      ...(custom && { custom_artwork_url: custom }),
      ...(changes.dismiss && { state: "dismissed", custom_artwork_url: null }),
      allow_auto: false,
    });
  } catch (error) {
    if (custom) await removeArtwork(custom);
    throw error;
  }
  if (draft.custom_artwork_url && (custom || changes.dismiss)) await removeArtwork(draft.custom_artwork_url);
  return saved;
}

export async function sendEditorialDraft(config: Config, id: string, timestamp: string, automatic = false) {
  const draft = await readDraft(config, id);
  if (draft.state !== "review" || draft.updated_at !== timestamp) {
    throw new EditorialError(409, "O rascunho mudou ou o envio já foi iniciado.");
  }
  const article = await loadSourceArticle(draft.article_id);
  if (articleIdentity(article).source_key !== draft.source_key) {
    throw new EditorialError(409, "A publicação de origem mudou de categoria. Revise a matéria no SimulaGol.");
  }
  if (!matchesDraft(draft, article)) {
    await refreshDraft(config, draft, article);
    throw new EditorialError(409, "A matéria foi atualizada. Revise a nova versão antes de publicar.");
  }
  if (automatic && !config.autoCompetitions.has(article.competition)) {
    throw new EditorialError(409, "A competição exige revisão manual.");
  }
  const account = await instagramAccount(config);
  const credentials = account && await resolveZernioCredentials(config.editor);
  if (!account || !credentials || credentials.mode !== account.connection_mode) {
    throw new EditorialError(409, "Conecte a conta oficial do Instagram nas configurações do Xareable.");
  }
  const sourceArtwork = articleArtwork(article);
  if (!draft.custom_artwork_url && !sourceArtwork) {
    throw new EditorialError(409, "Envie uma arte antes de publicar.");
  }
  const prepared = draft.custom_artwork_url ? null : await loadSourceArtwork(sourceArtwork!);
  const sb = createAdminSupabase();
  const claim = await sb.rpc("claim_simulagol_editorial", {
    p_user: config.editor, p_id: id, p_updated: timestamp, p_auto: automatic, p_published: article.publishedAt,
  }).maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) throw new EditorialError(409, "O rascunho já foi alterado ou precisa de revisão manual.");
  const claimed = claim.data as Draft;
  let uploaded: string | null = null;
  let latest: SourceArticle | null = null;
  try {
    if (prepared) uploaded = await uploadFile(config.editor + "/simulagol/posts/" + id, prepared, "image/jpeg");
    const post = await sb.from("posts").upsert({
      id, user_id: config.editor, image_url: draft.custom_artwork_url ?? uploaded,
      caption: draft.caption, content_type: "image", status: "completed", expires_at: null,
      generation_params: { simulagol_editorial: true },
    }, { onConflict: "id" });
    if (post.error) throw post.error;
    latest = await loadSourceArticle(draft.article_id, true);
    if (!matchesDraft(draft, latest)) {
      throw new EditorialError(409, "A matéria mudou durante a preparação. Confira a nova versão.");
    }
  } catch (error) {
    if (uploaded) await removeArtwork(uploaded);
    if (latest && articleIdentity(latest).source_key === draft.source_key && !matchesDraft(draft, latest)) {
      await refreshDraft(config, claimed, latest);
    } else {
      await updateDraft(config, claimed, { state: "review", allow_auto: false,
        error_message: error instanceof EditorialError ? error.message : "Falha ao preparar a arte para envio." });
    }
    throw error;
  }
  try {
    await publishPost(config.editor, { post_id: id, account_ids: [account.id], caption: draft.caption }, credentials, id);
    await updateDraft(config, claimed, { state: "submitted" });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError ||
        (error instanceof ZernioApiError && [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(error.status))) {
      const message = "O envio foi recusado. Revise a arte e a conexão do Instagram antes de tentar novamente.";
      await updateDraft(config, claimed, { state: "review", allow_auto: false, error_message: message });
      throw new EditorialError(409, message);
    }
    await updateDraft(config, claimed, { error_message: "Envio sem confirmação. Confira o status no Instagram ou no Zernio antes de reenviar." });
    throw new EditorialError(502, "Envio sem confirmação. Verifique o status na fila.");
  }
}

export async function retryEditorialDraft(config: Config, id: string) {
  const draft = await readDraft(config, id);
  const article = await loadSourceArticle(draft.article_id);
  if (!matchesDraft(draft, article)) {
    throw new EditorialError(409, "A matéria mudou. Revise a publicação com a redação.");
  }
  const account = await instagramAccount(config);
  const credentials = account && await resolveZernioCredentials(config.editor);
  if (!account || !credentials || credentials.mode !== account.connection_mode) {
    throw new EditorialError(409, "Conecte a conta oficial do Instagram antes de tentar novamente.");
  }
  const sb = createAdminSupabase();
  const claimedAt = new Date().toISOString();
  const claimed = await sb.from("post_publications")
    .update({ status: "pending", updated_at: claimedAt, error_message: null, refresh_attempts: 0, last_refresh_at: null })
    .eq("user_id", config.editor).eq("post_id", id).eq("social_account_id", account.id)
    .eq("mode", credentials.mode).eq("status", "failed").not("zernio_post_id", "is", null)
    .select("id, zernio_post_id").maybeSingle();
  if (claimed.error) throw claimed.error;
  if (!claimed.data) throw new EditorialError(409, "Não há um envio com falha confirmada para retomar.");
  try {
    if (!matchesDraft(draft, await loadSourceArticle(draft.article_id, true))) {
      throw new EditorialError(409, "A matéria mudou. Revise a publicação com a redação.");
    }
  } catch (error) {
    await sb.from("post_publications").update({ status: "failed", updated_at: new Date().toISOString(),
      error_message: "Origem alterada ou indisponível. Nenhum reenvio foi solicitado." })
      .eq("id", claimed.data.id).eq("status", "pending").eq("updated_at", claimedAt);
    throw error;
  }
  try {
    await retryZernioPost(credentials.apiKey, claimed.data.zernio_post_id);
  } catch {
    throw new EditorialError(502, "O provedor ainda não confirmou a tentativa. Aguarde a atualização do status.");
  }
}

let sweeping = false;
export async function sweepEditorialChampions() {
  const config = editorialConfig();
  if (!config || sweeping) return;
  sweeping = true;
  try {
    const settings = await settingsFor(config);
    if (!settings || settings.mode === "off") return;
    let cursor: string | undefined;
    const candidates: SourceArticle[] = [];
    for (let page = 0; page < 4; page++) {
      const feed = await loadChampionPage(cursor);
      candidates.push(...feed.items.filter(article => article.milestone === "championship" &&
        Date.parse(article.publishedAt) >= Date.parse(settings.tracking_since)));
      if (!feed.nextCursor || feed.items.some(article => Date.parse(article.publishedAt) < Date.parse(settings.tracking_since))) break;
      cursor = feed.nextCursor;
    }
    for (const article of candidates.reverse()) {
      if (articleIdentity(article).category !== "champion") continue;
      const automatic = settings.mode === "auto" && Boolean(settings.auto_since) &&
        Date.parse(article.publishedAt) >= Date.parse(settings.auto_since!) && config.autoCompetitions.has(article.competition);
      const draft = await importEditorialArticle(config, article, automatic);
      if (automatic && draft.allow_auto && draft.state === "review") {
        try {
          await sendEditorialDraft(config, draft.id, draft.updated_at, true);
        } catch {
          const current = await readDraft(config, draft.id);
          if (current.state === "review" && current.allow_auto && current.updated_at === draft.updated_at) {
            await updateDraft(config, current, { allow_auto: false, error_message: "O envio automático precisa de revisão." });
          }
        }
      }
    }
  } finally {
    sweeping = false;
  }
}
