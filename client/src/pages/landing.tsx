import { useEffect } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { XMark } from "@/components/x-mark";
import { Card, CardContent } from "@/components/ui/card";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import {
  Zap,
  Image as ImageIcon,
  Palette,
  Type,
  ArrowRight,
  CheckCircle2,
  Layers,
  Wand2,
  Star,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import type { LandingContent } from "@shared/schema";
import { useAppName, useAppSettings } from "@/lib/app-settings";
import { Seo } from "@/components/seo";
import { useTranslation } from "@/hooks/useTranslation";
import { Logo } from "@/components/logo";
import { PageLoader } from "@/components/page-loader";
import { captureAffiliateRefFromCurrentUrl } from "@/lib/affiliate-ref";
import { NeuralNetworkBackground } from "@/components/neural-network-background";
import { cn } from "@/lib/utils";
import { useAuthDialog } from "@/lib/auth-dialog";

const fadeUp = {
  hidden: { opacity: 0, y: 30 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, delay: i * 0.1, ease: "easeOut" },
  }),
};

const heroHighlightGradientStyle = {
  backgroundImage: "linear-gradient(45deg, #a78bfa, #f9a8d4, #fdba74)",
};

function isExternalLink(href: string) {
  return /^https?:\/\//i.test(href);
}

const FEATURES = [
  {
    icon: Wand2,
    title: "AI-Powered Design",
    description:
      "Generate professional social media graphics in seconds. Our AI understands your brand and creates visuals that match your identity.",
  },
  {
    icon: Type,
    title: "Smart Copy Engine",
    description:
      "Just type your message. The AI splits it into a punchy headline and subtext, and writes an engaging caption with hashtags.",
  },
  {
    icon: Palette,
    title: "Brand-Consistent Output",
    description:
      "Your colors, your brand style, your post mood. Every generated post stays true to your brand guidelines automatically.",
  },
  {
    icon: Layers,
    title: "Multiple Formats",
    description:
      "Square for feeds, landscape for covers, portrait for stories. Choose your format and get perfectly sized content.",
  },
  {
    icon: ImageIcon,
    title: "Text-on-Image Rendering",
    description:
      "No more editing in Canva. The AI natively renders your headline and subtext directly onto the generated image.",
  },
  {
    icon: Zap,
    title: "One-Click Workflow",
    description:
      "From idea to publish-ready asset in a single click. Download instantly or save to your post history for later.",
  },
];

const STEPS = [
  {
    number: "01",
    title: "Set Up Your Brand",
    description:
      "Tell us your company name, pick your brand colors, choose a style, and upload your logo. Takes under 2 minutes.",
  },
  {
    number: "02",
    title: "Describe Your Post",
    description:
      "Pick a post mood, type the text you want on the image, and choose a format.",
  },
  {
    number: "03",
    title: "Generate & Download",
    description:
      "Hit Generate. The AI creates a stunning branded graphic with your text, plus a social media caption with hashtags.",
  },
];

const TESTIMONIALS = [
  {
    name: "Sarah Chen",
    role: "Marketing Director",
    text: "We used to spend hours per post with our design team. Now we generate branded content in seconds.",
    stars: 5,
  },
  {
    name: "James Mitchell",
    role: "Small Business Owner",
    text: "I don't have a designer on staff. This tool lets me create professional social media content that actually looks good.",
    stars: 5,
  },
  {
    name: "Priya Sharma",
    role: "Social Media Manager",
    text: "The brand consistency is incredible. Every post feels like it came from the same design system.",
    stars: 5,
  },
];

export default function LandingPage() {
  const appName = useAppName();
  const { settings, loading: settingsLoading } = useAppSettings();
  const { t, tDynamic } = useTranslation();
  const { openDialog } = useAuthDialog();
  const prefersReducedMotion = useReducedMotion();
  const currentYear = new Date().getFullYear();
  const termsHref = settings?.terms_url || "/terms";
  const privacyHref = settings?.privacy_url || "/privacy";
  const termsExternal = isExternalLink(termsHref);
  const privacyExternal = isExternalLink(privacyHref);
  const {
    data: content,
    isPending: isLandingContentPending,
    isFetching: isLandingContentFetching,
  } = useQuery<LandingContent>({
    queryKey: ["/api/landing/content"],
    queryFn: () => fetch("/api/landing/content").then(res => res.json()),
  });
  const description =
    content?.hero_subtext ||
    settings?.meta_description ||
    settings?.app_description ||
    undefined;
  const title = settings?.meta_title || settings?.app_name || undefined;
  const translateEditable = (customText: string | null | undefined, fallbackText: string) =>
    customText && customText.trim().length > 0 ? tDynamic(customText) : t(fallbackText);
  const searchParams = new URLSearchParams(window.location.search);
  const ref = searchParams.get("ref");
  const isAlternativeBackground = content?.background_variant === "alternative";

  const handleOpenSignup = () => {
    if (ref) {
      sessionStorage.setItem("pendingAffiliateRef", ref);
    }
    openDialog("signup", "/dashboard");
  };

  const handleOpenSignin = () => {
    if (ref) {
      sessionStorage.setItem("pendingAffiliateRef", ref);
    }
    openDialog("signin", "/dashboard");
  };

  // Gradiente do texto hero
  useEffect(() => {
    captureAffiliateRefFromCurrentUrl();
  }, []);

  const isInitialLandingLoad =
    (settingsLoading && !settings) ||
    (!content && (isLandingContentPending || isLandingContentFetching));

  if (isInitialLandingLoad) {
    return <PageLoader />;
  }

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: appName,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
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
    <div className="min-h-screen bg-background" data-testid="landing-page">
      <Seo
        title={title}
        description={description}
        path="/"
        image={settings?.og_image_url || settings?.logo_url || "/pwa/icon-512.png"}
        favicon={content?.icon_url || settings?.favicon_url || "/pwa/icon-192.png"}
        jsonLd={structuredData}
      />
      <nav className="sticky top-0 z-50 bg-background/85 text-white backdrop-blur-md">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4 px-6 h-16">
          <Link href="/">
            <Logo
              logoUrl={content?.logo_url || settings?.logo_url || "/logo.svg"}
              altLogoUrl={content?.alt_logo_url}
              imageClassName="h-7 w-auto"
            />
          </Link>
          <div className="flex items-center gap-3">
            <LanguageToggle />
            <Button
              variant="onBrand"
              onClick={handleOpenSignup}
              className="font-semibold"
              data-testid="nav-signup"
            >
              {t("Start")}
              <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </div>
        </div>
      </nav>

      <section
        className={cn(
          "relative isolate",
          isAlternativeBackground && "text-slate-100 [&_.text-muted-foreground]:text-slate-300",
        )}
      >
        {(content?.background_variant ?? "solid") === "solid" ? (
          <div className="absolute inset-0 z-0 bg-background" />
        ) : (
          <div className="absolute inset-0 z-0 overflow-hidden">
            <NeuralNetworkBackground className="absolute inset-0" />
          </div>
        )}

        <div className="relative z-10 max-w-6xl mx-auto px-6 pt-14 pb-16 text-white md:pt-24 md:pb-28 [&_.text-muted-foreground]:text-white/90">
          <div className="grid grid-cols-1 lg:grid-cols-[7fr_3fr] md:grid-cols-[2fr_1fr] gap-8 lg:gap-12 items-center">
            <div className="text-center md:text-left">
              <p className="mb-5 text-base font-semibold">
                {translateEditable(content?.hero_badge_text, "AI-Powered Social Media Content")}
              </p>

              <motion.h1
                initial="hidden"
                animate="visible"
                variants={fadeUp}
                custom={1}
                className="font-display text-[3.25rem] sm:text-7xl lg:text-8xl font-black tracking-tight leading-[0.95] mb-7 max-w-3xl mx-auto md:mx-0"
              >
                {translateEditable(content?.hero_headline, "Create and Post Stunning Social Posts in Seconds").replace(/\*\*/g, "")}
              </motion.h1>

              <motion.p
                initial="hidden"
                animate="visible"
                variants={fadeUp}
                custom={2}
                className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto md:mx-0 mb-10 leading-relaxed"
              >
                {translateEditable(content?.hero_subtext, "Generate brand-consistent social media images and captions with AI. Just type your message, pick a style, and let the AI do the rest.")}
              </motion.p>

              <motion.div
                initial="hidden"
                animate="visible"
                variants={fadeUp}
                custom={3}
                className="flex flex-col sm:flex-row items-center justify-center md:justify-start gap-3"
              >
                <motion.div
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                >
                  <Button
                    variant="onBrand"
                    size="lg"
                    onClick={handleOpenSignup}
                    className="text-base px-8 font-semibold shadow-lg"
                    data-testid="hero-cta"
                  >
                    <span className="inline-flex items-center gap-2">
                      {t("Start")}
                      <ArrowRight className="w-4 h-4" />
                    </span>
                  </Button>
                </motion.div>
                <a href="#how-it-works">
                  <Button variant="outline" size="lg" className="[border-color:rgba(255,255,255,.7)] text-white hover:bg-white/15" data-testid="hero-learn-more">
                    {translateEditable(content?.hero_secondary_cta_text, "See How It Works")}
                  </Button>
                </a>
              </motion.div>

              {/* Mobile Hero Image */}
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.8, delay: 0.4 }}
                className="relative isolate md:hidden mt-10 mb-4 flex justify-center"
              >
                {content?.hero_image_url && (
                  <div className="absolute left-1/2 top-1/2 -z-10 w-72 -translate-x-1/2 -translate-y-1/2 rotate-12">
                    <XMark className="x-mark-bloom w-full" />
                  </div>
                )}
                {content?.hero_image_url && (
                  <motion.div
                    animate={prefersReducedMotion ? undefined : { y: [0, -15, 0] }}
                    transition={prefersReducedMotion ? undefined : { duration: 5, repeat: Infinity, ease: "easeInOut" }}
                  >
                    <img
                      src={content.hero_image_url}
                      alt={t("Platform Preview")}
                      className="max-h-[400px] w-auto object-contain drop-shadow-[0_20px_50px_rgba(139,92,246,0.3)]"
                    />
                  </motion.div>
                )}
              </motion.div>

              <motion.div
                initial="hidden"
                animate="visible"
                variants={fadeUp}
                custom={4}
                className="mt-12 flex items-center justify-center md:justify-start gap-6 text-sm text-muted-foreground flex-wrap"
              >
                {[
                  "No design skills needed",
                  "Your brand, your colors",
                  "Ready in under 30 seconds",
                ].map((text) => (
                  <div key={text} className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t(text)}</span>
                  </div>
                ))}
              </motion.div>
            </div>

            <div className="hidden md:block relative mt-1 lg:mt-2 xl:mt-3 -ml-20 lg:-ml-32 xl:-ml-48 min-w-[420px] lg:min-w-[480px] xl:min-w-[540px] z-10">
              <motion.div
                initial={{ opacity: 0, scale: 0.9, x: 40 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                transition={{ duration: 0.8, delay: 0.4, ease: "easeOut" }}
                className="relative z-10"
              >
                {content?.hero_image_url && (
                  <div className="relative flex justify-center lg:justify-end">
                    <motion.div
                      animate={prefersReducedMotion ? undefined : { y: [0, -22, 0] }}
                      transition={prefersReducedMotion ? undefined : { duration: 5, repeat: Infinity, ease: "easeInOut" }}
                    >
                      <img
                        src={content.hero_image_url}
                        alt={t("Platform Preview")}
                        className="w-[340px] lg:w-[400px] xl:w-[450px] h-auto object-contain drop-shadow-[0_20px_50px_rgba(139,92,246,0.3)]"
                      />
                    </motion.div>
                  </div>
                )}
              </motion.div>

              {/* The only color in the hero: it sits behind the picture and nowhere else. */}
              <div className="pointer-events-none absolute right-0 top-1/2 -z-10 w-[22rem] -translate-y-1/2 rotate-12 lg:w-[27rem]">
                <XMark className="x-mark-bloom w-full" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="relative border-t bg-slate-50 dark:bg-transparent">
        <div className="max-w-6xl mx-auto px-6 py-20 md:py-28">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-100px" }}
            variants={fadeUp}
            custom={0}
            className="text-center mb-14"
          >
            <h2 className="font-display text-4xl md:text-5xl font-extrabold tracking-tight mb-4">
              {translateEditable(content?.features_title, "Everything You Need to Automate Content").replace(/\*\*/g, "")}
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              {translateEditable(content?.features_subtitle, "From brand setup to publish-ready graphics, every feature is designed to save you time and keep your content on-brand.")}
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURES.map((feature, i) => (
              <motion.div
                key={feature.title}
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, margin: "-50px" }}
                variants={fadeUp}
                custom={i}
              >
                <Card className="h-full hover-elevate border-border/50">
                  <CardContent className="p-6">
                    <div
                      className="mb-5 flex h-12 w-12 items-center justify-center rounded-md bg-primary text-white"
                    >
                      <feature.icon className="h-6 w-6" />
                    </div>
                    <h3 className="font-display font-bold text-xl mb-2">{t(feature.title)}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {t(feature.description)}
                    </p>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      <section id="how-it-works" className="border-t relative overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <div className="absolute left-0 top-1/2 w-[400px] h-[400px] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(196,181,253,0.1) 0%, transparent 70%)" }} />
          <div className="absolute right-0 top-1/3 w-[300px] h-[300px] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(254,215,170,0.1) 0%, transparent 70%)" }} />
        </div>
        <div className="max-w-6xl mx-auto px-6 py-20 md:py-28">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-100px" }}
            variants={fadeUp}
            custom={0}
            className="text-center mb-14"
          >
            <h2 className="font-display text-4xl md:text-5xl font-extrabold tracking-tight mb-4">
              {translateEditable(content?.how_it_works_title, "How It Works")}
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              {translateEditable(content?.how_it_works_subtitle, "Three simple steps from idea to publish-ready social media content.")}
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {STEPS.map((step, i) => (
              <motion.div
                key={step.number}
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, margin: "-50px" }}
                variants={fadeUp}
                custom={i}
                className="relative"
              >
                <div
                  className="mb-3 font-display text-7xl font-black tracking-tight text-violet-400"
                >
                  {step.number}
                </div>
                <h3 className="font-display font-bold text-2xl mb-2">{t(step.title)}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {t(step.description)}
                </p>
                {i < STEPS.length - 1 && (
                  <div className="hidden md:block absolute top-8 -right-4 w-8">
                    <ArrowRight className="w-5 h-5 text-muted-foreground/30" />
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t bg-slate-50 dark:bg-transparent">
        <div className="max-w-6xl mx-auto px-6 py-20 md:py-28">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-100px" }}
            variants={fadeUp}
            custom={0}
            className="text-center mb-14"
          >
            <h2 className="font-display text-4xl md:text-5xl font-extrabold tracking-tight mb-4">
              {translateEditable(content?.testimonials_title, "Loved by Everybody")}
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              {translateEditable(content?.testimonials_subtitle, "See what our users are saying about their experience.")}
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {TESTIMONIALS.map((testimonial, i) => (
              <motion.div
                key={testimonial.name}
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, margin: "-50px" }}
                variants={fadeUp}
                custom={i}
              >
                <Card className="h-full border-border/50">
                  <CardContent className="p-6">
                    <div className="flex gap-0.5 mb-3">
                      {Array.from({ length: testimonial.stars }).map((_, j) => (
                        <Star
                          key={j}
                          className="w-4 h-4 fill-amber-300 text-amber-300"
                        />
                      ))}
                    </div>
                    <p className="text-sm leading-relaxed mb-4">"{t(testimonial.text)}"</p>
                    <div className="flex items-center gap-3">
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center text-violet-800 text-xs font-bold flex-shrink-0"
                        style={{ background: "linear-gradient(45deg, #c4b5fd, #fbcfe8, #fed7aa)" }}
                      >
                        {testimonial.name[0]}
                      </div>
                      <div>
                        <p className="text-sm font-semibold">{testimonial.name}</p>
                        <p className="text-xs text-muted-foreground">{t(testimonial.role)}</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t">
        <div className="max-w-6xl mx-auto px-6 py-20 md:py-28">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-100px" }}
            variants={fadeUp}
            custom={0}
            className="relative mx-auto max-w-4xl rounded-[2rem] border border-card-border bg-card px-8 pb-10 pt-12 text-white md:px-12 md:py-12"
          >
            <div className="relative z-10 grid grid-cols-1 md:grid-cols-[7fr_3fr] gap-4 items-center">
              <div className="text-center md:text-left">
                <h2 className="font-display text-4xl md:text-5xl font-extrabold tracking-tight mb-3">
                  {translateEditable(content?.cta_title, "Ready to Automate Your Content?")}
                </h2>
                <p className="mb-6 text-lg text-muted-foreground">
                  {translateEditable(content?.cta_subtitle, "Join thousands of marketers who create branded social media content in seconds, not hours.")}
                </p>

                <motion.div
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                  className="inline-block"
                >
                  <Button
                    variant="onBrand"
                    size="lg"
                    onClick={handleOpenSignup}
                    className="text-base px-8 font-semibold shadow-md"
                    data-testid="cta-bottom"
                  >
                    <span className="inline-flex items-center gap-2">
                      {t("Start")}
                      <ArrowRight className="w-4 h-4" />
                    </span>
                  </Button>
                </motion.div>
              </div>

              {content?.cta_image_url && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9, x: 20 }}
                  whileInView={{ opacity: 1, scale: 1, x: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.8, delay: 0.2 }}
                  className="flex justify-center md:justify-end"
                >
                  <motion.div
                    animate={prefersReducedMotion ? undefined : { y: [0, -15, 0] }}
                    transition={prefersReducedMotion ? undefined : { duration: 6, repeat: Infinity, ease: "easeInOut" }}
                  >
                    <img
                      src={content.cta_image_url}
                      alt={t("CTA Preview")}
                      className="w-full max-w-[200px] md:max-w-none md:w-[260px] lg:w-[300px] h-auto object-contain drop-shadow-[0_20px_50px_rgba(139,92,246,0.2)] -mb-28 md:-mt-16 md:-mb-24 md:-mr-20 lg:-mr-24"
                    />
                  </motion.div>
                </motion.div>
              )}
            </div>
          </motion.div>
        </div>
      </section>

      <footer className="border-t">
        <div className="max-w-6xl mx-auto px-6 py-10">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
                <Logo
                  logoUrl={content?.logo_url || settings?.logo_url || "/logo.svg"}
                  altLogoUrl={content?.alt_logo_url}
                  imageClassName="h-7 w-auto"
                  fallbackIconClassName="w-7 h-7 rounded-md"
                  fallbackSparklesClassName="w-3.5 h-3.5"
                  fallbackTextClassName="text-sm font-semibold"
                />
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
                <span>{appName}</span>
                <a
                  href={privacyHref}
                  className="transition-colors hover:text-foreground"
                  target={privacyExternal ? "_blank" : undefined}
                  rel={privacyExternal ? "noreferrer noopener" : undefined}
                >
                  {t("Privacy Policy")}
                </a>
                <a
                  href={termsHref}
                  className="transition-colors hover:text-foreground"
                  target={termsExternal ? "_blank" : undefined}
                  rel={termsExternal ? "noreferrer noopener" : undefined}
                >
                  {t("Terms of Service")}
                </a>
              </div>
            </div>
            <p className="text-center text-xs text-muted-foreground">
              &copy; {currentYear} {appName || t("This Service")}. {t("All rights reserved.")}
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
