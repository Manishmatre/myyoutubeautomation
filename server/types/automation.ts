export type PublishingMode = "manual" | "semi-automatic" | "fully-automatic";
export type VideoFormat = "short" | "long-form";
export type FormatScope = "shorts" | "long-form" | "both";
export type PrivacyStatus = "private" | "unlisted" | "public";
export type PlanId = "starter" | "creator" | "studio" | "agency";
export type BillingInterval = "monthly" | "yearly";
export type SubscriptionStatus = "trialing" | "active" | "past_due" | "canceled";

export type JobStatus =
  | "queued"
  | "rendering"
  | "ready"
  | "uploading"
  | "scheduled"
  | "published"
  | "failed";

export type PlanDefinition = {
  readonly id: PlanId;
  readonly name: string;
  readonly tagline: string;
  readonly priceMonthlyUsd: number;
  readonly priceYearlyMonthlyUsd: number;
  readonly monthlyCredits: number;
  readonly maxChannels: number;
  readonly maxDailyPublishes: number;
  readonly allowedFormats: readonly VideoFormat[];
  readonly allowFullAuto: boolean;
  readonly allowApiAndWebhooks: boolean;
  readonly badge?: string;
  readonly features: readonly string[];
};

export type CreditPackDefinition = {
  readonly id: string;
  readonly name: string;
  readonly credits: number;
  readonly priceUsd: number;
  readonly bonusLabel?: string;
};

/** Collection: users */
export type UserDoc = {
  readonly _id: string;
  readonly email: string;
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly googleId: string | null;
  readonly passwordHash: string | null;
  readonly role: "owner" | "member" | "admin";
  readonly activeWorkspaceId: string;
  readonly createdAt: string;
  readonly lastLoginAt: string;
};

/** Collection: workspaces (Multi-tenant SaaS accounts) */
export type WorkspaceDoc = {
  readonly _id: string;
  readonly name: string;
  readonly slug: string;
  readonly ownerUserId: string;
  readonly planId: PlanId;
  readonly subscriptionStatus: SubscriptionStatus;
  readonly billingInterval: BillingInterval;
  readonly creditsBalance: number;
  readonly creditsMonthlyAllowance: number;
  readonly channelsLimit: number;
  readonly dailyPublishLimit: number;
  readonly billingCustomerId: string | null;
  readonly subscriptionId: string | null;
  readonly currentPeriodEnd: string;
  readonly customDomain: string;
  readonly referralCode?: string;
  readonly referredByWorkspaceId?: string | null;
  readonly referralCount?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Collection: credit_transactions */
export type CreditTransactionDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly amount: number;
  readonly balanceAfter: number;
  readonly reason: string;
  readonly referenceId: string | null;
  readonly createdAt: string;
};

/** Collection: billing_invoices */
export type BillingInvoiceDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly invoiceNumber: string;
  readonly amountUsd: number;
  readonly currency: "USD";
  readonly status: "paid" | "open" | "void";
  readonly description: string;
  readonly planId: PlanId | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly provider: "stripe" | "sandbox" | "razorpay";
  readonly providerReference?: string;
  readonly createdAt: string;
};

/** Collection: api_keys */
export type ApiKeyDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly keyPrefix: string;
  readonly keyHash: string;
  readonly lastUsedAt: string | null;
  readonly createdAt: string;
};

/** Collection: webhook_endpoints */
export type WebhookEndpointDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly url: string;
  readonly events: readonly string[];
  readonly signingSecret: string;
  readonly enabled: boolean;
  readonly lastDeliveredAt: string | null;
  readonly lastStatusCode: number | null;
  readonly createdAt: string;
};

/** Collection: youtube_channels */
export type YoutubeChannelDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly channelId: string | null;
  readonly channelTitle: string;
  readonly profilePicture?: string | null;
  readonly customUrl?: string | null;
  readonly subscriberCount?: string | number | null;
  readonly niche: string;
  readonly language: string;
  readonly defaultFormat: VideoFormat;
  readonly dailyLimit: number;
  readonly uploadGapHours?: number;
  readonly uploadLeadMinutes?: number;
  readonly preferredStartTimeIst?: string;
  readonly defaultPrivacy?: "public" | "private" | "unlisted";
  readonly schedulingStrategy?: "fixed_gap" | "peak_hours";
  readonly uniquenessMode?: "none" | "subtle" | "boost";
  readonly autoPinComment?: boolean;
  readonly firstCommentTemplate?: string;
  readonly crossPostAccountIds?: readonly string[];
  readonly connected: boolean;
  readonly oauthEmail: string | null;
  readonly brandingColor: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Collection: youtube_tokens (Encrypted at rest, isolated per workspace + channel) */
export type YoutubeTokenDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly encryptedRefreshToken: string;
  readonly scope: string;
  readonly tokenType: string;
  readonly updatedAt: string;
};

export type SocialAccountDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly platform: "facebook" | "instagram";
  readonly accountId: string;
  readonly accountName: string;
  readonly username: string | null;
  readonly parentPageId: string | null;
  readonly oauthEmail: string | null;
  readonly encryptedAccessToken: string;
  readonly tokenExpiresAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type SocialPublishingJobDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly accountId: string;
  readonly platform: "facebook" | "instagram";
  readonly videoId: string;
  readonly title: string;
  readonly caption: string;
  readonly publishAt: string;
  readonly status: "scheduled" | "publishing" | "published" | "failed";
  readonly remotePostId: string | null;
  readonly postUrl: string | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Collection: channel_schedules */
export type ChannelScheduleDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly channelKey: string;
  readonly enabled: boolean;
  readonly timeIst: string; // HH:mm in Asia/Kolkata (+05:30)
  readonly format: VideoFormat;
  readonly compositionId: string;
  readonly category: string;
  readonly autoGenerateEnabled?: boolean;
  readonly automationPrompt?: string;
  readonly leadTimeMinutes?: number;
  readonly socialAccountIds?: readonly string[];
  readonly voice?: "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural";
  readonly updatedAt: string;
};

export type DailyAutomationRunStatus = "queued" | "writing" | "editing" | "rendering" | "scheduling" | "scheduled" | "published" | "failed";
export type DailyAutomationRunDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly runKey: string;
  readonly channelKey: string;
  readonly channelTitle: string;
  readonly storyTitle: string;
  readonly targetPublishAt: string;
  readonly status: DailyAutomationRunStatus;
  readonly currentStep: string;
  readonly projectId: string | null;
  readonly videoId: string | null;
  readonly youtubeJobId: string | null;
  readonly socialJobIds: readonly string[];
  readonly error: string | null;
  readonly attempt: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
};

/** Collection: video_projects */
export type VideoProjectDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly topic: string;
  readonly niche: string;
  readonly format: VideoFormat;
  readonly musicTrack?: "cinematic-tension.wav" | "cyber-pulse.wav" | "atlas-minimal.wav";
  readonly visualCategory?: string;
  readonly voice?: "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural";
  readonly compositionId: string;
  readonly channelKey: string;
  readonly hook: string;
  readonly script: string;
  readonly scenes: readonly {
    readonly id: string;
    readonly label: string;
    readonly visualDirection: string;
    readonly durationSec: number;
  }[];
  readonly seo: {
    readonly title: string;
    readonly description: string;
    readonly tags: readonly string[];
    readonly categoryId: string;
    readonly privacyStatus: PrivacyStatus;
    readonly publishAtIso: string | null;
  };
  readonly status: "draft" | "rendered" | "queued" | "published";
  readonly createdAt: string;
};

/** Collection: rendered_videos */
export type RenderedVideoDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly projectId: string;
  readonly compositionId: string;
  readonly format: VideoFormat;
  readonly mp4Path: string;
  readonly mp4Url: string;
  readonly cloudinaryUrl?: string | null;
  readonly cloudinaryPublicId?: string | null;
  readonly thumbnailPath: string | null;
  readonly thumbnailUrl: string | null;
  readonly fileSizeMb: number;
  readonly durationSec: number;
  readonly resolution: string;
  readonly fps: number;
  readonly renderedAt: string;
};

/** Collection: publishing_jobs */
export type PublishingJobDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly jobKey: string; // Unique idempotency key preventing duplicate uploads
  readonly channelKey: string;
  readonly projectId: string;
  readonly videoId: string;
  readonly format: VideoFormat;
  readonly status: JobStatus;
  readonly publishAt: string; // ISO-8601
  readonly metadata: {
    readonly title: string;
    readonly description: string;
    readonly tags: readonly string[];
    readonly categoryId: string;
    readonly privacyStatus: PrivacyStatus;
  };
  readonly youtubeVideoId: string | null;
  readonly youtubeUrl: string | null;
  readonly retryCount: number;
  readonly uploadProgressPct: number;
  readonly lastError: string | null;
  readonly simulated: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Collection: publishing_history */
export type PublishingHistoryDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly jobId: string;
  readonly channelKey: string;
  readonly channelTitle: string;
  readonly title: string;
  readonly format: VideoFormat;
  readonly youtubeVideoId: string;
  readonly youtubeUrl: string;
  readonly privacyStatus: PrivacyStatus;
  readonly publishAt: string | null;
  readonly publishedAt: string;
  readonly simulated: boolean;
  readonly analytics: {
    readonly views: number;
    readonly likes: number;
    readonly comments: number;
    readonly ctrPercent: number;
  };
};

/** Collection: automation_settings */
export type AutomationSettingsDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly channelMode: "single" | "multiple";
  readonly dailyProductionTarget: number;
  readonly monthlyTarget: number;
  readonly publishingMode: PublishingMode;
  readonly formatScope: FormatScope;
  readonly defaultPrivacyStatus: PrivacyStatus;
  readonly enforcePrivateUntilVerified: boolean;
  readonly schedulerRunning: boolean;
  readonly instagramCookie?: string;
  readonly instagramCookieUpdatedAt?: string;
  readonly viralAlerts?: {
    readonly telegramBotToken?: string;
    readonly telegramChatId?: string;
    readonly emailAlerts?: boolean;
    readonly milestoneThresholds?: readonly number[];
    readonly alertedVideoMilestones?: Record<string, number>;
  };
  readonly updatedAt: string;
};

/* =========================================================
   VIRALMOTIONSTUDIO V4 — AI VIDEO TRANSFORMER TYPES
   ========================================================= */

export type TransformStyle =
  | "cinematic-documentary"
  | "financial-motion"
  | "tech-futuristic"
  | "editorial-typography"
  | "maps-geography"
  | "product-explainer";

export type VideoOutputFormat = "9:16" | "16:9" | "1:1";

export type UploadedVideoMeta = {
  readonly filename: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly durationSec: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly format: string;
  readonly localPath: string;
  readonly url: string;
  readonly hasAudio: boolean;
  readonly audioSampleRate?: number;
  readonly audioChannels?: number;
};

export type TranscriptionWord = {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
};

export type TranscriptionSegment = {
  readonly id: string;
  readonly text: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly words: readonly TranscriptionWord[];
  readonly speaker?: string;
  readonly isKeyPhrase?: boolean;
};

export type DetectedScene = {
  readonly sceneIndex: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly visualSummary: string;
  readonly subjects: readonly string[];
  readonly environment: string;
  readonly cameraMotion: string;
};

export type VideoIntelligence = {
  readonly speech: {
    readonly transcriptText: string;
    readonly segments: readonly TranscriptionSegment[];
    readonly keyPhrases: readonly string[];
    readonly detectedSpeakers: readonly string[];
    readonly pauses: readonly { startSec: number; endSec: number; durationSec: number }[];
  };
  readonly visual: {
    readonly detectedScenes: readonly DetectedScene[];
  };
  readonly narrative: {
    readonly topic: string;
    readonly hook: string;
    readonly mainStory: string;
    readonly climax: string;
    readonly conclusion: string;
    readonly suggestedStyle: TransformStyle;
    readonly contentGoal: "business" | "education" | "entertainment" | "marketing";
  };
  readonly editing: {
    readonly recommendedCuts: readonly { startSec: number; endSec: number; reason: string }[];
    readonly zoomMoments: readonly { timestampSec: number; intensity: number; description: string }[];
    readonly motionOverlayMoments: readonly { timestampSec: number; style: TransformStyle; label: string }[];
    readonly transitions: readonly string[];
  };
};

export type SceneVisualLayer = {
  readonly type:
    | "original-reframed"
    | "parallax-photo"
    | "financial-chart"
    | "tech-network"
    | "map-route"
    | "kinetic-headline"
    | "product-flow";
  readonly assetUrl?: string;
  readonly heading?: string;
  readonly subtext?: string;
  readonly statValue?: string;
  readonly statLabel?: string;
  readonly chartData?: readonly { label: string; value: number; color?: string }[];
  readonly mapFocus?: { region: string; highlightName: string };
  readonly networkNodes?: readonly { id: string; label: string; active?: boolean }[];
};

export type SceneTreatment = {
  readonly id: string;
  readonly sceneIndex: number;
  readonly label: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly objective: string;
  readonly narration: string;
  readonly visualStyle: TransformStyle;
  readonly visualLayer: SceneVisualLayer;
  readonly cameraMovement: "push-in" | "pull-out" | "pan-left" | "pan-right" | "slow-drift" | "static";
  readonly transition: "cinematic-crossfade" | "depth-morph" | "light-sweep" | "slide-left" | "none";
  readonly audioCues: {
    readonly soundEffect?: string;
    readonly bgmVolume?: number;
    readonly riser?: boolean;
    readonly impact?: boolean;
  };
  readonly subtitles: {
    readonly text: string;
    readonly words?: readonly TranscriptionWord[];
  };
};

export type QualityControlCheck = {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly message: string;
  readonly severity: "info" | "warning" | "critical";
};

export type QualityControlReport = {
  readonly score: number;
  readonly status: "passed" | "warning" | "failed";
  readonly checks: readonly QualityControlCheck[];
};

export type ViralAssistantReport = {
  readonly hooks: readonly string[];
  readonly retentionPointers: readonly string[];
  readonly suggestedTitles: readonly string[];
  readonly seoDescription: string;
  readonly tags: readonly string[];
  readonly thumbnailConcept: string;
};

export type VideoTransformationDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly originalVideo: UploadedVideoMeta;
  readonly intelligence: VideoIntelligence;
  readonly creativeDirection: {
    readonly style: TransformStyle;
    readonly format: VideoOutputFormat;
    readonly durationMode: "full" | "condensed" | "highlight";
    readonly captionStyle: "kinetic-highlight" | "minimal-clean" | "editorial-serif" | "neon-pill";
    readonly musicTrack: string;
    readonly animationIntensity: "subtle" | "cinematic" | "high-energy";
    readonly preserveOriginalAudio: boolean;
    readonly generateVoiceover: boolean;
  };
  readonly storyboard: readonly SceneTreatment[];
  readonly renderStatus: "draft" | "analyzing" | "storyboard-ready" | "rendering" | "completed" | "failed";
  readonly renderProgress?: number;
  readonly outputVideoUrl?: string;
  readonly thumbnailUrl?: string;
  readonly qcReport?: QualityControlReport;
  readonly viralRecommendations?: ViralAssistantReport;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type InstagramImportDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly handle: string;
  readonly postUrl: string;
  readonly shortcode?: string;
  readonly title: string;
  readonly caption: string;
  readonly projectId: string;
  readonly channelKey: string;
  readonly scheduledPublishAt?: string;
  readonly importedAt: string;
};

export type WatchedSourceDoc = {
  readonly _id: string;
  readonly workspaceId: string;
  readonly handle: string;
  readonly channelKey: string;
  readonly intervalMinutes: number;
  readonly maxPerRun: number;
  readonly enabled: boolean;
  readonly lastCheckedAt: string | null;
  readonly lastImportedCount: number;
  readonly totalImported: number;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ViralMotionDatabase = {
  users: UserDoc[];
  workspaces: WorkspaceDoc[];
  credit_transactions: CreditTransactionDoc[];
  billing_invoices: BillingInvoiceDoc[];
  api_keys: ApiKeyDoc[];
  webhook_endpoints: WebhookEndpointDoc[];
  youtube_channels: YoutubeChannelDoc[];
  youtube_tokens: YoutubeTokenDoc[];
  social_accounts?: SocialAccountDoc[];
  social_publishing_jobs?: SocialPublishingJobDoc[];
  daily_automation_runs?: DailyAutomationRunDoc[];
  channel_schedules: ChannelScheduleDoc[];
  video_projects: VideoProjectDoc[];
  rendered_videos: RenderedVideoDoc[];
  publishing_jobs: PublishingJobDoc[];
  publishing_history: PublishingHistoryDoc[];
  automation_settings: AutomationSettingsDoc[];
  video_transformations?: VideoTransformationDoc[];
  instagram_imports?: InstagramImportDoc[];
  watched_sources?: WatchedSourceDoc[];
};
