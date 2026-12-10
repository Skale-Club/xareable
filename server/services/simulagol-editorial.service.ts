import { deleteAssetsByUrl } from "../lib/r2.js";
import { uploadFile } from "../storage.js";
import { createAdminSupabase } from "../supabase.js";
import type { ChampionMode, EditorialDraft, EditorialQueue } from "../../shared/simulagol-editorial.js";
import type { WorkspacePublicationStatus } from "../../shared/workspace-posts.js";
import {
  refreshWorkspacePublication, submitWorkspacePublication, WorkspacePublicationError,
} from "./workspace-publication.service.js";
import { getWorkspaceZernioConnection, listWorkspacePublishingAccounts } from "./workspace-zernio.service.js";
import {
  articleArtwork, articleIdentity, EditorialError, loadChampionPage, loadSourceArticle,
  loadSourceArtwork, normalizeArtwork, type SourceArticle,
} from "./simulagol-source.js";

type Draft = EditorialDraft & { source_key: string; allow_auto: boolean };
type Settings = { mode: ChampionMode; tracking_since: string; auto_since: string | null };
const draftsTable = "simulagol_editorial_drafts";
const settingsTable = "simulagol_editorial_settings";
const editorRoles = ["owner", "manager"];
const uncertainSend = "Envio sem confirmação. Confira o status no Instagram ou no Zernio antes de reenviar.";

/**
 * The newsroom belongs to the SimulaGol company workspace (2026-12-10): its owners and managers edit,
 * and posts go out through the workspace's own Zernio connection. Queue rows stay keyed by the
 * workspace creator so existing drafts and settings keep their identity.
 */
export async function editorialConfig() {
  const slug = process.env.SIMULAGOL_WORKSPACE_SLUG?.trim() || "simulagol";
  const { data, error } = await createAdminSupabase().from("workspaces")
    .select("id, created_by").eq("slug", slug).eq("kind", "company").maybeSingle();
  if (error) throw error;
  if (!data?.created_by) return null;
  return {
    workspace: String(data.id),
    editor: String(data.created_by).toLowerCase(),
    /** optional Zernio account id, needed only when the workspace has more than one Instagram account */
    account: process.env.SIMULAGOL_INSTAGRAM_ACCOUNT_ID?.trim() || null,
    autoCompetitions: new Set((process.env.SIMULAGOL_AUTO_COMPETITIONS ?? "")
      .split(",").map(value => value.trim()).filter(Boolean)),
  };
}
type Config = NonNullable<Awaited<ReturnType<typeof editorialConfig>>>;

export async function isEditor(config: Config, userId: string) {
  const { data, error } = await createAdminSupabase().from("workspace_members")
    .select("role").eq("workspace_id", config.workspace).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return Boolean(data && editorRoles.includes(data.role));
}

async function settingsFor(config: Config): Promise<Settings | null> {
  const { data, error } = await createAdminSupabase().from(settingsTable)
    .select("mode, tracking_since, auto_since").eq("user_id", config.editor).maybeSingle();
  if (error) throw error;
  return data;
}

/** The workspace's Instagram account in Zernio: the configured one, or the only one connected. */
async function instagramAccount(config: Config) {
  const connection = await getWorkspaceZernioConnection(config.workspace);
  if (!connection) return null;
  const accounts = (await listWorkspacePublishingAccounts(connection)).filter(account => account.platform === "instagram");
  if (config.account) return accounts.find(account => account.id === config.account) ?? null;
  return accounts.length === 1 ? accounts[0] : null;
}

async function instagramAccountOrNull(config: Config) {
  try { return await instagramAccount(config); } catch { return null; }
}

function publicationView(status: WorkspacePublicationStatus): NonNullable<EditorialDraft["publication"]> {
  switch (status) {
    case "published":
    case "partial": return { status: "published", platform_post_url: null, error_message: null };
    case "failed": return { status: "failed", platform_post_url: null, error_message: "O Zernio recusou o envio. Revise o post e tente novamente." };
    case "unknown": return { status: "pending", platform_post_url: null, error_message: uncertainSend };
    default: return { status: "pending", platform_post_url: null, error_message: null };
  }
}

export async function editorialQueue(config: Config): Promise<EditorialQueue> {
  const sb = createAdminSupabase();
  const [result, settings, account] = await Promise.all([
    sb.from(draftsTable).select("*").eq("user_id", config.editor).order("created_at", { ascending: false }).limit(100),
    settingsFor(config), instagramAccountOrNull(config),
  ]);
  if (result.error) throw result.error;
  const drafts = result.data as EditorialDraft[];
  const sentIds = drafts.filter(draft => draft.state === "sending" || draft.state === "submitted").map(draft => draft.id);
  if (sentIds.length) {
    const { data, error } = await sb.from("workspace_post_publications")
      .select("post_id, status").eq("workspace_id", config.workspace).in("post_id", sentIds);
    if (error) throw error;
    let refreshes = 0;
    const statuses = new Map<string, WorkspacePublicationStatus>();
    for (const row of data ?? []) {
      let status = row.status as WorkspacePublicationStatus;
      if ((status === "submitted" || status === "sending") && refreshes++ < 10) {
        try { status = await refreshWorkspacePublication(config.workspace, row.post_id); } catch { /* keep the stored status */ }
      }
      statuses.set(row.post_id, status);
    }
    for (const draft of drafts) {
      const status = statuses.get(draft.id);
      if (status) draft.publication = publicationView(status);
    }
  }
  return { drafts, mode: settings?.mode ?? "off", account: account?.name ?? null,
    autoCompetitions: account ? [...config.autoCompetitions] : [] };
}

export async function setChampionMode(config: Config, mode: ChampionMode) {
  if (mode === "auto" && (!config.autoCompetitions.size || !(await instagramAccountOrNull(config)))) {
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

async function publicationStatus(config: Config, id: string) {
  const { data, error } = await createAdminSupabase().from("workspace_post_publications")
    .select("status").eq("workspace_id", config.workspace).eq("post_id", id).maybeSingle();
  if (error) throw error;
  return data ? data.status as WorkspacePublicationStatus : null;
}

/** A confirmed refusal sent nothing: drop that attempt so the same draft can be reviewed and sent again. */
async function discardFailedAttempt(config: Config, id: string) {
  const { error } = await createAdminSupabase().from("workspace_posts").delete()
    .eq("id", id).eq("workspace_id", config.workspace);
  if (error) throw error;
}

export async function sendEditorialDraft(config: Config, actor: string, id: string, timestamp: string, automatic = false) {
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
  let account: Awaited<ReturnType<typeof instagramAccount>>;
  try {
    account = await instagramAccount(config);
  } catch {
    throw new EditorialError(502, "Não foi possível consultar o Instagram no Zernio. Tente novamente.");
  }
  if (!account) {
    throw new EditorialError(409, "Conecte o Instagram oficial em Configurações, Social, na área SimulaGol do Xareable.");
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
    // The post also appears in the SimulaGol workspace gallery with its publication status.
    const post = await sb.from("workspace_posts").upsert({
      id, workspace_id: config.workspace, created_by: actor,
      image_url: draft.custom_artwork_url ?? uploaded, caption: draft.caption,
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
  let status: WorkspacePublicationStatus;
  try {
    status = await submitWorkspacePublication({ workspaceId: config.workspace, actorId: actor, postId: id, accountIds: [account.id] });
  } catch (error) {
    // Without a reservation nothing reached Zernio; with one, the provider may have received the post.
    if (await publicationStatus(config, id).catch(() => "unknown" as const)) {
      await updateDraft(config, claimed, { error_message: uncertainSend });
      throw new EditorialError(502, "Envio sem confirmação. Verifique o status na fila.");
    }
    const message = error instanceof WorkspacePublicationError && error.status < 500
      ? "Não foi possível enviar com a conexão do Instagram. Revise a conta em Configurações, Social."
      : "Não foi possível iniciar o envio. Tente novamente.";
    await updateDraft(config, claimed, { state: "review", allow_auto: false, error_message: message });
    throw new EditorialError(409, message);
  }
  if (status === "failed") {
    await discardFailedAttempt(config, id);
    const message = "O envio foi recusado. Revise a arte e a conexão do Instagram antes de tentar novamente.";
    await updateDraft(config, claimed, { state: "review", allow_auto: false, error_message: message });
    throw new EditorialError(409, message);
  }
  if (status === "unknown") {
    await updateDraft(config, claimed, { error_message: uncertainSend });
    throw new EditorialError(502, "Envio sem confirmação. Verifique o status na fila.");
  }
  await updateDraft(config, claimed, { state: "submitted" });
}

/** A send Zernio confirmed as failed returns to review; nothing was published, so it can be sent again. */
export async function retryEditorialDraft(config: Config, id: string) {
  const draft = await readDraft(config, id);
  if ((draft.state !== "sending" && draft.state !== "submitted") ||
      (await publicationStatus(config, id)) !== "failed") {
    throw new EditorialError(409, "Não há um envio com falha confirmada para retomar.");
  }
  await discardFailedAttempt(config, id);
  await updateDraft(config, draft, { state: "review", allow_auto: false,
    error_message: "O envio anterior falhou. Revise o post e publique novamente." });
}

let sweeping = false;
export async function sweepEditorialChampions() {
  if (sweeping) return;
  sweeping = true;
  try {
    const config = await editorialConfig();
    if (!config) return;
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
          await sendEditorialDraft(config, config.editor, draft.id, draft.updated_at, true);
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
