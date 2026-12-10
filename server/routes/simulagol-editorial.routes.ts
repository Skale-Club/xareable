import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticateUser, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  editorialConfig, editorialQueue, editEditorialDraft, importEditorialArticle, isEditor,
  retryEditorialDraft, sendEditorialDraft, setChampionMode,
} from "../services/simulagol-editorial.service.js";
import { articleIdFromUrl, EditorialError, loadSourceArticle, MAX_ARTWORK_BYTES } from "../services/simulagol-source.js";

const router = Router();
const root = "/api/simulagol-editorial";
type Config = NonNullable<Awaited<ReturnType<typeof editorialConfig>>>;

// Owners and managers of the SimulaGol company workspace run the newsroom.
function editorRoute(action: (config: Config, req: Request, res: Response, actor: string) => Promise<void>) {
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    try {
      const config = await editorialConfig();
      if (!config) {
        res.status(404).json({ message: "Redação SimulaGol indisponível." });
        return;
      }
      const auth = await authenticateUser(req as AuthenticatedRequest);
      if (!auth.success || !(await isEditor(config, auth.user.id))) {
        res.status(auth.success ? 403 : auth.statusCode).json({ message: "Entre com uma conta de dono ou gerente da área SimulaGol." });
        return;
      }
      await action(config, req, res, auth.user.id);
    } catch (error) {
      if (error instanceof EditorialError) {
        res.status(error.status).json({ message: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(422).json({ message: "Não foi possível validar os dados editoriais." });
      } else {
        console.error("[simulagol-editorial]", error instanceof Error ? error.name : "request failed");
        res.status(502).json({ message: "A redação está temporariamente indisponível." });
      }
    }
  };
}

const revision = z.object({ updated_at: z.string().datetime({ offset: true }) });
const draftId = z.string().uuid();
const changes = revision.extend({
  caption: z.string().max(2200).optional(),
  artwork: z.string().min(4).max(Math.ceil(MAX_ARTWORK_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
  dismiss: z.literal(true).optional(),
}).refine(value => value.dismiss ? !value.artwork && value.caption === undefined
  : Boolean(value.artwork || value.caption !== undefined));

router.get(root, editorRoute(async (config, _req, res) => {
  res.json(await editorialQueue(config));
}));

router.post(root + "/import", editorRoute(async (config, req, res) => {
  const { url } = z.object({ url: z.string().max(2048) }).parse(req.body);
  const article = await loadSourceArticle(articleIdFromUrl(url));
  res.json(await importEditorialArticle(config, article));
}));

router.patch(root + "/champions", editorRoute(async (config, req, res) => {
  const { mode } = z.object({ mode: z.enum(["off", "review", "auto"]) }).parse(req.body);
  await setChampionMode(config, mode);
  res.sendStatus(204);
}));

router.patch(root + "/drafts/:id", editorRoute(async (config, req, res) => {
  const { updated_at, artwork, caption, dismiss } = changes.parse(req.body);
  const bytes = artwork ? Buffer.from(artwork, "base64") : undefined;
  if (bytes && bytes.length > MAX_ARTWORK_BYTES) throw new EditorialError(413, "Envie uma imagem de até 5 MB.");
  res.json(await editEditorialDraft(config, draftId.parse(req.params.id), updated_at, { caption, artwork: bytes, dismiss }));
}));

router.post(root + "/drafts/:id/publish", editorRoute(async (config, req, res, actor) => {
  const { updated_at } = revision.parse(req.body);
  await sendEditorialDraft(config, actor, draftId.parse(req.params.id), updated_at);
  res.sendStatus(204);
}));

router.post(root + "/drafts/:id/retry", editorRoute(async (config, req, res) => {
  await retryEditorialDraft(config, draftId.parse(req.params.id));
  res.sendStatus(204);
}));

export default router;
