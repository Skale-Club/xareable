import type { ComponentType } from "react";
import {
  AppSettingsTab, DashboardTab, GenerationsTab, IntegrationsTab, LandingPageTab, PostCreationTab, PricingTab, QualityTab, SeoTab, UsersTab,
} from "@/components/admin";
import { Page } from "@/components/ui/page";

const tabs: Record<string, ComponentType> = {
  dashboard: DashboardTab,
  users: UsersTab,
  generations: GenerationsTab,
  quality: QualityTab,
  landing: LandingPageTab,
  pricing: PricingTab,
  "post-creation": PostCreationTab,
  seo: SeoTab,
  settings: AppSettingsTab,
  integrations: IntegrationsTab,
  // Old addresses.
  styles: PostCreationTab,
  "token-spend": PricingTab,
  "token-spend-overview": PricingTab,
  "spend-overview": PricingTab,
  "usage-overview": PricingTab,
};

export default function AdminPage({ initialTab = "dashboard" }: { initialTab?: string }) {
  const Tab = tabs[initialTab] ?? DashboardTab;
  return <Page testId="admin-page"><Tab /></Page>;
}
