export type ChampionMode = "off" | "review" | "auto";

export interface EditorialDraft {
  id: string;
  article_id: string;
  revision: number;
  category: "champion" | "news";
  competition: string;
  headline: string;
  caption: string;
  artwork_url: string | null;
  custom_artwork_url: string | null;
  state: "review" | "dismissed" | "sending" | "submitted";
  error_message: string | null;
  updated_at: string;
  publication?: {
    status: "pending" | "scheduled" | "published" | "failed";
    platform_post_url: string | null;
    error_message: string | null;
  };
}

export interface EditorialQueue {
  drafts: EditorialDraft[];
  mode: ChampionMode;
  autoCompetitions: string[];
  account: string | null;
}
