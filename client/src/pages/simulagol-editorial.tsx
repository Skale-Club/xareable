import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChampionMode, EditorialDraft, EditorialQueue } from "@shared/simulagol-editorial";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

  return <Card>
    <CardHeader>
      <p className="text-sm text-muted-foreground">{draft.category === "champion" ? "Campeão" : "Notícia ilustrada"} · {status(draft)}</p>
      <CardTitle className="text-lg">{draft.headline}</CardTitle>
      <a href={"https://simulagol.com/news/articles/" + draft.article_id + "/"} target="_blank" rel="noreferrer"
        className="w-fit text-sm underline">Ver matéria de origem</a>
    </CardHeader>
    <CardContent className="grid gap-4 md:grid-cols-2">
      {artwork
        ? <img src={artwork} alt={draft.headline} loading="lazy" className="aspect-square w-full rounded-md bg-slate-900 object-contain" />
        : <p className="self-center text-sm text-muted-foreground">Inclua uma ilustração para este post.</p>}
      <div className="space-y-3">
        {draft.state === "review" ? <>
          <label className="block space-y-1 text-sm">
            <span>Legenda</span>
            <Textarea value={caption} maxLength={2200} rows={4} disabled={busy} onChange={event => setCaption(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Substituir arte (PNG, JPEG ou WebP)</span>
            <Input key={draft.custom_artwork_url ?? "original"} type="file" accept="image/png,image/jpeg,image/webp"
              disabled={busy} onChange={event => setImage(event.target.files?.[0])} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !account || !artwork || dirty} onClick={() => void act("publish")}>Publicar no Instagram</Button>
            {dirty && <Button variant="secondary" disabled={busy} onClick={() => void act("save")}>Salvar alterações</Button>}
            {draft.category === "news" && <Button variant="ghost" disabled={busy} onClick={() => openCreator()}>Criar ilustração</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => void act("dismiss")}>Dispensar</Button>
          </div>
        </> : <p className="whitespace-pre-wrap text-sm">{draft.caption}</p>}
        {draft.publication?.platform_post_url && <a href={draft.publication.platform_post_url} target="_blank" rel="noreferrer" className="text-sm underline">Ver publicação</a>}
        {draft.publication?.status === "failed" && <Button variant="secondary" disabled={busy || !account} onClick={() => void act("retry")}>Tentar novamente</Button>}
        {(message || draft.publication?.error_message || draft.error_message) &&
          <p role="status" className="text-sm text-destructive">{message || draft.publication?.error_message || draft.error_message}</p>}
      </div>
    </CardContent>
  </Card>;
}

export default function SimulaGolEditorialPage() {
  const [url, setUrl] = useState(() => new URLSearchParams(window.location.search).get("article") ?? "");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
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
  if (queue.isPending) return <p role="status" className="p-6">Carregando a redação...</p>;
  if (queue.error || !queue.data) return <p role="alert" className="p-6">Entre com uma conta de dono ou gerente da área SimulaGol para acessar esta fila.</p>;
  const { drafts, mode, account, autoCompetitions } = queue.data;
  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header>
      <h1 className="text-2xl font-semibold">Redação SimulaGol</h1>
      <p className="text-sm text-muted-foreground">{account ? "Instagram oficial · " + account : "Conecte o Instagram oficial em Configurações, Social, na área SimulaGol para publicar."}</p>
    </header>
    <Card><CardContent className="space-y-4 pt-6">
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        void apply(async () => {
          await apiRequest("POST", endpoint + "/import", { url });
          setUrl("");
        }, "Matéria disponível na fila.");
      }}>
        <label className="min-w-48 flex-1 space-y-1 text-sm">
          <span>Link da notícia</span>
          <Input type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://simulagol.com/news/articles/..." />
        </label>
        <Button type="submit" disabled={busy}>Preparar post</Button>
      </form>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span>Gatilho de campeões</span>
        <select className="max-w-full rounded-md border border-input bg-background px-3 py-2" value={mode} disabled={busy}
          onChange={event => {
            const value = event.target.value as ChampionMode;
            if (value === "auto" && !window.confirm("Autorizar a publicação automática de novos campeões nas competições configuradas?")) return;
            void apply(() => apiRequest("PATCH", endpoint + "/champions", { mode: value }), "Gatilho atualizado.");
          }}>
          <option value="off">Desligado</option>
          <option value="review">Preparar para revisão</option>
          <option value="auto" disabled={!autoCompetitions.length}>Publicar automaticamente</option>
        </select>
      </label>
      {autoCompetitions.length > 0 && <p className="text-sm text-muted-foreground">
        Competições autorizadas para o modo automático: {autoCompetitions.map(value => competitionLabels[value] ?? value).join(", ")}.
      </p>}
      {feedback && <p role="status" className="text-sm">{feedback}</p>}
    </CardContent></Card>
    {!drafts.length && <p className="text-sm text-muted-foreground">A fila está vazia.</p>}
    {drafts.map(draft => <DraftCard key={draft.id} draft={draft} account={account} refresh={queue.refetch} />)}
  </main>;
}
