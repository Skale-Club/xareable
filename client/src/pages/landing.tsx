import { useEffect, type ReactNode } from "react";
import { Check, Image as ImageIcon, Layers, Palette, Star, Type, Wand2, Zap } from "lucide-react";
import { motion, MotionConfig } from "framer-motion";
import { NeuralNetworkBackground } from "@/components/neural-network-background";
import { PageLoader } from "@/components/page-loader";
import { Seo } from "@/components/seo";
import { SiteSection, SiteShell, StartButton } from "@/components/site-shell";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/entity-avatar";
import { XMark } from "@/components/x-mark";
import { useLandingContent } from "@/hooks/use-landing-content";
import { useTranslation } from "@/hooks/useTranslation";
import { captureAffiliateRefFromCurrentUrl } from "@/lib/affiliate-ref";
import { useAppName } from "@/lib/app-settings";
import { cn } from "@/lib/utils";

const FEATURES = [
  { icon: Wand2, title: "AI-Powered Design", description: "Generate professional social media graphics in seconds. Our AI understands your brand and creates visuals that match your identity." },
  { icon: Type, title: "Smart Copy Engine", description: "Just type your message. The AI splits it into a punchy headline and subtext, and writes an engaging caption with hashtags." },
  { icon: Palette, title: "Brand-Consistent Output", description: "Your colors, your brand style, your post mood. Every generated post stays true to your brand guidelines automatically." },
  { icon: Layers, title: "Multiple Formats", description: "Square for feeds, landscape for covers, portrait for stories. Choose your format and get perfectly sized content." },
  { icon: ImageIcon, title: "Text-on-Image Rendering", description: "No more editing in Canva. The AI natively renders your headline and subtext directly onto the generated image." },
  { icon: Zap, title: "One-Click Workflow", description: "From idea to publish-ready asset in a single click. Download instantly or save to your post history for later." },
];

const STEPS = [
  { title: "Set Up Your Brand", description: "Tell us your company name, pick your brand colors, choose a style, and upload your logo. Takes under 2 minutes." },
  { title: "Describe Your Post", description: "Pick a post mood, type the text you want on the image, and choose a format." },
  { title: "Generate & Download", description: "Hit Generate. The AI creates a stunning branded graphic with your text, plus a social media caption with hashtags." },
];

const TESTIMONIALS = [
  { name: "Sarah Chen", role: "Marketing Director", text: "We used to spend hours per post with our design team. Now we generate branded content in seconds." },
  { name: "James Mitchell", role: "Small Business Owner", text: "I don't have a designer on staff. This tool lets me create professional social media content that actually looks good." },
  { name: "Priya Sharma", role: "Social Media Manager", text: "The brand consistency is incredible. Every post feels like it came from the same design system." },
];

const PROMISES = ["No design skills needed", "Your brand, your colors", "Ready in under 30 seconds"];

function FadeUp({ order = 0, className, children }: { order?: number; className?: string; children: ReactNode }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay: order * 0.1, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}

/** The picture chosen in the admin, floating. The X takes its place while there is none. */
function Picture({ src, alt, className }: { src?: string | null; alt: string; className?: string }) {
  if (!src) return <XMark className={cn("x-mark-bloom mx-auto aspect-square w-full rotate-12 p-[6%]", className)} />;
  return (
    <motion.img src={src} alt={alt} className={cn("mx-auto h-auto w-full object-contain drop-shadow-2xl", className)}
      animate={{ y: [0, -16, 0] }} transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }} />
  );
}

export default function LandingPage() {
  const appName = useAppName();
  const { t, tDynamic } = useTranslation();
  const { content, settings, loading } = useLandingContent();
  const description = content?.hero_subtext || settings?.meta_description || settings?.app_description || undefined;
  const text = (custom: string | null | undefined, fallback: string) =>
    (custom?.trim() ? tDynamic(custom) : t(fallback)).replace(/\*\*/g, "");

  useEffect(() => { captureAffiliateRefFromCurrentUrl(); }, []);

  if (loading) return <PageLoader />;

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: appName,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      url: window.location.origin,
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: appName,
      url: window.location.origin,
      description,
      logo: content?.logo_url || settings?.logo_url || settings?.og_image_url || `${window.location.origin}/pwa/icon-512.png`,
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <SiteShell testId="landing-page">
        <Seo title={settings?.meta_title || settings?.app_name || undefined} description={description} path="/"
          image={settings?.og_image_url || settings?.logo_url || "/pwa/icon-512.png"}
          favicon={content?.icon_url || settings?.favicon_url || "/pwa/icon-192.png"} jsonLd={structuredData} />

        <section className="relative isolate">
          {content?.background_variant === "alternative" && (
            <div className="absolute inset-0 -z-10 overflow-hidden"><NeuralNetworkBackground className="absolute inset-0" /></div>
          )}
          <div className="mx-auto grid max-w-6xl items-center gap-x-8 gap-y-group px-6 pb-16 pt-12 md:grid-cols-[3fr_2fr] md:pb-28 md:pt-20">
            <div>
              <p className="mb-5 font-semibold">{text(content?.hero_badge_text, "AI-Powered Social Media Content")}</p>
              <FadeUp>
                <h1 className="font-display text-5xl font-black leading-[0.95] tracking-tight sm:text-6xl lg:text-7xl xl:text-8xl">
                  {text(content?.hero_headline, "Create and Post Stunning Social Posts in Seconds")}
                </h1>
              </FadeUp>
              <FadeUp order={1} className="mt-field max-w-xl text-lg leading-relaxed text-muted-foreground md:text-xl">
                {text(content?.hero_subtext, "Generate brand-consistent social media images and captions with AI. Just type your message, pick a style, and let the AI do the rest.")}
              </FadeUp>
              <FadeUp order={2} className="mt-9 flex flex-wrap gap-3">
                <StartButton size="lg" testId="hero-cta" />
                <Button variant="outline" size="lg" asChild data-testid="hero-learn-more">
                  <a href="#how-it-works">{text(content?.hero_secondary_cta_text, "See How It Works")}</a>
                </Button>
              </FadeUp>
              <FadeUp order={3}>
                <ul className="mt-group flex flex-wrap gap-x-6 gap-y-3 text-sm text-muted-foreground">
                  {PROMISES.map(promise => (
                    <li key={promise} className="flex items-center gap-2"><Check aria-hidden="true" className="size-4" />{t(promise)}</li>
                  ))}
                </ul>
              </FadeUp>
            </div>
            <Picture src={content?.hero_image_url} alt={t("Platform Preview")} className="max-w-80 md:max-w-[28rem]" />
          </div>
        </section>

        <SiteSection title={text(content?.features_title, "Everything You Need to Automate Content")}
          description={text(content?.features_subtitle, "From brand setup to publish-ready graphics, every feature is designed to save you time and keep your content on-brand.")}>
          <ul className="grid gap-x-10 gap-y-group sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, description: detail }) => (
              <li key={title}>
                <Icon aria-hidden="true" className="mb-4 size-6 text-muted-foreground" />
                <h3 className="section-title">{t(title)}</h3>
                <p className="mt-2 leading-relaxed text-muted-foreground">{t(detail)}</p>
              </li>
            ))}
          </ul>
        </SiteSection>

        <SiteSection id="how-it-works" title={text(content?.how_it_works_title, "How It Works")}
          description={text(content?.how_it_works_subtitle, "Three simple steps from idea to publish-ready social media content.")}>
          <ol className="space-y-group">
            {STEPS.map((step, index) => (
              <li key={step.title} className="grid grid-cols-[4.5rem_1fr] gap-x-4 sm:grid-cols-[7rem_1fr]">
                <span aria-hidden="true" className="font-display text-6xl font-black leading-none text-muted-foreground/50 sm:text-7xl">{`0${index + 1}`}</span>
                <div>
                  <h3 className="font-display text-2xl font-bold leading-tight">{t(step.title)}</h3>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{t(step.description)}</p>
                </div>
              </li>
            ))}
          </ol>
        </SiteSection>

        <SiteSection title={text(content?.testimonials_title, "Loved by Everybody")}
          description={text(content?.testimonials_subtitle, "See what our users are saying about their experience.")}>
          <div className="space-y-group">
            {TESTIMONIALS.map(testimonial => (
              <figure key={testimonial.name}>
                <div className="mb-3 flex gap-1" role="img" aria-label="5/5">
                  {[1, 2, 3, 4, 5].map(star => <Star key={star} aria-hidden="true" className="size-4 fill-warning text-warning" />)}
                </div>
                <blockquote className="font-display text-2xl font-semibold leading-snug">“{t(testimonial.text)}”</blockquote>
                <figcaption className="mt-4 flex items-center gap-3 text-sm">
                  <EntityAvatar name={testimonial.name} round />
                  <span><span className="block font-semibold">{testimonial.name}</span><span className="text-muted-foreground">{t(testimonial.role)}</span></span>
                </figcaption>
              </figure>
            ))}
          </div>
        </SiteSection>

        <section className="mx-auto max-w-6xl px-6 pb-32 pt-8 md:pb-40 md:pt-16">
          <div className="grid items-center gap-x-8 gap-y-field rounded-3xl border border-card-border bg-card p-8 md:grid-cols-[2fr_1fr] md:p-14">
            <div>
              <h2 className="font-display text-4xl font-extrabold leading-none tracking-tight md:text-5xl">
                {text(content?.cta_title, "Ready to Automate Your Content?")}
              </h2>
              <p className="mb-field mt-4 max-w-xl text-lg text-muted-foreground">
                {text(content?.cta_subtitle, "Join thousands of marketers who create branded social media content in seconds, not hours.")}
              </p>
              <StartButton size="lg" testId="cta-bottom" />
            </div>
            <Picture src={content?.cta_image_url} alt={t("CTA Preview")} className={cn("max-w-52 md:max-w-xs", content?.cta_image_url && "-mb-20 md:-my-24")} />
          </div>
        </section>
      </SiteShell>
    </MotionConfig>
  );
}
