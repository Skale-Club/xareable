import type { ReactNode } from "react";
import { PageLoader } from "@/components/page-loader";
import { Seo, buildPageTitle } from "@/components/seo";
import { SiteShell } from "@/components/site-shell";
import { useLandingContent } from "@/hooks/use-landing-content";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppName } from "@/lib/app-settings";
import { dateLocale } from "@/lib/locale";

const LAST_UPDATED = new Date(2026, 2, 3);

export function LegalDocument({ title, summary, path, sections }: {
  title: string;
  summary: string;
  path: string;
  sections: { title: string; content: ReactNode }[];
}) {
  const appName = useAppName();
  const { language, t } = useTranslation();
  const { settings, loading } = useLandingContent();

  if (loading) return <PageLoader />;

  return (
    <SiteShell>
      <Seo title={buildPageTitle(title, appName)} description={summary} path={path}
        image={settings?.og_image_url || settings?.logo_url || "/pwa/icon-512.png"} />
      <article className="mx-auto max-w-3xl space-y-group px-6 py-12 md:py-20">
        <header className="space-y-4">
          <h1 className="font-display text-4xl font-extrabold leading-none tracking-tight md:text-5xl">{title}</h1>
          <p className="text-lg text-muted-foreground">{summary}</p>
          <p className="text-sm text-muted-foreground">
            {t("Last updated")} {LAST_UPDATED.toLocaleDateString(dateLocale(language), { year: "numeric", month: "long", day: "numeric" })}
          </p>
        </header>
        {sections.map(section => (
          <section key={section.title} className="space-y-3">
            <h2 className="section-title">{section.title}</h2>
            <div className="space-y-4 leading-7 text-muted-foreground">{section.content}</div>
          </section>
        ))}
      </article>
    </SiteShell>
  );
}
