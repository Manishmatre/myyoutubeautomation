import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import multer from "multer";
import cors from "cors";
import express, { type Request, type Response } from "express";
import { CREDIT_PACKS, PLANS, getPlanDefinition } from "./config/plans";
import { provisionWorkspaceInDb, readDb, updateDb } from "./db/store";
import {
  clearSessionCookie,
  createSessionToken,
  optionalAuth,
  requireAuth,
  setSessionCookie,
  verifyOAuthState,
  type AuthenticatedRequest,
} from "./security/auth";
import {
  hashApiKey,
  hashPassword,
  verifyPassword,
} from "./security/crypto";
import { generateAiVideoProject } from "./services/aiEngine";
import { generateUploadMetadata, scoreTitleAndGenerateFirstComment } from "./services/groqMetadataService";
import {
  applyCreditPackPurchase,
  applyPlanUpgrade,
  assertChannelSlotAvailable,
  assertFormatAllowed,
  createStripeCheckoutUrl,
  getStripeSubscriptionMetadata,
  isStripeConfigured,
  verifyStripeWebhookSignature,
} from "./services/billingService";
import {
  allocateChannelScheduleSlots,
  enqueueCrossPostJobsForChannelVideo,
  enqueuePublishingJob,
  getChannelDayScheduleCounts,
  publishJobNow,
  processPublishingJob,
  startAutomationScheduler,
  toIstDateKey,
  triggerDueChannelUpload,
} from "./services/queueService";
import {
  applyWorkspaceReferralBonus,
  runWatchedSourceSync,
  sendTelegramAlert,
  splitProjectIntoViralShorts,
  startViralGrowthSchedulers,
} from "./services/viralGrowthService";
import {
  getRenderProgress,
  renderProjectVideo,
  renderThumbnailForProject,
} from "./services/renderService";
import {
  getGoogleLoginUrl,
  getYouTubeAuthUrl,
  handleGoogleLoginCallback,
  handleYouTubeOAuthCallback,
  isGoogleOAuthConfigured,
  cancelScheduledYouTubeVideo,
  describeYouTubeAuthorizationError,
  getYouTubeChannelAnalytics,
  getYouTubeChannelSettings,
  updateYouTubeChannelSettings,
  updateScheduledYouTubeVideo,
  syncYouTubeChannel,
  syncAllWorkspaceChannels,
} from "./services/youtubeService";
import { getMongoStatus } from "./db/mongoClient";
import { hydrateFromMongo, syncDbToMongo } from "./db/mongoSync";
import { getCloudinaryStatus, uploadLargeMediaToCloudinary, uploadMediaToCloudinary } from "./services/cloudinaryService";
import { startDailyAutomationRun, startDailyAutomationScheduler } from "./services/dailyAutomationService";
import { isDailyStoryAgentConfigured } from "./services/dailyStoryAgents";
import { getMetaAuthUrl, handleMetaOAuthCallback, makeSocialJob, runMetaPublishingJob } from "./services/metaService";
import { getSmtpStatus, sendEmail, sendPasswordResetEmail, sendWelcomeEmail } from "./services/emailService";
import {
  downloadAnyVideoStream,
  getInstagramCookie,
  getInstagramImportHistory,
  getInstagramImportJob,
  getImportedUrlsSet,
  getWorkspaceImportJobs,
  isValidMp4File,
  requestInstagramImportCancellation,
  resolveReelFromEmbed,
  saveInstagramCookie,
  startAsyncInstagramImport,
} from "./services/instagramService";
import { generateSmartYouTubeTitle } from "./services/titleGeneratorService";
import { createRazorpayOrder, getRazorpayStatus, verifyRazorpaySignature } from "./services/razorpayService";
import type { BillingInterval, PlanId, RenderedVideoDoc, UserDoc, VideoProjectDoc, WorkspaceDoc } from "./types/automation";

const app = express();
const PORT = Number(process.env.PORT ?? 5000);
const APP_DOMAIN = process.env.APP_DOMAIN || "myytstudio.arionextech.in";
const ADMIN_DOMAIN = process.env.ADMIN_DOMAIN?.trim().toLowerCase() || "";
let serverReady = false;
const INCOMING_DIR = path.resolve(process.cwd(), "data", "incoming");
try {
  fs.mkdirSync(INCOMING_DIR, { recursive: true });
} catch { /* directory already exists */ }

function safeMoveFileSync(source: string, destination: string): void {
  try {
    fs.renameSync(source, destination);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "EXDEV") {
      fs.copyFileSync(source, destination);
      try {
        fs.unlinkSync(source);
      } catch {
        // Source already removed or unlinked
      }
    } else {
      throw err;
    }
  }
}
const incomingVideoUpload = multer({
  dest: INCOMING_DIR,
  limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 200 },
  fileFilter: (_req, file, callback) => {
    if (file.fieldname === "thumbnails" || file.fieldname === "thumbnail" || file.fieldname === "analysisFrames") {
      callback(null, file.mimetype === "image/jpeg");
      return;
    }
    const extension = path.extname(file.originalname).toLowerCase();
    const supported = new Set([".mp4", ".mov", ".m4v", ".webm"]);
    if (!supported.has(extension) || !["video/mp4", "video/quicktime", "video/webm", "application/octet-stream"].includes(file.mimetype)) {
      callback(new Error("Upload MP4, MOV, M4V, or WebM videos only."));
      return;
    }
    callback(null, true);
  },
});
const incomingThumbnailUpload = multer({
  dest: INCOMING_DIR,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype !== "image/jpeg") {
      callback(new Error("Use a JPG/JPEG thumbnail image."));
      return;
    }
    callback(null, true);
  },
});

app.set("trust proxy", 1);

// Basic security headers for SaaS deployment behind TLS proxy
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

const allowedOrigins = new Set(
  (
    process.env.CORS_ORIGINS ||
    `https://${APP_DOMAIN},https://MyYTStudio.toolio.tech,http://localhost:5173,http://localhost:5000`
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const allowedChromeExtensionOrigins = new Set(
  (process.env.CHROME_EXTENSION_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => /^chrome-extension:\/\/[a-p]{32}$/.test(origin)),
);

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin) || allowedChromeExtensionOrigins.has(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    credentials: true,
  }),
);

// Stripe Webhook requires raw body BEFORE express.json()
app.post(
  "/api/billing/webhook/stripe",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : JSON.stringify(req.body);
    const sig = String(req.headers["stripe-signature"] ?? "");
    if (!isStripeConfigured() || !verifyStripeWebhookSignature(rawBody, sig)) {
      res.status(400).send("Invalid Stripe signature");
      return;
    }

    try {
      const event = JSON.parse(rawBody) as {
        id?: string;
        type: string;
        data?: {
          object?: {
            id?: string;
            payment_status?: string;
            subscription?: string | { id?: string } | null;
            billing_reason?: string;
            metadata?: Record<string, string>;
          };
        };
      };
      if (event.type === "checkout.session.completed") {
        const meta = event.data?.object?.metadata ?? {};
        const workspaceId = meta.workspaceId;
        const session = event.data?.object;
        const paid = session?.payment_status === "paid";
        const paymentReference = session?.id ? `stripe-checkout:${session.id}` : event.id ? `stripe-event:${event.id}` : undefined;
        const sessionSubscription = session?.subscription;
        const subscriptionId = typeof sessionSubscription === "string" ? sessionSubscription : sessionSubscription?.id;
        if (paid && workspaceId && meta.kind === "plan" && meta.planId) {
          applyPlanUpgrade({
            workspaceId,
            planId: meta.planId as PlanId,
            billingInterval: (meta.billingInterval as BillingInterval) || "monthly",
            provider: "stripe",
            subscriptionId,
            paymentReference,
          });
        } else if (paid && workspaceId && meta.kind === "credits" && meta.packId) {
          applyCreditPackPurchase({
            workspaceId,
            packId: meta.packId,
            provider: "stripe",
            paymentReference,
          });
        }
      } else if (event.type === "invoice.paid" && event.data?.object?.billing_reason === "subscription_cycle") {
        const invoice = event.data!.object! as {
          id?: string;
          subscription?: string | { id?: string } | null;
          parent?: { subscription_details?: { subscription?: string | { id?: string } | null } };
        };
        const subscriptionValue = invoice.subscription ?? invoice.parent?.subscription_details?.subscription;
        const subscriptionId = typeof subscriptionValue === "string" ? subscriptionValue : subscriptionValue?.id;
        if (!subscriptionId || !invoice.id) throw new Error("Stripe renewal invoice is missing its subscription or invoice ID.");
        const meta = await getStripeSubscriptionMetadata(subscriptionId);
        if (meta.workspaceId && meta.planId && PLANS[meta.planId as PlanId]) {
          applyPlanUpgrade({
            workspaceId: meta.workspaceId,
            planId: meta.planId as PlanId,
            billingInterval: (meta.billingInterval as BillingInterval) || "monthly",
            provider: "stripe",
            subscriptionId,
            paymentReference: `stripe-invoice:${invoice.id}`,
          });
        }
      }
      res.json({ received: true });
    } catch (err) {
      res.status(400).send(err instanceof Error ? err.message : "Webhook error");
    }
  },
);

app.use(express.json({ limit: "25mb" }));

function cleanBaseName(filePath: string): string {
  return filePath.replace(/\\/g, "/").split("/").pop() || "";
}

function sendFallbackThumbnailSvg(res: Response, title = "Video Preview"): void {
  const safeTitle = title.replace(/[<>&"]/g, "").slice(0, 42);
  res.setHeader("Content-Type", "image/svg+xml");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).send(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0b0e1d"/>
      <stop offset="100%" stop-color="#1b1734"/>
    </linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#bg)"/>
  <circle cx="320" cy="160" r="40" fill="#8b5cf6" fill-opacity="0.25"/>
  <polygon points="312,144 336,160 312,176" fill="#a78bfa"/>
  <text x="320" y="235" fill="#94a3b8" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="14" font-weight="500" text-anchor="middle">${safeTitle}</text>
</svg>`);
}

app.use("/media/out", express.static(path.resolve(process.cwd(), "out")));

// Fallback for missing static thumbnails in /media/out/thumbnails/* to prevent browser 404s
app.get("/media/out/thumbnails/:file", (req, res) => {
  const fileName = cleanBaseName(req.params.file);
  const outThumb = path.resolve(process.cwd(), "out", "thumbnails", fileName);
  if (fs.existsSync(outThumb)) {
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.sendFile(outThumb);
    return;
  }
  sendFallbackThumbnailSvg(res, fileName.replace(/\.[^.]+$/, ""));
});

// Lightweight sliding-window rate limiter on auth endpoints
const authAttempts = new Map<string, number[]>();
function rateLimitAuth(req: Request, res: Response, next: () => void): void {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const recent = (authAttempts.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= 60) {
    res.status(429).json({ error: "Too many auth requests. Wait a few minutes." });
    return;
  }
  recent.push(now);
  authAttempts.set(ip, recent);
  next();
}

function sanitizeUser(user: UserDoc) {
  return {
    _id: user._id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    role: user.role,
    hasGoogleLinked: Boolean(user.googleId),
    activeWorkspaceId: user.activeWorkspaceId,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function isPlatformOwner(user: UserDoc | undefined): boolean {
  const configuredOwner = process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase() ||
    process.env.OWNER_EMAIL?.trim().toLowerCase();
  return Boolean(configuredOwner && user?.email.toLowerCase() === configuredOwner);
}

function resolveSafeRedirectTarget(rawTarget: string | undefined): string {
  if (!rawTarget) return "/";
  if (rawTarget.startsWith("/") && !rawTarget.startsWith("//")) {
    return rawTarget;
  }
  try {
    const parsed = new URL(rawTarget);
    if (allowedOrigins.has(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return "/";
}

function getRequestPublicOrigin(req: Request): string {
  if (process.env.PUBLIC_APP_URL) {
    return process.env.PUBLIC_APP_URL.replace(/\/$/, "");
  }
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http");
  const host = String(req.headers["x-forwarded-host"] || req.get("host") || `localhost:${PORT}`);
  return `${proto}://${host}`;
}

// ---------------- PUBLIC & HEALTH ROUTES ----------------

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    domain: APP_DOMAIN,
    oauthConfigured: isGoogleOAuthConfigured(),
    dailyAutomationConfigured: isDailyStoryAgentConfigured(),
    stripeConfigured: isStripeConfigured(),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/ready", (_req, res) => {
  if (!serverReady) { res.status(503).json({ ready: false, reason: "Application startup or database hydration is incomplete." }); return; }
  res.json({ ready: true, timestamp: new Date().toISOString() });
});

app.get("/api/public/showcase", (req, res) => {
  const outDir = path.resolve(process.cwd(), "out");
  const thumbPng = path.join(outDir, "thumbnails", "RichestCompanies-16x9.png");
  const hasDemoThumb = fs.existsSync(thumbPng);

  const candidates = [
    {
      id: "richest-short",
      file: "RichestCompaniesCinematic.mp4",
      title: "World's Richest Companies (Cinematic)",
      category: "Business Stories · 3D Gold & Black",
      format: "short" as const,
      resolution: "1080x1920",
      durationSec: 44.47,
      highlights: ["3D Monoliths", "GDP Pillars", "Global Map Arcs", "Neural Voice + Captions"],
    },
    {
      id: "ai-hud-short",
      file: "AiAgentsHudTech-proj_ai_hud_02.mp4",
      title: "Why AI Agents Will Replace Apps",
      category: "AI & Tech · Cyberpunk HUD & 3D Core",
      format: "short" as const,
      resolution: "1080x1920",
      durationSec: 23.57,
      highlights: ["3D Wireframe Core", "SVG Agent Flow", "Live Benchmark Bars", "SFX Cues"],
    },
    {
      id: "geo-singapore-short",
      file: "GeographySingaporeAnomaly.mp4",
      title: "How One Tiny Island Out-Earned Empires",
      category: "Financial Geography · Engine A Documentary",
      format: "short" as const,
      resolution: "1080x1920",
      durationSec: 25.37,
      highlights: ["Maritime Aerials", "Strait of Malacca Arcs", "171x GDP Area Curve", "Neural Voice"],
    },
    {
      id: "workflow-explainer",
      file: "WorkflowAutomationExplainer.mp4",
      title: "Autonomous YouTube Workflow Explained (16:9)",
      category: "Product Explainer · Engine B Workflow",
      format: "long-form" as const,
      resolution: "1920x1080",
      durationSec: 33.1,
      highlights: ["10-Stage Node Graph", "Bezier Data Streams", "9:16 + 16:9 Split", "OAuth Publish"],
    },
    {
      id: "richest-longform",
      file: "RichestCompaniesLongForm.mp4",
      title: "How 5 Companies Outgrew Entire Nations (16:9)",
      category: "Long-Form Documentary · 1920×1080",
      format: "long-form" as const,
      resolution: "1920x1080",
      durationSec: 44.47,
      highlights: ["16:9 Documentary Plates", "Global Map & Split Bars", "1280×720 Thumbnail"],
    },
  ];

  const demoVideos = candidates
    .filter((item) => fs.existsSync(path.join(outDir, item.file)))
    .map((item) => ({
      ...item,
      mp4Url: `/media/out/${item.file}`,
      thumbnailUrl: hasDemoThumb ? "/media/out/thumbnails/RichestCompanies-16x9.png" : null,
      fps: 30,
    }));

  res.json({
    brand: "MyYTStudio",
    appDomain: APP_DOMAIN,
    publicAppUrl: getRequestPublicOrigin(req),
    oauthConfigured: isGoogleOAuthConfigured(),
    stripeConfigured: isStripeConfigured(),
    plans: Object.values(PLANS),
    creditPacks: CREDIT_PACKS,
    demoVideo: demoVideos[0] ?? null,
    demoVideos,
  });
});

// ---------------- SAAS AUTH ROUTES (GOOGLE SSO + EMAIL) ----------------

app.get("/api/auth/me", optionalAuth, (req: AuthenticatedRequest, res) => {
  if (!req.authUser || !req.workspace) {
    res.json({
      authenticated: false,
      oauthConfigured: isGoogleOAuthConfigured(),
      stripeConfigured: isStripeConfigured(),
      appDomain: APP_DOMAIN,
      plans: Object.values(PLANS),
      creditPacks: CREDIT_PACKS,
    });
    return;
  }

  const db = readDb();
  const workspaces = db.workspaces.filter(
    (w) => w.ownerUserId === req.authUser!._id,
  );

  res.json({
    authenticated: true,
    user: sanitizeUser(req.authUser),
    platformOwner: isPlatformOwner(req.authUser),
    workspace: req.workspace,
    plan: getPlanDefinition(req.workspace.planId),
    workspaces,
    oauthConfigured: isGoogleOAuthConfigured(),
    stripeConfigured: isStripeConfigured(),
    appDomain: APP_DOMAIN,
    plans: Object.values(PLANS),
    creditPacks: CREDIT_PACKS,
  });
});

app.get("/api/auth/google/start", (req, res) => {
  const returnTo = resolveSafeRedirectTarget(
    typeof req.query.returnTo === "string" ? req.query.returnTo : "/",
  );
  const result = getGoogleLoginUrl(returnTo);
  if (req.query.redirect === "1") {
    if (!result.configured) {
      res.status(503).send("Google OAuth is not configured on this server.");
      return;
    }
    res.redirect(result.authUrl);
    return;
  }
  res.json(result);
});


async function handleUnifiedGoogleOAuthCallback(req: Request, res: Response) {
  const code = String(req.query.code ?? "");
  const rawState = String(req.query.state ?? "");
  const oauthError = String(req.query.error ?? "");

  if (oauthError) {
    res.status(400).send(`Google OAuth cancelled or denied: ${oauthError}`);
    return;
  }
  if (!code) {
    res.status(400).send("Missing OAuth authorization code");
    return;
  }

  const verifiedState = rawState ? verifyOAuthState(rawState) : null;

  try {
    if (verifiedState?.purpose === "login") {
      const loginResult = await handleGoogleLoginCallback(code, verifiedState);
      setSessionCookie(req, res, loginResult.sessionToken);
      const target = resolveSafeRedirectTarget(loginResult.returnTo);
      res.redirect(target);
      return;
    }

    // YouTube Channel connection flow (either signed state or legacy channelKey)
    const channelKey =
      verifiedState?.purpose === "youtube"
        ? verifiedState.channelKey || "channel_A"
        : rawState || "channel_A";
    const workspaceId =
      verifiedState?.purpose === "youtube" && verifiedState.workspaceId
        ? verifiedState.workspaceId
        : "ws_founder";

    const info = await handleYouTubeOAuthCallback(code, channelKey, workspaceId);
    const returnUrl = `${process.env.PUBLIC_APP_URL?.replace(/\/$/, "") ?? "http://localhost:5173"}/app/channels`;
    res.send(
      `<html><body style="font-family:Inter,sans-serif;background:#090B18;color:#F8FAFC;padding:48px;max-width:560px;margin:auto;">
        <meta http-equiv="refresh" content="2;url=${returnUrl}">
        <div style="border:1px solid rgba(167,139,250,0.34);border-radius:16px;padding:28px;background:#151832;">
          <div style="color:#22D3EE;font-weight:700;font-size:13px;letter-spacing:0.08em;">YOUTUBE CHANNEL CONNECTED</div>
          <h2 style="margin:10px 0 8px;color:#A78BFA;">${info.channels.length} YouTube channel${info.channels.length === 1 ? "" : "s"} connected</h2>
          <p style="color:#9299B0;font-size:14px;line-height:1.6;">Your selected Google account’s available channels are now linked to this workspace.</p>
          <p style="color:#9299B0;font-size:13px;">Returning you to your connected channels… <a style="color:#A78BFA" href="${returnUrl}">Continue now</a></p>
        </div>
      </body></html>`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Google OAuth] Callback failed:", msg);
    const fallback = getRequestPublicOrigin(req);
    const returnTo = verifiedState?.returnTo || fallback;
    let target: URL;
    try { target = new URL(returnTo, fallback); } catch { target = new URL(fallback); }
    target.pathname = "/login";
    target.searchParams.set("authError", msg.slice(0, 240));
    res.redirect(resolveSafeRedirectTarget(target.toString()));
  }
}

app.get("/api/meta/oauth/callback", async (req: Request, res: Response) => {
  const code = String(req.query.code ?? "");
  const state = verifyOAuthState(String(req.query.state ?? ""));
  const oauthError = String(req.query.error_description ?? req.query.error ?? "");
  if (oauthError) { res.status(400).send(`Meta authorization was cancelled or denied: ${oauthError}`); return; }
  if (!code || state?.purpose !== "meta" || !state.workspaceId || !state.userId) { res.status(400).send("Invalid or expired Meta authorization state. Return to Social accounts and reconnect."); return; }
  const ownsWorkspace = readDb().workspaces.some((workspace) => workspace._id === state.workspaceId && workspace.ownerUserId === state.userId);
  if (!ownsWorkspace) { res.status(403).send("This Meta connection state does not match the workspace owner."); return; }
  try {
    const count = await handleMetaOAuthCallback(code, state);
    const returnUrl = `${process.env.PUBLIC_APP_URL?.replace(/\/$/, "") ?? "http://localhost:5173"}/app/channels?meta=connected`;
    res.send(`<html><body style="font-family:Arial;background:#0b1020;color:#fff;padding:48px"><h2>Meta accounts connected</h2><p>${count} Facebook Page and linked Instagram destination(s) found.</p><a href="${returnUrl}" style="color:#9b8cff">Return to Social accounts</a><script>setTimeout(()=>location.href=${JSON.stringify(returnUrl)},1600)</script></body></html>`);
  } catch (error) { res.status(502).send(`Meta connection failed: ${error instanceof Error ? error.message : String(error)}`); }
});

app.get("/api/auth/google/callback", handleUnifiedGoogleOAuthCallback);
app.get("/api/youtube/oauth/callback", handleUnifiedGoogleOAuthCallback);

app.post("/api/auth/register", rateLimitAuth, (req, res) => {
  const { email, password, name, referralCode } = req.body as {
    email?: string;
    password?: string;
    name?: string;
    referralCode?: string;
  };
  const cleanEmail = email?.trim().toLowerCase() ?? "";
  const cleanName = name?.trim() || cleanEmail.split("@")[0] || "Creator";
  if (!cleanEmail || !cleanEmail.includes("@")) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }
  if (!password || password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters." });
    return;
  }

  const existing = readDb().users.find((u) => u.email === cleanEmail);
  if (existing) {
    res.status(409).json({ error: "An account with that email already exists." });
    return;
  }

  const nowIso = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
  const passwordHash = hashPassword(password);
  let createdUser!: UserDoc;
  let createdWorkspace!: WorkspaceDoc;

  updateDb((db) => {
    createdWorkspace = provisionWorkspaceInDb(db, {
      userId,
      name: cleanName,
      email: cleanEmail,
    });
    createdUser = {
      _id: userId,
      email: cleanEmail,
      name: cleanName,
      avatarUrl: null,
      googleId: null,
      passwordHash,
      role: "owner",
      activeWorkspaceId: createdWorkspace._id,
      createdAt: nowIso,
      lastLoginAt: nowIso,
    };
    db.users.push(createdUser);
  });

  if (referralCode) {
    applyWorkspaceReferralBonus(createdWorkspace._id, referralCode);
    const refreshedWs = readDb().workspaces.find((w) => w._id === createdWorkspace._id);
    if (refreshedWs) createdWorkspace = refreshedWs;
  }

  const token = createSessionToken(createdUser._id, createdWorkspace._id);
  setSessionCookie(req, res, token);
  void sendWelcomeEmail(cleanEmail, cleanName);
  res.status(201).json({
    user: sanitizeUser(createdUser),
    workspace: createdWorkspace,
    token,
  });
});

app.post("/api/auth/login", rateLimitAuth, (req, res) => {
  const { email, password } = req.body as {
    email?: string;
    password?: string;
  };
  const cleanEmail = email?.trim().toLowerCase() ?? "";
  const db = readDb();
  const user = db.users.find((u) => u.email === cleanEmail);
  if (!user || !user.passwordHash || !verifyPassword(password ?? "", user.passwordHash)) {
    res.status(401).json({
      error: "Invalid email or password (or sign in with Google if your account uses Google SSO).",
    });
    return;
  }

  const workspace =
    db.workspaces.find((w) => w._id === user.activeWorkspaceId) ??
    db.workspaces.find((w) => w.ownerUserId === user._id);
  if (!workspace) {
    res.status(500).json({ error: "Workspace missing for account" });
    return;
  }

  updateDb((draft) => {
    const idx = draft.users.findIndex((u) => u._id === user._id);
    if (idx >= 0) {
      draft.users[idx] = {
        ...draft.users[idx],
        lastLoginAt: new Date().toISOString(),
      };
    }
  });

  const token = createSessionToken(user._id, workspace._id);
  setSessionCookie(req, res, token);
  res.json({
    user: sanitizeUser(user),
    workspace,
    token,
  });
});

const passwordResetStore = new Map<string, { code: string; expiresAt: number }>();

app.post("/api/auth/forgot-password", rateLimitAuth, async (req, res) => {
  const cleanEmail = String((req.body as { email?: string })?.email ?? "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }
  const db = readDb();
  const user = db.users.find((u) => u.email === cleanEmail);
  if (!user) {
    // Do not disclose account existence; return generic success
    res.json({ success: true, message: "If an account exists for that email, a 6-digit verification code has been sent." });
    return;
  }

  const smtp = await getSmtpStatus();
  if (!smtp.configured) {
    res.status(503).json({
      error: "Email delivery (SMTP) is not configured on this server yet. Contact the administrator or sign in with Google.",
    });
    return;
  }

  const code = String(crypto.randomInt(100000, 999999));
  passwordResetStore.set(cleanEmail, {
    code,
    expiresAt: Date.now() + 15 * 60_000,
  });

  const sent = await sendPasswordResetEmail(cleanEmail, user.name, code);
  if (!sent.success) {
    res.status(502).json({ error: `Could not send reset email: ${sent.error || "SMTP error"}` });
    return;
  }

  res.json({
    success: true,
    message: "We sent a 6-digit password reset code to your email address.",
  });
});

app.post("/api/auth/reset-password", rateLimitAuth, (req, res) => {
  const { email, code, newPassword } = (req.body ?? {}) as {
    email?: string;
    code?: string;
    newPassword?: string;
  };
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  const cleanCode = String(code ?? "").trim();
  if (!cleanEmail || !cleanCode) {
    res.status(400).json({ error: "Email and verification code are required." });
    return;
  }
  if (!newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "New password must be at least 8 characters." });
    return;
  }

  const record = passwordResetStore.get(cleanEmail);
  if (!record || record.code !== cleanCode || Date.now() > record.expiresAt) {
    res.status(400).json({ error: "Invalid or expired reset code. Request a new code and try again." });
    return;
  }

  const db = readDb();
  const userIdx = db.users.findIndex((u) => u.email === cleanEmail);
  if (userIdx < 0) {
    res.status(404).json({ error: "Account not found." });
    return;
  }

  const nextHash = hashPassword(newPassword);
  updateDb((draft) => {
    const idx = draft.users.findIndex((u) => u.email === cleanEmail);
    if (idx >= 0) {
      draft.users[idx] = { ...draft.users[idx], passwordHash: nextHash };
    }
  });
  passwordResetStore.delete(cleanEmail);

  res.json({ success: true, message: "Password updated successfully. You can now sign in." });
});

app.post("/api/auth/logout", (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.patch("/api/workspaces/current", requireAuth, (req: AuthenticatedRequest, res) => {
  const { name } = req.body as { name?: string };
  if (!name?.trim()) {
    res.status(400).json({ error: "Workspace name is required" });
    return;
  }
  let updated!: WorkspaceDoc;
  updateDb((db) => {
    const idx = db.workspaces.findIndex((w) => w._id === req.workspaceId);
    if (idx >= 0) {
      updated = {
        ...db.workspaces[idx],
        name: name.trim(),
        updatedAt: new Date().toISOString(),
      };
      db.workspaces[idx] = updated;
    }
  });
  res.json(updated);
});

// ---------------- BILLING, PLANS & CREDITS ROUTES ----------------

app.get("/api/billing/overview", requireAuth, (req: AuthenticatedRequest, res) => {
  const db = readDb();
  const workspaceId = req.workspaceId!;
  const workspace = db.workspaces.find((w) => w._id === workspaceId)!;

  res.json({
    workspace,
    currentPlan: getPlanDefinition(workspace.planId),
    plans: Object.values(PLANS),
    creditPacks: CREDIT_PACKS,
    stripeConfigured: isStripeConfigured(),
    invoices: db.billing_invoices.filter((i) => i.workspaceId === workspaceId),
    transactions: db.credit_transactions
      .filter((t) => t.workspaceId === workspaceId)
      .slice(0, 40),
  });
});

app.post("/api/billing/checkout", requireAuth, async (req: AuthenticatedRequest, res) => {
  const {
    planId = "creator",
    billingInterval = "monthly",
  } = req.body as {
    planId?: PlanId;
    billingInterval?: BillingInterval;
  };

  if (!PLANS[planId]) {
    res.status(400).json({ error: `Unknown planId: ${planId}` });
    return;
  }

  try {
    const plan = getPlanDefinition(planId);
    if (plan.id === "starter") {
      const current = req.workspace!;
      if (current.planId !== "starter") {
        res.status(409).json({ error: "To downgrade a paid subscription, cancel it in your billing provider first. Your paid plan remains active through the current billing period." });
        return;
      }
      res.json({ mode: "free", workspace: current });
      return;
    }
    if (!isStripeConfigured()) {
      res.status(503).json({ error: "Paid plan checkout is unavailable until live Stripe keys and the production webhook are configured. No plan or credits were changed." });
      return;
    }
    const origin = getRequestPublicOrigin(req);
    const amountUsd =
      billingInterval === "yearly"
        ? plan.priceYearlyMonthlyUsd * 12
        : plan.priceMonthlyUsd;

    {
      const checkoutUrl = await createStripeCheckoutUrl({
        workspaceId: req.workspaceId!,
        userEmail: req.authUser!.email,
        mode: "subscription",
        itemId: plan.id,
        amountUsd,
        label: `MyYTStudio ${plan.name} (${billingInterval})`,
        successUrl: `${origin}/?billing=success`,
        cancelUrl: `${origin}/?billing=cancel`,
        metadata: {
          kind: "plan",
          workspaceId: req.workspaceId!,
          planId: plan.id,
          billingInterval,
        },
      });
      if (!checkoutUrl) {
        res.status(503).json({ error: "Stripe did not create a checkout session. No plan or credits were changed." });
        return;
      }
      res.json({ mode: "stripe", checkoutUrl });
      return;
    }
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/billing/credits/topup", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { packId = "pack_50" } = req.body as { packId?: string };
  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) {
    res.status(400).json({ error: "Invalid credit pack ID" });
    return;
  }

  try {
    if (!isStripeConfigured()) {
      res.status(503).json({ error: "Credit purchases are unavailable until live Stripe keys and the production webhook are configured. No credits were added." });
      return;
    }
    {
      const origin = getRequestPublicOrigin(req);
      const checkoutUrl = await createStripeCheckoutUrl({
        workspaceId: req.workspaceId!,
        userEmail: req.authUser!.email,
        mode: "payment",
        itemId: pack.id,
        amountUsd: pack.priceUsd,
        label: `MyYTStudio ${pack.name}`,
        successUrl: `${origin}/?billing=success`,
        cancelUrl: `${origin}/?billing=cancel`,
        metadata: {
          kind: "credits",
          workspaceId: req.workspaceId!,
          packId: pack.id,
        },
      });
      if (!checkoutUrl) {
        res.status(503).json({ error: "Stripe did not create a checkout session. No credits were added." });
        return;
      }
      res.json({ mode: "stripe", checkoutUrl });
      return;
    }
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/billing/razorpay/order", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { planId, packId } = req.body as {
    planId?: PlanId;
    packId?: string;
  };

  try {
    if (planId) {
      res.status(400).json({ error: "Plan subscriptions must use Stripe Checkout so renewals and monthly plan credits stay synchronized. Razorpay supports one-time credit packs only." });
      return;
    }
    if (process.env.NODE_ENV === "production" && getRazorpayStatus().mode !== "live") {
      res.status(503).json({ error: "Only live Razorpay keys are accepted in production. No plan or credits were changed." });
      return;
    }
    let amountUsd = 0;
    let label = "";

    if (packId) {
      const pack = CREDIT_PACKS.find((p) => p.id === packId);
      if (!pack) {
        res.status(400).json({ error: "Invalid pack ID" });
        return;
      }
      amountUsd = pack.priceUsd;
      label = `MyYTStudio ${pack.name}`;
    } else {
      res.status(400).json({ error: "Missing planId or packId" });
      return;
    }

    // Convert USD to estimated INR (e.g. 1 USD ~ 87 INR) for Razorpay INR processing
    const amountInr = Math.max(1, Math.round(amountUsd * 87));
    const receipt = `rcpt_${Date.now().toString(36)}`;

    const rzpOrder = await createRazorpayOrder({
      amountInr,
      receipt,
      notes: {
        workspaceId: req.workspaceId!,
        userEmail: req.authUser!.email,
        item: label,
      },
    });

    if (!rzpOrder.success) {
      res.status(502).json({ error: rzpOrder.error || "Razorpay could not create a live payment order. No plan or credits were changed." });
      return;
    }

    res.json({
      mode: "razorpay",
      orderId: rzpOrder.orderId,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      keyId: rzpOrder.keyId,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/billing/razorpay/verify", requireAuth, async (req: AuthenticatedRequest, res) => {
  const {
    orderId,
    paymentId,
    signature,
    planId,
    packId,
    billingInterval = "monthly",
  } = req.body as {
    orderId: string;
    paymentId: string;
    signature: string;
    planId?: PlanId;
    packId?: string;
    billingInterval?: BillingInterval;
  };

  if (process.env.NODE_ENV === "production" && getRazorpayStatus().mode !== "live") {
    res.status(503).json({ error: "Only live Razorpay keys are accepted in production." });
    return;
  }

  if (planId) {
    res.status(400).json({ error: "Razorpay plan activation is disabled. Use Stripe subscription checkout so plan renewals and credits stay in sync." });
    return;
  }

  const valid = verifyRazorpaySignature({ orderId, paymentId, signature });
  if (!valid) {
    res.status(400).json({ error: "Invalid Razorpay payment signature." });
    return;
  }

  try {
    if (planId && PLANS[planId]) {
      const result = applyPlanUpgrade({
        workspaceId: req.workspaceId!,
        planId,
        billingInterval,
        provider: "razorpay",
        paymentReference: `razorpay-payment:${paymentId}`,
      });
      res.json({ ok: true, workspace: result.workspace, invoice: result.invoice });
    } else if (packId) {
      const result = applyCreditPackPurchase({
        workspaceId: req.workspaceId!,
        packId,
        provider: "razorpay",
        paymentReference: `razorpay-payment:${paymentId}`,
      });
      res.json({ ok: true, workspace: result.workspace, invoice: result.invoice });
    } else {
      res.status(400).json({ error: "Missing plan or pack target." });
    }
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ---------------- DEVELOPER API KEYS & WEBHOOKS ----------------

app.get("/api/developer/keys", requireAuth, (req: AuthenticatedRequest, res) => {
  const db = readDb();
  const keys = db.api_keys
    .filter((k) => k.workspaceId === req.workspaceId)
    .map((k) => ({
      _id: k._id,
      workspaceId: k.workspaceId,
      name: k.name,
      keyPrefix: k.keyPrefix,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
    }));
  const webhooks = db.webhook_endpoints.filter(
    (w) => w.workspaceId === req.workspaceId,
  );
  res.json({ keys, webhooks });
});

app.post("/api/developer/keys", requireAuth, (req: AuthenticatedRequest, res) => {
  const { name = "Production Automation Key" } = req.body as { name?: string };
  const plan = getPlanDefinition(req.workspace!.planId);
  if (!plan.allowApiAndWebhooks) {
    res.status(403).json({
      error: "REST API keys require Creator Pro or Agency Scale. Upgrade in Billing & Plans.",
    });
    return;
  }

  const rawKey = `vms_live_${crypto.randomBytes(24).toString("hex")}`;
  const doc = {
    _id: `key_${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: req.workspaceId!,
    name: name.trim() || "API Key",
    keyPrefix: rawKey.slice(0, 16),
    keyHash: hashApiKey(rawKey),
    lastUsedAt: null,
    createdAt: new Date().toISOString(),
  };

  updateDb((db) => {
    db.api_keys.unshift(doc);
  });

  const safeDoc = {
    _id: doc._id,
    workspaceId: doc.workspaceId,
    name: doc.name,
    keyPrefix: doc.keyPrefix,
    lastUsedAt: doc.lastUsedAt,
    createdAt: doc.createdAt,
  };
  res.status(201).json({ apiKey: safeDoc, rawKey });
});

app.delete("/api/developer/keys/:id", requireAuth, (req: AuthenticatedRequest, res) => {
  updateDb((db) => {
    db.api_keys = db.api_keys.filter(
      (k) => !(k._id === req.params.id && k.workspaceId === req.workspaceId),
    );
  });
  res.json({ ok: true });
});

app.post("/api/developer/webhooks", requireAuth, (req: AuthenticatedRequest, res) => {
  const { url, events = ["video.rendered", "video.published"] } = req.body as {
    url?: string;
    events?: string[];
  };
  const plan = getPlanDefinition(req.workspace!.planId);
  if (!plan.allowApiAndWebhooks) {
    res.status(403).json({
      error: "Webhooks require Creator Pro or Agency Scale.",
    });
    return;
  }
  if (!url?.startsWith("https://") && !url?.startsWith("http://localhost")) {
    res.status(400).json({ error: "Webhook URL must start with https://" });
    return;
  }

  const endpoint = {
    _id: `wh_${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: req.workspaceId!,
    url: url.trim(),
    events,
    signingSecret: `whsec_${crypto.randomBytes(20).toString("hex")}`,
    enabled: true,
    lastDeliveredAt: null,
    lastStatusCode: null,
    createdAt: new Date().toISOString(),
  };
  updateDb((db) => {
    db.webhook_endpoints.unshift(endpoint);
  });
  res.status(201).json(endpoint);
});

app.delete("/api/developer/webhooks/:id", requireAuth, (req: AuthenticatedRequest, res) => {
  updateDb((db) => {
    db.webhook_endpoints = db.webhook_endpoints.filter(
      (w) => !(w._id === req.params.id && w.workspaceId === req.workspaceId),
    );
  });
  res.json({ ok: true });
});

// ---------------- TENANT-SCOPED WORKSPACE AUTOMATION ROUTES ----------------

app.get("/api/state", requireAuth, (req: AuthenticatedRequest, res) => {
  const db = readDb();
  const wsId = req.workspaceId!;
  const settings = db.automation_settings.find((s) => s.workspaceId === wsId);
  const channels = db.youtube_channels.filter((c) => c.workspaceId === wsId);
  const tokens = db.youtube_tokens.filter((t) => t.workspaceId === wsId);

  const payload = {
    oauthConfigured: isGoogleOAuthConfigured(),
    metaConfigured: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET),
    stripeConfigured: isStripeConfigured(),
    appDomain: APP_DOMAIN,
    workspace: req.workspace,
    user: sanitizeUser(req.authUser!),
    settings,
    channels: channels.map((ch) => ({
      ...ch,
      hasToken: tokens.some((t) => t.channelKey === ch.channelKey),
      hasAnalyticsScope: tokens.some((t) => t.channelKey === ch.channelKey && (t.scope ?? "").includes("https://www.googleapis.com/auth/yt-analytics.readonly")),
      hasChannelManageScope: tokens.some((t) => t.channelKey === ch.channelKey && (t.scope ?? "").includes("https://www.googleapis.com/auth/youtube.force-ssl")),
    })),
    schedules: db.channel_schedules.filter((s) => s.workspaceId === wsId),
    // Strip heavy scene/script payloads on UploadedVideo items so 500+ items load near-instantly
    projects: db.video_projects
      .filter((p) => p.workspaceId === wsId)
      .map((p) =>
        p.compositionId === "UploadedVideo"
          ? { ...p, script: "", scenes: [] }
          : p,
      ),
    renderedVideos: db.rendered_videos
      .filter((v) => v.workspaceId === wsId)
      .map((video) => {
        const isGoldenLegacyThumb =
          typeof video.thumbnailPath === "string" &&
          /(?:ShortsThumbnail|LongFormThumbnail|RichestCompanies-16x9)\.png$/i.test(video.thumbnailPath);
        const isUploaded = video.compositionId === "UploadedVideo";
        const keepThumb = !isGoldenLegacyThumb && (!isUploaded || Boolean(video.thumbnailPath));
        return {
          ...video,
          mp4Path: "",
          thumbnailPath: keepThumb ? video.thumbnailPath : null,
          thumbnailUrl: keepThumb ? video.thumbnailUrl : null,
        };
      }),
    jobs: db.publishing_jobs.filter((j) => j.workspaceId === wsId),
    history: db.publishing_history.filter((h) => h.workspaceId === wsId),
    socialAccounts: (db.social_accounts || []).filter((account) => account.workspaceId === wsId).map((account) => ({ _id: account._id, workspaceId: account.workspaceId, platform: account.platform, accountId: account.accountId, accountName: account.accountName, username: account.username, parentPageId: account.parentPageId, oauthEmail: account.oauthEmail, tokenExpiresAt: account.tokenExpiresAt, createdAt: account.createdAt, updatedAt: account.updatedAt })),
    socialPublishingJobs: (db.social_publishing_jobs || []).filter((job) => job.workspaceId === wsId),
    automationRuns: [],
    instagramImports: [],
    instagramHistory: getInstagramImportHistory(wsId),
    watchedSources: (db.watched_sources || []).filter((s) => s.workspaceId === wsId),
  };

  const jsonBuffer = Buffer.from(JSON.stringify(payload), "utf8");
  const acceptEncoding = String(req.headers["accept-encoding"] ?? "");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Accept-Encoding");
  if (acceptEncoding.includes("gzip") && jsonBuffer.length > 2048) {
    res.setHeader("Content-Encoding", "gzip");
    res.send(zlib.gzipSync(jsonBuffer, { level: zlib.constants.Z_BEST_SPEED }));
  } else {
    res.send(jsonBuffer);
  }
});

app.patch("/api/settings", requireAuth, (req: AuthenticatedRequest, res) => {
  const body = req.body as Record<string, unknown>;

  let saved = null;
  updateDb((db) => {
    const idx = db.automation_settings.findIndex(
      (s) => s.workspaceId === req.workspaceId,
    );
    if (idx >= 0) {
      db.automation_settings[idx] = {
        ...db.automation_settings[idx],
        ...body,
        updatedAt: new Date().toISOString(),
      };
      saved = db.automation_settings[idx];
    }
  });
  res.json(saved);
});

app.get("/api/channels", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = readDb();
  const wsId = req.workspaceId || db.workspaces[0]?._id;
  const channels = wsId
    ? db.youtube_channels.filter((c) => c.workspaceId === wsId)
    : db.youtube_channels;
  const tokens = wsId
    ? db.youtube_tokens.filter((t) => t.workspaceId === wsId)
    : db.youtube_tokens;

  const nowIstKey = toIstDateKey(Date.now());
  const result = channels.map((c) => {
    const counts = getChannelDayScheduleCounts(c.workspaceId, c.channelKey);
    return {
      _id: c._id,
      channelKey: c.channelKey,
      channelTitle: c.channelTitle,
      channelId: c.channelId ?? null,
      profilePicture: c.profilePicture ?? null,
      customUrl: c.customUrl ?? null,
      subscriberCount: c.subscriberCount ?? null,
      niche: c.niche,
      defaultFormat: c.defaultFormat,
      dailyLimit: c.dailyLimit || 8,
      uploadGapHours: c.uploadGapHours ?? 3,
      uploadLeadMinutes: c.uploadLeadMinutes ?? 60,
      preferredStartTimeIst: c.preferredStartTimeIst ?? "09:00",
      defaultPrivacy: c.defaultPrivacy ?? "public",
      lastScheduledAt: counts.lastFutureMs > 0 ? new Date(counts.lastFutureMs).toISOString() : null,
      todayScheduledCount: counts.dayCounts.get(nowIstKey) || 0,
      connected: c.connected,
      hasToken: tokens.some((t) => t.channelKey === c.channelKey),
      oauthEmail: c.oauthEmail,
      color: c.brandingColor,
    };
  });
  res.json(result);
});


app.post("/api/channels/sync", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const result = await syncAllWorkspaceChannels(wsId);
    res.json({
      success: true,
      synced: result.synced,
      channels: result.channels,
      errors: result.errors,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to sync YouTube channels." });
  }
});

app.post("/api/channels/:channelKey/sync", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const channelKey = Array.isArray(req.params.channelKey) ? req.params.channelKey[0] : req.params.channelKey;
    const channel = await syncYouTubeChannel(wsId, channelKey);
    res.json({ success: true, channel });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to sync YouTube channel." });
  }
});

app.post("/api/channels", requireAuth, (req: AuthenticatedRequest, res) => {
  const {
    channelTitle,
    niche = "Business stories",
    defaultFormat = "short",
    timeIst = "18:00",
    brandingColor = "#F59E0B",
  } = req.body as {
    channelTitle: string;
    niche?: string;
    defaultFormat?: "short" | "long-form";
    timeIst?: string;
    brandingColor?: string;
  };

  if (!channelTitle?.trim()) {
    res.status(400).json({ error: "channelTitle is required" });
    return;
  }

  if (defaultFormat !== "short" && defaultFormat !== "long-form") {
    res.status(400).json({ error: "Choose a supported channel format." });
    return;
  }
  if (!getPlanDefinition(req.workspace!.planId).allowedFormats.includes(defaultFormat)) {
    res.status(403).json({ error: `${getPlanDefinition(req.workspace!.planId).name} does not include ${defaultFormat} video rendering. Upgrade your plan to use this format.` });
    return;
  }

  try {
    assertChannelSlotAvailable(req.workspaceId!);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }

  const channelKey = `channel_${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  updateDb((db) => {
    db.youtube_channels.push({
      _id: `ch_${crypto.randomUUID().slice(0, 6)}`,
      workspaceId: req.workspaceId!,
      channelKey,
      channelId: null,
      channelTitle: channelTitle.trim(),
      niche,
      language: "en",
      defaultFormat,
      dailyLimit: req.workspace!.dailyPublishLimit,
      connected: false,
      oauthEmail: null,
      brandingColor,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    db.channel_schedules.push({
      _id: `sched_${crypto.randomUUID().slice(0, 6)}`,
      workspaceId: req.workspaceId!,
      channelKey,
      enabled: true,
      timeIst,
      format: defaultFormat,
      compositionId:
        defaultFormat === "short"
          ? "RichestCompaniesCinematic"
          : "RichestCompaniesLongForm",
      category: "business-stories",
      updatedAt: nowIso,
    });
  });

  res.status(201).json({ channelKey });
});

app.patch("/api/channels/:channelKey", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const channelKey = String(req.params.channelKey);
  const {
    channelTitle,
    niche,
    defaultFormat,
    timeIst,
    brandingColor,
    dailyLimit,
    uploadGapHours,
    uploadLeadMinutes,
    preferredStartTimeIst,
    defaultPrivacy,
    schedulingStrategy,
    uniquenessMode,
    autoPinComment,
    firstCommentTemplate,
    crossPostAccountIds,
  } = req.body as {
    channelTitle?: string;
    niche?: string;
    defaultFormat?: "short" | "long-form";
    timeIst?: string;
    brandingColor?: string;
    dailyLimit?: number;
    uploadGapHours?: number;
    uploadLeadMinutes?: number;
    preferredStartTimeIst?: string;
    defaultPrivacy?: "public" | "private" | "unlisted";
    schedulingStrategy?: "fixed_gap" | "peak_hours";
    uniquenessMode?: "none" | "subtle" | "boost";
    autoPinComment?: boolean;
    firstCommentTemplate?: string;
    crossPostAccountIds?: string[];
  };

  const db = readDb();
  const chIdx = db.youtube_channels.findIndex(
    (c) => c.workspaceId === req.workspaceId && c.channelKey === channelKey,
  );
  if (chIdx < 0) {
    res.status(404).json({ error: "Channel not found in your workspace." });
    return;
  }

  const channelPlan = getPlanDefinition(req.workspace!.planId);
  if (defaultFormat && !channelPlan.allowedFormats.includes(defaultFormat)) {
    res.status(403).json({ error: `${channelPlan.name} does not include ${defaultFormat} video rendering.` });
    return;
  }
  const parsedDailyLimit = dailyLimit !== undefined ? Math.max(1, Math.min(channelPlan.maxDailyPublishes, Math.round(Number(dailyLimit) || 1))) : undefined;
  const parsedGapHours = uploadGapHours !== undefined ? Math.max(1, Math.min(48, Number(uploadGapHours) || 3)) : undefined;
  const parsedLeadMins = uploadLeadMinutes !== undefined ? Math.max(15, Math.min(180, Math.round(Number(uploadLeadMinutes) || 60))) : undefined;

  const nowIso = new Date().toISOString();
  updateDb((draft) => {
    const ch = draft.youtube_channels[chIdx];
    draft.youtube_channels[chIdx] = {
      ...ch,
      channelTitle: channelTitle?.trim() || ch.channelTitle,
      niche: niche || ch.niche,
      defaultFormat: defaultFormat || ch.defaultFormat,
      brandingColor: brandingColor || ch.brandingColor,
      dailyLimit: parsedDailyLimit ?? ch.dailyLimit ?? 8,
      uploadGapHours: parsedGapHours ?? ch.uploadGapHours ?? 3,
      uploadLeadMinutes: parsedLeadMins ?? ch.uploadLeadMinutes ?? 60,
      preferredStartTimeIst: preferredStartTimeIst || ch.preferredStartTimeIst || "09:00",
      defaultPrivacy: defaultPrivacy || ch.defaultPrivacy || "public",
      schedulingStrategy: schedulingStrategy || ch.schedulingStrategy || "fixed_gap",
      uniquenessMode: uniquenessMode || ch.uniquenessMode || "subtle",
      autoPinComment: autoPinComment !== undefined ? Boolean(autoPinComment) : (ch.autoPinComment ?? false),
      firstCommentTemplate: firstCommentTemplate !== undefined ? firstCommentTemplate.trim().slice(0, 500) : ch.firstCommentTemplate,
      crossPostAccountIds: Array.isArray(crossPostAccountIds) ? crossPostAccountIds.map((id) => String(id)) : ch.crossPostAccountIds,
      updatedAt: nowIso,
    };

    const schedIdx = draft.channel_schedules.findIndex(
      (s) => s.workspaceId === req.workspaceId && s.channelKey === channelKey,
    );
    if (schedIdx >= 0) {
      draft.channel_schedules[schedIdx] = {
        ...draft.channel_schedules[schedIdx],
        timeIst: preferredStartTimeIst || timeIst || draft.channel_schedules[schedIdx].timeIst,
        format: defaultFormat || draft.channel_schedules[schedIdx].format,
        updatedAt: nowIso,
      };
    }
  });

  res.json({ success: true, message: "Channel settings saved." });
});

app.delete("/api/channels/:channelKey", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const channelKey = String(req.params.channelKey);
  updateDb((draft) => {
    draft.youtube_channels = draft.youtube_channels.filter(
      (c) => !(c.workspaceId === req.workspaceId && c.channelKey === channelKey),
    );
    draft.youtube_tokens = draft.youtube_tokens.filter(
      (t) => !(t.workspaceId === req.workspaceId && t.channelKey === channelKey),
    );
    draft.channel_schedules = draft.channel_schedules.filter(
      (s) => !(s.workspaceId === req.workspaceId && s.channelKey === channelKey),
    );
  });
  res.json({ success: true, message: "Channel removed successfully." });
});

app.get("/api/youtube/oauth/start", requireAuth, (req: AuthenticatedRequest, res) => {
  const db = readDb();
  let channelKey = String(req.query.channelKey ?? "").trim();
  const userChannels = db.youtube_channels.filter((c) => c.workspaceId === req.workspaceId);

  if (!channelKey) {
    channelKey = userChannels.find((channel) => !channel.connected)?.channelKey
      || userChannels[0]?.channelKey
      || `channel_${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  }

  const ownsChannel = userChannels.some((c) => c.channelKey === channelKey);
  if (!ownsChannel) {
    try {
      assertChannelSlotAvailable(req.workspaceId!);
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : "Your plan cannot add another YouTube channel." });
      return;
    }
    // Allocate a plan-limited slot before starting OAuth.
    const nowIso = new Date().toISOString();
    updateDb((draft) => {
      draft.youtube_channels.push({
        _id: `ch_${crypto.randomUUID().slice(0, 6)}`,
        workspaceId: req.workspaceId!,
        channelKey,
        channelId: null,
        channelTitle: "New YouTube Channel",
        niche: "Business stories",
        language: "en",
        defaultFormat: "short",
        dailyLimit: getPlanDefinition(req.workspace!.planId).maxDailyPublishes,
        connected: false,
        oauthEmail: null,
        brandingColor: "#F59E0B",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      draft.channel_schedules.push({
        _id: `sched_${crypto.randomUUID().slice(0, 6)}`,
        workspaceId: req.workspaceId!,
        channelKey,
        enabled: true,
        timeIst: "18:00",
        format: "short",
        compositionId: "RichestCompaniesCinematic",
        category: "business-stories",
        autoGenerateEnabled: false,
        automationPrompt: "",
        leadTimeMinutes: 60,
        socialAccountIds: [],
        updatedAt: nowIso,
      });
    });
  }

  const result = getYouTubeAuthUrl({
    channelKey,
    workspaceId: req.workspaceId!,
    userId: req.authUser!._id,
  });
  res.json(result);
});


app.get("/api/meta/oauth/start", requireAuth, (req: AuthenticatedRequest, res) => {
  const result = getMetaAuthUrl(req.workspaceId!, req.authUser!._id);
  if (!result.configured) { res.status(503).json({ error: "Meta connection is not configured. Set META_APP_ID and META_APP_SECRET in the server environment." }); return; }
  res.json(result);
});


app.delete("/api/meta/accounts/:id", requireAuth, (req: AuthenticatedRequest, res) => {
  updateDb((db) => {
    db.social_accounts = (db.social_accounts || []).filter((account) => !(account.workspaceId === req.workspaceId && account._id === req.params.id));
  });
  res.json({ ok: true });
});

app.post("/api/social/publish", requireAuth, async (req: AuthenticatedRequest, res) => {
  const body = req.body as { accountIds?: unknown; videoId?: unknown; title?: unknown; caption?: unknown; publishAt?: unknown };
  const accountIds = Array.isArray(body.accountIds) ? [...new Set(body.accountIds.filter((id): id is string => typeof id === "string" && id.length < 160))] : [];
  const videoId = typeof body.videoId === "string" ? body.videoId : "";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 255) : "";
  const caption = typeof body.caption === "string" ? body.caption.trim().slice(0, 2200) : "";
  const publishAt = typeof body.publishAt === "string" ? new Date(body.publishAt) : new Date();
  if (!accountIds.length || !videoId || !title || !caption || !Number.isFinite(publishAt.getTime())) { res.status(400).json({ error: "Choose at least one account and video, then add a title, caption, and valid publish time." }); return; }
  const db = readDb();
  const accounts = (db.social_accounts || []).filter((account) => account.workspaceId === req.workspaceId && accountIds.includes(account._id));
  const youtubeChannels = db.youtube_channels.filter((channel) => accountIds.includes(`youtube:${channel.channelKey}`) && channel.workspaceId === req.workspaceId && channel.connected && db.youtube_tokens.some((token) => token.workspaceId === req.workspaceId && token.channelKey === channel.channelKey));
  const video = db.rendered_videos.find((item) => item.workspaceId === req.workspaceId && item._id === videoId);
  if (accounts.length + youtubeChannels.length !== accountIds.length) { res.status(403).json({ error: "One or more selected destinations are not connected to this workspace." }); return; }
  if (!video) { res.status(404).json({ error: "Select a video from this workspace's library." }); return; }
  const jobs = accounts.map((account) => makeSocialJob({ workspaceId: req.workspaceId!, accountId: account._id, platform: account.platform, videoId, title, caption, publishAt: publishAt.toISOString() }));
  updateDb((draft) => { draft.social_publishing_jobs ||= []; draft.social_publishing_jobs.unshift(...jobs); });
  const immediate = publishAt.getTime() <= Date.now() + 30_000;
  const project = db.video_projects.find((item) => item._id === video.projectId && item.workspaceId === req.workspaceId);
  if (!project) { res.status(404).json({ error: "The selected video has no library project metadata." }); return; }
  const youtubeJobs = youtubeChannels.map((channel) => enqueuePublishingJob({ workspaceId: req.workspaceId!, channelKey: channel.channelKey, projectId: project._id, videoId: video._id, publishAt: publishAt.toISOString(), metadata: { title, description: caption, privacyStatus: immediate ? "public" : "private" } }));
  if (immediate) {
    res.status(202).json({ processing: true, jobs, youtubeJobs, message: "Publishing has started. Check this queue and the YouTube calendar for progress and results." });
    void Promise.allSettled([...jobs.map((job) => runMetaPublishingJob(job._id, req.workspaceId!)), ...youtubeJobs.map((job) => publishJobNow(job._id, req.workspaceId!))]).then((results) => {
      for (const result of results) if (result.status === "rejected") console.error("[Social publisher] Immediate publish failed:", result.reason instanceof Error ? result.reason.message : result.reason);
    });
    return;
  }
  // Upload scheduled YouTube posts privately now, with YouTube's scheduled release timestamp.
  res.status(201).json({ jobs, youtubeJobs, message: "Posts added to the schedule." });
  void Promise.allSettled(youtubeJobs.map((job) => processPublishingJob(job._id, req.workspaceId!))).then((results) => {
    for (const result of results) if (result.status === "rejected") console.error("[Social publisher] Scheduled YouTube upload failed:", result.reason instanceof Error ? result.reason.message : result.reason);
  });
});

app.get("/api/youtube/channels/:channelKey/settings", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await getYouTubeChannelSettings(req.workspaceId!, String(req.params.channelKey)));
  } catch (error) {
    const authorizationError = describeYouTubeAuthorizationError(error);
    const message = authorizationError ?? (error instanceof Error ? error.message : "Unable to load YouTube channel settings.");
    res.status(authorizationError ? 401 : /reconnect|connect this/i.test(message) ? 403 : 502).json({ error: message });
  }
});

app.patch("/api/youtube/channels/:channelKey/settings", requireAuth, async (req: AuthenticatedRequest, res) => {
  const body = req.body as Record<string, unknown>;
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : "";
  const defaultLanguage = typeof body.defaultLanguage === "string" ? body.defaultLanguage.trim() : "";
  const keywords = typeof body.keywords === "string" ? body.keywords.trim() : "";
  try {
    res.json(await updateYouTubeChannelSettings({ workspaceId: req.workspaceId!, channelKey: String(req.params.channelKey), description, country, defaultLanguage, keywords }));
  } catch (error) {
    const authorizationError = describeYouTubeAuthorizationError(error);
    const message = authorizationError ?? (error instanceof Error ? error.message : "Unable to save YouTube channel settings.");
    res.status(authorizationError ? 401 : /reconnect|connect this|forbidden|insufficient/i.test(message) ? 403 : 400).json({ error: message });
  }
});

app.get("/api/youtube/channels/:channelKey/analytics", requireAuth, async (req: AuthenticatedRequest, res) => {
  const ranges: Record<string, number> = { "7d": 7, "28d": 28, "90d": 90, "365d": 365 };
  const range = String(req.query.range ?? "28d");
  if (!(range in ranges)) { res.status(400).json({ error: "Choose an analytics range of 7, 28, 90, or 365 days." }); return; }
  try {
    res.json(await getYouTubeChannelAnalytics({ workspaceId: req.workspaceId!, channelKey: String(req.params.channelKey), days: ranges[range] }));
  } catch (error) {
    const authorizationError = describeYouTubeAuthorizationError(error);
    const message = authorizationError ?? (error instanceof Error ? error.message : "Unable to load YouTube Analytics.");
    res.status(authorizationError ? 401 : /reconnect|connect this/i.test(message) ? 403 : 502).json({ error: message });
  }
});

app.patch("/api/schedules/:id", requireAuth, (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const patch = req.body as Record<string, unknown>;
  updateDb((db) => {
    const idx = db.channel_schedules.findIndex(
      (s) => s._id === id && s.workspaceId === req.workspaceId,
    );
    if (idx >= 0) {
      db.channel_schedules[idx] = {
        ...db.channel_schedules[idx],
        ...patch,
        updatedAt: new Date().toISOString(),
      };
    }
  });
  res.json({ ok: true });
});

app.patch("/api/automation/channels/:channelKey", requireAuth, (req: AuthenticatedRequest, res) => {
  const channelKey = String(req.params.channelKey);
  const body = req.body as { autoGenerateEnabled?: unknown; automationPrompt?: unknown; timeIst?: unknown; format?: unknown; leadTimeMinutes?: unknown; socialAccountIds?: unknown; voice?: unknown };
  const db = readDb();
  const workspace = db.workspaces.find((item) => item._id === req.workspaceId);
  const channel = db.youtube_channels.find((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey);
  const schedule = db.channel_schedules.find((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey);
  if (!workspace || !channel || !schedule) { res.status(404).json({ error: "Connected channel schedule not found." }); return; }
  if (typeof body.autoGenerateEnabled !== "boolean") { res.status(400).json({ error: "Choose whether daily AI automation is enabled for this channel." }); return; }
  const autoGenerateEnabled = body.autoGenerateEnabled;
  const prompt = typeof body.automationPrompt === "string" ? body.automationPrompt.trim() : "";
  const timeIst = typeof body.timeIst === "string" ? body.timeIst : "";
  const format = body.format === "long-form" ? "long-form" : body.format === "short" ? "short" : null;
  const leadTimeMinutes = Number(body.leadTimeMinutes);
  const voice = ["en-US-AriaNeural", "en-US-GuyNeural", "en-GB-SoniaNeural", "en-IN-NeerjaNeural"].includes(String(body.voice)) ? String(body.voice) as "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural" : "en-US-AriaNeural";
  const socialAccountIds = Array.isArray(body.socialAccountIds) ? [...new Set(body.socialAccountIds.filter((item): item is string => typeof item === "string"))] : [];
  if (body.autoGenerateEnabled && !isDailyStoryAgentConfigured()) { res.status(503).json({ error: "Configure GEMINI_API_KEY or GROQ_API_KEY on the server before enabling the daily AI writer and editor agents." }); return; }
  if (body.autoGenerateEnabled && (!channel.connected || !db.youtube_tokens.some((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey))) { res.status(409).json({ error: "Connect this YouTube channel before enabling automatic publishing." }); return; }
  const plan = getPlanDefinition(workspace.planId);
  if (body.autoGenerateEnabled && !plan.allowFullAuto) { res.status(403).json({ error: `${plan.name} does not include fully automatic publishing.` }); return; }
  if (body.autoGenerateEnabled && !["active", "trialing"].includes(workspace.subscriptionStatus)) { res.status(403).json({ error: "The workspace subscription must be active to run daily automation." }); return; }
  if (body.autoGenerateEnabled && !plan.allowedFormats.includes(format || "short")) { res.status(403).json({ error: `${plan.name} does not allow this video format.` }); return; }
  if (!format || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeIst) || !Number.isInteger(leadTimeMinutes) || leadTimeMinutes < 60 || leadTimeMinutes > 1440 || (body.autoGenerateEnabled && (prompt.length < 20 || prompt.length > 1200))) {
    res.status(400).json({ error: "Set a valid format, IST publishing time, 60–1,440 minute preparation window, and channel brief of 20–1,200 characters." }); return;
  }
  const permittedAccounts = (db.social_accounts || []).filter((item) => item.workspaceId === req.workspaceId && socialAccountIds.includes(item._id));
  if (permittedAccounts.length !== socialAccountIds.length) { res.status(403).json({ error: "One or more selected Meta accounts are outside this workspace." }); return; }
  if (body.autoGenerateEnabled) {
    const activeScheduleCount = db.channel_schedules.filter((item) => item.workspaceId === req.workspaceId && item.channelKey !== channelKey && item.autoGenerateEnabled).length;
    if (activeScheduleCount + 1 > Math.max(1, plan.maxDailyPublishes)) { res.status(403).json({ error: `Your ${plan.name} plan allows ${plan.maxDailyPublishes} daily channel post(s). Disable another channel or change plans.` }); return; }
  }
  updateDb((draft) => {
    const index = draft.channel_schedules.findIndex((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey);
    if (index >= 0) draft.channel_schedules[index] = { ...draft.channel_schedules[index], enabled: autoGenerateEnabled, autoGenerateEnabled, automationPrompt: prompt, timeIst, format, leadTimeMinutes, socialAccountIds, voice, updatedAt: new Date().toISOString() };
    const settingsIndex = draft.automation_settings.findIndex((item) => item.workspaceId === req.workspaceId);
    if (settingsIndex >= 0 && body.autoGenerateEnabled) draft.automation_settings[settingsIndex] = { ...draft.automation_settings[settingsIndex], schedulerRunning: true, publishingMode: "fully-automatic", updatedAt: new Date().toISOString() };
  });
  res.json({ ok: true, schedule: readDb().channel_schedules.find((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey) });
});

app.post("/api/automation/channels/:channelKey/run", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = readDb();
    const channelKey = String(req.params.channelKey);
    const schedule = db.channel_schedules.find((item) => item.workspaceId === req.workspaceId && item.channelKey === channelKey);
    const workspace = db.workspaces.find((item) => item._id === req.workspaceId);
    const plan = workspace ? getPlanDefinition(workspace.planId) : null;
    if (!schedule?.autoGenerateEnabled) { res.status(409).json({ error: "Enable and save daily automation for this channel first." }); return; }
    if (!plan?.allowFullAuto) { res.status(403).json({ error: "This workspace plan does not allow automated AI production." }); return; }
    if (!isDailyStoryAgentConfigured()) { res.status(503).json({ error: "Configure GEMINI_API_KEY or GROQ_API_KEY on the server before starting the AI agents." }); return; }
    const run = startDailyAutomationRun(req.workspaceId!, channelKey, true);
    res.status(202).json({ run, message: "The writer/editor agents have started. The completed video will be scheduled for this channel's next available daily slot." });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not start this channel's automation." });
  }
});

app.post("/api/ai/generate", requireAuth, (req: AuthenticatedRequest, res) => {
  const {
    niche = "Business stories",
    topic,
    title,
    format = "short",
    channelKey = "channel_A",
    voice = "en-US-AriaNeural",
  } = req.body as {
    niche?: string;
    topic?: string;
    title?: string;
    format?: "short" | "long-form";
    channelKey?: string;
    voice?: "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural";
  };

  if (typeof topic !== "string" || topic.trim().length < 20 || topic.length > 6000) {
    res.status(400).json({ error: "Enter a complete story brief between 20 and 6,000 characters." });
    return;
  }

  try {
    assertFormatAllowed(req.workspaceId!, format);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }

  const channels = readDb().youtube_channels.filter(
    (c) => c.workspaceId === req.workspaceId,
  );
  const resolvedChannelKey =
    channels.find((c) => c.channelKey === channelKey)?.channelKey ??
    channels[0]?.channelKey ??
    channelKey;

  const project = generateAiVideoProject({
    workspaceId: req.workspaceId!,
    niche,
    topic,
    title,
    format,
    channelKey: resolvedChannelKey,
    voice: ["en-US-AriaNeural", "en-US-GuyNeural", "en-GB-SoniaNeural", "en-IN-NeerjaNeural"].includes(voice)
      ? voice
      : "en-US-AriaNeural",
  });
  updateDb((db) => {
    db.video_projects.unshift(project);
  });
  res.status(201).json(project);
});

app.patch("/api/projects/:id/seo", requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const body = req.body as {
    title?: unknown;
    description?: unknown;
    tags?: unknown;
    publishAtIso?: unknown;
    privacyStatus?: unknown;
    channelKey?: unknown;
  };
  if (typeof body.title !== "string" || body.title.trim().length < 1 || body.title.length > 100 ||
    typeof body.description !== "string" || body.description.length > 5000 ||
    !Array.isArray(body.tags) || body.tags.some((tag) => typeof tag !== "string" || tag.length > 100) ||
    !["private", "unlisted", "public"].includes(String(body.privacyStatus))) {
    res.status(400).json({ error: "Enter a title, description, and valid tags." });
    return;
  }
  let publishAtIso: string | null = null;
  if (body.publishAtIso !== null && body.publishAtIso !== undefined && body.publishAtIso !== "") {
    const date = new Date(String(body.publishAtIso));
    if (Number.isNaN(date.getTime())) {
      res.status(400).json({ error: "Invalid schedule date & time format." });
      return;
    }
    publishAtIso = date.toISOString();
  }
  const targetChannelKey = typeof body.channelKey === "string" && body.channelKey.trim() ? body.channelKey.trim() : null;

  const seoPatch = {
    title: body.title.trim(),
    description: body.description,
    tags: body.tags.map((tag) => (tag as string).trim()).filter(Boolean).slice(0, 30),
    publishAtIso,
    privacyStatus: body.privacyStatus as "private" | "unlisted" | "public",
  };
  let updatedProject = null;
  updateDb((db) => {
    const idx = db.video_projects.findIndex(
      (p) => p._id === id && p.workspaceId === req.workspaceId,
    );
    if (idx >= 0) {
      db.video_projects[idx] = {
        ...db.video_projects[idx],
        title: seoPatch.title,
        ...(targetChannelKey ? { channelKey: targetChannelKey } : {}),
        seo: {
          ...db.video_projects[idx].seo,
          ...seoPatch,
        },
      };
      updatedProject = db.video_projects[idx];
    }

    db.publishing_jobs = db.publishing_jobs.map((job) => {
      if (job.projectId !== id || !["scheduled", "ready", "failed"].includes(job.status)) return job;
      if (job.workspaceId !== req.workspaceId) return job;
      return {
        ...job,
        ...(targetChannelKey ? { channelKey: targetChannelKey } : {}),
        metadata: {
          ...job.metadata,
          title: seoPatch.title,
          description: seoPatch.description,
          tags: seoPatch.tags,
          privacyStatus: seoPatch.privacyStatus,
        },
        publishAt: publishAtIso || job.publishAt,
        status: "scheduled",
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
    });
  });
  if (!updatedProject) {
    res.status(404).json({ error: "Project not found" });
    return;
  }
  const scheduledJob = readDb().publishing_jobs.find(
    (job) => job.workspaceId === req.workspaceId && job.projectId === id && job.youtubeVideoId && job.status === "scheduled",
  );
  if (scheduledJob) {
    try {
      await updateScheduledYouTubeVideo(scheduledJob);
    } catch (error) {
      console.warn("[YouTube Schedule] Notice updating scheduled video on YouTube:", error);
    }
  }
  res.json(updatedProject);
});

app.post("/api/projects/:id/generate-title", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const id = String(req.params.id);
    const db = readDb();
    const project = db.video_projects.find((p) => p._id === id && p.workspaceId === wsId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    const channel = db.youtube_channels.find((c) => c.channelKey === project.channelKey);
    const importDoc = db.instagram_imports?.find((imp) => imp.projectId === id);

    const newTitle = await generateSmartYouTubeTitle({
      caption: importDoc?.caption || project.script || project.hook || project.seo.description,
      existingTitle: project.title,
      topic: project.topic,
      niche: project.niche || channel?.niche,
      channelTitle: channel?.channelTitle,
      format: project.format,
    });

    let updatedProject = project;
    updateDb((draft) => {
      const idx = draft.video_projects.findIndex((p) => p._id === id && p.workspaceId === wsId);
      if (idx >= 0) {
        draft.video_projects[idx] = {
          ...draft.video_projects[idx],
          title: newTitle,
          seo: {
            ...draft.video_projects[idx].seo,
            title: newTitle,
          },
        };
        updatedProject = draft.video_projects[idx];
      }

      draft.publishing_jobs = draft.publishing_jobs.map((job) => {
        if (job.workspaceId !== wsId || job.projectId !== id) return job;
        return {
          ...job,
          metadata: {
            ...job.metadata,
            title: newTitle,
          },
          updatedAt: new Date().toISOString(),
        };
      });

      if (draft.instagram_imports) {
        const impIdx = draft.instagram_imports.findIndex((imp) => imp.projectId === id && imp.workspaceId === wsId);
        if (impIdx >= 0) {
          draft.instagram_imports[impIdx] = {
            ...draft.instagram_imports[impIdx],
            title: newTitle,
          };
        }
      }
    });

    res.json({ success: true, title: newTitle, project: updatedProject });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to generate video title." });
  }
});

app.post("/api/projects/bulk-generate-titles", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const { projectIds } = req.body as { projectIds?: string[] };
    if (!Array.isArray(projectIds) || projectIds.length === 0) {
      res.status(400).json({ error: "No projects selected for title generation." });
      return;
    }

    const db = readDb();
    const updatedTitles: Record<string, string> = {};

    for (const pid of projectIds) {
      const project = db.video_projects.find((p) => p._id === pid && p.workspaceId === wsId);
      if (!project) continue;
      const channel = db.youtube_channels.find((c) => c.channelKey === project.channelKey);
      const importDoc = db.instagram_imports?.find((imp) => imp.projectId === pid);

      const newTitle = await generateSmartYouTubeTitle({
        caption: importDoc?.caption || project.script || project.hook || project.seo.description,
        existingTitle: project.title,
        topic: project.topic,
        niche: project.niche || channel?.niche,
        channelTitle: channel?.channelTitle,
        format: project.format,
      });

      updatedTitles[pid] = newTitle;
    }

    updateDb((draft) => {
      for (const [pid, newTitle] of Object.entries(updatedTitles)) {
        const idx = draft.video_projects.findIndex((p) => p._id === pid && p.workspaceId === wsId);
        if (idx >= 0) {
          draft.video_projects[idx] = {
            ...draft.video_projects[idx],
            title: newTitle,
            seo: {
              ...draft.video_projects[idx].seo,
              title: newTitle,
            },
          };
        }
        draft.publishing_jobs = draft.publishing_jobs.map((job) => {
          if (job.workspaceId !== wsId || job.projectId !== pid) return job;
          return {
            ...job,
            metadata: {
              ...job.metadata,
              title: newTitle,
            },
            updatedAt: new Date().toISOString(),
          };
        });
        if (draft.instagram_imports) {
          const impIdx = draft.instagram_imports.findIndex((imp) => imp.projectId === pid && imp.workspaceId === wsId);
          if (impIdx >= 0) {
            draft.instagram_imports[impIdx] = {
              ...draft.instagram_imports[impIdx],
              title: newTitle,
            };
          }
        }
      }
    });

    res.json({ success: true, updatedCount: Object.keys(updatedTitles).length, titles: updatedTitles });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to bulk generate titles." });
  }
});

app.patch("/api/projects/:id/script", requireAuth, (req: AuthenticatedRequest, res) => {
  const script = (req.body as { script?: unknown }).script;
  if (typeof script !== "string" || script.trim().length < 20 || script.length > 6000) {
    res.status(400).json({ error: "The narration script must be between 20 and 6,000 characters." });
    return;
  }
  let updated: VideoProjectDoc | null = null;
  updateDb((db) => {
    const index = db.video_projects.findIndex((project) => project._id === req.params.id && project.workspaceId === req.workspaceId);
    if (index >= 0) {
      db.video_projects[index] = { ...db.video_projects[index], script: script.trim() };
      updated = db.video_projects[index];
    }
  });
  if (!updated) {
    res.status(404).json({ error: "Video project not found" });
    return;
  }
  res.json(updated);
});

app.delete("/api/projects/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
  const projectId = String(req.params.id);
  const db = readDb();
  const project = db.video_projects.find((item) => item._id === projectId && item.workspaceId === req.workspaceId);
  if (!project) { res.status(404).json({ error: "Video not found." }); return; }
  const projectJobs = db.publishing_jobs.filter((job) => job.workspaceId === req.workspaceId && job.projectId === projectId);
  if (projectJobs.some((job) => job.status === "uploading")) { res.status(409).json({ error: "This video is currently uploading. Wait for it to finish before removing it." }); return; }
  try {
    for (const job of projectJobs.filter((item) => item.status === "scheduled" && item.youtubeVideoId)) {
      await cancelScheduledYouTubeVideo(job);
    }
  } catch (error) {
    console.warn(`[Project Delete] Could not cancel on YouTube for project ${projectId}, proceeding with local deletion:`, error);
  }
  const video = db.rendered_videos.find((item) => item.workspaceId === req.workspaceId && item.projectId === projectId);
  for (const filePath of [video?.mp4Path, video?.thumbnailPath]) {
    if (!filePath) continue;
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore file delete errors
    }
  }
  updateDb((draft) => {
    draft.video_projects = draft.video_projects.filter((item) => !(item._id === projectId && item.workspaceId === req.workspaceId));
    draft.rendered_videos = draft.rendered_videos.filter((item) => !(item.projectId === projectId && item.workspaceId === req.workspaceId));
    draft.publishing_jobs = draft.publishing_jobs.filter((item) => !(item.projectId === projectId && item.workspaceId === req.workspaceId));
  });
  res.json({ ok: true });
});

app.get("/api/render/:projectId/status", requireAuth, (req: AuthenticatedRequest, res) => {
  const progress = getRenderProgress(String(req.params.projectId), req.workspaceId!);
  if (!progress) {
    res.status(404).json({ error: "Render status is not available for this project." });
    return;
  }
  res.json(progress);
});

app.post("/api/render/:projectId", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const video = await renderProjectVideo(
      String(req.params.projectId),
      req.workspaceId!,
    );
    res.json(video);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes("Insufficient render credits") || msg.includes("requires") ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.post("/api/thumbnail/:projectId", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const thumb = await renderThumbnailForProject(
      String(req.params.projectId),
      req.workspaceId!,
    );
    const scheduledJob = readDb().publishing_jobs.find((job) =>
      job.workspaceId === req.workspaceId &&
      job.projectId === req.params.projectId &&
      job.youtubeVideoId &&
      job.status === "scheduled",
    );
    if (scheduledJob) await updateScheduledYouTubeVideo(scheduledJob);
    res.json(thumb);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/publish/enqueue", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const { channelKey, projectId, videoId, publishAt } = req.body as {
      channelKey: string;
      projectId: string;
      videoId: string;
      publishAt?: string;
    };
    const scheduledAt = publishAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const job = enqueuePublishingJob({
      workspaceId: req.workspaceId!,
      channelKey,
      projectId,
      videoId,
      publishAt: scheduledAt,
    });
    enqueueCrossPostJobsForChannelVideo({
      workspaceId: req.workspaceId!,
      channelKey,
      videoId,
      title: job.metadata.title,
      caption: job.metadata.description,
      publishAt: scheduledAt,
    });
    res.status(201).json(job);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/publish/reschedule-overdue", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const workspaceId = req.workspaceId!;
  const now = Date.now();
  const db = readDb();
  const overdueByChannel = new Map<string, typeof db.publishing_jobs>();
  for (const job of db.publishing_jobs) {
    if (
      job.workspaceId !== workspaceId ||
      !["queued", "ready", "scheduled"].includes(job.status) ||
      job.youtubeVideoId ||
      job.simulated ||
      !Number.isFinite(Date.parse(job.publishAt)) ||
      Date.parse(job.publishAt) >= now
    ) continue;
    const channelJobs = overdueByChannel.get(job.channelKey) ?? [];
    channelJobs.push(job);
    overdueByChannel.set(job.channelKey, channelJobs);
  }

  if (overdueByChannel.size === 0) {
    res.json({ success: true, updatedCount: 0, message: "There are no overdue, not-yet-uploaded videos to move." });
    return;
  }

  const updatedAt = new Date().toISOString();
  const replacements = new Map<string, string>();
  for (const [channelKey, jobs] of overdueByChannel) {
    const channel = db.youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
    const intervalMinutes = Math.max(30, Math.round((channel?.uploadGapHours || 3) * 60));
    const sortedJobs = [...jobs].sort((a, b) => a.publishAt.localeCompare(b.publishAt));
    const slots = allocateChannelScheduleSlots({
      workspaceId,
      channelKey,
      count: sortedJobs.length,
      intervalMinutes,
      startMode: "after_last",
    });
    sortedJobs.forEach((job, index) => replacements.set(job._id, slots[index]));
  }

  updateDb((current) => {
    current.publishing_jobs = current.publishing_jobs.map((job) => {
      const publishAt = replacements.get(job._id);
      return publishAt ? { ...job, publishAt, status: "scheduled", retryCount: 0, uploadProgressPct: 0, lastError: null, updatedAt } : job;
    });
    const publishAtByProject = new Map(
      current.publishing_jobs
        .filter((job) => job.workspaceId === workspaceId && replacements.has(job._id))
        .map((job) => [job.projectId, job.publishAt]),
    );
    current.video_projects = current.video_projects.map((project) => {
      const publishAtIso = project.workspaceId === workspaceId ? publishAtByProject.get(project._id) : undefined;
      return publishAtIso ? { ...project, status: "queued", seo: { ...project.seo, publishAtIso } } : project;
    });
  });

  res.json({
    success: true,
    updatedCount: replacements.size,
    channels: [...overdueByChannel.keys()].length,
    message: `Moved ${replacements.size} overdue video(s) into future channel slots. They will upload within 1 hour of their new publish time.`,
  });
});

app.get("/api/auto-publisher/media/:projectId", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type, Accept");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const db = readDb();
  const projectId = String(req.params.projectId);
  const wsId = req.workspaceId;

  const video = db.rendered_videos.find((item) => item.projectId === projectId && item.workspaceId === wsId);
  if (!video) { res.status(404).json({ error: "Video not found." }); return; }
  if ((!video.mp4Path || !fs.existsSync(video.mp4Path)) && video.cloudinaryUrl) {
    res.redirect(302, video.cloudinaryUrl);
    return;
  }

  const project = db.video_projects.find((p) => p._id === projectId && p.workspaceId === wsId);

  // Multi-candidate file path resolution to withstand docker mounts, path separators, or migrations
  let filePath = video?.mp4Path || "";
  const rawBase = filePath ? cleanBaseName(filePath) : "";
  if (!filePath || !fs.existsSync(filePath)) {
    const candidatePaths = [
      path.resolve(process.cwd(), "data", "uploads", video?.workspaceId || project?.workspaceId || wsId || "ws_founder", `${projectId}.mp4`),
      path.resolve(process.cwd(), "data", "uploads", `${projectId}.mp4`),
      path.resolve(process.cwd(), "out", `${projectId}.mp4`),
      rawBase ? path.resolve(process.cwd(), "data", "uploads", video?.workspaceId || project?.workspaceId || wsId || "ws_founder", rawBase) : "",
      rawBase ? path.resolve(process.cwd(), "data", "uploads", rawBase) : "",
      rawBase ? path.resolve(process.cwd(), "out", rawBase) : "",
    ].filter(Boolean);

    for (const cand of candidatePaths) {
      if (fs.existsSync(cand)) {
        filePath = cand;
        break;
      }
    }
  }

  // Also check glob in out/ and data/uploads/ for projectId with any video extension (.mp4, .mov, .webm, .m4v)
  if (!filePath || !fs.existsSync(filePath)) {
    const searchDirs = [
      path.resolve(process.cwd(), "data", "uploads"),
      path.resolve(process.cwd(), "out"),
    ];
    for (const dir of searchDirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        const findVideo = (currentDir: string, depth = 0): string | null => {
          if (depth > 3) return null;
          const entries = fs.readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            const full = path.join(currentDir, entry.name);
            if (entry.isDirectory()) {
              const res = findVideo(full, depth + 1);
              if (res) return res;
            } else if (
              entry.name.startsWith(projectId) ||
              (rawBase && entry.name === rawBase)
            ) {
              const ext = path.extname(entry.name).toLowerCase();
              if ([".mp4", ".mov", ".webm", ".m4v", ".mkv"].includes(ext)) {
                return full;
              }
            }
          }
          return null;
        };
        const match = findVideo(dir);
        if (match) {
          filePath = match;
          break;
        }
      } catch {
        /* ignore directory search error */
      }
    }
  }

  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: "Video file not found on disk." });
    return;
  }

  // Self-heal rendered_videos if record was missing or path was outdated
  updateDb((draft) => {
    const idx = draft.rendered_videos.findIndex((v) => v.projectId === projectId);
    if (idx >= 0) {
      if (draft.rendered_videos[idx].mp4Path !== filePath) {
        draft.rendered_videos[idx] = {
          ...draft.rendered_videos[idx],
          mp4Path: filePath,
        };
      }
    } else {
      const stat = fs.statSync(filePath);
      draft.rendered_videos.unshift({
        _id: `vid_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: project?.workspaceId || wsId || "ws_founder",
        projectId,
        compositionId: "UploadedVideo",
        format: project?.format || "short",
        mp4Path: filePath,
        mp4Url: `/api/auto-publisher/media/${projectId}`,
        thumbnailPath: null,
        thumbnailUrl: null,
        fileSizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
        durationSec: 30,
        resolution: project?.format === "short" ? "1080x1920" : "1920x1080",
        fps: 30,
        renderedAt: new Date().toISOString(),
      });
    }
  });

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  // HTTP 206 Partial Content Range streaming for smooth video playback & seeking
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    let start = parseInt(parts[0], 10);
    let end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    if (isNaN(start)) start = 0;
    if (isNaN(end) || end >= fileSize) end = fileSize - 1;
    if (start >= fileSize) {
      res.status(416).setHeader("Content-Range", `bytes */${fileSize}`).end();
      return;
    }
    const chunksize = end - start + 1;
    const file = fs.createReadStream(filePath, { start, end });
    const head = {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunksize,
      "Content-Type": "video/mp4",
      "Cache-Control": "public, max-age=3600",
    };
    res.writeHead(206, head);
    file.pipe(res);
  } else {
    const head = {
      "Content-Length": fileSize,
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=3600",
    };
    res.writeHead(200, head);
    fs.createReadStream(filePath).pipe(res);
  }
});

app.get("/api/auto-publisher/thumbnail/:projectId", optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const db = readDb();
  const projectId = String(req.params.projectId);
  const wsId = req.workspaceId;

  const video =
    db.rendered_videos.find((item) => item.projectId === projectId && (!wsId || item.workspaceId === wsId)) ||
    db.rendered_videos.find((item) => item.projectId === projectId);

  const project = db.video_projects.find((p) => p._id === projectId);
  let thumbPath = video?.thumbnailPath || "";
  if (
    project?.compositionId === "UploadedVideo" &&
    /(?:ShortsThumbnail|LongFormThumbnail|RichestCompanies-16x9)\.png$/i.test(thumbPath)
  ) {
    thumbPath = "";
  }
  const rawThumbBase = thumbPath ? cleanBaseName(thumbPath) : "";
  if (!thumbPath || !fs.existsSync(thumbPath)) {
    const candidateThumbs = [
      path.resolve(process.cwd(), "data", "uploads", video?.workspaceId || project?.workspaceId || wsId || "ws_founder", `${projectId}.jpg`),
      path.resolve(process.cwd(), "data", "uploads", video?.workspaceId || project?.workspaceId || wsId || "ws_founder", `${projectId}-thumbnail.jpg`),
      path.resolve(process.cwd(), "data", "uploads", `${projectId}.jpg`),
      rawThumbBase ? path.resolve(process.cwd(), "data", "uploads", video?.workspaceId || project?.workspaceId || wsId || "ws_founder", rawThumbBase) : "",
    ].filter(Boolean);
    for (const cand of candidateThumbs) {
      if (fs.existsSync(cand)) {
        thumbPath = cand;
        break;
      }
    }
  }

  if (!thumbPath || !fs.existsSync(thumbPath)) {
    if (video?.thumbnailUrl && video.thumbnailUrl.startsWith("http")) {
      res.redirect(video.thumbnailUrl);
      return;
    }
    if (project?.compositionId === "UploadedVideo") {
      res.status(204).end();
      return;
    }
    sendFallbackThumbnailSvg(res, project?.title || video?.compositionId || "Video Preview");
    return;
  }

  res.setHeader("Cache-Control", "public, max-age=86400");
  res.sendFile(thumbPath);
});

app.post("/api/auto-publisher/upload", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  incomingVideoUpload.fields([{ name: "videos", maxCount: 50 }, { name: "thumbnails", maxCount: 50 }, { name: "analysisFrames", maxCount: 250 }])(req, res, (uploadError) => {
    if (uploadError) {
      discardIncomingVideos(Object.values((req.files ?? {}) as Record<string, Express.Multer.File[]>).flat());
      res.status(400).json({ error: uploadError instanceof Error ? uploadError.message : "Upload failed." });
      return;
    }
    void (async () => {
      const uploadFields = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
      const files = uploadFields.videos ?? [];
      const thumbnails = uploadFields.thumbnails ?? [];
      const analysisFrames = uploadFields.analysisFrames ?? [];
      const workspaceId = req.workspaceId!;
      const channelKey = String(req.body.channelKey ?? "");
      const fallbackFormat = req.body.format === "long-form" ? "long-form" : "short";
      const publishNow = req.body.publishMode === "now";
      const startMode = String(req.body.startMode ?? "custom");
      const startDate = String(req.body.startDate ?? "");
      const timeIst = String(req.body.timeIst ?? "18:00");
      const intervalMinutes = Math.max(
        5,
        Number(req.body.intervalMinutes) ||
        (Number(req.body.intervalHours) ? Math.round(Number(req.body.intervalHours) * 60) :
          (Number(req.body.cadenceDays) ? Math.round(Number(req.body.cadenceDays) * 1440) : 180))
      );
      let customPublishTimes: string[] = [];
      try {
        if (req.body.customPublishTimes) {
          const parsed = JSON.parse(String(req.body.customPublishTimes));
          if (Array.isArray(parsed)) customPublishTimes = parsed.map(String);
        }
      } catch {
        customPublishTimes = [];
      }
      const db = readDb();
      const channel = db.youtube_channels.find((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
      const tokenExists = db.youtube_tokens.some((item) => item.workspaceId === workspaceId && item.channelKey === channelKey);
      if (!files.length) {
        discardIncomingVideos([...thumbnails, ...analysisFrames]);
        res.status(400).json({ error: "Choose at least one video file." });
        return;
      }
      const totalBytes = [...files, ...thumbnails].reduce((sum, file) => sum + file.size, 0);
      if (totalBytes > 16 * 1024 * 1024 * 1024) {
        discardIncomingVideos([...files, ...thumbnails, ...analysisFrames]);
        res.status(413).json({ error: "A batch can contain up to 16 GB total. Split this upload into smaller batches." });
        return;
      }
      if (!channel?.connected || !tokenExists) {
        discardIncomingVideos([...files, ...thumbnails, ...analysisFrames]);
        res.status(400).json({ error: "Connect the selected YouTube channel before scheduling uploads." });
        return;
      }
      let allocatedSlots: string[] = [];
      if (!publishNow) {
        if (startMode === "custom" && (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeIst))) {
          discardIncomingVideos([...thumbnails, ...analysisFrames]);
          res.status(400).json({ error: "Choose a valid first publish date and IST time." });
          return;
        }
        const normalizedStartMode: "after_last" | "now" | "custom" =
          startMode === "custom" ? "custom" : startMode === "now" ? "now" : "after_last";
        allocatedSlots = allocateChannelScheduleSlots({
          workspaceId,
          channelKey,
          count: files.length,
          intervalMinutes,
          startMode: normalizedStartMode,
          startDate,
          timeIst,
        });
      }

      const firstPublishAt = publishNow ? new Date() : new Date(allocatedSlots[0]);
      if (!publishNow && (Number.isNaN(firstPublishAt.getTime()) || firstPublishAt.getTime() < Date.now() + 2 * 60_000)) {
        discardIncomingVideos([...thumbnails, ...analysisFrames]);
        res.status(400).json({ error: "Choose a first publish time at least a few minutes ahead of current time." });
        return;
      }

      const getPublishAtForIndex = (index: number): Date => {
        if (publishNow) {
          return new Date(firstPublishAt.getTime() + index * 1000);
        }
        const customCandidate = customPublishTimes[index];
        if (customCandidate) {
          const parsed = new Date(customCandidate);
          if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
            return parsed;
          }
        }
        return new Date(allocatedSlots[index] || firstPublishAt.getTime() + index * intervalMinutes * 60_000);
      };

      const uploadRoot = path.resolve(process.cwd(), "data", "uploads", workspaceId);
      fs.mkdirSync(uploadRoot, { recursive: true });
      const createdProjects: VideoProjectDoc[] = [];
      const createdVideos: Array<{ projectId: string; videoId: string; originalName: string }> = [];
      const deferredAiTasks: Array<() => Promise<void>> = [];
      const autoGenerateThumbnail = String(req.body.autoGenerateThumbnail ?? "false").toLowerCase() === "true";
      try {
        for (const [index, file] of files.entries()) {
          const originalName = path.basename(file.originalname).replace(/[<>:"/\\|?*]/g, " ").replaceAll("\0", "").trim();
          const extension = path.extname(originalName).toLowerCase();
          const topicText = path.basename(originalName, extension)
            .replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
          const title = titleCaseUpload(topicText).slice(0, 90) || "Untitled video";
          const tags = extractUploadTags(topicText);
          const inferredCategoryId = inferYouTubeCategoryId(topicText);
          const inferredNiche = inferUploadNiche(topicText, channel.niche);
          let sourceMeta: { durationSec?: number; width?: number; height?: number } = {};
          try {
            const parsed = JSON.parse(String(req.body[`videoMeta_${index}`] ?? "{}")) as Record<string, unknown>;
            const width = Number(parsed.width);
            const height = Number(parsed.height);
            const durationSec = Number(parsed.durationSec);
            sourceMeta = {
              ...(Number.isFinite(width) && width > 0 && width <= 16384 ? { width } : {}),
              ...(Number.isFinite(height) && height > 0 && height <= 16384 ? { height } : {}),
              ...(Number.isFinite(durationSec) && durationSec > 0 && durationSec <= 24 * 60 * 60 ? { durationSec } : {}),
            };
          } catch { /* Use the selected fallback video format if metadata is unavailable. */ }
          const format = sourceMeta.width && sourceMeta.height && sourceMeta.width / sourceMeta.height > 1.15 ? "long-form" : sourceMeta.width && sourceMeta.height ? "short" : fallbackFormat;
          const projectId = `upl_${crypto.randomUUID().slice(0, 12)}`;
          const videoId = `vid_${crypto.randomUUID().slice(0, 8)}`;
          const storedName = `${projectId}${extension}`;
          const storedPath = path.join(uploadRoot, storedName);
          const thumbnail = thumbnails.find((item) => path.basename(item.originalname) === `thumbnail-${index}.jpg`);
          const storedThumbnailPath = thumbnail ? path.join(uploadRoot, `${projectId}-thumbnail.jpg`) : null;
          const fallbackDescription = `${title}\n\n${topicText || title}\n\n${[...new Set([...tags.slice(0, 5), inferredNiche.toLowerCase()])].map((tag) => `#${tag.replace(/\s+/g, "")}`).join(" ")}`.slice(0, 5000);
          const videoAnalysisFrames = analysisFrames.filter((item) => path.basename(item.originalname).startsWith(`analysis-${index}-`));

          safeMoveFileSync(file.path, storedPath);
          if (thumbnail && storedThumbnailPath) safeMoveFileSync(thumbnail.path, storedThumbnailPath);
          const cloudMedia = await uploadLargeMediaToCloudinary(storedPath, {
            folder: `myytstudio/${workspaceId}/videos`,
            resourceType: "video",
            publicId: projectId,
          });
          if (!cloudMedia.success) console.warn(`[Cloudinary] Media mirror failed for ${projectId}: ${cloudMedia.error}`);
          const fileSizeMb = Number((fs.statSync(storedPath).size / (1024 * 1024)).toFixed(2));
          const nowIso = new Date().toISOString();
          const project: VideoProjectDoc = {
            _id: projectId,
            workspaceId,
            title,
            topic: topicText || title,
            niche: inferredNiche,
            format,
            compositionId: "UploadedVideo",
            channelKey,
            hook: title,
            script: "",
            scenes: [],
            seo: {
              title: format === "short" && !/#shorts/i.test(title) ? `${title} #Shorts`.slice(0, 100) : title.slice(0, 100),
              description: fallbackDescription,
              tags,
              categoryId: inferredCategoryId,
              privacyStatus: publishNow ? "public" : "private",
              publishAtIso: null,
            },
            status: "queued",
            createdAt: nowIso,
          };
          const video: RenderedVideoDoc = {
            _id: videoId,
            workspaceId,
            projectId,
            compositionId: "UploadedVideo",
            format,
            mp4Path: storedPath,
            mp4Url: `/api/auto-publisher/media/${projectId}`,
            cloudinaryUrl: cloudMedia.secureUrl ?? null,
            cloudinaryPublicId: cloudMedia.publicId ?? null,
            thumbnailPath: storedThumbnailPath,
            thumbnailUrl: storedThumbnailPath ? `/api/auto-publisher/thumbnail/${projectId}` : null,
            fileSizeMb,
            durationSec: Math.round(sourceMeta.durationSec ?? 0),
            resolution: sourceMeta.width && sourceMeta.height ? `${sourceMeta.width}x${sourceMeta.height}` : format === "short" ? "1080x1920 target" : "1920x1080 target",
            fps: 0,
            renderedAt: nowIso,
          };
          createdProjects.push(project);
          createdVideos.push({ projectId, videoId, originalName });
          updateDb((draft) => {
            draft.video_projects.unshift(project);
            draft.rendered_videos.unshift(video);
          });

          deferredAiTasks.push(async () => {
            try {
              const aiMetadata = await generateUploadMetadata({
                filename: originalName,
                format,
                fallbackTitle: title,
                fallbackDescription,
                fallbackTags: tags,
                fallbackCategoryId: inferredCategoryId,
                fallbackNiche: inferredNiche,
                thumbnailPaths: videoAnalysisFrames.map((item) => item.path),
              });
              if (aiMetadata) {
                const nextTitle = aiMetadata.title || title;
                const formattedSeoTitle = format === "short" && !/#shorts/i.test(nextTitle) ? `${nextTitle} #Shorts`.slice(0, 100) : nextTitle.slice(0, 100);
                updateDb((draft) => {
                  const pIdx = draft.video_projects.findIndex((p) => p._id === projectId);
                  if (pIdx >= 0) {
                    draft.video_projects[pIdx] = {
                      ...draft.video_projects[pIdx],
                      title: nextTitle,
                      niche: aiMetadata.niche || inferredNiche,
                      seo: {
                        ...draft.video_projects[pIdx].seo,
                        title: formattedSeoTitle,
                        description: aiMetadata.description || fallbackDescription,
                        tags: aiMetadata.tags || tags,
                        categoryId: aiMetadata.categoryId || inferredCategoryId,
                      },
                    };
                  }
                  const jIdx = draft.publishing_jobs.findIndex((j) => j.projectId === projectId && j.status !== "published");
                  if (jIdx >= 0) {
                    draft.publishing_jobs[jIdx] = {
                      ...draft.publishing_jobs[jIdx],
                      metadata: {
                        ...draft.publishing_jobs[jIdx].metadata,
                        title: formattedSeoTitle,
                        description: aiMetadata.description || fallbackDescription,
                        tags: aiMetadata.tags || tags,
                        categoryId: aiMetadata.categoryId || inferredCategoryId,
                      },
                    };
                  }
                });
              }
            } catch {
              /* ignore optional AI enrichment failure */
            } finally {
              for (const analysisFrame of videoAnalysisFrames) {
                if (fs.existsSync(analysisFrame.path)) {
                  try { fs.unlinkSync(analysisFrame.path); } catch { /* ignore */ }
                }
              }
            }
          });
        }

        updateDb((draft) => {
          const index = draft.automation_settings.findIndex((item) => item.workspaceId === workspaceId);
          if (index >= 0) draft.automation_settings[index] = {
            ...draft.automation_settings[index],
            schedulerRunning: true,
            publishingMode: "fully-automatic",
            updatedAt: new Date().toISOString(),
          };
        });

        createdVideos.forEach((video, index) => {
          const publishAt = getPublishAtForIndex(index).toISOString();
          enqueuePublishingJob({ workspaceId, channelKey, projectId: video.projectId, videoId: video.videoId, publishAt });
          const proj = createdProjects.find((p) => p._id === video.projectId);
          enqueueCrossPostJobsForChannelVideo({
            workspaceId,
            channelKey,
            videoId: video.videoId,
            title: proj?.seo.title || proj?.title || "Short Video",
            caption: proj?.seo.description || "",
            publishAt,
          });
        });

        // Respond immediately to browser; process AI metadata, optional thumbnails & immediate YouTube Cloud pre-upload asynchronously
        res.status(201).json({
          projects: createdProjects,
          videos: createdVideos,
          jobs: readDb().publishing_jobs.filter((job) => createdProjects.some((project) => project._id === job.projectId)),
          schedulerEnabled: true,
          recommendedTimeIst: timeIst,
        });

        void (async () => {
          for (const task of deferredAiTasks) {
            await task();
          }
          if (autoGenerateThumbnail) {
            for (const project of createdProjects) {
              const vid = readDb().rendered_videos.find((item) => item.projectId === project._id && item.workspaceId === workspaceId);
              if (!vid?.thumbnailPath) {
                try { await renderThumbnailForProject(project._id, workspaceId); }
                catch (error) { console.error(`[AutoPublisher] Thumbnail generation failed for ${project._id}:`, error); }
              }
            }
          }
          // Strict 1-hour JIT upload: only upload jobs due within the channel's lead window (default 1h).
          triggerDueChannelUpload(workspaceId, channelKey, true);
        })();
      } catch (error) {
        discardIncomingVideos([...files, ...thumbnails, ...analysisFrames]);
        const failedProjectIds = new Set(createdProjects.map((project) => project._id));
        const storedVideos = readDb().rendered_videos.filter((video) => failedProjectIds.has(video.projectId) && video.workspaceId === workspaceId);
        updateDb((draft) => {
          draft.video_projects = draft.video_projects.filter((project) => !failedProjectIds.has(project._id));
          draft.rendered_videos = draft.rendered_videos.filter((video) => !failedProjectIds.has(video.projectId));
        });
        for (const video of storedVideos) for (const storedPath of [video.mp4Path, video.thumbnailPath]) if (storedPath && fs.existsSync(storedPath)) fs.rmSync(storedPath, { force: true });
        for (const video of createdVideos) {
          const videoPath = path.join(uploadRoot, `${video.projectId}${path.extname(video.originalName).toLowerCase()}`);
          if (fs.existsSync(videoPath)) fs.rmSync(videoPath, { force: true });
        }
        res.status(500).json({ error: error instanceof Error ? error.message : "Unable to prepare uploaded videos." });
      }
    })();
  });
});

app.post("/api/auto-publisher/:projectId/thumbnail", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  incomingThumbnailUpload.single("thumbnail")(req, res, async (uploadError) => {
    if (uploadError) {
      res.status(400).json({ error: uploadError instanceof Error ? uploadError.message : "Thumbnail upload failed." });
      return;
    }
    const file = req.file;
    const projectId = String(req.params.projectId);
    const db = readDb();
    const project = db.video_projects.find((item) => item._id === projectId && item.workspaceId === req.workspaceId && item.compositionId === "UploadedVideo");
    const video = db.rendered_videos.find((item) => item.projectId === projectId && item.workspaceId === req.workspaceId);
    if (!file || !project || !video) {
      if (file && fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
      res.status(404).json({ error: "Uploaded video or thumbnail file not found." });
      return;
    }
    const thumbnailPath = path.join(path.dirname(video.mp4Path), `${projectId}-thumbnail-${crypto.randomUUID().slice(0, 6)}.jpg`);
    try {
      safeMoveFileSync(file.path, thumbnailPath);
      const previousThumbnailPath = video.thumbnailPath;
      updateDb((draft) => {
        const index = draft.rendered_videos.findIndex((item) => item._id === video._id && item.workspaceId === req.workspaceId);
        if (index >= 0) draft.rendered_videos[index] = { ...draft.rendered_videos[index], thumbnailPath, thumbnailUrl: `/api/auto-publisher/thumbnail/${projectId}` };
      });
      if (previousThumbnailPath && previousThumbnailPath !== thumbnailPath) {
        const dataRoot = path.resolve(process.cwd(), "data", "uploads", String(req.workspaceId));
        const oldPath = path.resolve(previousThumbnailPath);
        if (oldPath.startsWith(`${dataRoot}${path.sep}`) && fs.existsSync(oldPath)) fs.rmSync(oldPath, { force: true });
      }
      const scheduledJob = readDb().publishing_jobs.find((job) => job.workspaceId === req.workspaceId && job.projectId === projectId && job.youtubeVideoId && job.status === "scheduled");
      const warning = scheduledJob ? await updateScheduledYouTubeVideo(scheduledJob) : null;
      res.json({ thumbnailUrl: `/api/auto-publisher/thumbnail/${projectId}`, warning });
    } catch (error) {
      if (fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
      res.status(500).json({ error: error instanceof Error ? error.message : "Unable to save thumbnail." });
    }
  });
});

app.delete("/api/auto-publisher/:projectId/thumbnail", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const db = readDb();
  const video = db.rendered_videos.find((item) => item.projectId === projectId && item.workspaceId === req.workspaceId);
  if (!video) {
    res.status(404).json({ error: "Video not found." });
    return;
  }
  const previousThumbnailPath = video.thumbnailPath;
  updateDb((draft) => {
    const index = draft.rendered_videos.findIndex((item) => item._id === video._id && item.workspaceId === req.workspaceId);
    if (index >= 0) {
      draft.rendered_videos[index] = {
        ...draft.rendered_videos[index],
        thumbnailPath: null,
        thumbnailUrl: null,
      };
    }
  });
  if (previousThumbnailPath) {
    try {
      const resolved = path.resolve(previousThumbnailPath);
      const dataRoot = path.resolve(process.cwd(), "data", "uploads");
      const outThumbRoot = path.resolve(process.cwd(), "out", "thumbnails");
      if ((resolved.startsWith(`${dataRoot}${path.sep}`) || resolved.startsWith(`${outThumbRoot}${path.sep}`)) && fs.existsSync(resolved)) {
        fs.rmSync(resolved, { force: true });
      }
    } catch {
      /* ignore file deletion errors */
    }
  }
  res.json({ success: true });
});

app.get("/api/instagram/history", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = readDb();
  const wsId = req.workspaceId || db.workspaces[0]?._id || "ws_founder";
  res.json(getInstagramImportHistory(wsId));
});

app.get("/api/instagram/imported-urls", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = readDb();
  const wsId = req.workspaceId || db.workspaces[0]?._id || "ws_founder";
  const channelKey = typeof req.query.channelKey === "string" && req.query.channelKey ? req.query.channelKey : undefined;
  const set = getImportedUrlsSet(wsId, channelKey);
  res.json(Array.from(set));
});

app.get("/api/instagram/session", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const wsId = req.workspaceId;
  const cookie = getInstagramCookie(wsId);
  const db = readDb();
  res.json({
    hasSession: Boolean(cookie && cookie.includes("sessionid")),
    hasWorkspaceSession: Boolean(wsId && db.automation_settings.some((s) => s.workspaceId === wsId && Boolean((s as unknown as Record<string, unknown>).instagramCookie))),
  });
});

app.post("/api/instagram/session", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const db = readDb();
    const wsId = req.workspaceId || db.workspaces[0]?._id || "ws_founder";
    const { cookie, sessionId, csrfToken, dsUserId } = req.body ?? {};

    let fullCookie = "";
    if (typeof cookie === "string" && cookie.trim()) {
      fullCookie = cookie.trim();
    } else if (sessionId) {
      const cleanSessionId = String(sessionId).trim().replace(/^sessionid=/, "");
      const parts: string[] = [`sessionid=${cleanSessionId}`];
      if (csrfToken) parts.push(`csrftoken=${csrfToken}`);
      if (dsUserId) parts.push(`ds_user_id=${dsUserId}`);
      fullCookie = parts.join("; ") + ";";
    }

    if (!fullCookie) {
      res.status(400).json({ error: "Missing Instagram session cookie or sessionId." });
      return;
    }

    saveInstagramCookie(wsId, fullCookie);
    res.json({ success: true, message: "Instagram session synced successfully." });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Failed to save Instagram session." });
  }
});

app.get("/api/instagram/resolve-direct", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const shortcode = String(req.query.shortcode || "").trim();
    if (!shortcode) {
      res.status(400).json({ error: "Missing shortcode parameter" });
      return;
    }
    const cookie = getInstagramCookie(req.workspaceId);
    const resolved = await resolveReelFromEmbed(shortcode, cookie);
    if (resolved?.url && (resolved.url.includes(".mp4") || resolved.url.includes("scontent") || resolved.url.includes("fbcdn"))) {
      res.json({ directMp4Url: resolved.url, caption: resolved.caption, thumbnail: resolved.thumbnail });
    } else {
      res.status(404).json({ error: "Could not resolve direct MP4 video stream." });
    }
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Error resolving direct URL" });
  }
});

app.get("/api/instagram/download-stream", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawUrl = String(req.query.url || "").trim();
    const rawTitle = String(req.query.title || "video").trim();
    if (!rawUrl) {
      res.status(400).json({ error: "Missing video url parameter" });
      return;
    }

    const sanitizedTitle = rawTitle.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50) || "MyYTStudio_Video";
    const cacheKey = crypto.createHash("md5").update(rawUrl).digest("hex").slice(0, 12);
    const tempDir = path.resolve(process.cwd(), "data", "temp");
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const tempFile = path.join(tempDir, `dl_${cacheKey}.mp4`);

    // Check if already downloaded and valid
    let ready = isValidMp4File(tempFile);
    if (!ready) {
      const cookie = getInstagramCookie(req.workspaceId);
      ready = await downloadAnyVideoStream(rawUrl, tempFile, cookie);
    }

    if (!ready || !isValidMp4File(tempFile)) {
      res.status(502).json({ error: "Failed to download and normalize video stream from source." });
      return;
    }

    const stat = fs.statSync(tempFile);
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `attachment; filename="MyYTStudio_${sanitizedTitle}.mp4"`);
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Accept-Ranges", "bytes");

    fs.createReadStream(tempFile).pipe(res);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Error streaming video" });
  }
});

app.post("/api/instagram/import", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db = readDb();
    const { handle, urls, items, channelKey, intervalMinutes, startMode, startDate, timeIst, maxVideos, allowDuplicates, generateThumbnail } = req.body ?? {};
    const rawInstagramCookie = typeof req.body?.instagramCookie === "string" ? req.body.instagramCookie.slice(0, 12000) : "";
    const allowedInstagramCookies = new Set(["sessionid", "csrftoken", "ds_user_id", "mid", "rur", "ig_did"]);
    const instagramCookie = rawInstagramCookie
      .split(";")
      .map((part: string) => part.trim())
      .filter((part: string) => {
        const separator = part.indexOf("=");
        const name = separator > 0 ? part.slice(0, separator) : "";
        const value = separator > 0 ? part.slice(separator + 1) : "";
        return allowedInstagramCookies.has(name) && Boolean(value) && !/[\r\n;]/.test(value);
      })
      .join("; ");
    const channelMatch = channelKey ? db.youtube_channels.find((c) => c.channelKey === String(channelKey)) : null;
    const workspaceId = req.workspaceId || channelMatch?.workspaceId || db.workspaces[0]?._id || "ws_founder";

    if (!channelKey) {
      res.status(400).json({ error: "Select a target YouTube channel for scheduling." });
      return;
    }

    const parsedStartMode: "after_last" | "now" | "custom" =
      startMode === "custom" ? "custom" : startMode === "now" ? "now" : "after_last";

    const jobState = await startAsyncInstagramImport({
      workspaceId,
      channelKey: String(channelKey),
      handle: typeof handle === "string" ? handle : undefined,
      urls: Array.isArray(urls) ? urls.map(String) : typeof urls === "string" ? urls.split("\n").map((u) => u.trim()).filter(Boolean) : undefined,
      items: Array.isArray(items) ? items : undefined,
      intervalMinutes: Number(intervalMinutes) || 180,
      startMode: parsedStartMode,
      startDate: typeof startDate === "string" ? startDate : undefined,
      timeIst: typeof timeIst === "string" ? timeIst : undefined,
      maxVideos: Math.min(500, Math.max(1, Number(maxVideos) || 100)),
      allowDuplicates: Boolean(allowDuplicates),
      generateThumbnail: Boolean(generateThumbnail),
      ...(instagramCookie.includes("sessionid=") ? { instagramCookie } : {}),
    });

    res.status(202).json({
      success: true,
      async: true,
      ...jobState,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Failed to import Instagram videos." });
  }
});

app.get("/api/instagram/import-status/:importJobId", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const job = getInstagramImportJob(String(req.params.importJobId), req.workspaceId);
  if (!job) {
    res.status(404).json({ error: "Import job not found." });
    return;
  }
  res.json(job);
});

app.post("/api/instagram/import-status/:importJobId/cancel", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const job = requestInstagramImportCancellation(String(req.params.importJobId), req.workspaceId!);
  if (!job) {
    res.status(404).json({ error: "Import job not found." });
    return;
  }
  const terminal = job.status === "completed" || job.status === "failed" || job.status === "cancelled";
  res.json({ success: true, accepted: !terminal, job });
});

app.get("/api/instagram/import-status", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const db = readDb();
  const workspaceId = req.workspaceId || db.workspaces[0]?._id || "ws_founder";
  res.json({ jobs: getWorkspaceImportJobs(workspaceId) });
});

function discardIncomingVideos(files: readonly Express.Multer.File[]): void {
  for (const file of files) if (fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
}

function titleCaseUpload(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function extractUploadTags(value: string): string[] {
  const ignored = new Set(["with", "from", "that", "this", "have", "your", "video", "final", "export", "edited", "copy", "version", "the", "and", "for", "are", "was", "were", "into", "about", "what", "when", "where", "who", "will", "how", "why", "part", "full", "short", "shorts", "youtube"]);
  const terms = value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  return [...new Set(terms.filter((term) => !ignored.has(term)))].slice(0, 12);
}

function inferYouTubeCategoryId(value: string): string {
  const text = value.toLowerCase();
  if (/\b(game|gaming|gameplay|esports)\b/.test(text)) return "20";
  if (/\b(music|song|album|concert|cover)\b/.test(text)) return "10";
  if (/\b(sport|football|soccer|basketball|cricket|tennis)\b/.test(text)) return "17";
  if (/\b(software|technology|ai|robot|computer|phone|chip|internet)\b/.test(text)) return "28";
  if (/\b(travel|country|city|culture|history|documentary)\b/.test(text)) return "19";
  return "27";
}

function inferUploadNiche(value: string, fallback: string): string {
  const text = value.toLowerCase();
  if (/\b(game|gaming|gameplay|esports)\b/.test(text)) return "Gaming";
  if (/\b(music|song|album|concert|cover)\b/.test(text)) return "Music";
  if (/\b(sport|football|soccer|basketball|cricket|tennis)\b/.test(text)) return "Sports";
  if (/\b(software|technology|ai|robot|computer|phone|chip|internet)\b/.test(text)) return "Science & Technology";
  if (/\b(travel|country|city|culture|history|documentary)\b/.test(text)) return "Travel & Culture";
  return fallback;
}

app.post("/api/publish/run/:jobId", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const jobId = String(req.params.jobId);
    const updatedJob = (req.body as { publishNow?: boolean })?.publishNow
      ? await publishJobNow(jobId, req.workspaceId!)
      : await processPublishingJob(jobId, req.workspaceId!);
    res.json(updatedJob);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isInvalidGrant = /invalid_grant/i.test(rawMsg);
    const authDesc = describeYouTubeAuthorizationError(err);
    res.status(isInvalidGrant ? 401 : 500).json({
      error: isInvalidGrant
        ? "YouTube authorization expired or was revoked by Google (invalid_grant). Please reconnect this YouTube channel in Channels settings to authorize uploading."
        : authDesc || rawMsg,
      code: isInvalidGrant ? "YOUTUBE_REAUTH_REQUIRED" : "PUBLISH_FAILED",
    });
  }
});

app.post("/api/publish/sync-all", requireAuth, (req: AuthenticatedRequest, res) => {
  const channelKey = typeof req.body?.channelKey === "string" && req.body.channelKey ? req.body.channelKey : undefined;
  const result = triggerDueChannelUpload(req.workspaceId!, channelKey, true);
  res.json({
    success: true,
    queuedCount: result.queuedCount,
    message:
      result.queuedCount > 0
        ? `Started uploading ${result.queuedCount} due video(s) within the 1-hour release window.`
        : "No videos are within 1 hour of publish time yet. Future videos stay queued cleanly until 1 hour before release.",
  });
});

// ---------------- PLATFORM PORTAL & AUDIT TELEMETRY (SECURED FOR OWNER) ----------------

app.get("/api/portal/overview", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!isPlatformOwner(req.authUser)) {
    res.status(403).json({ error: "Access denied. Platform Portal is restricted to platform owners." });
    return;
  }
  const db = readDb();
  const mongoStatus = await getMongoStatus();
  const cloudinaryStatus = await getCloudinaryStatus();
  const smtpStatus = await getSmtpStatus();
  const razorpayStatus = getRazorpayStatus();

  res.json({
    ok: true,
    domain: APP_DOMAIN,
    system: {
      mongo: mongoStatus,
      cloudinary: cloudinaryStatus,
      smtp: smtpStatus,
      razorpay: razorpayStatus,
      remotionStudio: {
        status: "online",
        port: 3000,
        url: "http://localhost:3000",
      },
      youtubeOAuth: {
        configured: isGoogleOAuthConfigured(),
        clientId: process.env.GOOGLE_CLIENT_ID ? `${process.env.GOOGLE_CLIENT_ID.slice(0, 16)}...` : null,
        redirectUri: process.env.GOOGLE_REDIRECT_URI || null,
      },
      tenant: {
        id: process.env.PUBLIC_TENANT_ID || "686fb5d8df33e05d1bb9416c",
        organization: process.env.WEBAUTHN_RP_NAME || "ArionexTech Software",
      },
    },
    counts: {
      users: db.users.length,
      workspaces: db.workspaces.length,
      projects: db.video_projects.length,
      renderedVideos: db.rendered_videos.length,
      connectedChannels: db.youtube_channels.filter((c) => c.connected).length,
      totalChannels: db.youtube_channels.length,
      publishingJobs: db.publishing_jobs.length,
      creditTransactions: db.credit_transactions.length,
      circulatingCredits: db.workspaces.reduce((acc, w) => acc + (w.creditsBalance || 0), 0),
    },
    users: db.users.map((u) => ({
      id: u._id,
      email: u.email,
      name: u.name,
      role: u.role,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    })),
    workspaces: db.workspaces.map((w) => ({
      id: w._id,
      name: w.name,
      planId: w.planId,
      creditsBalance: w.creditsBalance,
      channelsLimit: w.channelsLimit,
      subscriptionStatus: w.subscriptionStatus,
      updatedAt: w.updatedAt,
    })),
    channels: db.youtube_channels.map((c) => ({
      id: c._id,
      channelKey: c.channelKey,
      channelTitle: c.channelTitle,
      niche: c.niche,
      connected: c.connected,
      dailyLimit: c.dailyLimit,
      brandingColor: c.brandingColor,
    })),
    renderedVideos: db.rendered_videos.slice(-10).reverse(),
    publishingJobs: db.publishing_jobs.slice(-10).reverse(),
    creditTransactions: db.credit_transactions.slice(-15).reverse(),
  });
});

app.post("/api/portal/sync-mongo", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!isPlatformOwner(req.authUser)) {
    res.status(403).json({ error: "Access denied. Owner authorization required." });
    return;
  }
  try {
    const db = readDb();
    await syncDbToMongo(db);
    res.json({ ok: true, message: "MongoDB Atlas synchronized successfully." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/portal/test-email", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!isPlatformOwner(req.authUser)) {
    res.status(403).json({ error: "Access denied. Owner authorization required." });
    return;
  }
  const { to = "arionextech@gmail.com" } = req.body as { to?: string };
  const result = await sendEmail({
    to,
    subject: "MyYTStudio Diagnostic Email",
    text: "Diagnostic check: Brevo SMTP is operational on MyYTStudio.",
    html: "<p>Diagnostic check: <strong>Brevo SMTP</strong> is configured and operational on <strong>MyYTStudio</strong>.</p>",
  });
  res.json(result);
});


app.post("/api/portal/test-cloudinary", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!isPlatformOwner(req.authUser)) {
    res.status(403).json({ error: "Access denied. Owner authorization required." });
    return;
  }
  const thumbPng = path.resolve(process.cwd(), "out", "thumbnails", "RichestCompanies-16x9.png");
  if (!fs.existsSync(thumbPng)) {
    res.status(404).json({ error: "No local test asset found in out/thumbnails." });
    return;
  }
  const result = await uploadMediaToCloudinary(thumbPng, {
    folder: "myytstudio/tests",
    publicId: "portal_test_asset",
  });
  res.json(result);
});


// ---------------- VIRAL GROWTH ENGINE ROUTES ----------------

app.post("/api/projects/:id/viral-score", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const id = String(req.params.id);
    const db = readDb();
    const project = db.video_projects.find((p) => p._id === id && p.workspaceId === wsId);
    if (!project) {
      res.status(404).json({ error: "Video project not found." });
      return;
    }
    const result = await scoreTitleAndGenerateFirstComment({
      title: project.seo.title || project.title,
      description: project.seo.description,
      niche: project.niche,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Could not analyze title score." });
  }
});

app.post("/api/projects/:id/split-clips", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const wsId = req.workspaceId!;
    const projectId = String(req.params.id);
    const { channelKey, clipCount, clipDurationSec } = req.body as {
      channelKey?: string;
      clipCount?: number;
      clipDurationSec?: number;
    };
    const result = await splitProjectIntoViralShorts({
      workspaceId: wsId,
      projectId,
      channelKey,
      clipCount: Math.min(8, Math.max(1, Number(clipCount) || 4)),
      clipDurationSec: Math.min(58, Math.max(15, Number(clipDurationSec) || 42)),
    });
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to split video into viral clips." });
  }
});

app.post("/api/projects/:id/cross-post", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const wsId = req.workspaceId!;
  const projectId = String(req.params.id);
  const db = readDb();
  const project = db.video_projects.find((p) => p._id === projectId && p.workspaceId === wsId);
  const video = db.rendered_videos.find((v) => v.projectId === projectId && v.workspaceId === wsId);
  if (!project || !video) {
    res.status(404).json({ error: "Project or rendered video not found." });
    return;
  }
  const { publishAt } = req.body as { publishAt?: string };
  const added = enqueueCrossPostJobsForChannelVideo({
    workspaceId: wsId,
    channelKey: project.channelKey,
    videoId: video._id,
    title: project.seo.title || project.title,
    caption: project.seo.description || project.title,
    publishAt: publishAt || project.seo.publishAtIso || new Date(Date.now() + 5 * 60_000).toISOString(),
  });
  res.json({
    success: true,
    queuedCount: added,
    message: added > 0
      ? `Queued cross-post onto ${added} linked Instagram/Facebook account(s).`
      : "No linked Meta accounts configured on this channel (or already queued).",
  });
});

app.get("/api/viral/watch-sources", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const sources = (readDb().watched_sources || []).filter((s) => s.workspaceId === req.workspaceId);
  res.json({ sources });
});

app.post("/api/viral/watch-sources", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const { handle, channelKey, intervalMinutes = 360, maxPerRun = 5 } = req.body as {
    handle?: string;
    channelKey?: string;
    intervalMinutes?: number;
    maxPerRun?: number;
  };
  const cleanHandle = (handle || "")
    .trim()
    .replace(/^@/, "")
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .split("/")[0]
    .split("?")[0]
    .trim()
    .toLowerCase();
  if (!cleanHandle || !channelKey) {
    res.status(400).json({ error: "Instagram handle and target channel are required." });
    return;
  }
  const db = readDb();
  const duplicate = (db.watched_sources || []).find(
    (s) => s.workspaceId === req.workspaceId && s.handle === cleanHandle && s.channelKey === channelKey,
  );
  if (duplicate) {
    res.status(409).json({ error: `@${cleanHandle} is already watched for this channel.` });
    return;
  }
  const nowIso = new Date().toISOString();
  const doc = {
    _id: `watch_${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: req.workspaceId!,
    handle: cleanHandle,
    channelKey,
    intervalMinutes: Math.max(60, Math.min(1440, Number(intervalMinutes) || 360)),
    maxPerRun: Math.max(1, Math.min(25, Number(maxPerRun) || 5)),
    enabled: true,
    lastCheckedAt: null,
    lastImportedCount: 0,
    totalImported: 0,
    lastError: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  updateDb((draft) => {
    draft.watched_sources ||= [];
    draft.watched_sources.unshift(doc);
  });
  res.status(201).json({ source: doc });
});

app.patch("/api/viral/watch-sources/:id", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = String(req.params.id);
  const { enabled, intervalMinutes, maxPerRun } = req.body as {
    enabled?: boolean;
    intervalMinutes?: number;
    maxPerRun?: number;
  };
  let updated = null;
  updateDb((draft) => {
    const idx = draft.watched_sources?.findIndex((s) => s._id === id && s.workspaceId === req.workspaceId) ?? -1;
    if (idx >= 0 && draft.watched_sources) {
      const prev = draft.watched_sources[idx];
      draft.watched_sources[idx] = {
        ...prev,
        enabled: enabled !== undefined ? Boolean(enabled) : prev.enabled,
        intervalMinutes: intervalMinutes !== undefined ? Math.max(60, Math.min(1440, Number(intervalMinutes) || 360)) : prev.intervalMinutes,
        maxPerRun: maxPerRun !== undefined ? Math.max(1, Math.min(25, Number(maxPerRun) || 5)) : prev.maxPerRun,
        updatedAt: new Date().toISOString(),
      };
      updated = draft.watched_sources[idx];
    }
  });
  if (!updated) {
    res.status(404).json({ error: "Watched source not found." });
    return;
  }
  res.json({ source: updated });
});

app.post("/api/viral/watch-sources/:id/run", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await runWatchedSourceSync(String(req.params.id), req.workspaceId!);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Auto-Watch sync failed." });
  }
});

app.delete("/api/viral/watch-sources/:id", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  updateDb((draft) => {
    draft.watched_sources = (draft.watched_sources || []).filter(
      (s) => !(s._id === String(req.params.id) && s.workspaceId === req.workspaceId),
    );
  });
  res.json({ ok: true });
});

app.patch("/api/viral/alerts", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const { telegramBotToken, telegramChatId, emailAlerts, milestoneThresholds } = req.body as {
    telegramBotToken?: string;
    telegramChatId?: string;
    emailAlerts?: boolean;
    milestoneThresholds?: number[];
  };
  const nowIso = new Date().toISOString();
  updateDb((draft) => {
    const idx = draft.automation_settings.findIndex((s) => s.workspaceId === req.workspaceId);
    if (idx >= 0) {
      const prev = draft.automation_settings[idx].viralAlerts || {};
      draft.automation_settings[idx] = {
        ...draft.automation_settings[idx],
        viralAlerts: {
          ...prev,
          telegramBotToken: telegramBotToken !== undefined ? telegramBotToken.trim() : prev.telegramBotToken,
          telegramChatId: telegramChatId !== undefined ? telegramChatId.trim() : prev.telegramChatId,
          emailAlerts: emailAlerts !== undefined ? Boolean(emailAlerts) : (prev.emailAlerts ?? true),
          milestoneThresholds: Array.isArray(milestoneThresholds) && milestoneThresholds.length > 0
            ? milestoneThresholds.map((n) => Math.max(100, Number(n) || 1000))
            : (prev.milestoneThresholds || [1000, 10000, 100000]),
        },
        updatedAt: nowIso,
      };
    }
  });
  res.json({ success: true, message: "Viral alert settings saved." });
});

app.post("/api/viral/alerts/test", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const settings = readDb().automation_settings.find((s) => s.workspaceId === req.workspaceId);
  const alerts = settings?.viralAlerts;
  const body = req.body as { telegramBotToken?: string; telegramChatId?: string };
  const botToken = (body.telegramBotToken ?? alerts?.telegramBotToken ?? "").trim();
  const chatId = (body.telegramChatId ?? alerts?.telegramChatId ?? "").trim();
  if (!botToken || !chatId) {
    res.status(400).json({ error: "Enter both a Telegram Bot Token and Chat ID first." });
    return;
  }
  const result = await sendTelegramAlert(
    botToken,
    chatId,
    "<b>MyYTStudio Test Alert</b>\nYour viral milestone & publish notifications are live!",
  );
  if (!result.sent) {
    res.status(400).json({ error: result.error || "Telegram delivery failed." });
    return;
  }
  res.json({ success: true, message: "Test alert sent to Telegram!" });
});

// ---------------- SERVE BUILT SAAS FRONTEND IN PRODUCTION ----------------

const DASHBOARD_DIST = path.resolve(process.cwd(), "dashboard", "dist");
if (fs.existsSync(DASHBOARD_DIST)) {
  app.get(/^\/admin(?:\/.*)?$/, (_req, res) => {
    res.sendFile(path.join(DASHBOARD_DIST, "admin.html"));
  });
  app.use((req, res, next) => {
    const host = (req.hostname || "").toLowerCase();
    if (ADMIN_DOMAIN && host === ADMIN_DOMAIN && !req.path.startsWith("/api/") && !req.path.startsWith("/media/") && !req.path.startsWith("/assets/")) {
      res.sendFile(path.join(DASHBOARD_DIST, "admin.html"));
      return;
    }
    next();
  });
  app.use("/assets", express.static(path.join(DASHBOARD_DIST, "assets"), { maxAge: "30d", immutable: true }));
  app.use(express.static(DASHBOARD_DIST, { maxAge: "1h" }));
  app.use((req, res, next) => {
    if (
      req.method === "GET" &&
      !req.path.startsWith("/api/") &&
      !req.path.startsWith("/media/")
    ) {
      res.sendFile(path.join(DASHBOARD_DIST, "index.html"));
      return;
    }
    next();
  });
}

async function startServer(): Promise<void> {
  const hydrated = await hydrateFromMongo(readDb());
  const requireMongo = process.env.NODE_ENV === "production" || process.env.REQUIRE_MONGODB === "true";
  if (requireMongo && !hydrated.loadedFromMongo) {
    throw new Error("MongoDB is required but unavailable. Refusing to start in non-persistent mode.");
  }
  console.info(hydrated.loadedFromMongo ? "[Boot] MongoDB persistence initialized." : "[Boot] Development mode using local persistence.");
  startAutomationScheduler();
  startDailyAutomationScheduler();
  startViralGrowthSchedulers();
  const server = app.listen(PORT, () => {
    serverReady = true;
    console.log(`MyYTStudio server listening on port ${PORT} (${APP_DOMAIN}).`);
  });
  const shutdown = (signal: string) => {
    serverReady = false;
    server.close((error) => {
      if (error) { console.error(`[Shutdown] ${signal}:`, error); process.exitCode = 1; }
      process.exit();
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

void startServer().catch((error) => {
  console.error("[Boot] Application startup failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
