import { MediaDropzone } from "@/components/ui/media-dropzone";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { OptionSelect } from "@/components/ui/option-select";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useEffect, useState } from "react";
import { ImageIcon, Newspaper } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { ChampionMode, EditorialDraft, EditorialQueue } from "@shared/simulagol-editorial";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { usePostCreator } from "@/lib/post-creator";

const endpoint = "/api/simulagol-editorial";
const competitionLabels: Record<string, string> = { league: "Ligas", cup: "Copas", access: "Acesso" };

function status(draft: EditorialDraft) {
  if (draft.publication?.status === "published") return "Publicado";
  if (draft.publication?.status === "failed") return "Falha na publicação";
  if (draft.publication || draft.state === "sending" || draft.state === "submitted") return "Aguardando confirmação";
  return draft.state === "dismissed" ? "Dispensado" : "Aguardando revisão";
}

function statusTone(draft: EditorialDraft) {
  if (draft.publication?.status === "published") return "success";
  if (draft.publication?.status === "failed") return "destructive";
  return draft.state === "dismissed" ? "secondary" : "warning";
}

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

function DraftCard({ draft, account, refresh }: { draft: EditorialDraft; account: string | null; refresh: () => Promise<unknown> }) {
  const { openCreator } = usePostCreator();
  const [caption, setCaption] = useState(draft.caption);
  const [image, setImage] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => setCaption(draft.caption), [draft.caption]);
  const artwork = draft.custom_artwork_url ?? draft.artwork_url;
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!image) return setPreview(undefined);
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const dirty = caption !== draft.caption || Boolean(image);

  async function act(action: "save" | "publish" | "dismiss" | "retry") {
    setBusy(true);
    setMessage("");
    const path = endpoint + "/drafts/" + draft.id;
    try {
      if (action === "save") {
        if (image && image.size > 5_000_000) throw new Error("Envie uma imagem de até 5 MB.");
        await apiRequest("PATCH", path, {
          updated_at: draft.updated_at, caption, ...(image && { artwork: await readImage(image) }),
        });
        setImage(undefined);
      } else if (action === "dismiss") {
        await apiRequest("PATCH", path, { updated_at: draft.updated_at, dismiss: true });
      } else if (action === "publish") {
        await apiRequest("POST", path + "/publish", { updated_at: draft.updated_at });
      } else {
        await apiRequest("POST", path + "/retry", {});
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível concluir a ação.");
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return <Card className="grid gap-5 p-5 sm:p-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-8">
    {draft.state === "review" ? (
      <MediaDropzone className="aspect-square h-auto w-full" label="Incluir arte" hint="PNG, JPEG ou WebP, até 5 MB" accept="image/png,image/jpeg,image/webp"
        disabled={busy} previewUrl={preview ?? artwork} onFiles={([file]) => setImage(file)} onRemove={image && (() => setImage(undefined))} />
    ) : artwork
      ? <img src={artwork} alt={draft.headline} loading="lazy" className="aspect-square w-full rounded-xl border bg-muted/40 object-contain" />
      : <div className="flex aspect-square items-center justify-center rounded-xl border border-dashed"><ImageIcon className="size-8 text-muted-foreground" /></div>}
    <div className="min-w-0 space-y-field">
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{draft.category === "champion" ? "Campeão" : "Notícia ilustrada"}</Badge>
          <Badge variant={statusTone(draft)}>{status(draft)}</Badge>
        </div>
        <h2 className="section-title">{draft.headline}</h2>
        <a href={"https://simulagol.com/news/articles/" + draft.article_id + "/"} target="_blank" rel="noreferrer"
          className="inline-block text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Ver matéria de origem</a>
      </div>
      {draft.state === "review" ? <>
        <FormField label="Legenda" htmlFor={"caption-" + draft.id}>
          <Textarea id={"caption-" + draft.id} className="min-h-32" value={caption} maxLength={2200} disabled={busy} onChange={event => setCaption(event.target.value)} />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !account || !artwork || dirty} onClick={() => void act("publish")}>Publicar no Instagram</Button>
          {dirty && <Button variant="secondary" disabled={busy} onClick={() => void act("save")}>Salvar alterações</Button>}
          {draft.category === "news" && <Button variant="ghost" disabled={busy} onClick={() => openCreator()}>Criar ilustração</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => void act("dismiss")}>Dispensar</Button>
        </div>
      </> : <p className="whitespace-pre-wrap text-sm">{draft.caption}</p>}
      {draft.publication?.platform_post_url && <Button asChild variant="outline"><a href={draft.publication.platform_post_url} target="_blank" rel="noreferrer">Ver publicação</a></Button>}
      {draft.publication?.status === "failed" && <Button variant="secondary" disabled={busy || !account} onClick={() => void act("retry")}>Tentar novamente</Button>}
      {(message || draft.publication?.error_message || draft.error_message) &&
        <p role="status" className="text-sm text-destructive">{message || draft.publication?.error_message || draft.error_message}</p>}
    </div>
  </Card>;
}

export default function SimulaGolEditorialPage() {
  const [url, setUrl] = useState(() => new URLSearchParams(window.location.search).get("article") ?? "");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingAuto, setConfirmingAuto] = useState(false);
  const queue = useQuery<EditorialQueue>({
    queryKey: [endpoint],
    queryFn: async () => (await apiRequest("GET", endpoint)).json(),
    retry: false,
    refetchInterval: 30_000,
  });
  async function apply(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setFeedback("");
    try {
      await action();
      setFeedback(success);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Não foi possível concluir a ação.");
    } finally {
      await queue.refetch();
      setBusy(false);
    }
  }
  if (queue.isPending) return <Page><LoadingState label="Carregando a redação..." /></Page>;
  if (queue.error || !queue.data) return <Page>
    <EmptyState icon={Newspaper} title={<span role="alert">Entre com uma conta de dono ou gerente da área SimulaGol para acessar esta fila.</span>} />
  </Page>;
  const { drafts, mode, account, autoCompetitions } = queue.data;
  function changeMode(value: ChampionMode) {
    setConfirmingAuto(false);
    void apply(() => apiRequest("PATCH", endpoint + "/champions", { mode: value }), "Gatilho atualizado.");
  }

  return <Page>
    <PageHeader title="Redação SimulaGol"
      description={account ? "Instagram oficial · " + account : "Conecte o Instagram oficial em Configurações, Social, na área SimulaGol para publicar."} />
    <SettingsPanel>
      <SettingsSection id="simulagol-import" title="Preparar post" onSubmit={() => {
        void apply(async () => {
          await apiRequest("POST", endpoint + "/import", { url });
          setUrl("");
        }, "Matéria disponível na fila.");
      }}>
        <div className="flex flex-wrap gap-2">
          <Input className="min-w-48 flex-1" aria-label="Link da notícia" type="url" required value={url} onChange={event => setUrl(event.target.value)}
            placeholder="https://simulagol.com/news/articles/..." />
          <Button type="submit" disabled={busy}>Preparar post</Button>
        </div>
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      </SettingsSection>
      <SettingsSection id="simulagol-champions" title="Gatilho de campeões"
        description={autoCompetitions.length > 0 && "Competições autorizadas para o modo automático: "
          + autoCompetitions.map(value => competitionLabels[value] ?? value).join(", ") + "."}>
        <OptionSelect label="Gatilho de campeões" value={mode} disabled={busy}
          onChange={value => value === "auto" ? setConfirmingAuto(true) : changeMode(value)}
          options={[
            { value: "off", label: "Desligado" },
            { value: "review", label: "Preparar para revisão" },
            { value: "auto", label: "Publicar automaticamente", disabled: !autoCompetitions.length },
          ]} />
      </SettingsSection>
    </SettingsPanel>
    {!drafts.length && <EmptyState icon={Newspaper} title="A fila está vazia." />}
    {drafts.map(draft => <DraftCard key={draft.id} draft={draft} account={account} refresh={queue.refetch} />)}
    <ConfirmDialog open={confirmingAuto} onClose={() => setConfirmingAuto(false)} onConfirm={() => changeMode("auto")} title="Publicar automaticamente"
      description="Autorizar a publicação automática de novos campeões nas competições configuradas?" confirmLabel="Autorizar" />
  </Page>;
}
