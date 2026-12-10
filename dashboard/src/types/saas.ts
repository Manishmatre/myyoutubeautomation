import type {
  AutomationSettingsDoc,
  BillingInvoiceDoc,
  ChannelScheduleDoc,
  DailyAutomationRunDoc,
  CreditPackDefinition,
  CreditTransactionDoc,
  PlanDefinition,
  PublishingHistoryDoc,
  PublishingJobDoc,
  RenderedVideoDoc,
  VideoProjectDoc,
  WatchedSourceDoc,
  WebhookEndpointDoc,
  WorkspaceDoc,
  YoutubeChannelDoc,
} from "../../../server/types/automation";

export type SafeUser = {
  _id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: "owner" | "member" | "admin";
  hasGoogleLinked: boolean;
  activeWorkspaceId: string;
  createdAt: string;
  lastLoginAt: string;
};

export type SafeApiKey = {
  _id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
};

export type AuthMeResponse =
  | {
      authenticated: false;
      oauthConfigured: boolean;
      stripeConfigured: boolean;
      appDomain: string;
      plans: PlanDefinition[];
      creditPacks: CreditPackDefinition[];
    }
  | {
      authenticated: true;
      user: SafeUser;
      platformOwner?: boolean;
      workspace: WorkspaceDoc;
      plan: PlanDefinition;
      workspaces: WorkspaceDoc[];
      oauthConfigured: boolean;
      stripeConfigured: boolean;
      appDomain: string;
      plans: PlanDefinition[];
      creditPacks: CreditPackDefinition[];
    };

export type ChannelWithToken = YoutubeChannelDoc & { hasToken: boolean; hasAnalyticsScope: boolean; hasChannelManageScope: boolean };
export type SocialAccountView = { _id: string; workspaceId: string; platform: "facebook" | "instagram"; accountId: string; accountName: string; username: string | null; parentPageId: string | null; oauthEmail: string | null; tokenExpiresAt: string | null; createdAt: string; updatedAt: string };
export type SocialJobView = { _id: string; workspaceId: string; accountId: string; platform: "facebook" | "instagram"; videoId: string; title: string; caption: string; publishAt: string; status: "scheduled" | "publishing" | "published" | "failed"; remotePostId: string | null; postUrl: string | null; lastError: string | null; createdAt: string; updatedAt: string };

export type InstagramHistoryView = {
  sources: Array<{
    handle: string;
    totalImported: number;
    channelKey: string;
    lastImportAt: string;
    videos: Array<{
      _id: string;
      title: string;
      caption: string;
      postUrl: string;
      scheduledPublishAt?: string;
      importedAt: string;
    }>;
  }>;
  totalImports: number;
};

export type StudioState = {
  oauthConfigured: boolean;
  metaConfigured: boolean;
  dailyAutomationConfigured: boolean;
  stripeConfigured: boolean;
  appDomain: string;
  workspace: WorkspaceDoc;
  user: SafeUser;
  settings: AutomationSettingsDoc;
  channels: ChannelWithToken[];
  schedules: ChannelScheduleDoc[];
  projects: VideoProjectDoc[];
  renderedVideos: RenderedVideoDoc[];
  jobs: PublishingJobDoc[];
  history: PublishingHistoryDoc[];
  socialAccounts: SocialAccountView[];
  socialPublishingJobs: SocialJobView[];
  automationRuns: DailyAutomationRunDoc[];
  instagramImports?: Array<{
    _id: string;
    handle: string;
    title: string;
    caption: string;
    postUrl: string;
    channelKey: string;
    scheduledPublishAt?: string;
    importedAt: string;
  }>;
  instagramHistory?: InstagramHistoryView;
  watchedSources?: WatchedSourceDoc[];
};

export type BillingOverview = {
  workspace: WorkspaceDoc;
  currentPlan: PlanDefinition;
  plans: PlanDefinition[];
  creditPacks: CreditPackDefinition[];
  stripeConfigured: boolean;
  invoices: BillingInvoiceDoc[];
  transactions: CreditTransactionDoc[];
};

export type DeveloperOverview = {
  keys: SafeApiKey[];
  webhooks: WebhookEndpointDoc[];
};

export type DemoVideoItem = {
  id: string;
  file: string;
  title: string;
  category: string;
  format: "short" | "long-form";
  resolution: string;
  durationSec: number;
  fps: number;
  mp4Url: string;
  thumbnailUrl: string | null;
  highlights: string[];
};

export type PublicShowcaseResponse = {
  brand: string;
  appDomain: string;
  publicAppUrl: string;
  oauthConfigured: boolean;
  stripeConfigured: boolean;
  plans: PlanDefinition[];
  creditPacks: CreditPackDefinition[];
  demoVideo: DemoVideoItem | null;
  demoVideos: DemoVideoItem[];
};
