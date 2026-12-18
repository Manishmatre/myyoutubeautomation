import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  CreditCard,
  Code2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  Film,
  History,
  Image,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Share2,
  Search,
  Sparkles,
  Tv,
  Trash2,
  Upload,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { getRenderCreditCost } from "../../server/config/plans";
import type {
  PublishingJobDoc,
  RenderedVideoDoc,
  VideoProjectDoc,
  YoutubeChannelDoc,
} from "../../server/types/automation";
import { BrandLogo } from "./components/BrandLogo";
import { StudioLoader } from "./components/StudioLoader";
import { AuthPage } from "./components/landing/AuthPage";
import { PublishingCalendar } from "./components/PublishingCalendar";
import { BillingView } from "./components/BillingView";
import { DeveloperView } from "./components/DeveloperView";
import { notifyToast } from "./components/ToastViewport";
import { YoutubeAnalyticsDashboard } from "./components/YoutubeAnalyticsDashboard";
import { YouTubeChannelSettings } from "./components/YouTubeChannelSettings";
import { ViralHubView } from "./components/ViralHubView";
import { PrivacyPolicyPage, PublicHomePage, TermsOfServicePage } from "./pages/PublicPages";
import type { AuthMeResponse, StudioState } from "./types/saas";

const YouTubeIcon: React.FC<{ size?: number; style?: React.CSSProperties }> = ({ size = 18, style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={style}>
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.5 12 3.5 12 3.5s-7.505 0-9.377.55a3.016 3.016 0 0 0-2.122 2.136C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.55 9.376.55 9.376.55s7.505 0 9.377-.55a3.016 3.016 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
  </svg>
);

const InstagramIcon: React.FC<{ size?: number; style?: React.CSSProperties }> = ({ size = 18, style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={style}>
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5"/>
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/>
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/>
  </svg>
);

type TabKey =
  | "overview"
  | "channels"
  | "channel-settings"
  | "viral-hub"
  | "social"
  | "generator"
  | "library"
  | "thumbnails"
  | "seo"
  | "scheduler"
  | "auto-publisher"
  | "history"
  | "billing"
  | "developer";

type NavItem = {
  key: TabKey;
  label: string;
  icon: React.ReactNode;
};

type RenderProgress = {
  projectId: string;
  status: "rendering" | "complete" | "failed";
  phase: string;
  progress: number;
  error?: string;
};

type ProjectSeoDraft = {
  title: string;
  description: string;
  tags: string;
  privacyStatus: "private" | "unlisted" | "public";
  publishAt: string;
  channelKey?: string;
};

const PaginationBar: React.FC<{
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (next: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  itemLabel?: string;
}> = ({ page, pageSize, totalItems, onPageChange, onPageSizeChange, itemLabel = "items" }) => {
  if (totalItems === 0) return null;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="vms-pagination-bar">
      <span className="muted vms-pagination-summary">
        Showing <strong>{start}–{end}</strong> of <strong>{totalItems}</strong> {itemLabel}
      </span>
      <div className="vms-pagination-controls">
        {onPageSizeChange ? (
          <select
            className="yt-toolbar-select vms-page-size-select"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Items per page"
          >
            <option value={12}>12 / page</option>
            <option value={20}>20 / page</option>
            <option value={50}>50 / page</option>
          </select>
        ) : null}
        <button
          type="button"
          className="btn secondary sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={14} /> Prev
        </button>
        <span className="vms-pagination-page-pill">
          Page {safePage} / {totalPages}
        </span>
        <button
          type="button"
          className="btn secondary sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
        >
          Next <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
};

function toLocalDateTimeValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

async function makeVideoThumbnail(file: File): Promise<{ thumbnail: File | null; analysisFrames: File[]; durationSec: number; width: number; height: number } | null> {
  const objectUrl = URL.createObjectURL(file);
  let durationSec = 0;
  let width = 0;
  let height = 0;
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => {
        durationSec = Number.isFinite(video.duration) ? video.duration : 0;
        width = video.videoWidth;
        height = video.videoHeight;
        resolve();
      };
      video.onerror = () => reject(new Error("This browser could not decode the video preview."));
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext("2d");
    if (!context || !video.videoWidth || !video.videoHeight) return { thumbnail: null, analysisFrames: [], durationSec, width, height };
    const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
    const drawWidth = video.videoWidth * scale;
    const drawHeight = video.videoHeight * scale;
    const analysisFrames: File[] = [];
    for (const [frameIndex, point] of [0.08, 0.5, 0.92].entries()) {
      if (durationSec > 0) {
        const seekTime = Math.min(Math.max(0, durationSec - 0.05), Math.max(0.05, durationSec * point));
        if (Math.abs(video.currentTime - seekTime) > 0.03) {
          await new Promise<void>((resolve) => {
            video.onseeked = () => resolve();
            video.onerror = () => resolve();
            video.currentTime = seekTime;
          });
        }
      }
      context.drawImage(video, (canvas.width - drawWidth) / 2, (canvas.height - drawHeight) / 2, drawWidth, drawHeight);
      const frameBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
      if (frameBlob) analysisFrames.push(new File([frameBlob], `${file.name.replace(/\.[^.]+$/, "")}-analysis-${frameIndex + 1}.jpg`, { type: "image/jpeg" }));
    }
    if (durationSec > 0) {
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = Math.min(Math.max(0, durationSec - 0.05), Math.max(0.05, durationSec * 0.08)); });
    }
    // NEVER draw text, titles, or golden banners onto thumbnails
    return { thumbnail: null, analysisFrames, durationSec, width, height };
  } catch {
    return durationSec || width || height ? { thumbnail: null, analysisFrames: [], durationSec, width, height } : null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getNavGroups(developerAccess = false): { label: string; items: NavItem[] }[] {
  const groups: { label: string; items: NavItem[] }[] = [{ label: "Studio", items: [
    { key: "overview", label: "Dashboard", icon: <LayoutDashboard size={18} /> },
    { key: "library", label: "Content", icon: <Film size={18} /> },
    { key: "auto-publisher", label: "Upload & Import", icon: <Upload size={18} /> },
    { key: "history", label: "Published", icon: <History size={18} /> },
    { key: "scheduler", label: "Calendar", icon: <CalendarClock size={18} /> },
    { key: "channels", label: "Channels", icon: <Tv size={18} /> },
    { key: "channel-settings", label: "Channel Settings", icon: <Settings size={18} /> },
    { key: "viral-hub", label: "Viral Hub", icon: <Zap size={18} /> },
    { key: "social", label: "Cross-post", icon: <Share2 size={18} /> },
  ] }, { label: "Workspace", items: [
    { key: "billing", label: "Plans & billing", icon: <CreditCard size={18} /> },
  ] }];
  if (developerAccess) groups[1].items.push({ key: "developer", label: "API & webhooks", icon: <Code2 size={18} /> });
  return groups;
}

function getChannelDisplay(
  channels: readonly YoutubeChannelDoc[],
  channelKey: string,
): {
  title: string;
  initial: string;
  color: string;
  connected: boolean;
  niche: string;
  profilePicture: string | null;
  customUrl: string | null;
} {
  const ch = channels.find((c) => c.channelKey === channelKey);
  if (!ch) {
    return {
      title: "Studio Channel",
      initial: "S",
      color: "#8247FF",
      connected: false,
      niche: "Business stories",
      profilePicture: null,
      customUrl: null,
    };
  }
  return {
    title: ch.channelTitle,
    initial: ch.channelTitle.trim().charAt(0).toUpperCase() || "C",
    color: ch.brandingColor || "#8247FF",
    connected: ch.connected,
    niche: ch.niche,
    profilePicture: ch.profilePicture ?? null,
    customUrl: ch.customUrl ?? null,
  };
}

export const App: React.FC = () => {
  const [pathname, setPathname] = useState<string>(
    () => window.location.pathname || "/",
  );
  const [auth, setAuth] = useState<AuthMeResponse>({
    authenticated: false,
    oauthConfigured: true,
    stripeConfigured: false,
    appDomain: "myytstudio.arionextech.in",
    plans: [],
    creditPacks: [],
  });
  const [authChecked, setAuthChecked] = useState(false);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [state, setState] = useState<StudioState | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [openMenuProjectId, setOpenMenuProjectId] = useState<string | null>(null);
  const [expandedScriptProjectId, setExpandedScriptProjectId] = useState<string | null>(null);
  const [scriptDraftByProject, setScriptDraftByProject] = useState<Record<string, string>>({});
  const [activeSceneByProject, setActiveSceneByProject] = useState<Record<string, number>>({});
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [socialNotice, setSocialNotice] = useState<string | null>(null);
  const [retryRenderProjectId, setRetryRenderProjectId] = useState<string | null>(null);
  const [activeWorkflowProjectId, setActiveWorkflowProjectId] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [projectSeoDrafts, setProjectSeoDrafts] = useState<Record<string, ProjectSeoDraft>>({});
  const [managedChannelKey, setManagedChannelKey] = useState<string | null>(null);
  const [settingsChannelKey, setSettingsChannelKey] = useState<string>("");

  // AI Idea Generator form
  const [topic, setTopic] = useState("");
  const [format, setFormat] = useState<"short" | "long-form">("short");
  const [channelKey, setChannelKey] = useState("channel_A");
  const [voice, setVoice] = useState<"en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural">("en-US-AriaNeural");
  const [videoTitle, setVideoTitle] = useState("");
  const [autoUploadFiles, setAutoUploadFiles] = useState<File[]>([]);
  const [autoUploadMode, setAutoUploadMode] = useState<"now" | "schedule">("schedule");
  const [autoUploadChannel, setAutoUploadChannel] = useState("");
  const [autoUploadStartDate, setAutoUploadStartDate] = useState(() => {
    const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  });
  const [autoUploadTime, setAutoUploadTime] = useState("18:00");
  const [autoUploadStartMode, setAutoUploadStartMode] = useState<"after_last" | "now" | "custom">("after_last");
  const [autoUploadGapHours, setAutoUploadGapHours] = useState<number>(3); // 3-hour gap default
  const [autoUploadGapUnit, setAutoUploadGapUnit] = useState<"hours" | "minutes">("hours");
  const [customVideoTimes, setCustomVideoTimes] = useState<Record<number, string>>({});

  const lastScheduledTimestampMs = React.useMemo(() => {
    if (!state || !autoUploadChannel) return 0;
    const now = Date.now();
    let maxMs = 0;
    for (const job of state.jobs) {
      if (job.channelKey !== autoUploadChannel) continue;
      if (job.status === "failed" || job.status === "published") continue;
      const t = Date.parse(job.publishAt);
      if (Number.isFinite(t) && t > now && t > maxMs) maxMs = t;
    }
    for (const proj of state.projects) {
      if (proj.channelKey !== autoUploadChannel) continue;
      if (proj.status === "published" || !proj.seo?.publishAtIso) continue;
      const t = Date.parse(proj.seo.publishAtIso);
      if (Number.isFinite(t) && t > now && t > maxMs) maxMs = t;
    }
    return maxMs;
  }, [state, autoUploadChannel]);

  const getComputedPublishTime = useCallback((index: number): Date => {
    const custom = customVideoTimes[index];
    if (custom) {
      const d = new Date(custom);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const gapMs = (autoUploadGapUnit === "minutes" ? autoUploadGapHours : autoUploadGapHours * 60) * 60_000;
    let baseTime: Date;
    if (autoUploadStartMode === "after_last") {
      if (lastScheduledTimestampMs > Date.now()) {
        baseTime = new Date(lastScheduledTimestampMs + gapMs);
      } else {
        baseTime = new Date(Date.now() + 15 * 60_000);
      }
    } else if (autoUploadStartMode === "now") {
      baseTime = new Date(Date.now() + 15 * 60_000);
    } else {
      const [year, month, day] = autoUploadStartDate.split("-").map(Number);
      const [hour, minute] = autoUploadTime.split(":").map(Number);
      baseTime = new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
    }
    return new Date(baseTime.getTime() + index * gapMs);
  }, [customVideoTimes, autoUploadStartMode, autoUploadStartDate, autoUploadTime, autoUploadGapHours, autoUploadGapUnit, lastScheduledTimestampMs]);
  const [uploadedBatchIds, setUploadedBatchIds] = useState<string[]>([]);
  const [libraryLayout, setLibraryLayout] = useState<"grid" | "list">("list");
  const [libraryFilter, setLibraryFilter] = useState<"all" | "scheduled" | "published" | "draft">("all");
  const [libraryChannelFilter, setLibraryChannelFilter] = useState<string>("all");
  const [librarySearch, setLibrarySearch] = useState<string>("");
  const [libraryPage, setLibraryPage] = useState<number>(1);
  const [libraryPageSize, setLibraryPageSize] = useState<number>(20);
  const [calendarQueuePage, setCalendarQueuePage] = useState<number>(1);
  const [calendarQueuePageSize, setCalendarQueuePageSize] = useState<number>(12);
  const [publishedPage, setPublishedPage] = useState<number>(1);
  const [publishedPageSize, setPublishedPageSize] = useState<number>(20);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewVideoError, setPreviewVideoError] = useState<boolean>(false);
  const [previewVideoMeta, setPreviewVideoMeta] = useState<{
    url: string;
    title?: string;
    youtubeId?: string | null;
    mp4Url?: string | null;
    activeSource: "youtube" | "mp4";
  } | null>(null);
  const [editingLibraryProjectId, setEditingLibraryProjectId] = useState<string | null>(null);

  // Published Videos list & filter state
  const [publishedSearch, setPublishedSearch] = useState<string>("");
  const [publishedChannelFilter, setPublishedChannelFilter] = useState<string>("all");
  const [publishedSortOrder, setPublishedSortOrder] = useState<"desc" | "asc">("desc");
  const [syncingChannels, setSyncingChannels] = useState<boolean>(false);
  const [generatingTitleProjectId, setGeneratingTitleProjectId] = useState<string | null>(null);
  const [generatingThumbnailProjectId, setGeneratingThumbnailProjectId] = useState<string | null>(null);
  const [autoGenerateThumbnail, setAutoGenerateThumbnail] = useState<boolean>(false);
  const [bulkGeneratingTitles, setBulkGeneratingTitles] = useState<boolean>(false);
  const [syncingPreUploads, setSyncingPreUploads] = useState<boolean>(false);

  const extractYouTubeVideoId = useCallback((urlOrId: string | null | undefined): string | null => {
    if (!urlOrId) return null;
    const str = urlOrId.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;
    const matchShort = str.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
    if (matchShort) return matchShort[1];
    const matchFull = str.match(/[?&]v=([a-zA-Z0-9_-]{11})|youtube\.com\/(?:embed|shorts)\/([a-zA-Z0-9_-]{11})/);
    if (matchFull) return matchFull[1] || matchFull[2];
    return null;
  }, []);

  const formatPublishDate = useCallback((isoDate: string | null | undefined): string => {
    if (!isoDate) return "—";
    try {
      const d = new Date(isoDate);
      if (isNaN(d.getTime())) return isoDate;
      return d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
    } catch {
      return isoDate;
    }
  }, []);

  const openVideoPreview = useCallback((opts: {
    url: string;
    title?: string;
    youtubeId?: string | null;
    mp4Url?: string | null;
  }) => {
    const ytId = opts.youtubeId || extractYouTubeVideoId(opts.url);
    const hasMp4 = Boolean(opts.mp4Url || (opts.url && !ytId));
    const activeSource: "youtube" | "mp4" = ytId ? "youtube" : "mp4";
    setPreviewVideoMeta({
      url: opts.url,
      title: opts.title || "Video Preview",
      youtubeId: ytId,
      mp4Url: opts.mp4Url || (ytId ? (hasMp4 ? opts.url : null) : opts.url),
      activeSource,
    });
    setPreviewVideoUrl(opts.url);
    setPreviewVideoError(false);
  }, [extractYouTubeVideoId]);

  const closeVideoPreview = useCallback(() => {
    setPreviewVideoMeta(null);
    setPreviewVideoUrl(null);
    setPreviewVideoError(false);
  }, []);

  const copyToClipboard = useCallback(async (text: string, label = "Link") => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setSocialNotice(`${label} copied to clipboard.`);
      setTimeout(() => setSocialNotice(null), 3500);
    } catch {
      setSocialNotice(`Could not copy to clipboard.`);
      setTimeout(() => setSocialNotice(null), 3000);
    }
  }, []);

  // Instagram Auto-Import state
  const [uploadSourceTab, setUploadSourceTab] = useState<"upload" | "instagram">("upload");
  const [instaHandleOrUrl, setInstaHandleOrUrl] = useState<string>("");
  const [instaImportCount, setInstaImportCount] = useState<number>(6);
  const [instaImportBusy, setInstaImportBusy] = useState<boolean>(false);
  const [instaImportStatus, setInstaImportStatus] = useState<string | null>(null);
  const [allowReimportDuplicates, setAllowReimportDuplicates] = useState<boolean>(false);
  const [socialAccountIds, setSocialAccountIds] = useState<string[]>([]);
  const [socialVideoId, setSocialVideoId] = useState("");
  const [socialTitle, setSocialTitle] = useState("");
  const [socialCaption, setSocialCaption] = useState("");
  const [socialPublishAt, setSocialPublishAt] = useState("");
  const [viralScoreReport, setViralScoreReport] = useState<{
    project: VideoProjectDoc;
    score: number;
    strengthLabel: string;
    suggestions: string[];
    firstComment: string;
    reasons: string[];
  } | null>(null);
  const [analyzingViralId, setAnalyzingViralId] = useState<string | null>(null);

  // Selected project for SEO Manager
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [seoTags, setSeoTags] = useState("");
  const [seoPublishAt, setSeoPublishAt] = useState("");
  const [seoPrivacyStatus, setSeoPrivacyStatus] = useState<"private" | "unlisted" | "public">("private");

  useEffect(() => {
    if (!state || autoUploadChannel) return;
    const channel = state.channels.find((item) => item.connected && item.hasToken);
    if (!channel) return;
    setAutoUploadChannel(channel.channelKey);
    const savedSlot = state.schedules.find((schedule) => schedule.channelKey === channel.channelKey);
    if (savedSlot) setAutoUploadTime(savedSlot.timeIst);
  }, [state, autoUploadChannel]);

  useEffect(() => {
    setLibraryPage(1);
  }, [libraryFilter, libraryChannelFilter, librarySearch, libraryPageSize]);

  useEffect(() => {
    setPublishedPage(1);
  }, [publishedChannelFilter, publishedSearch, publishedSortOrder, publishedPageSize]);

  useEffect(() => {
    const handleGlobalPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!target.closest(".yt-create-wrap")) setCreateMenuOpen(false);
      if (!target.closest(".yt-profile-wrap")) setProfileMenuOpen(false);
      if (!target.closest(".action-icon-group")) setOpenMenuProjectId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreateMenuOpen(false);
        setProfileMenuOpen(false);
        setOpenMenuProjectId(null);
      }
    };
    document.addEventListener("mousedown", handleGlobalPointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleGlobalPointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname || "/");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Synchronize authenticated studio sub-path with tab
  useEffect(() => {
    if (pathname === "/app/projects" || pathname === "/dashboard/projects" || pathname === "/dashboard/library") {
      setTab("library");
    } else if (pathname === "/app/video-studio" || pathname === "/app/voiceovers" || pathname === "/dashboard/generator") {
      setTab("auto-publisher");
    } else if (pathname === "/app/channels" || pathname === "/dashboard/channels") {
      setTab("channels");
    } else if (pathname === "/app/channel-settings") {
      setTab("channel-settings");
    } else if (pathname === "/app/viral-hub") {
      setTab("viral-hub");
    } else if (pathname === "/app/social") {
      setTab("social");
    } else if (pathname === "/app/automation") {
      setTab("overview");
    } else if (pathname === "/app/publishing" || pathname === "/dashboard/history") {
      setTab("history");
    } else if (pathname === "/app/scheduler" || pathname === "/dashboard/scheduler") {
      setTab("scheduler");
    } else if (pathname === "/app/upload-queue") {
      setTab("auto-publisher");
    } else if (pathname === "/app/settings" || pathname === "/dashboard/billing") {
      setTab("billing");
    } else if (pathname === "/app/developer" || pathname === "/dashboard/developer") {
      setTab("developer");
    } else if (pathname === "/app" || pathname === "/app/dashboard" || pathname === "/dashboard") {
      setTab("overview");
    }
  }, [pathname]);

  const handleSelectTab = useCallback((nextTab: TabKey) => {
    setTab(nextTab);
    const pathMap: Record<TabKey, string> = {
      overview: "/app/dashboard",
      generator: "/app/upload-queue",
      library: "/app/projects",
      thumbnails: "/app/projects",
      seo: "/app/projects",
      channels: "/app/channels",
      "channel-settings": "/app/channel-settings",
      "viral-hub": "/app/viral-hub",
      social: "/app/social",
      scheduler: "/app/scheduler",
      "auto-publisher": "/app/upload-queue",
      history: "/app/publishing",
      billing: "/app/settings",
      developer: "/app/developer",
    };
    const target = pathMap[nextTab] || "/app";
    if (window.location.pathname !== target) {
      window.history.pushState({}, "", target);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setAuthLoadError(null);
      const meRes = await fetch("/api/auth/me", { credentials: "include" });
      const meData = await meRes.json() as AuthMeResponse;
      setAuth(meData);
      setAuthChecked(true);
      if (!meRes.ok) throw new Error((meData as { error?: string }).error || `Unable to verify your session (${meRes.status}).`);
      if (!meData.authenticated) { setState(null); return; }

      const stateRes = await fetch("/api/state", { credentials: "include" });
      const stateData = await stateRes.json().catch(() => ({})) as StudioState & { error?: string };
      if (!stateRes.ok) throw new Error(stateData.error || `Workspace data could not be loaded (${stateRes.status}).`);
      const data = stateData as StudioState;
      setState(data);
      setErrorBanner(null);
    const linkedChannels = data.channels.filter((channel) => channel.connected && channel.hasToken);
    if (linkedChannels.length > 0 && !linkedChannels.some((c) => c.channelKey === channelKey)) {
      setChannelKey(linkedChannels[0].channelKey);
    }
    if (!selectedProjectId && data.projects.length > 0) {
      const p = data.projects[0];
      setSelectedProjectId(p._id);
      setSeoTitle(p.seo.title);
      setSeoDescription(p.seo.description);
      setSeoTags(p.seo.tags.join(", "));
      setSeoPrivacyStatus(p.seo.privacyStatus);
      setSeoPublishAt(p.seo.publishAtIso ? toLocalDateTimeValue(new Date(p.seo.publishAtIso)) : "");
    }
    } catch (error) {
      setAuthChecked(true);
      const message = error instanceof Error ? error.message : "The app could not load your account.";
      setAuthLoadError(message);
      setErrorBanner(message);
    }
  }, [channelKey, selectedProjectId]);

  const hasUploadingJobs = Boolean(state?.jobs.some((j) => j.status === "uploading"));
  const overdueNotUploadedCount = state?.jobs.filter((job) =>
    ["queued", "ready", "scheduled"].includes(job.status) &&
    !job.youtubeVideoId &&
    !job.simulated &&
    Number.isFinite(Date.parse(job.publishAt)) &&
    Date.parse(job.publishAt) < Date.now()
  ).length ?? 0;

  const handleRescheduleOverdue = async () => {
    setBusyMsg("Moving overdue videos into future publishing slots...");
    try {
      const response = await fetch("/api/publish/reschedule-overdue", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const result = await response.json().catch(() => ({})) as { error?: string; message?: string; updatedCount?: number };
      if (!response.ok) throw new Error(result.error || `Could not reschedule videos (${response.status}).`);
      await refresh();
      notifyToast(result.message || `Moved ${result.updatedCount ?? 0} video(s) to future slots.`, "success");
    } catch (error) {
      notifyToast(error instanceof Error ? error.message : "Could not reschedule overdue videos.", "error");
    } finally {
      setBusyMsg(null);
    }
  };

  useEffect(() => {
    if (errorBanner) notifyToast(errorBanner.replace(/^⚠️\s*/, ""), "error");
  }, [errorBanner]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const intervalMs = hasUploadingJobs ? 6000 : 25000;
    const timer = setInterval(() => {
      if (document.hidden || editingLibraryProjectId) return;
      void refresh();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [refresh, hasUploadingJobs, editingLibraryProjectId]);

  useEffect(() => {
    if (!activeWorkflowProjectId || !auth.authenticated) return;
    let stopped = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/render/${activeWorkflowProjectId}/status`, { credentials: "include" });
        if (!response.ok) return;
        const progress = (await response.json()) as RenderProgress;
        if (!stopped) setRenderProgress(progress);
      } catch {
        // The render request remains authoritative; transient status polling failures are retried.
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 800);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [activeWorkflowProjectId, auth.authenticated]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.error || `Sign out failed (${response.status}). Please try again.`);
      }

      window.location.replace("/login");
    } catch (error) {
      notifyToast(error instanceof Error ? error.message : "Sign out failed. Please try again.", "error");
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleConnectChannel(chKey: string) {
    const res = await fetch(
      `/api/youtube/oauth/start?channelKey=${encodeURIComponent(chKey)}`,
      { credentials: "include" },
    );
    const data = (await res.json()) as { configured?: boolean; authUrl?: string; error?: string };
    if (!res.ok || !data.configured || !data.authUrl) {
      setErrorBanner(
        data.error || "Google OAuth client credentials are not configured.",
      );
      return;
    }
    window.location.assign(data.authUrl);
  }

  async function handleSyncChannels(chKey?: string) {
    setSyncingChannels(true);
    setErrorBanner(null);
    try {
      const endpoint = chKey ? `/api/channels/${encodeURIComponent(chKey)}/sync` : "/api/channels/sync";
      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as { success?: boolean; synced?: number; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Failed to sync YouTube channel information.");
      }
      await refresh();
      setSocialNotice(`Synced with YouTube: latest channel names, profile pictures & handles updated.`);
      setTimeout(() => setSocialNotice(null), 4500);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to sync YouTube channels.");
    } finally {
      setSyncingChannels(false);
    }
  }

  async function handleConnectMeta() {
    setErrorBanner(null);
    try {
      const response = await fetch("/api/meta/oauth/start", { credentials: "include" });
      const body = await response.json() as { configured?: boolean; authUrl?: string; error?: string };
      if (!response.ok || !body.configured || !body.authUrl) { setErrorBanner(body.error || "Meta OAuth is not configured on the server."); return; }
      window.location.assign(body.authUrl);
    } catch (error) { setErrorBanner(error instanceof Error ? error.message : "Could not start Meta authorization."); }
  }

  async function handleDisconnectMeta(accountId: string) {
    const response = await fetch(`/api/meta/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE", credentials: "include" });
    if (!response.ok) { setErrorBanner("Could not disconnect this account."); return; }
    await refresh();
  }

  async function handleUpdateChannel(
    channelKey: string,
    updates: {
      channelTitle?: string;
      niche?: string;
      defaultFormat?: "short" | "long-form";
      brandingColor?: string;
      timeIst?: string;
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
    }
  ) {
    setBusyMsg("Saving channel settings...");
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelKey)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || "Failed to save channel settings.");
      } else {
        setSocialNotice("Channel settings saved successfully.");
        setTimeout(() => setSocialNotice(null), 3500);
        await refresh();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Error saving channel.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleDeleteChannel(channelKey: string, channelTitle: string) {
    if (!window.confirm(`Are you sure you want to disconnect and remove channel "${channelTitle}"?`)) return;
    setBusyMsg("Removing channel...");
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelKey)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || "Failed to remove channel.");
      } else {
        await refresh();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Error removing channel.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handlePublishJobNow(jobId: string) {
    setBusyMsg("Uploading video to YouTube now...");
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/publish/run/${jobId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ publishNow: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "YOUTUBE_REAUTH_REQUIRED" || /invalid_grant/i.test(data.error || "")) {
          setErrorBanner(
            "⚠️ YouTube authorization expired or was revoked by Google (invalid_grant). Click 'Reconnect Channel with Google' below to re-authorize."
          );
        } else {
          setErrorBanner(data.error || "Failed to publish video to YouTube.");
        }
      } else {
        await refresh();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Error publishing video.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleSocialPublish(event: React.FormEvent) {
    event.preventDefault();
    if (!socialAccountIds.length || !socialVideoId || !socialTitle.trim() || !socialCaption.trim()) { setErrorBanner("Choose a video and one or more connected accounts, then complete the title and caption."); return; }
    setBusyMsg(socialPublishAt ? "Scheduling posts to selected accounts…" : "Publishing to selected accounts…");
    setErrorBanner(null);
    setSocialNotice(null);
    try {
      const response = await fetch("/api/social/publish", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ accountIds: socialAccountIds, videoId: socialVideoId, title: socialTitle, caption: socialCaption, publishAt: socialPublishAt ? new Date(socialPublishAt).toISOString() : new Date().toISOString() }) });
      const body = await response.json() as { error?: string; errors?: string[]; message?: string; processing?: boolean };
      if (!response.ok && response.status !== 207) { setErrorBanner(body.error || "Could not create the social post."); return; }
      if (body.errors?.length) setErrorBanner(`Some destinations failed: ${body.errors.join(" · ")}`);
      else setSocialNotice(body.message || (socialPublishAt ? "Posts scheduled. They will publish at the selected time." : "Publishing finished for the selected accounts."));
      await refresh();
    } catch (error) { setErrorBanner(error instanceof Error ? error.message : "Publishing request failed."); }
    finally { setBusyMsg(null); }
  }

  async function handleAddChannel() {
    setErrorBanner(null);
    const unlinkedSlot = state?.channels.find((channel) => !channel.connected);
    if (unlinkedSlot) {
      await handleConnectChannel(unlinkedSlot.channelKey);
      return;
    }
    setBusyMsg("Preparing secure YouTube connection...");
    try {
      const res = await fetch("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ channelTitle: `YouTube channel ${(state?.channels.length ?? 0) + 1}` }),
      });
      const body = await res.json() as { channelKey?: string; error?: string };
      if (!res.ok || !body.channelKey) {
        setErrorBanner(body.error || "Failed to add channel");
        return;
      }
      await refresh();
      await handleConnectChannel(body.channelKey);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : "Unable to start YouTube connection.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function generateProject(params: {
    topic: string;
    title: string;
    format: "short" | "long-form";
    channelKey: string;
    voice: "en-US-AriaNeural" | "en-US-GuyNeural" | "en-GB-SoniaNeural" | "en-IN-NeerjaNeural";
  }) {
    if (params.topic.trim().length < 20) {
      setErrorBanner("Add your complete story brief (at least 20 characters) before generating.");
      return;
    }
    setErrorBanner(null);
    setBusyMsg("Directing AI script, visual scene filmstrip & SEO package...");
    try {
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(params),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Generation blocked by plan quota");
        return;
      }
      const project = (await res.json()) as VideoProjectDoc;
      setTopic("");
      setVideoTitle("");
      setActiveWorkflowProjectId(project._id);
      setRenderProgress(null);
      await refresh();
      await handleRenderVideo(project._id);
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleGenerateIdea(e: React.FormEvent) {
    e.preventDefault();
    await generateProject({ topic, title: videoTitle, format, channelKey, voice });
  }

  async function handleUploadAndSchedule(e: React.FormEvent) {
    e.preventDefault();
    setErrorBanner(null);
    if (!autoUploadFiles.length) {
      setErrorBanner("Choose one or more videos to upload.");
      return;
    }
    const batchFiles = [...autoUploadFiles];
    setBusyMsg(`Preparing video 1 of ${batchFiles.length}...`);
    try {
      const formData = new FormData();
      for (const [index, file] of batchFiles.entries()) {
        setBusyMsg(`Preparing video ${index + 1} of ${batchFiles.length}...`);
        formData.append("videos", file);
        const details = await makeVideoThumbnail(file);
        if (details) formData.set(`videoMeta_${index}`, JSON.stringify({ durationSec: details.durationSec, width: details.width, height: details.height }));
        if (autoGenerateThumbnail && details?.thumbnail) formData.append("thumbnails", new File([details.thumbnail], `thumbnail-${index}.jpg`, { type: "image/jpeg" }));
        details?.analysisFrames.forEach((frame, frameIndex) => formData.append("analysisFrames", new File([frame], `analysis-${index}-${frameIndex}.jpg`, { type: "image/jpeg" })));
      }
      formData.set("channelKey", autoUploadChannel);
      formData.set("format", "short");
      formData.set("publishMode", autoUploadMode);
      formData.set("autoGenerateThumbnail", String(autoGenerateThumbnail));
      if (autoUploadMode === "schedule") {
        formData.set("startMode", autoUploadStartMode);
        formData.set("startDate", autoUploadStartDate);
        formData.set("timeIst", autoUploadTime);
        const gapMins = autoUploadGapUnit === "minutes" ? autoUploadGapHours : Math.round(autoUploadGapHours * 60);
        formData.set("intervalMinutes", String(gapMins));
        const customTimesList = batchFiles.map((_, i) => getComputedPublishTime(i).toISOString());
        formData.set("customPublishTimes", JSON.stringify(customTimesList));
      }
      setBusyMsg(`Uploading ${batchFiles.length} video${batchFiles.length === 1 ? "" : "s"} and reserving calendar slots...`);
      const response = await fetch("/api/auto-publisher/upload", { method: "POST", credentials: "include", body: formData });
      const result = await response.json() as { projects?: VideoProjectDoc[]; error?: string };
      if (!response.ok || !result.projects) {
        setErrorBanner(result.error || "Unable to upload and schedule these videos.");
        return;
      }
      setUploadedBatchIds(result.projects.map((project) => project._id));
      setAutoUploadFiles([]);
      setCustomVideoTimes({});
      const fileInput = document.getElementById("auto-video-files") as HTMLInputElement | null;
      if (fileInput) fileInput.value = "";
      await refresh();
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : "Upload failed. Check the connection and try again.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleInstagramImport(e: React.FormEvent) {
    e.preventDefault();
    if (!instaHandleOrUrl.trim()) {
      setErrorBanner("Enter an Instagram username (e.g. @username) or paste Instagram Reel URLs.");
      return;
    }
    if (!autoUploadChannel) {
      setErrorBanner("Select a connected YouTube channel.");
      return;
    }
      setInstaImportBusy(true);
    setInstaImportStatus("Starting fast background import & staggered scheduler...");
    setErrorBanner(null);
    try {
      const rawInput = instaHandleOrUrl.trim();
      const extractedUrls = rawInput.match(/https?:\/\/[^\s"',;]+/g);
      const isUrlList = Boolean(extractedUrls && extractedUrls.length > 0);
      const cleanHandle = isUrlList
        ? undefined
        : rawInput.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split("/")[0].split("?")[0].trim();

      const gapMins = autoUploadGapUnit === "minutes" ? autoUploadGapHours : Math.round(autoUploadGapHours * 60);
      const res = await fetch("/api/instagram/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          channelKey: autoUploadChannel,
          handle: isUrlList ? undefined : cleanHandle,
          urls: isUrlList ? extractedUrls : undefined,
          intervalMinutes: gapMins,
          startMode: autoUploadStartMode,
          startDate: autoUploadStartDate,
          timeIst: autoUploadTime,
          maxVideos: instaImportCount,
          allowDuplicates: allowReimportDuplicates,
          generateThumbnail: autoGenerateThumbnail,
        }),
      });

      const body = await res.json() as {
        success?: boolean;
        async?: boolean;
        importJobId?: string;
        importedCount?: number;
        totalRequested?: number;
        currentMessage?: string;
        error?: string;
      };
      if (!res.ok || !body.success) {
        setErrorBanner(body.error || "Failed to import Instagram reels.");
        setInstaImportStatus(null);
        return;
      }

      if (body.async && body.importJobId) {
        setInstaImportStatus(body.currentMessage || `Background import started for ${body.totalRequested ?? ""} video(s)...`);
        setInstaHandleOrUrl("");
        const jobId = body.importJobId;
        let finished = false;
        while (!finished) {
          await new Promise((r) => setTimeout(r, 1500));
          const statusRes = await fetch(`/api/instagram/import-status/${encodeURIComponent(jobId)}`, { credentials: "include" });
          if (!statusRes.ok) break;
          const job = await statusRes.json() as {
            status: "fetching" | "downloading" | "completed" | "failed";
            importedCount: number;
            totalRequested: number;
            skippedCount: number;
            currentMessage: string;
            error?: string;
          };
          setInstaImportStatus(job.currentMessage);
          if (job.importedCount > 0) {
            void refresh();
          }
          if (job.status === "completed") {
            finished = true;
            setInstaImportStatus(`Completed! Scheduled ${job.importedCount} video(s) with a ${autoUploadGapHours} ${autoUploadGapUnit} gap.${job.skippedCount > 0 ? ` (${job.skippedCount} duplicates skipped)` : ""}`);
            await refresh();
          } else if (job.status === "failed") {
            finished = true;
            setErrorBanner(job.error || job.currentMessage || "Import failed.");
            setInstaImportStatus(null);
          }
        }
      } else {
        setInstaImportStatus(`Success! Imported and scheduled ${body.importedCount} videos with a ${autoUploadGapHours}h gap!`);
        setInstaHandleOrUrl("");
        await refresh();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Instagram import failed.");
      setInstaImportStatus(null);
    } finally {
      setInstaImportBusy(false);
    }
  }

  async function handleRenderVideo(projectId: string) {
    setErrorBanner(null);
    setRetryRenderProjectId(projectId);
    setOpenMenuProjectId(null);
    setBusyMsg("Rendering 3D motion scenes, voiceover audio & HD thumbnail...");
    try {
      const project = state?.projects.find((item) => item._id === projectId);
      const scriptDraft = scriptDraftByProject[projectId];
      if (project && scriptDraft !== undefined && scriptDraft.trim() !== project.script) {
        const saveRes = await fetch(`/api/projects/${projectId}/script`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ script: scriptDraft }),
        });
        if (!saveRes.ok) {
          const body = (await saveRes.json()) as { error?: string };
          setErrorBanner(body.error || "Save the narration before rendering");
          return;
        }
      }
      const res = await fetch(`/api/render/${projectId}`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Render failed");
        return;
      }
      setRetryRenderProjectId(null);
      await refresh();
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : "Render request failed. Please try again.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleSaveScript(projectId: string) {
    setBusyMsg("Saving narration script...");
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/script`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ script: scriptDraftByProject[projectId] ?? "" }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Unable to save narration script");
        return;
      }
      await refresh();
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleRenderThumbnail(projectId: string) {
    setErrorBanner(null);
    setOpenMenuProjectId(null);
    setGeneratingThumbnailProjectId(projectId);
    setBusyMsg("Generating thumbnail for this video...");
    try {
      const res = await fetch(`/api/thumbnail/${projectId}`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Thumbnail generation failed");
        return;
      }
      setSocialNotice("Thumbnail generated for the selected video.");
      await refresh();
    } finally {
      setGeneratingThumbnailProjectId(null);
      setBusyMsg(null);
    }
  }

  async function handleClearThumbnail(projectId: string) {
    setErrorBanner(null);
    setBusyMsg("Removing thumbnail...");
    try {
      const res = await fetch(`/api/auto-publisher/${projectId}/thumbnail`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Unable to remove thumbnail.");
        return;
      }
      setSocialNotice("Thumbnail removed from video.");
      await refresh();
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleQueueAndPublish(project: VideoProjectDoc, video: RenderedVideoDoc) {
    setErrorBanner(null);
    setOpenMenuProjectId(null);
    setBusyMsg(`Queueing & uploading ${project.title}...`);
    try {
      const draft = projectSeoDrafts[project._id];
      const uploadProject = draft ? await handleSaveProjectSeo(project, draft) : project;
      if (!uploadProject) return;
      const existingJob = state?.jobs.find((job) => job.projectId === uploadProject._id && job.videoId === video._id && ["scheduled", "ready", "failed", "uploading", "published"].includes(job.status));
      if (existingJob?.status === "published") { setErrorBanner("This video is already published on YouTube."); return; }
      if (existingJob?.status === "uploading") { setErrorBanner("This video is already uploading to YouTube. Check the publishing calendar for progress."); return; }
      let jobId = existingJob?._id;
      if (!jobId) {
        setBusyMsg("Preparing YouTube publish…");
        const enqueueRes = await fetch("/api/publish/enqueue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            channelKey: uploadProject.channelKey,
            projectId: uploadProject._id,
            videoId: video._id,
            publishAt: uploadProject.seo.publishAtIso ?? new Date().toISOString(),
          }),
        });
        const job = (await enqueueRes.json()) as PublishingJobDoc & { error?: string };
        if (!enqueueRes.ok || !job._id) {
          setErrorBanner(job.error || "Unable to schedule this video");
          return;
        }
        jobId = job._id;
      }
      setBusyMsg(uploadProject.seo.publishAtIso ? "Uploading and scheduling on YouTube…" : "Publishing publicly now… uploading to YouTube.");
      const publishRes = await fetch(`/api/publish/run/${jobId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ publishNow: !uploadProject.seo.publishAtIso }),
      });
      if (!publishRes.ok) {
        const body = (await publishRes.json()) as { error?: string; code?: string };
        if (body.code === "YOUTUBE_REAUTH_REQUIRED" || /invalid_grant/i.test(body.error || "")) {
          setErrorBanner(
            "⚠️ YouTube authorization expired or was revoked by Google (invalid_grant). Click 'Reconnect Channel with Google' below to re-authorize."
          );
        } else {
          setErrorBanner(body.error || "Video is queued, but YouTube upload did not start");
        }
        await refresh();
        return;
      }
      await refresh();
    } finally {
      setBusyMsg(null);
    }
  }

  function openProjectSeo(project: VideoProjectDoc) {
    setSelectedProjectId(project._id);
    setSeoTitle(project.seo.title);
    setSeoDescription(project.seo.description);
    setSeoTags(project.seo.tags.join(", "));
    setSeoPrivacyStatus(project.seo.privacyStatus);
    setSeoPublishAt(project.seo.publishAtIso ? toLocalDateTimeValue(new Date(project.seo.publishAtIso)) : "");
    setOpenMenuProjectId(null);
    setTab("seo");
  }

  function setProjectPublishMode(projectId: string, draft: ProjectSeoDraft, mode: "now" | "schedule") {
    setProjectSeoDrafts((drafts) => ({
      ...drafts,
      [projectId]: {
        ...draft,
        publishAt: mode === "now" ? "" : draft.publishAt || toLocalDateTimeValue(new Date(Date.now() + 60 * 60_000)),
        privacyStatus: mode === "now" ? "public" : "private",
      },
    }));
  }

  async function handleSaveProjectSeo(project: VideoProjectDoc, draft: ProjectSeoDraft): Promise<VideoProjectDoc | null> {
    setBusyMsg("Saving title, description & schedule...");
    setErrorBanner(null);
    try {
      const response = await fetch(`/api/projects/${project._id}/seo`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: draft.title,
          description: draft.description,
          tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
          publishAtIso: draft.publishAt ? new Date(draft.publishAt).toISOString() : null,
          privacyStatus: draft.privacyStatus,
          channelKey: draft.channelKey,
        }),
      });
      const body = await response.json() as VideoProjectDoc & { error?: string };
      if (!response.ok) {
        setErrorBanner(body.error || "Unable to save video details");
        return null;
      }
      await refresh();
      return body;
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : "Unable to save video details");
      return null;
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleDeleteUploadedVideo(project: VideoProjectDoc) {
    if (!window.confirm(`Remove “${project.title}” from your library? If it is scheduled, the YouTube video will be made private first. Published YouTube videos remain on your channel.`)) return;
    setBusyMsg("Removing video from your library...");
    setErrorBanner(null);
    try {
      const response = await fetch(`/api/projects/${project._id}`, { method: "DELETE", credentials: "include" });
      const result = await response.json() as { error?: string };
      if (!response.ok) { setErrorBanner(result.error || "Unable to remove this video."); return; }
      setProjectSeoDrafts((drafts) => { const next = { ...drafts }; delete next[project._id]; return next; });
      await refresh();
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : "Unable to remove this video.");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleSaveSeo(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProjectId) return;
    setBusyMsg("Saving SEO metadata...");
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/projects/${selectedProjectId}/seo`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: seoTitle,
          description: seoDescription,
          tags: seoTags.split(",").map((t) => t.trim()).filter(Boolean),
          publishAtIso: seoPublishAt ? new Date(seoPublishAt).toISOString() : null,
          privacyStatus: seoPrivacyStatus,
        }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorBanner(body.error || "Unable to save video details");
        return;
      }
      await refresh();
    } finally {
      setBusyMsg(null);
    }
  }

  useEffect(() => {
    if (!authChecked) return;
    if ((pathname === "/login" || pathname === "/signup" || pathname === "/register") && auth.authenticated && state) {
      navigate("/app");
    } else if (pathname === "/" && auth.authenticated && state) {
      navigate("/app");
    } else if ((pathname.startsWith("/dashboard") || pathname.startsWith("/app")) && !auth.authenticated && !authLoadError) {
      navigate("/login");
    }
  }, [authChecked, auth, authLoadError, state, pathname, navigate]);

  const isAppRoute = pathname.startsWith("/dashboard") || pathname.startsWith("/app");

  if (pathname === "/admin") { window.location.replace("/admin.html"); return <StudioLoader label="Opening company control center…" />; }

  if (pathname === "/privacy") {
    return <PrivacyPolicyPage appDomain={auth.appDomain} onNavigate={navigate} />;
  }

  if (pathname === "/terms") {
    return <TermsOfServicePage appDomain={auth.appDomain} onNavigate={navigate} />;
  }

  if (pathname === "/" && !auth.authenticated) {
    return <PublicHomePage appDomain={auth.appDomain} onNavigate={navigate} />;
  }

  if (isAppRoute && !authChecked) {
    return <StudioLoader label="Restoring Creative Studio..." />;
  }

  if (isAppRoute && authLoadError) {
    return <main className="admin-gate"><section><h1>Could not verify your sign-in</h1><p>{authLoadError}</p><button className="btn" onClick={() => void refresh()}>Retry</button><button className="btn secondary" onClick={() => navigate("/login")}>Go to sign in</button></section></main>;
  }

  if (isAppRoute && !auth.authenticated) {
    return (
      <AuthPage
        oauthConfigured={auth.oauthConfigured}
        onNavigate={navigate}
        onAuthSuccess={refresh}
      />
    );
  }

  if (pathname === "/login") {
    if (auth.authenticated) {
      navigate("/app");
      return <StudioLoader label="Opening Creative Studio..." />;
    }
    return (
      <AuthPage
        oauthConfigured={auth.oauthConfigured}
        onNavigate={navigate}
        onAuthSuccess={refresh}
      />
    );
  }

  if (pathname === "/signup" || pathname === "/register") {
    if (auth.authenticated) {
      navigate("/app");
      return <StudioLoader label="Opening Creative Studio..." />;
    }
    return (
      <AuthPage
        oauthConfigured={auth.oauthConfigured}
        onNavigate={navigate}
        onAuthSuccess={refresh}
      />
    );
  }

  if (!isAppRoute) {
    if (auth.authenticated && state) {
      navigate("/app");
      return <StudioLoader label="Opening your YouTube workspace..." />;
    }
    return (
      <AuthPage
        oauthConfigured={auth.oauthConfigured}
        onNavigate={navigate}
        onAuthSuccess={refresh}
      />
    );
  }

  if (!auth.authenticated) return <AuthPage oauthConfigured={auth.oauthConfigured} onNavigate={navigate} onAuthSuccess={refresh} />;
  if (!state) return <StudioLoader label="Loading your YouTube workspace..." />;

  const userInitial = (state.user.name || state.user.email || "C").charAt(0).toUpperCase();
  const connectedChannels = state.channels.filter((channel) => channel.connected && channel.hasToken);
  const connectedChannelCount = connectedChannels.length;
  const effectiveUploadChannel =
    autoUploadChannel && connectedChannels.some((c) => c.channelKey === autoUploadChannel)
      ? autoUploadChannel
      : connectedChannels[0]?.channelKey ?? "";
  const libraryProjects = state.projects.filter((project) => project.compositionId === "UploadedVideo");
  const channelLibraryProjects = libraryChannelFilter === "all"
    ? libraryProjects
    : libraryProjects.filter((project) => project.channelKey === libraryChannelFilter);
  const filteredLibraryProjects = channelLibraryProjects.filter((project) => {
    if (librarySearch.trim()) {
      const q = librarySearch.toLowerCase().trim();
      const titleMatch = project.title.toLowerCase().includes(q) || project.seo.title.toLowerCase().includes(q);
      const tagsMatch = project.seo.tags.some((t) => t.toLowerCase().includes(q));
      if (!titleMatch && !tagsMatch) return false;
    }
    if (libraryFilter === "scheduled") {
      const job = state.jobs.find((j) => j.projectId === project._id);
      return job?.status === "scheduled" || Boolean(project.seo.publishAtIso && new Date(project.seo.publishAtIso).getTime() > Date.now());
    }
    if (libraryFilter === "published") {
      const job = state.jobs.find((j) => j.projectId === project._id);
      return project.status === "published" || job?.status === "published";
    }
    if (libraryFilter === "draft") {
      const job = state.jobs.find((j) => j.projectId === project._id);
      return !job || (job.status !== "published" && job.status !== "scheduled" && project.status !== "published");
    }
    return true;
  });
  const libraryTotalPages = Math.max(1, Math.ceil(filteredLibraryProjects.length / libraryPageSize));
  const safeLibraryPage = Math.min(Math.max(1, libraryPage), libraryTotalPages);
  const paginatedLibraryProjects = filteredLibraryProjects.slice(
    (safeLibraryPage - 1) * libraryPageSize,
    safeLibraryPage * libraryPageSize,
  );
  const activeWorkflowProject = activeWorkflowProjectId
    ? state.projects.find((project) => project._id === activeWorkflowProjectId) ?? null
    : null;
  const activeWorkflowVideo = activeWorkflowProject
    ? state.renderedVideos.find((video) => video.projectId === activeWorkflowProject._id) ?? null
    : null;
  const activeWorkflowSeoDraft: ProjectSeoDraft | null = activeWorkflowProject
    ? projectSeoDrafts[activeWorkflowProject._id] ?? {
        title: activeWorkflowProject.seo.title,
        description: activeWorkflowProject.seo.description,
        tags: activeWorkflowProject.seo.tags.join(", "),
        privacyStatus: activeWorkflowProject.seo.privacyStatus,
        publishAt: activeWorkflowProject.seo.publishAtIso
          ? toLocalDateTimeValue(new Date(activeWorkflowProject.seo.publishAtIso))
          : "",
      }
    : null;

  const handleAnalyzeViralScore = async (project: VideoProjectDoc) => {
    setAnalyzingViralId(project._id);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project._id)}/viral-score`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as {
        score?: number;
        strengthLabel?: string;
        suggestions?: string[];
        firstComment?: string;
        reasons?: string[];
        error?: string;
      };
      if (!res.ok || typeof data.score !== "number") {
        throw new Error(data.error || "Could not analyze viral hook score.");
      }
      setViralScoreReport({
        project,
        score: data.score,
        strengthLabel: data.strengthLabel || "Strong Hook",
        suggestions: data.suggestions || [],
        firstComment: data.firstComment || "",
        reasons: data.reasons || [],
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Viral analysis failed.");
    } finally {
      setAnalyzingViralId(null);
    }
  };

  const handleApplyViralTitle = async (project: VideoProjectDoc, newTitle: string) => {
    setBusyMsg("Applying viral title...");
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project._id)}/seo`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: newTitle.slice(0, 100),
          description: project.seo.description,
          tags: project.seo.tags,
          publishAtIso: project.seo.publishAtIso,
          privacyStatus: project.seo.privacyStatus,
          channelKey: project.channelKey,
        }),
      });
      if (!res.ok) throw new Error("Failed to apply title.");
      setViralScoreReport(null);
      setSocialNotice(`Viral title applied: "${newTitle.slice(0, 60)}"`);
      setTimeout(() => setSocialNotice(null), 4000);
      await refresh();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to update title.");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleGenerateTitle = async (projectId: string) => {
    setGeneratingTitleProjectId(projectId);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/generate-title`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as { success?: boolean; title?: string; error?: string };
      if (!res.ok || !data.title) {
        throw new Error(data.error || "Failed to generate video title.");
      }
      const newTitle = data.title;
      setProjectSeoDrafts((prev) => ({
        ...prev,
        [projectId]: {
          ...(prev[projectId] || { description: "", tags: "", privacyStatus: "private", publishAt: "" }),
          title: newTitle,
        },
      }));
      await refresh();
      setSocialNotice(`AI Title updated: "${newTitle}"`);
      setTimeout(() => setSocialNotice(null), 4000);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to generate title.");
    } finally {
      setGeneratingTitleProjectId(null);
    }
  };

  const handleBulkGenerateTitles = async (targetIds?: string[]) => {
    const targets = targetIds && targetIds.length > 0
      ? targetIds
      : filteredLibraryProjects.map((p) => p._id);
    if (targets.length === 0) return;
    setBulkGeneratingTitles(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/projects/bulk-generate-titles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectIds: targets }),
      });
      const data = (await res.json()) as { success?: boolean; updatedCount?: number; titles?: Record<string, string>; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Failed to bulk generate titles.");
      }
      if (data.titles) {
        setProjectSeoDrafts((prev) => {
          const next = { ...prev };
          for (const [pid, t] of Object.entries(data.titles!)) {
            next[pid] = {
              ...(next[pid] || { description: "", tags: "", privacyStatus: "private", publishAt: "" }),
              title: t,
            };
          }
          return next;
        });
      }
      await refresh();
      setSocialNotice(`Successfully generated AI titles for ${data.updatedCount ?? targets.length} videos.`);
      setTimeout(() => setSocialNotice(null), 4500);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to bulk generate titles.");
    } finally {
      setBulkGeneratingTitles(false);
    }
  };

  const handleSyncAllPreUploads = async (targetChannelKey?: string) => {
    setSyncingPreUploads(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/publish/sync-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(targetChannelKey ? { channelKey: targetChannelKey } : {}),
      });
      const body = (await res.json()) as { success?: boolean; message?: string; error?: string };
      if (!res.ok) {
        setErrorBanner(body.error || "Unable to start YouTube cloud sync.");
        return;
      }
      setSocialNotice(body.message || "Pre-uploading all scheduled videos to YouTube Cloud...");
      await refresh();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to sync videos to YouTube Cloud.");
    } finally {
      setSyncingPreUploads(false);
    }
  };

  return (
    <div className="yt-shell">
      {/* Full-Width Sticky YouTube Studio Top App Bar */}
      <header className="yt-app-topbar">
        <div className="yt-app-topbar-left">
          <button
            type="button"
            className="yt-hamburger-btn"
            onClick={() => {
              if (window.innerWidth <= 960) {
                setDrawerOpen((prev) => !prev);
              } else {
                setSidebarCollapsed((prev) => !prev);
              }
            }}
            aria-label="Toggle Studio menu"
            title="Menu"
          >
            <Menu size={20} />
          </button>

          <button
            type="button"
            className="yt-studio-brand-btn"
            onClick={() => handleSelectTab("overview")}
            title="YouTube Studio Home"
          >
            <BrandLogo size={26} animate={false} />
            <span className="yt-studio-wordmark">
              <strong>Studio</strong>
              <small className="hide-on-mobile">{connectedChannelCount} linked</small>
            </span>
          </button>
        </div>

        {/* Center YouTube Studio Search Bar */}
        <div className="yt-app-search-bar hide-on-mobile">
          <Search size={15} className="yt-app-search-icon" />
          <input
            type="search"
            placeholder="Search across your channel videos..."
            value={tab === "history" ? publishedSearch : librarySearch}
            onChange={(e) => {
              const val = e.target.value;
              if (tab === "history") {
                setPublishedSearch(val);
              } else {
                setLibrarySearch(val);
                if (tab !== "library" && val.trim().length > 0) {
                  handleSelectTab("library");
                }
              }
            }}
            aria-label="Search across your channel"
          />
        </div>

        {/* Right YouTube Studio Action Cluster */}
        <div className="yt-app-topbar-right">
          <button
            type="button"
            className="yt-icon-circle-btn"
            onClick={() => void handleSyncChannels()}
            disabled={syncingChannels}
            title="Sync channel names & profile pictures from YouTube"
            aria-label="Sync channels"
          >
            <RefreshCw size={16} className={syncingChannels ? "vms-spin" : ""} />
          </button>

          <div className="yt-create-wrap">
            <button
              type="button"
              className="yt-create-btn"
              onClick={() => setCreateMenuOpen((open) => !open)}
              aria-expanded={createMenuOpen}
            >
              <Plus size={16} />
              <span>Create</span>
            </button>
            {createMenuOpen ? (
              <div className="yt-create-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    setUploadSourceTab("upload");
                    handleSelectTab("auto-publisher");
                  }}
                >
                  <Upload size={15} />
                  <span>Upload videos</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    setUploadSourceTab("instagram");
                    handleSelectTab("auto-publisher");
                  }}
                >
                  <InstagramIcon size={15} />
                  <span>Import Instagram Reels</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    handleSelectTab("channels");
                  }}
                >
                  <Tv size={15} />
                  <span>Connect YouTube channel</span>
                </button>
              </div>
            ) : null}
          </div>

          <div className="yt-profile-wrap">
            <button
              type="button"
              className="yt-profile-avatar-btn"
              aria-expanded={profileMenuOpen}
              onClick={() => setProfileMenuOpen((open) => !open)}
              title={`${state.user.name} (${state.user.email})`}
            >
              {state.user.avatarUrl ? (
                <img
                  src={state.user.avatarUrl}
                  alt={state.user.name}
                  className="yt-topbar-avatar-img"
                />
              ) : (
                <span className="avatar-circle" aria-hidden="true">
                  {userInitial}
                </span>
              )}
            </button>
            {profileMenuOpen ? (
              <div className="profile-menu" role="menu">
                <div className="profile-menu-heading">
                  <strong>{state.user.name}</strong>
                  <span>{state.user.email}</span>
                </div>
                <button type="button" role="menuitem" onClick={() => { setProfileMenuOpen(false); handleSelectTab("channels"); }}>
                  <Tv size={15} /> My connected channels
                </button>
                <button type="button" role="menuitem" disabled={loggingOut} onClick={() => { void handleLogout(); }}>
                  <LogOut size={15} /> {loggingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className={`layout${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
        <div
          className={drawerOpen ? "drawer-backdrop open" : "drawer-backdrop"}
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />

        <aside className={`sidebar${drawerOpen ? " open" : ""}${sidebarCollapsed ? " collapsed" : ""}`}>
          {/* Mobile Drawer Close Header */}
          <div className="brand yt-sidebar-mobile-head">
            <BrandLogo size={28} animate={false} showWordmark subtitle="YouTube Studio" />
            <button
              type="button"
              className="mobile-drawer-btn"
              style={{ marginLeft: "auto" }}
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
            >
              <X size={16} />
            </button>
          </div>

          <nav className="nav" aria-label="Studio workspace navigation">
            {getNavGroups(auth.authenticated && auth.plan.allowApiAndWebhooks).map((group) => (
              <div key={group.label} className="nav-group">
                {group.items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={tab === item.key ? "active" : ""}
                    title={item.label}
                    onClick={() => {
                      handleSelectTab(item.key);
                      setDrawerOpen(false);
                    }}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <div className="sidebar-footer">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={connectedChannelCount > 0 ? "workspace-status-dot connected" : "workspace-status-dot"} />
              <span className="muted sidebar-footer-label" style={{ fontSize: 12 }}>
                {connectedChannelCount} channel{connectedChannelCount === 1 ? "" : "s"} active
              </span>
            </div>
          </div>
        </aside>

        <main className={`main${tab === "library" ? " main-library" : ""}`}>

        {busyMsg ? (
          <div className="card" style={{ borderColor: "var(--vms-purple)", padding: "14px 18px" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong style={{ color: "var(--vms-lavender)" }}>{busyMsg}</strong>
              <span className="pill purple">
                <span className="status-dot pulse-cyan" />
                Processing
              </span>
            </div>
            <div className="progress-banner-track">
              <div className="progress-banner-fill" />
            </div>
            <div className="skeleton-line" style={{ width: "68%" }} />
          </div>
        ) : null}

        {errorBanner ? (
          <div
            className="card"
            style={{
              borderColor: "#ef4444",
              padding: "12px 16px",
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <strong style={{ color: "#f87171", fontSize: 13 }}>{errorBanner}</strong>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              {/invalid_grant|authorization expired|reconnect/i.test(errorBanner) ? (
                <button
                  type="button"
                  className="btn primary sm"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "linear-gradient(135deg, #ef4444, #dc2626)", color: "#fff", fontWeight: 600 }}
                  onClick={() => {
                    const targetChannel = state?.channels.find((c) => c.connected) || state?.channels[0];
                    if (targetChannel) {
                      void handleConnectChannel(targetChannel.channelKey);
                    } else {
                      handleSelectTab("channels");
                    }
                  }}
                >
                  <RefreshCw size={13} /> Reconnect YouTube Channel
                </button>
              ) : null}
              {retryRenderProjectId && /voiceover synthesis failed/i.test(errorBanner) ? (
                <button type="button" className="btn sm" onClick={() => void handleRenderVideo(retryRenderProjectId)}>
                  Retry Render
                </button>
              ) : null}
              <button
                type="button"
                className="btn secondary sm"
                onClick={() => setErrorBanner(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {tab === "billing" ? (
          <BillingView onWorkspaceUpdated={refresh} setBusyMsg={setBusyMsg} />
        ) : null}

        {tab === "developer" && auth.authenticated && auth.plan.allowApiAndWebhooks ? (
          <DeveloperView
            appDomain={auth.appDomain}
            oauthConfigured={auth.oauthConfigured}
            stripeConfigured={auth.stripeConfigured}
          />
        ) : null}

        {tab === "overview" ? (
          <>
            <YoutubeAnalyticsDashboard channels={state.channels} onManageChannels={() => handleSelectTab("channels")} onReconnectChannel={(key) => void handleConnectChannel(key)} />

            <div className="card personal-next-up">
              <div className="row" style={{ justifyContent: "space-between" }}><div><h3 style={{ margin: 0 }}>Next scheduled</h3><span className="muted">Upcoming videos across your connected channels</span></div><button type="button" className="btn secondary sm" onClick={() => handleSelectTab("scheduler")}>View calendar</button></div>
              {state.jobs.filter((job) => ["scheduled", "ready", "uploading"].includes(job.status)).sort((a, b) => a.publishAt.localeCompare(b.publishAt)).slice(0, 5).map((job) => <div className="personal-next-row" key={job._id}><div><strong>{job.metadata.title}</strong><span className="muted">{getChannelDisplay(state.channels, job.channelKey).title}</span></div><span className="pill purple">{new Date(job.publishAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</span></div>)}
              {state.jobs.filter((job) => ["scheduled", "ready", "uploading"].includes(job.status)).length === 0 ? <p className="muted">Nothing scheduled yet. Upload videos to start filling your calendar.</p> : null}
            </div>
          </>
        ) : null}

        {tab === "channels" ? (
          <>
            <div className="channels-heading">
              <div>
                <h2 style={{ margin: 0 }}>YouTube Channels &amp; Customization</h2>
                <span className="muted">Configure niches, upload formats, branding colors, and Google authorizations for your channels.</span>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => void handleSyncChannels()}
                  disabled={syncingChannels || busyMsg !== null}
                  title="Sync all connected channel names and avatars from YouTube"
                >
                  <RefreshCw size={15} className={syncingChannels ? "vms-spin" : ""} />
                  <span>{syncingChannels ? "Syncing..." : "Sync All Channels"}</span>
                </button>
                <button className="btn channels-add-button" type="button" onClick={() => void handleAddChannel()} disabled={busyMsg !== null}>
                  <Plus size={18} /> Add Channel Slot
                </button>
              </div>
            </div>
            <div className="channels-card-grid">
              {state.channels.map((ch) => {
                const isManaged = managedChannelKey === ch.channelKey;
                return (
                  <article key={ch._id} className="card connected-channel-card">
                    <div className="channel-card-header">
                      <div className="channel-badge channel-card-identity">
                        {ch.profilePicture ? (
                          <img
                            src={ch.profilePicture}
                            alt={ch.channelTitle}
                            className="channel-card-avatar"
                            style={{ borderColor: ch.brandingColor || "#8247FF" }}
                          />
                        ) : (
                          <span
                            className="channel-avatar channel-card-avatar-initial"
                            style={{ background: ch.brandingColor || "#8247FF" }}
                          >
                            {ch.channelTitle.trim().charAt(0).toUpperCase() || "Y"}
                          </span>
                        )}
                        <div className="channel-card-title-wrap">
                          <strong className="channel-card-title" style={{ color: ch.brandingColor || "#a78bfa" }} title={ch.channelTitle}>
                            {ch.channelTitle}
                          </strong>
                          <span className="channel-card-subtitle">
                            {ch.customUrl || ch.niche}
                          </span>
                        </div>
                      </div>
                      <div className="channel-card-status-actions">
                        {ch.connected ? (
                          <button
                            type="button"
                            className="icon-btn channel-sync-btn"
                            onClick={() => void handleSyncChannels(ch.channelKey)}
                            disabled={syncingChannels}
                            title="Refresh channel name and profile picture from YouTube"
                          >
                            <RefreshCw size={13} className={syncingChannels ? "vms-spin" : ""} />
                          </button>
                        ) : null}
                        <span className={ch.connected ? "pill green" : "pill slate"}>
                          {ch.connected ? <><CheckCircle2 size={12} /><span>Connected</span></> : <span>Not Connected</span>}
                        </span>
                      </div>
                    </div>

                    <div className="channel-card-summary muted">
                      {ch.subscriberCount ? <span>{Number(ch.subscriberCount).toLocaleString()} subscribers · </span> : null}
                      <span>{ch.niche}</span>
                      <span> · {ch.defaultFormat === "long-form" ? "16:9 Long-form" : "9:16 Shorts"}</span>
                    </div>

                    <div className="channel-card-actions">
                      {!ch.connected ? (
                        <button
                          type="button"
                          className="btn sm"
                          style={{ flex: 1 }}
                          onClick={() => void handleConnectChannel(ch.channelKey)}
                        >
                          <YouTubeIcon size={14} /> Connect YouTube
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={`btn ${isManaged ? "" : "secondary"} sm`}
                        style={{ flex: ch.connected ? 1 : undefined }}
                        aria-expanded={isManaged}
                        onClick={() => setManagedChannelKey(isManaged ? null : ch.channelKey)}
                      >
                        <Edit3 size={13} />
                        <span>{isManaged ? "Close Manage" : "Manage"}</span>
                      </button>
                    </div>

                    {isManaged ? (
                      <div className="channel-manage-drawer">
                        {ch.oauthEmail ? (
                          <div className="channel-manage-account muted">
                            <span>Google Account:</span>
                            <strong title={ch.oauthEmail}>{ch.oauthEmail}</strong>
                          </div>
                        ) : null}

                        <form
                          key={`${ch.channelKey}-${ch.channelTitle}-${ch.niche}-${ch.defaultFormat}`}
                          className="channel-manage-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const form = e.currentTarget;
                            const titleInput = form.elements.namedItem("channelTitle") as HTMLInputElement;
                            const nicheSelect = form.elements.namedItem("niche") as HTMLSelectElement;
                            const formatSelect = form.elements.namedItem("defaultFormat") as HTMLSelectElement;
                            const colorInput = form.elements.namedItem("brandingColor") as HTMLInputElement;
                            void handleUpdateChannel(ch.channelKey, {
                              channelTitle: titleInput.value,
                              niche: nicheSelect.value,
                              defaultFormat: formatSelect.value as "short" | "long-form",
                              brandingColor: colorInput.value,
                            });
                          }}
                        >
                          <div className="channel-manage-grid">
                            <div className="channel-manage-field">
                              <label className="muted">Channel Name</label>
                              <input name="channelTitle" defaultValue={ch.channelTitle} required />
                            </div>
                            <div className="channel-manage-color-field">
                              <label className="muted">Color</label>
                              <input name="brandingColor" type="color" defaultValue={ch.brandingColor || "#8247FF"} />
                            </div>
                          </div>

                          <div className="channel-manage-grid">
                            <div className="channel-manage-field">
                              <label className="muted">Niche / Category</label>
                              <select name="niche" defaultValue={ch.niche || "Business stories"}>
                                {![
                                  "Business stories",
                                  "Billionaires & money",
                                  "AI & technology",
                                  "Motivational stories",
                                  "Entertainment",
                                  "Finance & Crypto",
                                  "Science & Facts",
                                ].includes(ch.niche) && ch.niche ? (
                                  <option value={ch.niche}>{ch.niche}</option>
                                ) : null}
                                <option value="Business stories">Business stories</option>
                                <option value="Billionaires & money">Billionaires &amp; money</option>
                                <option value="AI & technology">AI &amp; technology</option>
                                <option value="Motivational stories">Motivational stories</option>
                                <option value="Entertainment">Entertainment</option>
                                <option value="Finance & Crypto">Finance &amp; Crypto</option>
                                <option value="Science & Facts">Science &amp; Facts</option>
                              </select>
                            </div>
                            <div className="channel-manage-field">
                              <label className="muted">Default Format</label>
                              <select name="defaultFormat" defaultValue={ch.defaultFormat || "short"}>
                                <option value="short">Shorts (9:16)</option>
                                <option value="long-form">Long-form (16:9)</option>
                              </select>
                            </div>
                          </div>

                          <div className="channel-manage-btn-row">
                            <button type="submit" className="btn sm" disabled={busyMsg !== null}>
                              <Save size={13} /> Save Changes
                            </button>
                            <button
                              type="button"
                              className="btn secondary sm"
                              onClick={() => {
                                setSettingsChannelKey(ch.channelKey);
                                handleSelectTab("channel-settings");
                              }}
                            >
                              <Settings size={13} /> Daily Limit &amp; Settings
                            </button>
                            {ch.connected ? (
                              <button
                                type="button"
                                className="btn secondary sm"
                                onClick={() => void handleConnectChannel(ch.channelKey)}
                              >
                                <RefreshCw size={13} /> Reconnect
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn secondary sm"
                              style={{ color: "#f87171" }}
                              onClick={() => void handleDeleteChannel(ch.channelKey, ch.channelTitle)}
                            >
                              <Trash2 size={13} /> Remove
                            </button>
                          </div>
                        </form>

                        {ch.connected ? <YouTubeChannelSettings channel={ch} onReconnect={() => void handleConnectChannel(ch.channelKey)} /> : null}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
            {state.channels.length === 0 ? (
              <div className="card channels-empty">
                <Tv size={24} />
                <strong>No YouTube channels configured</strong>
                <span className="muted">Add a channel slot to connect your YouTube channel and start auto-publishing.</span>
                <button className="btn" type="button" onClick={() => void handleAddChannel()} disabled={busyMsg !== null}>
                  <Plus size={16} /> Add your first channel
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {tab === "channel-settings" ? (() => {
          const activeSettingsKey =
            settingsChannelKey && state.channels.some((c) => c.channelKey === settingsChannelKey)
              ? settingsChannelKey
              : state.channels[0]?.channelKey || "";
          const selectedCh = state.channels.find((c) => c.channelKey === activeSettingsKey) ?? null;
          const nowMs = Date.now();
          const oneDayAgoMs = nowMs - 24 * 60 * 60_000;
          const istTodayKey = new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <div className="channels-heading">
                <div>
                  <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                    <Settings size={20} /> Channel Settings &amp; Daily Upload Caps
                  </h2>
                  <span className="muted">
                    Configure per-channel daily YouTube upload limits, 1-hour JIT upload window, and schedule gaps independently for each YouTube channel.
                  </span>
                </div>
                <button type="button" className="btn secondary sm" onClick={() => handleSelectTab("channels")}>
                  <Tv size={14} /> Manage Connections
                </button>
              </div>

              {socialNotice ? <div className="card" role="status"><strong>{socialNotice}</strong></div> : null}

              {state.channels.length === 0 ? (
                <div className="card channels-empty">
                  <Tv size={24} />
                  <strong>No YouTube channels found</strong>
                  <span className="muted">Connect a YouTube channel first to configure its daily limits and scheduling rules.</span>
                  <button className="btn" type="button" onClick={() => handleSelectTab("channels")}>
                    Open Channels
                  </button>
                </div>
              ) : (
                <>
                  {/* Channel Switcher Strip */}
                  <div className="analytics-channel-cards">
                    {state.channels.map((ch) => {
                      const isSel = ch.channelKey === activeSettingsKey;
                      const uploaded24h = state.jobs.filter(
                        (j) => j.channelKey === ch.channelKey && Boolean(j.youtubeVideoId) && Date.parse(j.updatedAt) >= oneDayAgoMs,
                      ).length;
                      const dailyCap = ch.dailyLimit || 8;
                      const upcomingCnt = state.jobs.filter(
                        (j) => j.channelKey === ch.channelKey && ["scheduled", "ready", "uploading"].includes(j.status),
                      ).length;
                      return (
                        <button
                          key={ch._id}
                          type="button"
                          className={`analytics-channel-card ${isSel ? "selected" : ""}`}
                          onClick={() => setSettingsChannelKey(ch.channelKey)}
                        >
                          {ch.profilePicture ? (
                            <img
                              src={ch.profilePicture}
                              alt={ch.channelTitle}
                              className="analytics-channel-avatar"
                              style={{ objectFit: "cover", border: `2px solid ${ch.brandingColor || "#8247FF"}` }}
                            />
                          ) : (
                            <span className="analytics-channel-avatar" style={{ background: ch.brandingColor || "#8247FF" }}>
                              {ch.channelTitle.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <div className="analytics-channel-card-copy">
                            <strong>{ch.channelTitle}</strong>
                            <span>
                              Max {dailyCap}/day · {uploaded24h} uploaded 24h · {upcomingCnt} queued
                            </span>
                          </div>
                          <span className={`analytics-channel-status ${ch.connected ? "" : "reconnect"}`}>
                            {ch.connected ? "Active" : "Paused"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedCh ? (() => {
                    const chJobs = state.jobs.filter((j) => j.channelKey === selectedCh.channelKey);
                    const uploaded24h = chJobs.filter((j) => Boolean(j.youtubeVideoId) && Date.parse(j.updatedAt) >= oneDayAgoMs).length;
                    const scheduledToday = chJobs.filter(
                      (j) => j.status !== "failed" && new Date(Date.parse(j.publishAt) + 330 * 60_000).toISOString().slice(0, 10) === istTodayKey,
                    ).length;
                    const queuedWaiting = chJobs.filter((j) => (j.status === "scheduled" || j.status === "ready") && !j.youtubeVideoId).length;
                    const syncedOnYt = chJobs.filter((j) => j.status === "scheduled" && Boolean(j.youtubeVideoId)).length;
                    const futureTimes = chJobs
                      .filter((j) => j.status !== "failed" && Date.parse(j.publishAt) > nowMs)
                      .map((j) => Date.parse(j.publishAt));
                    const lastSchedMs = futureTimes.length ? Math.max(...futureTimes) : 0;
                    const currentDailyLimit = selectedCh.dailyLimit || 8;
                    const currentGapHours = selectedCh.uploadGapHours ?? 3;
                    const currentLeadMins = selectedCh.uploadLeadMinutes ?? 60;
                    const currentStartIst = selectedCh.preferredStartTimeIst || "09:00";
                    const currentPrivacy = selectedCh.defaultPrivacy || "public";
                    const currentStrategy = selectedCh.schedulingStrategy || "fixed_gap";
                    const currentUniqueness = selectedCh.uniquenessMode || "subtle";
                    const currentAutoPin = Boolean(selectedCh.autoPinComment);
                    const currentFirstComment = selectedCh.firstCommentTemplate || "";
                    const currentCrossPostIds = selectedCh.crossPostAccountIds || [];

                    return (
                      <div style={{ display: "grid", gap: 16 }}>
                        {/* Live Stats Summary for Selected Channel */}
                        <div className="yt-published-stats-grid">
                          <div className="card">
                            <span className="muted" style={{ fontSize: 12 }}>Daily YouTube Limit</span>
                            <strong style={{ fontSize: 22 }}>{uploaded24h} / {currentDailyLimit}</strong>
                            <span className="muted" style={{ fontSize: 11 }}>Uploaded in last 24h ({scheduledToday} slated today)</span>
                          </div>
                          <div className="card">
                            <span className="muted" style={{ fontSize: 12 }}>Queued (1h JIT Wait)</span>
                            <strong style={{ fontSize: 22, color: "#38bdf8" }}>{queuedWaiting}</strong>
                            <span className="muted" style={{ fontSize: 11 }}>Uploads {currentLeadMins} mins before publish</span>
                          </div>
                          <div className="card">
                            <span className="muted" style={{ fontSize: 12 }}>Uploaded on YouTube</span>
                            <strong style={{ fontSize: 22, color: "#34d399" }}>{syncedOnYt}</strong>
                            <span className="muted" style={{ fontSize: 11 }}>Active scheduled releases on YouTube</span>
                          </div>
                          <div className="card">
                            <span className="muted" style={{ fontSize: 12 }}>Last Scheduled Slot</span>
                            <strong style={{ fontSize: 15 }}>
                              {lastSchedMs > 0
                                ? new Date(lastSchedMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }) + " IST"
                                : "No future queue"}
                            </strong>
                            <span className="muted" style={{ fontSize: 11 }}>Next import continues after this slot</span>
                          </div>
                        </div>

                        {/* Full Per-Channel Settings Form */}
                        <form
                          key={`${selectedCh.channelKey}-${currentDailyLimit}-${currentGapHours}-${currentLeadMins}-${currentStartIst}-${currentPrivacy}-${currentStrategy}-${currentUniqueness}-${currentAutoPin}-${selectedCh.channelTitle}-${selectedCh.niche}`}
                          className="card"
                          style={{ display: "flex", flexDirection: "column", gap: 16 }}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const form = e.currentTarget;
                            const getVal = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement)?.value;
                            const checkedCrossPost = Array.from(
                              form.querySelectorAll<HTMLInputElement>('input[name="crossPostAccountIds"]:checked'),
                            ).map((el) => el.value);
                            const autoPinEl = form.elements.namedItem("autoPinComment") as HTMLInputElement | null;
                            void handleUpdateChannel(selectedCh.channelKey, {
                              channelTitle: getVal("channelTitle"),
                              brandingColor: getVal("brandingColor"),
                              niche: getVal("niche"),
                              defaultFormat: getVal("defaultFormat") as "short" | "long-form",
                              dailyLimit: Number(getVal("dailyLimit")) || 8,
                              uploadGapHours: Number(getVal("uploadGapHours")) || 3,
                              uploadLeadMinutes: Number(getVal("uploadLeadMinutes")) || 60,
                              preferredStartTimeIst: getVal("preferredStartTimeIst") || "09:00",
                              defaultPrivacy: getVal("defaultPrivacy") as "public" | "private" | "unlisted",
                              schedulingStrategy: (getVal("schedulingStrategy") || "fixed_gap") as "fixed_gap" | "peak_hours",
                              uniquenessMode: (getVal("uniquenessMode") || "subtle") as "none" | "subtle" | "boost",
                              autoPinComment: Boolean(autoPinEl?.checked),
                              firstCommentTemplate: getVal("firstCommentTemplate") || "",
                              crossPostAccountIds: checkedCrossPost,
                            });
                          }}
                        >
                          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: 12 }}>
                            <div className="row" style={{ gap: 10, alignItems: "center" }}>
                              {selectedCh.profilePicture ? (
                                <img src={selectedCh.profilePicture} alt={selectedCh.channelTitle} style={{ width: 42, height: 42, borderRadius: "50%", objectFit: "cover", border: `2px solid ${selectedCh.brandingColor || "#8247FF"}` }} />
                              ) : (
                                <span className="channel-avatar" style={{ background: selectedCh.brandingColor || "#8247FF", width: 42, height: 42 }}>
                                  {selectedCh.channelTitle.charAt(0).toUpperCase()}
                                </span>
                              )}
                              <div>
                                <strong style={{ fontSize: 16 }}>{selectedCh.channelTitle}</strong>
                                <div className="muted" style={{ fontSize: 12 }}>
                                  {selectedCh.customUrl || selectedCh.channelKey} · {selectedCh.oauthEmail || "Not linked"}
                                </div>
                              </div>
                            </div>
                            <span className={selectedCh.connected ? "pill green" : "pill slate"}>
                              {selectedCh.connected ? "YouTube Authorized" : "Not Connected"}
                            </span>
                          </div>

                          <div className="auto-schedule-options" style={{ display: "grid", gap: 14 }}>
                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Max Videos Per Day (Upload &amp; Schedule Cap)
                              </label>
                              <input
                                name="dailyLimit"
                                type="number"
                                min={1}
                                max={50}
                                defaultValue={currentDailyLimit}
                                required
                              />
                              <span className="muted" style={{ fontSize: 11, display: "block", marginTop: 4 }}>
                                Max {currentDailyLimit} video(s) per calendar day on this channel; extra videos roll onto next dates automatically.
                              </span>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Default Gap Between Videos
                              </label>
                              <select name="uploadGapHours" defaultValue={String(currentGapHours)}>
                                <option value="1">Every 1 hour</option>
                                <option value="2">Every 2 hours</option>
                                <option value="3">Every 3 hours (Default)</option>
                                <option value="4">Every 4 hours</option>
                                <option value="6">Every 6 hours</option>
                                <option value="8">Every 8 hours</option>
                                <option value="12">Every 12 hours</option>
                                <option value="24">Every 24 hours (Daily)</option>
                              </select>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Upload to YouTube Timing (JIT Rule)
                              </label>
                              <select name="uploadLeadMinutes" defaultValue={String(currentLeadMins)}>
                                <option value="30">30 minutes before publish</option>
                                <option value="60">1 hour before publish (Recommended)</option>
                                <option value="90">1.5 hours before publish</option>
                                <option value="120">2 hours before publish</option>
                              </select>
                              <span className="muted" style={{ fontSize: 11, display: "block", marginTop: 4 }}>
                                Never bulk-uploads future days; only uploads 1 video within this window before release.
                              </span>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Next-Date Rollover Start Time (IST)
                              </label>
                              <input name="preferredStartTimeIst" type="time" defaultValue={currentStartIst} />
                              <span className="muted" style={{ fontSize: 11, display: "block", marginTop: 4 }}>
                                First publish time when scheduling overflows to the next date.
                              </span>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Channel Name
                              </label>
                              <input name="channelTitle" defaultValue={selectedCh.channelTitle} required />
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Default Visibility
                              </label>
                              <select name="defaultPrivacy" defaultValue={currentPrivacy}>
                                <option value="public">Public at scheduled release</option>
                                <option value="unlisted">Unlisted</option>
                                <option value="private">Private</option>
                              </select>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Niche / Category
                              </label>
                              <select name="niche" defaultValue={selectedCh.niche || "Business stories"}>
                                {![
                                  "Business stories",
                                  "Billionaires & money",
                                  "AI & technology",
                                  "Motivational stories",
                                  "Entertainment",
                                  "Finance & Crypto",
                                  "Science & Facts",
                                ].includes(selectedCh.niche) && selectedCh.niche ? (
                                  <option value={selectedCh.niche}>{selectedCh.niche}</option>
                                ) : null}
                                <option value="Business stories">Business stories</option>
                                <option value="Billionaires & money">Billionaires &amp; money</option>
                                <option value="AI & technology">AI &amp; technology</option>
                                <option value="Motivational stories">Motivational stories</option>
                                <option value="Entertainment">Entertainment</option>
                                <option value="Finance & Crypto">Finance &amp; Crypto</option>
                                <option value="Science & Facts">Science &amp; Facts</option>
                              </select>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Default Format &amp; Accent Color
                              </label>
                              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                                <select name="defaultFormat" defaultValue={selectedCh.defaultFormat || "short"} style={{ flex: 1 }}>
                                  <option value="short">Shorts (9:16)</option>
                                  <option value="long-form">Long-form (16:9)</option>
                                </select>
                                <input name="brandingColor" type="color" defaultValue={selectedCh.brandingColor || "#8247FF"} style={{ width: 48, height: 38, padding: 2, cursor: "pointer" }} />
                              </div>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Smart Schedule Strategy
                              </label>
                              <select name="schedulingStrategy" defaultValue={currentStrategy}>
                                <option value="fixed_gap">Fixed Hourly Gap</option>
                                <option value="peak_hours">Peak Hours Auto-Snap (9 AM, 12:15 PM, 3:30 PM, 6:30 PM, 8:30 PM, 10 PM IST)</option>
                              </select>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                YouTube Algorithm Uniqueness Engine
                              </label>
                              <select name="uniquenessMode" defaultValue={currentUniqueness}>
                                <option value="subtle">Subtle Polish (Strip Metadata + 1.02x Zoom &amp; Color - Recommended)</option>
                                <option value="boost">Viral Boost (Strip Metadata + 1.04x Crop &amp; Crisp Pace)</option>
                                <option value="none">Raw Passthrough (Metadata Strip Only)</option>
                              </select>
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Auto-Post Engaging First Comment
                              </label>
                              <label className="row" style={{ gap: 8, alignItems: "center", fontSize: 13, marginBottom: 6 }}>
                                <input type="checkbox" name="autoPinComment" defaultChecked={currentAutoPin} style={{ width: "auto" }} />
                                <span>Post engaging question comment automatically when published</span>
                              </label>
                              <input
                                name="firstCommentTemplate"
                                defaultValue={currentFirstComment}
                                placeholder="Optional custom CTA comment (blank = AI generated per video)"
                              />
                            </div>

                            <div>
                              <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                                Auto Cross-Post to Connected Meta Accounts
                              </label>
                              {state.socialAccounts.length > 0 ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                  {state.socialAccounts.map((acc) => (
                                    <label key={acc._id} className="row" style={{ gap: 8, alignItems: "center", fontSize: 12 }}>
                                      <input
                                        type="checkbox"
                                        name="crossPostAccountIds"
                                        value={acc._id}
                                        defaultChecked={currentCrossPostIds.includes(acc._id)}
                                        style={{ width: "auto" }}
                                      />
                                      <span>{acc.accountName} ({acc.platform === "instagram" ? "Instagram Reels" : "Facebook Page"})</span>
                                    </label>
                                  ))}
                                </div>
                              ) : (
                                <span className="muted" style={{ fontSize: 11 }}>
                                  Connect Facebook / Instagram accounts in Cross-post tab to enable 1-click auto-sync.
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                            <button type="submit" className="btn" disabled={busyMsg !== null}>
                              <Save size={15} /> Save {selectedCh.channelTitle} Settings
                            </button>
                            <button type="button" className="btn secondary sm" onClick={() => void handleConnectChannel(selectedCh.channelKey)}>
                              <RefreshCw size={13} /> {selectedCh.connected ? "Reconnect Google" : "Connect Channel"}
                            </button>
                          </div>
                        </form>

                        {selectedCh.connected ? (
                          <div className="card">
                            <YouTubeChannelSettings channel={selectedCh} onReconnect={() => void handleConnectChannel(selectedCh.channelKey)} />
                          </div>
                        ) : null}
                      </div>
                    );
                  })() : null}
                </>
              )}
            </div>
          );
        })() : null}

        {tab === "viral-hub" ? (
          <ViralHubView
            state={state}
            onRefresh={refresh}
            onNotice={(msg) => {
              setSocialNotice(msg);
              setTimeout(() => setSocialNotice(null), 4000);
            }}
            onError={(msg) => setErrorBanner(msg)}
          />
        ) : null}

        {tab === "social" ? (
          <div className="social-publishing-page">
            {socialNotice ? <div className="card" role="status"><strong>{socialNotice}</strong></div> : null}
            <div className="channels-heading"><div><h2 style={{ margin: 0 }}>Meta accounts</h2><span className="muted">Connect Facebook Pages and their linked Instagram professional accounts.</span></div><button className="btn channels-add-button" type="button" onClick={() => void handleConnectMeta()} disabled={busyMsg !== null}><Plus size={18} /> Connect Meta account</button></div>
            {!state.metaConfigured ? <div className="card" role="status"><strong>Meta connection needs app credentials</strong><p className="muted">Add META_APP_ID, META_APP_SECRET, and META_REDIRECT_URI to the server environment. Register the exact callback URL in Meta Login settings:</p><code>http://localhost:4000/api/meta/oauth/callback</code><br /><code>https://{state.appDomain}/api/meta/oauth/callback</code></div> : null}
            <p className="muted">Each Meta login adds the Pages you can publish to and any linked Instagram professional account. To connect a different Facebook login, sign out of Facebook in the browser first, then connect again.</p>
            <div className="channels-card-grid">
              {state.socialAccounts.map((account) => <article className="card connected-channel-card" key={account._id}>
                <div className="row" style={{ justifyContent: "space-between" }}><div className="channel-badge"><span className="channel-avatar" style={{ background: account.platform === "instagram" ? "#C13584" : "#1877F2" }}>{account.platform === "instagram" ? "IG" : "f"}</span><strong>{account.accountName}</strong></div><span className="pill green">{account.platform === "instagram" ? "Instagram" : "Facebook Page"}</span></div>
                {account.oauthEmail ? <div className="muted">Authorized by <strong>{account.oauthEmail}</strong></div> : null}
                {account.parentPageId ? <div className="muted">Linked to Facebook Page {account.parentPageId}</div> : null}
                <button className="btn secondary sm" type="button" onClick={() => void handleDisconnectMeta(account._id)}>Disconnect</button>
              </article>)}
              {!state.socialAccounts.length ? <div className="card channels-empty"><Share2 size={24} /><strong>No Meta publishing accounts connected</strong><span className="muted">Connect a Facebook login to discover your Pages and linked Instagram accounts.</span><button className="btn" type="button" onClick={() => void handleConnectMeta()} disabled={!state.metaConfigured}><Plus size={16} /> Connect Meta</button></div> : null}
            </div>
            <form className="card social-compose-card" onSubmit={(event) => void handleSocialPublish(event)}>
              <div><h2 style={{ margin: 0 }}>Publish across your connected channels</h2><span className="muted">Choose one library video, edit its title and caption, select YouTube, Facebook Pages, or linked Instagram accounts, then publish or schedule everything together.</span></div>
              <label>Video<select value={socialVideoId} onChange={(event) => { const id = event.target.value; setSocialVideoId(id); const project = state.projects.find((item) => item._id === state.renderedVideos.find((video) => video._id === id)?.projectId); if (project) { setSocialTitle(project.seo.title); setSocialCaption(project.seo.description); } }}><option value="">Select a rendered video</option>{state.renderedVideos.map((video) => <option key={video._id} value={video._id}>{state.projects.find((project) => project._id === video.projectId)?.seo.title || "Untitled video"} · {video.resolution}</option>)}</select></label>
              <div className="social-account-options"><strong>Publish to</strong>{state.channels.filter((channel) => channel.connected && channel.hasToken).map((channel) => <label key={`youtube:${channel.channelKey}`} className="social-account-option"><input type="checkbox" checked={socialAccountIds.includes(`youtube:${channel.channelKey}`)} onChange={(event) => setSocialAccountIds((ids) => event.target.checked ? [...ids, `youtube:${channel.channelKey}`] : ids.filter((id) => id !== `youtube:${channel.channelKey}`))} /><span><strong>{channel.channelTitle}</strong><small>YouTube · {channel.oauthEmail || "Google account"}</small></span></label>)}{state.socialAccounts.map((account) => <label key={account._id} className="social-account-option"><input type="checkbox" checked={socialAccountIds.includes(account._id)} onChange={(event) => setSocialAccountIds((ids) => event.target.checked ? [...ids, account._id] : ids.filter((id) => id !== account._id))} /><span><strong>{account.accountName}</strong><small>{account.platform === "instagram" ? "Instagram Reel" : "Facebook video"} · {account.oauthEmail || "Meta account"}</small></span></label>)}{!state.socialAccounts.length && !state.channels.some((channel) => channel.connected && channel.hasToken) ? <span className="muted">Connect YouTube or Meta accounts to select destinations.</span> : null}</div>
              <label>Title<input maxLength={255} value={socialTitle} onChange={(event) => setSocialTitle(event.target.value)} placeholder="Post title" /></label>
              <label>Caption<textarea rows={5} maxLength={2200} value={socialCaption} onChange={(event) => setSocialCaption(event.target.value)} placeholder="Write or edit the post caption" /></label>
              <div className="social-schedule-row"><label>Schedule (leave blank to publish now)<input type="datetime-local" min={toLocalDateTimeValue(new Date(Date.now() + 30 * 60_000))} value={socialPublishAt} onChange={(event) => setSocialPublishAt(event.target.value)} /></label><button className="btn" type="submit" disabled={!state.socialAccounts.length && !state.channels.some((channel) => channel.connected && channel.hasToken) || !state.renderedVideos.length || busyMsg !== null}>{busyMsg || (socialPublishAt ? "Schedule selected accounts" : "Publish now")}</button></div>
            </form>
            <section className="card"><h2 style={{ marginTop: 0 }}>Meta publishing queue</h2>{state.socialPublishingJobs.length ? state.socialPublishingJobs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((job) => { const account = state.socialAccounts.find((item) => item._id === job.accountId); return <div className="personal-next-row" key={job._id}><div><strong>{job.title}</strong><span className="muted">{account?.accountName || "Disconnected account"} · {job.platform}</span>{job.lastError ? <span className="channel-scope-notice">{job.lastError}</span> : null}</div><span className={`pill ${job.status === "published" ? "green" : job.status === "failed" ? "slate" : "purple"}`}>{job.status === "scheduled" ? new Date(job.publishAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : job.status}</span></div>; }) : <p className="muted">No Meta posts yet.</p>}</section>
          </div>
        ) : null}

        {tab === "generator" ? (
          <>
            <form className="card" onSubmit={(e) => void handleGenerateIdea(e)}>
              <div>
                <h2 style={{ margin: 0 }}>Create a video from your story</h2>
                <span className="muted">Your story becomes the narration and drives each storyboard scene. Category, visual treatment, and soundtrack are selected from the brief.</span>
              </div>
              <div className="grid">
                <div>
                  <label className="muted">Target Channel</label>
                  <select value={channelKey} onChange={(e) => setChannelKey(e.target.value)}>
                    {state.channels.filter((channel) => channel.connected && channel.hasToken).map((ch) => (
                      <option key={ch._id} value={ch.channelKey}>
                        {ch.channelTitle} · {ch.oauthEmail ?? "Google account"}
                      </option>
                    ))}
                  </select>
                  {!state.channels.some((channel) => channel.connected && channel.hasToken) ? <span className="muted">Connect a YouTube channel first to select where this video will be published.</span> : null}
                </div>
                <div>
                  <label className="muted">Video Format</label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as "short" | "long-form")}
                  >
                    <option value="short">YouTube Shorts (1080×1920 · 1 Credit)</option>
                    <option value="long-form">Long-form Documentary (1920×1080 · 3 Credits)</option>
                  </select>
                </div>
                <div>
                  <label className="muted">Narration voice</label>
                  <select value={voice} onChange={(e) => setVoice(e.target.value as typeof voice)}>
                    <option value="en-US-AriaNeural">Aria · US English · feminine</option>
                    <option value="en-US-GuyNeural">Guy · US English · masculine</option>
                    <option value="en-GB-SoniaNeural">Sonia · UK English · feminine</option>
                    <option value="en-IN-NeerjaNeural">Neerja · Indian English · feminine</option>
                  </select>
                  <span className="muted" style={{ fontSize: 11 }}>Narration is synthesized from your saved script when you render.</span>
                </div>
              </div>
              <div className="generator-brief-grid">
                <div>
                  <label className="muted">Video title</label>
                  <input placeholder="Add a clear, audience-friendly title" value={videoTitle} onChange={(e) => setVideoTitle(e.target.value)} maxLength={90} />
                </div>
                <div>
                  <label className="muted">Your story or complete narration</label>
                  <textarea required rows={12} minLength={20} maxLength={6000} placeholder="Paste or write the story you want in the video. It will be narrated as provided and divided into matching scenes." value={topic} onChange={(e) => setTopic(e.target.value)} />
                  <span className="muted" style={{ fontSize: 11 }}>{topic.length}/6,000 characters · the complete text is saved as the narration script.</span>
                </div>
              </div>
              <button className="btn" type="submit" style={{ alignSelf: "flex-start" }}>
                <Wand2 size={15} />
                <span>
                  Generate &amp; Render Video ({getRenderCreditCost(format)}{" "}
                  {getRenderCreditCost(format) === 1 ? "Credit" : "Credits"})
                </span>
              </button>
            </form>
            {activeWorkflowProject && activeWorkflowSeoDraft ? (
              <section className="card creator-workflow" aria-live="polite">
                <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <h2 style={{ margin: 0 }}>Your video</h2>
                    <strong>{activeWorkflowProject.title}</strong>
                  </div>
                  <span className={activeWorkflowVideo ? "pill green" : "pill purple"}>
                    {activeWorkflowVideo ? "Ready for review" : renderProgress?.status === "failed" ? "Needs attention" : "Generating"}
                  </span>
                </div>
                {!activeWorkflowVideo ? (
                  <div className="creator-progress">
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <span>{renderProgress?.phase ?? "Starting video render"}</span>
                      <strong>{renderProgress?.progress ?? 0}%</strong>
                    </div>
                    <progress max={100} value={renderProgress?.progress ?? 0} aria-label="Video generation progress" />
                    {renderProgress?.error ? <span className="muted">{renderProgress.error}</span> : null}
                  </div>
                ) : (
                  <div className="creator-preview-grid">
                    <div>
                      <label className="muted">Rendered video preview</label>
                      <video src={activeWorkflowVideo.mp4Url} controls poster={activeWorkflowVideo.thumbnailUrl ?? undefined} style={{ width: "100%", maxHeight: 460, borderRadius: 12, background: "#050610" }} />
                    </div>
                    <div>
                      <label className="muted">YouTube thumbnail preview</label>
                      {activeWorkflowVideo.thumbnailUrl ? <img src={activeWorkflowVideo.thumbnailUrl} alt={`Thumbnail for ${activeWorkflowProject.title}`} style={{ width: "100%", borderRadius: 12 }} /> : <div className="muted">Thumbnail is being prepared.</div>}
                      <span className="muted">{activeWorkflowVideo.resolution} · {activeWorkflowVideo.durationSec}s · {activeWorkflowVideo.fileSizeMb} MB</span>
                    </div>
                  </div>
                )}
                <div className="creator-publish-fields">
                  <label className="muted" htmlFor="workflow-title">YouTube title</label>
                  <input id="workflow-title" maxLength={100} value={activeWorkflowSeoDraft.title} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [activeWorkflowProject._id]: { ...activeWorkflowSeoDraft, title: event.target.value } }))} />
                  <label className="muted" htmlFor="workflow-description">Description</label>
                  <textarea id="workflow-description" rows={6} maxLength={5000} value={activeWorkflowSeoDraft.description} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [activeWorkflowProject._id]: { ...activeWorkflowSeoDraft, description: event.target.value } }))} />
                  <label className="muted" htmlFor="workflow-tags">Tags (comma separated)</label>
                  <input id="workflow-tags" value={activeWorkflowSeoDraft.tags} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [activeWorkflowProject._id]: { ...activeWorkflowSeoDraft, tags: event.target.value } }))} />
                  <label className="muted" htmlFor="workflow-visibility">Visibility</label>
                  <select id="workflow-visibility" value={activeWorkflowSeoDraft.privacyStatus} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [activeWorkflowProject._id]: { ...activeWorkflowSeoDraft, privacyStatus: event.target.value as ProjectSeoDraft["privacyStatus"] } }))}>
                    <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
                  </select>
                  <div className="publish-mode-toggle" role="group" aria-label="When to publish"><button type="button" className={!activeWorkflowSeoDraft.publishAt ? "active" : ""} onClick={() => setProjectPublishMode(activeWorkflowProject._id, activeWorkflowSeoDraft, "now")}>Publish publicly now</button><button type="button" className={activeWorkflowSeoDraft.publishAt ? "active" : ""} onClick={() => setProjectPublishMode(activeWorkflowProject._id, activeWorkflowSeoDraft, "schedule")}>Schedule</button></div>
                  {activeWorkflowSeoDraft.publishAt ? <><label className="muted" htmlFor="workflow-publish-at">Schedule date &amp; time</label><input id="workflow-publish-at" type="datetime-local" min={toLocalDateTimeValue(new Date(Date.now() + 30 * 60_000))} value={activeWorkflowSeoDraft.publishAt} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [activeWorkflowProject._id]: { ...activeWorkflowSeoDraft, publishAt: event.target.value } }))} /></> : <span className="muted">The video will be uploaded with public visibility as soon as YouTube accepts it.</span>}
                </div>
                <div className="row creator-workflow-actions">
                  <button type="button" className="btn secondary" onClick={() => void handleSaveProjectSeo(activeWorkflowProject, activeWorkflowSeoDraft)}>Save title &amp; upload details</button>
                  {activeWorkflowVideo ? (
                    <button type="button" className="btn" disabled={activeWorkflowProject.status === "published" || busyMsg !== null} onClick={() => getChannelDisplay(state.channels, activeWorkflowProject.channelKey).connected ? void handleQueueAndPublish(activeWorkflowProject, activeWorkflowVideo) : void handleConnectChannel(activeWorkflowProject.channelKey)}>
                      {getChannelDisplay(state.channels, activeWorkflowProject.channelKey).connected ? activeWorkflowSeoDraft.publishAt ? "Schedule on YouTube" : "Publish publicly now" : "Connect YouTube to upload"}
                    </button>
                  ) : null}
                  {activeWorkflowVideo ? <a className="btn secondary" href={activeWorkflowVideo.mp4Url} download><Download size={15} /> Download MP4</a> : null}
                </div>
                <span className="muted">The title, description, tags, visibility, and schedule are saved to this video and included when you upload it.</span>
              </section>
            ) : null}
          </>
        ) : null}

        {tab === "library" ? (
          <div className="yt-content-page">
            {/* YouTube Studio Channel Content Header */}
            <div className="yt-page-heading">
              <div className="yt-page-heading-copy">
                <h2 className="yt-page-title">Channel content</h2>
              </div>
              <div className="yt-page-heading-actions">
                <div className="library-view-toggle" role="group" aria-label="Library layout">
                  <button type="button" className={libraryLayout === "list" ? "active" : ""} onClick={() => setLibraryLayout("list")}>List</button>
                  <button type="button" className={libraryLayout === "grid" ? "active" : ""} onClick={() => setLibraryLayout("grid")}>Cards</button>
                </div>
                <button type="button" className="btn sm" onClick={() => handleSelectTab("auto-publisher")}>
                  <Upload size={14} />
                  <span>Upload</span>
                </button>
              </div>
            </div>

            {/* YouTube Studio Underline Sub-Tabs */}
            <div className="yt-underline-tabs" role="tablist" aria-label="Content filter tabs">
              <button
                type="button"
                role="tab"
                aria-selected={libraryFilter === "all"}
                className={`yt-underline-tab ${libraryFilter === "all" ? "active" : ""}`}
                onClick={() => setLibraryFilter("all")}
              >
                Videos <span className="yt-tab-count">{channelLibraryProjects.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={libraryFilter === "scheduled"}
                className={`yt-underline-tab ${libraryFilter === "scheduled" ? "active" : ""}`}
                onClick={() => setLibraryFilter("scheduled")}
              >
                Scheduled <span className="yt-tab-count">{channelLibraryProjects.filter((p) => state.jobs.some((j) => j.projectId === p._id && j.status === "scheduled")).length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={libraryFilter === "published"}
                className={`yt-underline-tab ${libraryFilter === "published" ? "active" : ""}`}
                onClick={() => setLibraryFilter("published")}
              >
                Published <span className="yt-tab-count">{channelLibraryProjects.filter((p) => p.status === "published" || state.jobs.some((j) => j.projectId === p._id && j.status === "published")).length}</span>
              </button>
            </div>

            {/* YouTube Studio Filter Toolbar */}
            <div className="yt-studio-toolbar">
              <div className="yt-published-filter-row">
                <div className="yt-studio-search-wrap">
                  <Search size={14} style={{ color: "#94a3b8", flexShrink: 0 }} />
                  <input
                    type="text"
                    placeholder="Filter by title or tag..."
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                  />
                  {librarySearch ? (
                    <button type="button" className="icon-btn xs" onClick={() => setLibrarySearch("")} aria-label="Clear filter">
                      <X size={13} />
                    </button>
                  ) : null}
                </div>

                <select
                  className="yt-toolbar-select"
                  value={libraryChannelFilter}
                  onChange={(e) => setLibraryChannelFilter(e.target.value)}
                  aria-label="Filter library by YouTube channel"
                >
                  <option value="all">All Channels ({libraryProjects.length})</option>
                  {state.channels.map((ch) => {
                    const count = libraryProjects.filter((p) => p.channelKey === ch.channelKey).length;
                    return (
                      <option key={ch.channelKey} value={ch.channelKey}>
                        {ch.channelTitle} ({count})
                      </option>
                    );
                  })}
                </select>
              </div>

              <button
                type="button"
                className="btn secondary sm yt-ai-optimize-all-btn"
                disabled={bulkGeneratingTitles || filteredLibraryProjects.length === 0}
                onClick={() => void handleBulkGenerateTitles()}
                title="1-Click AI Title Optimizer for all visible videos"
              >
                <Sparkles size={13} style={{ color: "#ec4899" }} />
                <span>{bulkGeneratingTitles ? "Optimizing..." : "Optimize All Titles"}</span>
              </button>
            </div>

            {libraryProjects.length === 0 ? (
              <div className="card" style={{ alignItems: "flex-start" }}>
                <strong>No videos uploaded yet</strong>
                <span className="muted">Choose one or more finished videos. Your uploads and their channel schedules will appear here.</span>
                <button type="button" className="btn" onClick={() => handleSelectTab("auto-publisher")}>
                  <Upload size={15} />
                  <span>Upload your first videos</span>
                </button>
              </div>
            ) : null}

            {/* YouTube Studio List View Table */}
            {libraryLayout === "list" && filteredLibraryProjects.length > 0 ? (
              <div className="yt-studio-table-wrap">
                <table className="yt-studio-table">
                  <thead>
                    <tr>
                      <th style={{ width: "44%" }}>Video</th>
                      <th style={{ width: "19%" }}>Visibility</th>
                      <th style={{ width: "15%" }}>Channel</th>
                      <th style={{ width: "10%" }}>Date</th>
                      <th style={{ width: "12%", textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedLibraryProjects.map((p) => {
                      const video = state.renderedVideos.find((v) => v.projectId === p._id);
                      const chInfo = getChannelDisplay(state.channels, p.channelKey);
                      const job = state.jobs.find((j) => j.projectId === p._id);
                      const isPublished = p.status === "published" || job?.status === "published";
                      const isScheduled = job?.status === "scheduled" || Boolean(p.seo.publishAtIso && new Date(p.seo.publishAtIso).getTime() > Date.now());
                      const isUploading = job?.status === "uploading";
                      const draft = projectSeoDrafts[p._id] ?? {
                        title: p.seo.title,
                        description: p.seo.description,
                        tags: p.seo.tags.join(", "),
                        privacyStatus: p.seo.privacyStatus,
                        publishAt: p.seo.publishAtIso ? toLocalDateTimeValue(new Date(p.seo.publishAtIso)) : "",
                      };

                      return (
                        <tr key={p._id} className="yt-studio-row">
                          <td className="yt-studio-video-td">
                            <div className="yt-studio-cell-video">
                              <div
                                className="yt-studio-thumb-box"
                                onClick={() => {
                                  const hist = state.history.find((h) => state.jobs.some((j) => j._id === h.jobId && j.projectId === p._id));
                                  const ytId = hist?.youtubeVideoId || job?.youtubeVideoId || (hist?.youtubeUrl ? extractYouTubeVideoId(hist.youtubeUrl) : null);
                                  openVideoPreview({
                                    url: video?.mp4Url || hist?.youtubeUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : ""),
                                    title: draft.title || p.title,
                                    youtubeId: ytId,
                                    mp4Url: video?.mp4Url,
                                  });
                                }}
                                title="Click to play video preview"
                              >
                                {video?.thumbnailUrl ? (
                                  <img className="yt-studio-thumb-img" src={video.thumbnailUrl} alt={draft.title} onError={(e) => { (e.target as HTMLElement).style.display = "none"; }} />
                                ) : (
                                  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0e1226", color: "#64748b" }}>
                                    <Film size={18} />
                                  </div>
                                )}
                                <div className="yt-studio-thumb-overlay">
                                  <Play size={18} fill="white" />
                                </div>
                                {video?.durationSec ? (
                                  <span className="yt-studio-duration">
                                    {Math.floor(video.durationSec / 60)}:{String(video.durationSec % 60).padStart(2, "0")}
                                  </span>
                                ) : null}
                              </div>

                              <div className="yt-studio-video-info">
                                <span
                                  className="yt-studio-video-title"
                                  onClick={() => setEditingLibraryProjectId(p._id)}
                                  title={draft.title}
                                >
                                  {draft.title || "Untitled video"}
                                </span>
                                <div className="yt-studio-video-meta-row">
                                  <span className="pill cyan yt-mini-badge">
                                    {p.format === "short" ? "Shorts" : "Video"}
                                  </span>
                                  <button
                                    type="button"
                                    className="yt-ai-title-chip"
                                    disabled={generatingTitleProjectId === p._id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleGenerateTitle(p._id);
                                    }}
                                    title="1-Click AI Title Optimizer for this video"
                                  >
                                    <Sparkles size={10} style={{ color: "#ec4899" }} />
                                    <span>{generatingTitleProjectId === p._id ? "..." : "AI Title"}</span>
                                  </button>
                                  {job?.youtubeVideoId ? (
                                    <a
                                      href={`https://www.youtube.com/watch?v=${job.youtubeVideoId}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="pill purple yt-mini-badge"
                                    >
                                      Live <ExternalLink size={9} />
                                    </a>
                                  ) : null}
                                </div>
                                <span className="yt-studio-video-desc">
                                  {draft.description || "Add description"}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="yt-studio-visibility-cell">
                            {isPublished ? (
                              <span className="pill green yt-studio-visibility-badge">
                                <Eye size={12} /> Public
                              </span>
                            ) : job?.lastError?.includes("uploadLimitExceeded") || job?.lastError?.includes("daily upload limit") ? (
                              <div className="yt-status-stack">
                                <span className="pill amber yt-studio-visibility-badge" title={job?.lastError}>
                                  <Clock size={12} /> Limit Paused
                                </span>
                                <button
                                  type="button"
                                  className="yt-inline-action-btn"
                                  onClick={() => void handlePublishJobNow(job._id)}
                                >
                                  <Upload size={10} /> Force Publish
                                </button>
                              </div>
                            ) : job?.status === "failed" ? (
                              <div className="yt-status-stack">
                                <span className="pill red yt-studio-visibility-badge" title={job?.lastError || "Upload failed"}>
                                  <AlertTriangle size={12} /> Failed
                                </span>
                                <span
                                  className="yt-error-snippet"
                                  title={job?.lastError || "Error uploading to YouTube"}
                                >
                                  {job?.lastError || "Could not process"}
                                </span>
                                <button
                                  type="button"
                                  className="yt-inline-action-btn danger"
                                  onClick={() => void handlePublishJobNow(job._id)}
                                >
                                  <RefreshCw size={10} /> Retry
                                </button>
                              </div>
                            ) : isScheduled ? (
                              <div className="yt-status-stack">
                                <span
                                  className={`pill ${job?.youtubeVideoId ? "green" : "cyan"} yt-studio-visibility-badge`}
                                  title={
                                    job?.youtubeVideoId
                                      ? "Uploaded to YouTube and scheduled at its publishAt time."
                                      : "Queued in Studio — will upload automatically 1 hour before publish time."
                                  }
                                >
                                  {job?.youtubeVideoId ? <Cloud size={12} /> : <Clock size={12} />}
                                  {job?.youtubeVideoId ? "Uploaded on YouTube" : "Queued (1h Window)"}
                                </span>
                                <div className="yt-studio-schedule-time">
                                  <Clock size={11} />
                                  <span>
                                    {new Date(job?.publishAt || p.seo.publishAtIso!).toLocaleString("en-IN", {
                                      timeZone: "Asia/Kolkata",
                                      month: "short",
                                      day: "numeric",
                                      hour: "numeric",
                                      minute: "2-digit",
                                      hour12: true,
                                    })} IST
                                  </span>
                                </div>
                              </div>
                            ) : isUploading ? (
                              <span className="pill cyan yt-studio-visibility-badge">
                                Uploading {job?.uploadProgressPct ?? 10}%
                              </span>
                            ) : (
                              <div className="yt-status-stack">
                                <span className="pill slate yt-studio-visibility-badge">
                                  <Lock size={12} /> Ready
                                </span>
                                {job ? (
                                  <button
                                    type="button"
                                    className="yt-inline-action-btn"
                                    onClick={() => void handlePublishJobNow(job._id)}
                                  >
                                    <Upload size={10} /> Publish Now
                                  </button>
                                ) : null}
                              </div>
                            )}
                          </td>

                          <td className="yt-studio-channel-cell">
                            <div className="channel-badge yt-channel-badge-compact">
                              {chInfo.profilePicture ? (
                                <img
                                  src={chInfo.profilePicture}
                                  alt={chInfo.title}
                                  className="yt-channel-avatar-sm"
                                  style={{ borderColor: chInfo.color }}
                                />
                              ) : (
                                <span className="channel-avatar yt-channel-avatar-sm" style={{ background: chInfo.color }}>
                                  {chInfo.initial}
                                </span>
                              )}
                              <strong className="yt-channel-name-truncate">{chInfo.title}</strong>
                            </div>
                          </td>

                          <td className="yt-studio-date-cell">
                            {new Date(p.createdAt).toLocaleDateString("en-IN", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </td>

                          <td className="yt-studio-actions-cell" style={{ textAlign: "right" }}>
                            <div className="yt-studio-actions-row">
                              <button
                                type="button"
                                className="icon-btn"
                                title="Play video preview"
                                style={{ color: "#a78bfa" }}
                                onClick={() => {
                                  const hist = state.history.find((h) => state.jobs.some((j) => j._id === h.jobId && j.projectId === p._id));
                                  const ytId = hist?.youtubeVideoId || job?.youtubeVideoId || (hist?.youtubeUrl ? extractYouTubeVideoId(hist.youtubeUrl) : null);
                                  openVideoPreview({
                                    url: video?.mp4Url || hist?.youtubeUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : ""),
                                    title: draft.title || p.title,
                                    youtubeId: ytId,
                                    mp4Url: video?.mp4Url,
                                  });
                                }}
                              >
                                <Play size={13} fill="#a78bfa" />
                              </button>
                              {job && (isScheduled || job.status === "failed" || job.status === "ready") ? (
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Publish to YouTube now"
                                  style={{ color: "#38bdf8" }}
                                  onClick={() => void handlePublishJobNow(job._id)}
                                >
                                  <Upload size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ color: "#c4b5fd" }}
                                title="1-Click AI Title Optimizer"
                                disabled={generatingTitleProjectId === p._id}
                                onClick={() => void handleGenerateTitle(p._id)}
                              >
                                <Sparkles size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ color: "#fbbf24" }}
                                title="AI Viral Score & Hook Suggestions"
                                disabled={analyzingViralId === p._id}
                                onClick={() => void handleAnalyzeViralScore(p)}
                              >
                                <Zap size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ color: "#38bdf8" }}
                                title="Generate Thumbnail for this video"
                                disabled={generatingThumbnailProjectId === p._id}
                                onClick={() => void handleRenderThumbnail(p._id)}
                              >
                                <Image size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Edit details & thumbnail"
                                onClick={() => setEditingLibraryProjectId(p._id)}
                              >
                                <Edit3 size={13} />
                              </button>
                              {video ? (
                                <a
                                  href={video.mp4Url}
                                  download
                                  className="icon-btn"
                                  title="Download original MP4"
                                >
                                  <Download size={14} />
                                </a>
                              ) : null}
                              <button
                                type="button"
                                className="icon-btn"
                                title="Delete video"
                                onClick={() => void handleDeleteUploadedVideo(p)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}

            {libraryLayout === "grid" ? (
            <div className={`video-library-grid ${libraryLayout}`}>
              {paginatedLibraryProjects.map((p) => {
                const video = state.renderedVideos.find((v) => v.projectId === p._id);
                const chInfo = getChannelDisplay(state.channels, p.channelKey);
                const draft = projectSeoDrafts[p._id] ?? {
                  title: p.seo.title,
                  description: p.seo.description,
                  tags: p.seo.tags.join(", "),
                  privacyStatus: p.seo.privacyStatus,
                  publishAt: p.seo.publishAtIso ? toLocalDateTimeValue(new Date(p.seo.publishAtIso)) : "",
                };
                if (p.compositionId === "UploadedVideo") return (
                  <article key={p._id} className="card video-library-card">
                    <div
                      className="video-library-media vms-fast-preview-box"
                      onClick={() => {
                        if (video) openVideoPreview({ url: video.mp4Url, title: draft.title || p.title, mp4Url: video.mp4Url });
                      }}
                      title="Click to play video preview"
                    >
                      {video?.thumbnailUrl ? (
                        <img className="video-library-preview" src={video.thumbnailUrl} alt={draft.title} loading="lazy" />
                      ) : (
                        <div className="vms-fast-preview-placeholder">
                          <Film size={24} style={{ color: "#94a3b8" }} />
                          <span>Click to preview</span>
                        </div>
                      )}
                      {video ? (
                        <div className="vms-fast-preview-play">
                          <Play size={18} fill="white" />
                        </div>
                      ) : null}
                    </div>
                    <div className="video-library-content">
                      <div className="row video-library-channel-row" style={{ justifyContent: "space-between" }}><div className="channel-badge"><span className="channel-avatar" style={{ background: chInfo.color }}>{chInfo.initial}</span><strong>{chInfo.title}</strong></div><span className={p.status === "published" ? "pill green" : "pill purple"}>{p.status === "published" ? "Published" : "In schedule"}</span></div>
                      <strong className="video-library-title">{draft.title}</strong>
                      <div className="muted video-library-meta">{video ? `${video.durationSec ? `${video.durationSec}s · ` : ""}${video.resolution} · ${video.fileSizeMb} MB` : "Video details unavailable"}</div>
                      <div className="row library-card-actions">
                        <button type="button" className="btn sm" onClick={() => setEditingLibraryProjectId(p._id)}>
                          Edit details
                        </button>
                        <button
                          type="button"
                          className="btn secondary sm"
                          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                          disabled={generatingTitleProjectId === p._id}
                          onClick={() => void handleGenerateTitle(p._id)}
                          title="1-Click AI Title Optimizer"
                        >
                          <Sparkles size={12} style={{ color: "#ec4899" }} />
                          <span>{generatingTitleProjectId === p._id ? "..." : "AI Title"}</span>
                        </button>
                        <button
                          type="button"
                          className="btn secondary sm"
                          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                          disabled={generatingThumbnailProjectId === p._id}
                          onClick={() => void handleRenderThumbnail(p._id)}
                          title="Generate Thumbnail for this video"
                        >
                          <Image size={12} style={{ color: "#38bdf8" }} />
                          <span>{generatingThumbnailProjectId === p._id ? "Generating..." : "Gen Thumbnail"}</span>
                        </button>
                        {video ? (
                          <button
                            type="button"
                            className="btn secondary sm"
                            onClick={() => openVideoPreview({ url: video.mp4Url, title: draft.title || p.title, mp4Url: video.mp4Url })}
                          >
                            Preview
                          </button>
                        ) : null}
                        {video ? (
                          <a href={video.mp4Url} download className="btn secondary sm">
                            <Download size={14} /> Download
                          </a>
                        ) : null}
                        <button type="button" className="btn secondary sm" onClick={() => void handleDeleteUploadedVideo(p)}>
                          <Trash2 size={14} /> Remove
                        </button>
                      </div>
                    </div>
                  </article>
                );
                const creditCost = getRenderCreditCost(p.format);
                const activeSceneIdx = activeSceneByProject[p._id] ?? 0;
                const activeScene = p.scenes[activeSceneIdx] ?? p.scenes[0];
                const totalSceneSec = p.scenes.reduce((acc, s) => acc + s.durationSec, 0) || 1;
                const isMenuOpen = openMenuProjectId === p._id;
                const showScript = expandedScriptProjectId === p._id;
                const job = state.jobs.find((j) => j.projectId === p._id);
                const isScheduled = Boolean(p.seo.publishAtIso || job?.publishAt);

                return (
                  <div key={p._id} className="card">
                    {/* Branded Channel Identity + Status Badge */}
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <div className="channel-badge">
                        <span
                          className="channel-avatar"
                          style={{ background: chInfo.color }}
                        >
                          {chInfo.initial}
                        </span>
                        <div>
                          <strong style={{ fontSize: 12.5 }}>{chInfo.title}</strong>
                          <div className="muted" style={{ fontSize: 11 }}>
                            {chInfo.connected ? "YouTube Verified" : chInfo.niche}
                          </div>
                        </div>
                      </div>

                      <span
                        className={
                          p.status === "published"
                            ? "pill green"
                            : job?.youtubeVideoId
                            ? "pill purple"
                            : isScheduled
                            ? "pill cyan"
                            : video
                            ? "pill green"
                            : "pill slate"
                        }
                      >
                        <span
                          className={
                            p.status === "published" || video
                              ? "status-dot rendered"
                              : "status-dot"
                          }
                        />
                        <span>
                          {p.status === "published"
                            ? "Published"
                            : job?.youtubeVideoId
                            ? "Scheduled on YouTube"
                            : isScheduled
                            ? "Queued in Studio (JIT)"
                            : video
                            ? "Rendered"
                            : "Draft"}
                        </span>
                      </span>
                    </div>

                    <strong style={{ fontSize: 15 }}>{p.title}</strong>
                    <div className="row">
                      <span className="pill cyan">{p.format === "short" ? "Vertical · 9:16" : "Widescreen · 16:9"}</span>
                      {p.musicTrack ? <span className="pill slate">Music · {p.musicTrack.replace(".wav", "").replaceAll("-", " ")}</span> : null}
                    </div>

                    {video ? (
                      <div className="video-stage-wrap">
                        <div className="video-stage-glow" aria-hidden="true" />
                        <video
                          src={video.mp4Url}
                          controls
                          poster={video.thumbnailUrl ?? undefined}
                          style={{
                            position: "relative",
                            zIndex: 1,
                            width: "100%",
                            maxHeight: 260,
                            borderRadius: 12,
                            display: "block",
                          }}
                        />
                      </div>
                    ) : null}

                    {/* Visual Storyboard Horizontal Filmstrip Preview */}
                    <div className="filmstrip-wrap">
                      <div className="filmstrip-header">
                        <span>{p.scenes.length} AI SCENES FILMSTRIP</span>
                        <span>
                          {p.format} · {Math.round(totalSceneSec)}s
                        </span>
                      </div>
                      <div className="filmstrip-track">
                        {p.scenes.map((sc, sIdx) => (
                          <button
                            key={sc.id}
                            type="button"
                            className={
                              activeSceneIdx === sIdx
                                ? "filmstrip-segment active"
                                : "filmstrip-segment"
                            }
                            style={{ flex: Math.max(1, sc.durationSec) }}
                            onClick={() =>
                              setActiveSceneByProject((prev) => ({ ...prev, [p._id]: sIdx }))
                            }
                          >
                            <strong>{sc.label}</strong>
                            <span>{sc.durationSec}s</span>
                          </button>
                        ))}
                      </div>
                      {activeScene ? (
                        <div className="filmstrip-caption">
                          <strong style={{ color: "var(--vms-cyan)" }}>Cue:</strong>{" "}
                          {activeScene.visualDirection}
                        </div>
                      ) : null}
                    </div>

                    {showScript ? (
                      <div className="storyboard-box narration-editor">
                        <label className="muted" htmlFor={`script-${p._id}`}>Narration script · edited text is synthesized at render</label>
                        <textarea id={`script-${p._id}`} rows={10} maxLength={6000} value={scriptDraftByProject[p._id] ?? p.script} onChange={(e) => setScriptDraftByProject((drafts) => ({ ...drafts, [p._id]: e.target.value }))} />
                        <div className="row" style={{ justifyContent: "space-between" }}>
                          <span className="muted" style={{ fontSize: 11 }}>{(scriptDraftByProject[p._id] ?? p.script).length}/6,000 · {voice.replace("Neural", "")}</span>
                          <button type="button" className="btn secondary sm" onClick={() => void handleSaveScript(p._id)}>Save narration</button>
                        </div>
                      </div>
                    ) : null}

                    {/* Standardized Action Hierarchy */}
                    <div className="action-row">
                      {video ? (
                        <button
                          type="button"
                          className="btn action-primary"
                          disabled={p.status === "published" || busyMsg !== null}
                          onClick={() => chInfo.connected ? void handleQueueAndPublish(p, video) : void handleConnectChannel(p.channelKey)}
                        >
                          {!chInfo.connected ? "Connect YouTube to upload" : p.status === "published" ? "Published on YouTube" : p.seo.publishAtIso && new Date(p.seo.publishAtIso).getTime() > Date.now() + 60_000 ? "Schedule on YouTube" : "Publish publicly now"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn action-primary"
                          onClick={() => void handleRenderVideo(p._id)}
                        >
                          Render Video ({creditCost} {creditCost === 1 ? "Credit" : "Credits"})
                        </button>
                      )}

                      <div className="action-icon-group">
                        {video ? (
                          <a
                            href={video.mp4Url}
                            download
                            className="icon-btn"
                            title="Download HD MP4"
                            aria-label="Download HD MP4"
                          >
                            <Download size={15} />
                          </a>
                        ) : null}

                        <button
                          type="button"
                          className="icon-btn"
                          title="More actions"
                          aria-label="More project actions"
                          onClick={() =>
                            setOpenMenuProjectId(isMenuOpen ? null : p._id)
                          }
                        >
                          <MoreHorizontal size={16} />
                        </button>

                        {isMenuOpen ? (
                          <div className="action-popover" role="menu">
                            <button
                              type="button"
                              onClick={() => void handleRenderVideo(p._id)}
                            >
                              <Film size={14} />
                              <span>
                                {video ? "Re-render" : "Render"} ({creditCost} cr)
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRenderThumbnail(p._id)}
                            >
                              <Image size={14} />
                              <span>Generate HD Thumbnail</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openProjectSeo(p)}
                            >
                              <Search size={14} />
                              <span>Edit YouTube SEO</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setScriptDraftByProject((drafts) => ({ ...drafts, [p._id]: p.script }));
                                setExpandedScriptProjectId(showScript ? null : p._id);
                                setOpenMenuProjectId(null);
                              }}
                            >
                              <Wand2 size={14} />
                              <span>{showScript ? "Hide Script" : "View Full Script"}</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            ) : null}

            <PaginationBar
              page={safeLibraryPage}
              pageSize={libraryPageSize}
              totalItems={filteredLibraryProjects.length}
              onPageChange={setLibraryPage}
              onPageSizeChange={setLibraryPageSize}
              itemLabel="videos"
            />
          </div>
        ) : null}

        {tab === "thumbnails" ? (
          <>
            <h2 style={{ margin: 0 }}>AI Thumbnail Studio</h2>
            <div className="grid">
              {state.projects.map((p) => {
                const video = state.renderedVideos.find((v) => v.projectId === p._id);
                const chInfo = getChannelDisplay(state.channels, p.channelKey);
                return (
                  <div key={p._id} className="card">
                    <div className="channel-badge">
                      <span
                        className="channel-avatar"
                        style={{ background: chInfo.color }}
                      >
                        {chInfo.initial}
                      </span>
                      <span className="muted">{chInfo.title}</span>
                    </div>
                    <strong>{p.title}</strong>
                    {video?.thumbnailUrl ? (
                      <img
                        src={video.thumbnailUrl}
                        alt={p.title}
                        style={{ width: "100%", borderRadius: 12, border: "1px solid rgba(255,255,255,0.12)" }}
                      />
                    ) : (
                      <div className="muted">No thumbnail rendered yet.</div>
                    )}
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void handleRenderThumbnail(p._id)}
                    >
                      Generate HD Thumbnail
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}

        {tab === "seo" ? (
          <form className="card" onSubmit={(e) => void handleSaveSeo(e)}>
            <h2 style={{ margin: 0 }}>YouTube SEO Metadata Manager</h2>
            <select
              value={selectedProjectId}
              onChange={(e) => {
                const id = e.target.value;
                setSelectedProjectId(id);
                const found = state.projects.find((p) => p._id === id);
                if (found) {
                  setSeoTitle(found.seo.title);
                  setSeoDescription(found.seo.description);
                  setSeoTags(found.seo.tags.join(", "));
                  setSeoPrivacyStatus(found.seo.privacyStatus);
                  setSeoPublishAt(found.seo.publishAtIso ? toLocalDateTimeValue(new Date(found.seo.publishAtIso)) : "");
                }
              }}
            >
              {state.projects.map((p) => {
                const chInfo = getChannelDisplay(state.channels, p.channelKey);
                return (
                  <option key={p._id} value={p._id}>
                    {p.title} · {chInfo.title}
                  </option>
                );
              })}
            </select>
            <label className="muted">YouTube Title</label>
            <input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} />
            <label className="muted">Description</label>
            <textarea
              rows={4}
              value={seoDescription}
              onChange={(e) => setSeoDescription(e.target.value)}
            />
            <label className="muted">Tags (comma separated)</label>
            <input value={seoTags} onChange={(e) => setSeoTags(e.target.value)} />
            <label className="muted">YouTube visibility</label>
            <select value={seoPrivacyStatus} onChange={(e) => setSeoPrivacyStatus(e.target.value as typeof seoPrivacyStatus)}>
              <option value="private">Private</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public</option>
            </select>
            <label className="muted">Schedule YouTube publish (your local time, optional)</label>
            <input type="datetime-local" min={toLocalDateTimeValue(new Date(Date.now() + 30 * 60_000))} value={seoPublishAt} onChange={(e) => setSeoPublishAt(e.target.value)} />
            <button className="btn" type="submit" style={{ alignSelf: "flex-start" }}>
              Save SEO Metadata
            </button>
          </form>
        ) : null}

        {tab === "scheduler" ? (
          <>
            {overdueNotUploadedCount > 0 ? (
              <div className="card row" style={{ justifyContent: "space-between", alignItems: "center", gap: 16 }}>
                <div>
                  <strong>{overdueNotUploadedCount} video{overdueNotUploadedCount === 1 ? " is" : "s are"} past the scheduled time and not uploaded</strong>
                  <div className="muted" style={{ marginTop: 4 }}>Move them to future slots. The server will upload each video within 1 hour of its new publish time.</div>
                </div>
                <button type="button" className="btn" disabled={busyMsg !== null} onClick={() => void handleRescheduleOverdue()}>
                  Move to future dates
                </button>
              </div>
            ) : null}
            <PublishingCalendar jobs={state.jobs} history={state.history} channels={state.channels} />
          </>
        ) : null}

        {tab === "auto-publisher" ? (
          <>
            <div>
              <div className="row" style={{ alignItems: "center", gap: 10 }}>
                <h2 style={{ margin: 0 }}>Multi-Video Auto-Scheduler</h2>
                <span className="pill purple">3h Gap Engine</span>
              </div>
              <span className="muted">Upload multiple videos at once or import directly from Instagram for any connected YouTube channel. Videos are automatically staggered and scheduled to go live one-by-one with your chosen gap (default 3 hours).</span>
            </div>

            <div className="source-mode-toggle" role="group" aria-label="Upload Source Mode" style={{ margin: "16px 0 6px" }}>
              <button
                type="button"
                className={`source-mode-btn ${uploadSourceTab === "upload" ? "active" : ""}`}
                onClick={() => setUploadSourceTab("upload")}
              >
                <Upload size={15} />
                <span>Upload Local Videos (MP4/MOV)</span>
              </button>
              <button
                type="button"
                className={`source-mode-btn ${uploadSourceTab === "instagram" ? "active" : ""}`}
                onClick={() => setUploadSourceTab("instagram")}
              >
                <Share2 size={15} />
                <span>Auto-Import from Instagram (@handle / Reels)</span>
              </button>
            </div>

            {uploadSourceTab === "instagram" ? (
              <form className="card insta-import-card" onSubmit={(e) => void handleInstagramImport(e)}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <div className="row" style={{ gap: 8, alignItems: "center" }}>
                    <span className="insta-badge" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <InstagramIcon size={14} /> Instagram Importer
                    </span>
                    <strong style={{ fontSize: 15 }}>Direct Server-to-Server Sync</strong>
                  </div>
                  <span className="pill cyan">Zero local download required</span>
                </div>
                <span className="muted" style={{ fontSize: 13 }}>
                  Enter your Instagram username or paste Reel links. Our server will fetch the MP4 videos directly, extract titles &amp; hashtags, and automatically schedule them to your YouTube channel with your chosen gap (e.g. 3 hours).
                </span>

                <div className="grid auto-schedule-options" style={{ marginTop: 8 }}>
                  <div>
                    <label className="muted" htmlFor="insta-channel">Target YouTube Channel</label>
                    <select
                      id="insta-channel"
                      value={effectiveUploadChannel}
                      onChange={(event) => {
                        const key = event.target.value;
                        setAutoUploadChannel(key);
                        const chCfg = state.channels.find((item) => item.channelKey === key);
                        if (chCfg?.uploadGapHours) {
                          setAutoUploadGapHours(chCfg.uploadGapHours);
                          setAutoUploadGapUnit("hours");
                        }
                        if (chCfg?.preferredStartTimeIst) setAutoUploadTime(chCfg.preferredStartTimeIst);
                      }}
                    >
                      {!connectedChannels.length ? <option value="">No connected YouTube channels</option> : null}
                      {connectedChannels.map((channel) => (
                        <option key={channel._id} value={channel.channelKey}>
                          {channel.channelTitle} {channel.customUrl ? `(${channel.customUrl})` : ""} · {channel.oauthEmail ?? "Google account"}
                        </option>
                      ))}
                    </select>
                    {!state.channels.some((channel) => channel.connected && channel.hasToken) ? (
                      <span className="channel-scope-notice" style={{ marginTop: 4 }}>
                        <AlertTriangle size={13} style={{ marginRight: 4, verticalAlign: "middle" }} /> Connect a YouTube channel before importing.
                      </span>
                    ) : null}
                  </div>

                  <div>
                    <label className="muted" htmlFor="insta-count">Max Videos to Import</label>
                    <select
                      id="insta-count"
                      value={instaImportCount}
                      onChange={(e) => setInstaImportCount(Number(e.target.value))}
                    >
                      <option value={3}>3 latest videos</option>
                      <option value={6}>6 latest videos (recommended)</option>
                      <option value={10}>10 latest videos</option>
                      <option value={20}>20 latest videos</option>
                      <option value={50}>50 latest videos</option>
                      <option value={100}>100 latest videos</option>
                      <option value={250}>250 latest videos (Max)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="muted" htmlFor="insta-handle">
                    Instagram Handle or Video URLs (one URL per line)
                  </label>
                  <textarea
                    id="insta-handle"
                    rows={3}
                    placeholder="e.g. @your_insta_name or https://www.instagram.com/reel/C8xxx/"
                    value={instaHandleOrUrl}
                    onChange={(e) => setInstaHandleOrUrl(e.target.value)}
                    required
                  />
                  <span className="muted" style={{ fontSize: 12 }}>
                    Tip: You can also use our Chrome Extension on any Instagram page or video downloader website to trigger 1-click import!
                  </span>
                </div>

                <div className="auto-stagger-controls">
                  <div className="gap-config-card">
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <label className="muted" style={{ fontWeight: 600 }}>Staggered Release Gap</label>
                      <span className="pill cyan">Every {autoUploadGapHours} {autoUploadGapUnit}</span>
                    </div>
                    <div className="gap-presets">
                      {[
                        { label: "1 Hour", hours: 1, unit: "hours" },
                        { label: "2 Hours", hours: 2, unit: "hours" },
                        { label: "3 Hours (Default)", hours: 3, unit: "hours" },
                        { label: "4 Hours", hours: 4, unit: "hours" },
                        { label: "6 Hours", hours: 6, unit: "hours" },
                        { label: "12 Hours", hours: 12, unit: "hours" },
                        { label: "24 Hours (Daily)", hours: 24, unit: "hours" },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className={`gap-preset-btn ${autoUploadGapHours === preset.hours && autoUploadGapUnit === preset.unit ? "active" : ""}`}
                          onClick={() => {
                            setAutoUploadGapHours(preset.hours);
                            setAutoUploadGapUnit(preset.unit as "hours" | "minutes");
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="auto-stagger-controls">
                  <div className="gap-config-card">
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <label className="muted" style={{ fontWeight: 600 }}>Start Schedule From</label>
                      <span className="pill purple">
                        {lastScheduledTimestampMs > Date.now()
                          ? `Last scheduled: ${new Date(lastScheduledTimestampMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} IST`
                          : "No pending queue"}
                      </span>
                    </div>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className={`gap-preset-btn ${autoUploadStartMode === "after_last" ? "active" : ""}`}
                        onClick={() => setAutoUploadStartMode("after_last")}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        <Clock size={13} /> After Last Scheduled Video (+ Gap)
                      </button>
                      <button
                        type="button"
                        className={`gap-preset-btn ${autoUploadStartMode === "now" ? "active" : ""}`}
                        onClick={() => setAutoUploadStartMode("now")}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        <Zap size={13} /> Next 15 Mins
                      </button>
                      <button
                        type="button"
                        className={`gap-preset-btn ${autoUploadStartMode === "custom" ? "active" : ""}`}
                        onClick={() => setAutoUploadStartMode("custom")}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        <Calendar size={13} /> Specific Date &amp; Time
                      </button>
                    </div>
                    {autoUploadStartMode === "custom" ? (
                      <div className="grid auto-schedule-options" style={{ marginTop: 8 }}>
                        <div>
                          <label className="muted" htmlFor="insta-upload-date">Starting publish date</label>
                          <input
                            id="insta-upload-date"
                            type="date"
                            min={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())}
                            value={autoUploadStartDate}
                            onChange={(event) => setAutoUploadStartDate(event.target.value)}
                            required
                          />
                        </div>
                        <div>
                          <label className="muted" htmlFor="insta-upload-time">Starting time · IST</label>
                          <input
                            id="insta-upload-time"
                            type="time"
                            value={autoUploadTime}
                            onChange={(event) => setAutoUploadTime(event.target.value)}
                            required
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", margin: "6px 0 6px 0", color: "#e2e8f0" }}>
                  <input
                    type="checkbox"
                    checked={allowReimportDuplicates}
                    onChange={(e) => setAllowReimportDuplicates(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: "#a78bfa", cursor: "pointer" }}
                  />
                  <span>Allow re-importing already scheduled videos (ignores duplicate filter)</span>
                </label>

                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", margin: "4px 0 12px 0", color: "#cbd5e1" }}>
                  <input
                    type="checkbox"
                    checked={autoGenerateThumbnail}
                    onChange={(e) => setAutoGenerateThumbnail(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: "#a78bfa", cursor: "pointer" }}
                  />
                  <span>Auto-generate thumbnails during import (OFF by default — generate per video anytime in Content)</span>
                </label>

                {instaImportStatus ? (
                  <div className="card" style={{ background: "rgba(167, 139, 250, 0.12)", border: "1px solid rgba(167, 139, 250, 0.3)" }}>
                    <div className="row" style={{ gap: 8, alignItems: "center" }}>
                      <Sparkles size={16} style={{ color: "#a78bfa" }} />
                      <strong style={{ fontSize: 13.5 }}>{instaImportStatus}</strong>
                    </div>
                  </div>
                ) : null}

                <button
                  className="btn"
                  type="submit"
                  disabled={instaImportBusy || !autoUploadChannel || !instaHandleOrUrl.trim()}
                  style={{ alignSelf: "flex-start" }}
                >
                  <Sparkles size={15} />
                  <span>{instaImportBusy ? "Downloading & Scheduling..." : `Auto-Download & Schedule ${instaImportCount} Videos (${autoUploadGapHours}h gap)`}</span>
                </button>
              </form>
            ) : (
            <form className="card auto-publisher-form" onSubmit={(event) => void handleUploadAndSchedule(event)}>
              <label className="video-dropzone" htmlFor="auto-video-files" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); setAutoUploadFiles((current) => [...current, ...Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(file.name))].slice(0, 50)); }}>
                <span className="video-dropzone-icon"><Upload size={24} /></span>
                <strong>Drop your videos here for bulk upload &amp; auto-schedule</strong>
                <span className="muted">or browse files · MP4, MOV, M4V, WebM · Up to 50 videos per batch</span>
                <input id="auto-video-files" className="video-file-input" type="file" accept="video/mp4,video/quicktime,video/webm,.m4v" multiple onChange={(event) => setAutoUploadFiles((current) => [...current, ...Array.from(event.target.files ?? [])].slice(0, 50))} />
              </label>

              <div className="grid auto-schedule-options">
                <div>
                  <label className="muted" htmlFor="auto-upload-channel">Select YouTube Channel</label>
                  <select id="auto-upload-channel" value={effectiveUploadChannel} onChange={(event) => { const key = event.target.value; setAutoUploadChannel(key); const chCfg = state.channels.find((item) => item.channelKey === key); if (chCfg?.uploadGapHours) { setAutoUploadGapHours(chCfg.uploadGapHours); setAutoUploadGapUnit("hours"); } const slot = state.schedules.find((item) => item.channelKey === key); if (chCfg?.preferredStartTimeIst) setAutoUploadTime(chCfg.preferredStartTimeIst); else if (slot) setAutoUploadTime(slot.timeIst); }}>
                    {!connectedChannels.length ? <option value="">No connected YouTube channels</option> : null}
                    {connectedChannels.map((channel) => <option key={channel._id} value={channel.channelKey}>{channel.channelTitle} {channel.customUrl ? `(${channel.customUrl})` : ""} · Max {channel.dailyLimit || 8}/day</option>)}
                  </select>
                  {!state.channels.some((channel) => channel.connected && channel.hasToken) ? (
                    <span className="channel-scope-notice" style={{ marginTop: 4 }}>
                      <AlertTriangle size={13} style={{ marginRight: 4, verticalAlign: "middle" }} /> Connect a YouTube channel before publishing.
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="publish-mode-toggle" role="group" aria-label="When to publish">
                <button type="button" className={autoUploadMode === "schedule" ? "active" : ""} onClick={() => setAutoUploadMode("schedule")}>
                  <Clock size={14} style={{ marginRight: 6 }} /> Staggered Schedule ({autoUploadGapHours}{autoUploadGapUnit === "minutes" ? "m" : "h"} Gap)
                </button>
                <button type="button" className={autoUploadMode === "now" ? "active" : ""} onClick={() => setAutoUploadMode("now")}>
                  Publish All Now
                </button>
              </div>

              {autoUploadMode === "schedule" ? (
                <div className="auto-stagger-controls">
                  <div className="gap-config-card">
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <label className="muted" style={{ fontWeight: 600 }}>Time Gap Between Videos</label>
                      <span className="pill cyan">Every {autoUploadGapHours} {autoUploadGapUnit}</span>
                    </div>
                    <div className="gap-presets">
                      {[
                        { label: "1 Hour", hours: 1, unit: "hours" },
                        { label: "2 Hours", hours: 2, unit: "hours" },
                        { label: "3 Hours (Default)", hours: 3, unit: "hours" },
                        { label: "4 Hours", hours: 4, unit: "hours" },
                        { label: "6 Hours", hours: 6, unit: "hours" },
                        { label: "8 Hours", hours: 8, unit: "hours" },
                        { label: "12 Hours", hours: 12, unit: "hours" },
                        { label: "24 Hours (Daily)", hours: 24, unit: "hours" },
                      ].map((preset) => {
                        const isSelected = autoUploadGapHours === preset.hours && autoUploadGapUnit === preset.unit;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`gap-preset-btn ${isSelected ? "active" : ""}`}
                            onClick={() => { setAutoUploadGapHours(preset.hours); setAutoUploadGapUnit(preset.unit as "hours" | "minutes"); }}
                          >
                            {isSelected ? <CheckCircle2 size={13} style={{ marginRight: 4 }} /> : null}
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="row" style={{ alignItems: "center", gap: 10, marginTop: 8 }}>
                      <span className="muted" style={{ fontSize: 13 }}>Or custom interval:</span>
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={autoUploadGapHours}
                        onChange={(e) => setAutoUploadGapHours(Math.max(1, Number(e.target.value) || 1))}
                        style={{ width: 80, padding: "5px 8px" }}
                      />
                      <select
                        value={autoUploadGapUnit}
                        onChange={(e) => setAutoUploadGapUnit(e.target.value as "hours" | "minutes")}
                        style={{ width: 110, padding: "5px 8px" }}
                      >
                        <option value="hours">Hours</option>
                        <option value="minutes">Minutes</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid auto-schedule-options" style={{ marginTop: 14 }}>
                    <div>
                      <label className="muted">First Video Start Time</label>
                      <div className="row" style={{ gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className={`gap-preset-btn ${autoUploadStartMode === "after_last" ? "active" : ""}`}
                          onClick={() => setAutoUploadStartMode("after_last")}
                          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                          <Clock size={13} />
                          <span>
                            {lastScheduledTimestampMs > Date.now()
                              ? `After Last Scheduled (${new Date(lastScheduledTimestampMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} IST)`
                              : "After Last Scheduled (Starts in 15m)"}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`gap-preset-btn ${autoUploadStartMode === "now" ? "active" : ""}`}
                          onClick={() => setAutoUploadStartMode("now")}
                          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                          <Zap size={13} /> Next 15 Mins
                        </button>
                        <button
                          type="button"
                          className={`gap-preset-btn ${autoUploadStartMode === "custom" ? "active" : ""}`}
                          onClick={() => setAutoUploadStartMode("custom")}
                          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                          <Calendar size={13} /> Specific Date &amp; Time
                        </button>
                      </div>
                    </div>
                    {autoUploadStartMode === "custom" ? (
                      <>
                        <div>
                          <label className="muted" htmlFor="auto-upload-date">Starting publish date</label>
                          <input
                            id="auto-upload-date"
                            type="date"
                            min={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())}
                            value={autoUploadStartDate}
                            onChange={(event) => setAutoUploadStartDate(event.target.value)}
                            required
                          />
                        </div>
                        <div>
                          <label className="muted" htmlFor="auto-upload-time">Starting time · IST</label>
                          <input
                            id="auto-upload-time"
                            type="time"
                            value={autoUploadTime}
                            onChange={(event) => setAutoUploadTime(event.target.value)}
                            required
                          />
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="card publish-now-note">
                  <strong>Videos will upload to the selected channel and be published as public immediately.</strong>
                  <span className="muted">Each video is analyzed, metadata generated, and published sequentially to YouTube.</span>
                </div>
              )}

              {/* Uploaded Video Queue Preview with Individual Scheduled Times */}
              {autoUploadFiles.length ? (
                <div className="stagger-preview-container">
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <h4 style={{ margin: 0 }}>Video Queue &amp; Auto-Schedule Timeline ({autoUploadFiles.length} videos)</h4>
                      <span className="muted">Review or customize individual release slots. Use arrows to reorder which video publishes first.</span>
                    </div>
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => { setAutoUploadFiles([]); setCustomVideoTimes({}); }}
                    >
                      Clear All
                    </button>
                  </div>

                  <div className="auto-file-list upload-file-cards">
                    {autoUploadFiles.map((file, index) => {
                      const computedTime = getComputedPublishTime(index);
                      const formattedTime = computedTime.toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        dateStyle: "medium",
                        timeStyle: "short",
                      });
                      const customVal = customVideoTimes[index] ?? toLocalDateTimeValue(computedTime);

                      return (
                        <div key={`${file.name}-${file.size}-${index}`} className="stagger-file-item">
                          <div className="stagger-file-left">
                            <span className="stagger-order-badge">#{index + 1}</span>
                            <div className="stagger-reorder-btns">
                              <button
                                type="button"
                                className="icon-btn xs"
                                disabled={index === 0}
                                aria-label="Move up"
                                onClick={() => {
                                  setAutoUploadFiles((current) => {
                                    const copy = [...current];
                                    const [moved] = copy.splice(index, 1);
                                    copy.splice(index - 1, 0, moved);
                                    return copy;
                                  });
                                }}
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn xs"
                                disabled={index === autoUploadFiles.length - 1}
                                aria-label="Move down"
                                onClick={() => {
                                  setAutoUploadFiles((current) => {
                                    const copy = [...current];
                                    const [moved] = copy.splice(index, 1);
                                    copy.splice(index + 1, 0, moved);
                                    return copy;
                                  });
                                }}
                              >
                                <ArrowDown size={12} />
                              </button>
                            </div>
                            <span className="upload-file-type"><Film size={16} /></span>
                            <div className="upload-file-copy">
                              <strong>{file.name}</strong>
                              <span className="muted">{(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                            </div>
                          </div>

                          <div className="stagger-file-right">
                            {autoUploadMode === "schedule" ? (
                              <div className="stagger-time-box">
                                <span className="pill purple">
                                  <Clock size={11} style={{ marginRight: 4 }} />
                                  {formattedTime} IST
                                </span>
                                <input
                                  type="datetime-local"
                                  className="stagger-time-input"
                                  value={customVal}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setCustomVideoTimes((prev) => ({ ...prev, [index]: val }));
                                  }}
                                  title="Change publish time for this video"
                                />
                              </div>
                            ) : (
                              <span className="pill cyan">Immediate</span>
                            )}
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Remove ${file.name}`}
                              onClick={() => {
                                setAutoUploadFiles((current) => current.filter((_, i) => i !== index));
                                setCustomVideoTimes((prev) => {
                                  const updated = { ...prev };
                                  delete updated[index];
                                  return updated;
                                });
                              }}
                            >
                              <X size={16} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {autoUploadMode === "schedule" && autoUploadFiles.length > 0 ? (
                    <div className="stagger-summary-banner">
                      <Sparkles size={16} style={{ color: "#a78bfa", flexShrink: 0 }} />
                      <div>
                        <strong>
                          Ready to auto-schedule {autoUploadFiles.length} video{autoUploadFiles.length === 1 ? "" : "s"} with {autoUploadGapHours} {autoUploadGapUnit} gap
                        </strong>
                        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
                          First release: {getComputedPublishTime(0).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST
                          {autoUploadFiles.length > 1 ? ` · Final release: ${getComputedPublishTime(autoUploadFiles.length - 1).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST` : ""}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", margin: "4px 0 6px 0", color: "#cbd5e1" }}>
                <input
                  type="checkbox"
                  checked={autoGenerateThumbnail}
                  onChange={(e) => setAutoGenerateThumbnail(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "#a78bfa", cursor: "pointer" }}
                />
                <span>Auto-generate thumbnails for uploaded videos (OFF by default — generate per video anytime in Content)</span>
              </label>

              <button className="btn" type="submit" disabled={!autoUploadFiles.length || !autoUploadChannel || busyMsg !== null}>
                <Upload size={15} />
                <span>
                  {autoUploadMode === "now"
                    ? `Publish ${autoUploadFiles.length || "videos"} now`
                    : `Upload & Auto-Schedule ${autoUploadFiles.length || "videos"} (${autoUploadGapHours} ${autoUploadGapUnit} gap)`}
                </span>
              </button>
              <span className="muted">
                {autoUploadMode === "now"
                  ? "Videos are uploaded and published to your YouTube channel as public."
                  : "Videos are uploaded to YouTube with private visibility and scheduled publishAt timestamps. YouTube automatically makes each video public at its scheduled time."}
              </span>
            </form>
            )}

            <div className="card auto-calendar">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <h3 style={{ margin: 0 }}>Publishing calendar</h3>
                  <span className="muted">Uploads to YouTube automatically 1 hour before each video&apos;s scheduled time (within each channel&apos;s daily cap) · IST</span>
                </div>
                <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  {(() => {
                    const activeScheduled = state.jobs.filter((job) => ["scheduled", "ready", "failed", "uploading"].includes(job.status));
                    const uploadedToYt = activeScheduled.filter((j) => Boolean(j.youtubeVideoId)).length;
                    const waitingJit = activeScheduled.length - uploadedToYt;
                    if (!activeScheduled.length) return null;
                    return (
                      <>
                        <span className={`pill ${uploadedToYt > 0 ? "green" : "cyan"}`} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <Cloud size={12} />
                          {uploadedToYt} Uploaded · {waitingJit} Waiting for 1h Window
                        </span>
                        {waitingJit > 0 ? (
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={syncingPreUploads}
                            onClick={() => void handleSyncAllPreUploads()}
                            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                          >
                            <Clock size={13} />
                            <span>{syncingPreUploads ? "Checking..." : "Process Due (1h Window)"}</span>
                          </button>
                        ) : null}
                      </>
                    );
                  })()}
                  {uploadedBatchIds.length ? <span className="pill purple">Latest batch · {uploadedBatchIds.length} videos</span> : null}
                </div>
              </div>
                  {(() => {
                    const upcomingJobs = state.jobs
                      .filter((job) => ["scheduled", "ready", "failed", "uploading"].includes(job.status))
                      .sort((a, b) => a.publishAt.localeCompare(b.publishAt));
                    if (upcomingJobs.length === 0) return <span className="muted">Your scheduled videos will appear here.</span>;
                    const calTotalPages = Math.max(1, Math.ceil(upcomingJobs.length / calendarQueuePageSize));
                    const safeCalPage = Math.min(Math.max(1, calendarQueuePage), calTotalPages);
                    const paginatedJobs = upcomingJobs.slice(
                      (safeCalPage - 1) * calendarQueuePageSize,
                      safeCalPage * calendarQueuePageSize,
                    );
                    return (
                      <>
                        <div className="auto-calendar-list">
                          {paginatedJobs.map((job) => {
                            const project = state.projects.find((item) => item._id === job.projectId);
                            const video = state.renderedVideos.find((item) => item.projectId === job.projectId);
                            if (!project || !video) return null;
                            const draft = projectSeoDrafts[project._id] ?? {
                              title: project.seo.title,
                              description: project.seo.description,
                              tags: project.seo.tags.join(", "),
                              privacyStatus: project.seo.privacyStatus,
                              publishAt: toLocalDateTimeValue(new Date(job.publishAt)),
                            };
                            return (
                              <article className="auto-calendar-item" key={job._id}>
                                <div className="auto-calendar-video">
                                  <div
                                    className="auto-calendar-player vms-fast-preview-box"
                                    onClick={() => openVideoPreview({ url: video.mp4Url, title: draft.title || project.title, mp4Url: video.mp4Url })}
                                    title="Click to play video preview"
                                  >
                                    {video.thumbnailUrl ? (
                                      <img src={video.thumbnailUrl} alt={draft.title} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 8 }} />
                                    ) : (
                                      <div className="vms-fast-preview-placeholder">
                                        <Film size={20} style={{ color: "#94a3b8" }} />
                                      </div>
                                    )}
                                    <div className="vms-fast-preview-play">
                                      <Play size={16} fill="white" />
                                    </div>
                                  </div>
                                  <div className="auto-calendar-video-copy">
                                    <strong>{draft.title}</strong>
                                    <span className="muted">{getChannelDisplay(state.channels, job.channelKey).title} · {new Date(job.publishAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</span>
                                    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                                      <span className={job.status === "failed" ? "pill slate" : job.status === "published" ? "pill green" : job.youtubeVideoId ? "pill green" : "pill purple"}>
                                        {job.status === "uploading"
                                          ? `Uploading ${job.uploadProgressPct}%`
                                          : job.youtubeVideoId
                                            ? "Uploaded to YouTube (Scheduled)"
                                            : job.status === "scheduled"
                                              ? "Queued (Uploads 1h Before)"
                                              : job.status}
                                      </span>
                                    </div>
                                    {video.durationSec ? <span className="muted">{video.durationSec}s · {video.resolution} · {video.fileSizeMb} MB</span> : null}
                                    {job.lastError ? <span className="muted" role="status">{job.lastError}</span> : null}
                                  </div>
                                </div>
                                <details className="auto-card-details"><summary>Edit details, thumbnail &amp; schedule</summary><div className="auto-calendar-fields">
                                  <label className="muted" htmlFor={`auto-thumbnail-${project._id}`}>Custom thumbnail · JPG, max 5 MB</label>
                                  <input id={`auto-thumbnail-${project._id}`} type="file" accept="image/jpeg,.jpg,.jpeg" onChange={async (event) => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    if (!file) return;
                                    if (file.size > 5 * 1024 * 1024) { setErrorBanner("Thumbnail image must be 5 MB or smaller."); return; }
                                    const formData = new FormData();
                                    formData.set("thumbnail", file);
                                    setBusyMsg("Saving custom thumbnail...");
                                    try {
                                      const response = await fetch(`/api/auto-publisher/${project._id}/thumbnail`, { method: "POST", credentials: "include", body: formData });
                                      const result = await response.json() as { error?: string; warning?: string | null };
                                      if (!response.ok) { setErrorBanner(result.error || "Unable to save thumbnail."); return; }
                                      if (result.warning) setErrorBanner(result.warning);
                                      await refresh();
                                    } catch (error) { setErrorBanner(error instanceof Error ? error.message : "Unable to save thumbnail."); }
                                    finally { setBusyMsg(null); }
                                  }} />
                                  <label className="muted" htmlFor={`auto-title-${project._id}`}>Title</label>
                                  <input id={`auto-title-${project._id}`} maxLength={100} value={draft.title} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [project._id]: { ...draft, title: event.target.value } }))} />
                                  <label className="muted" htmlFor={`auto-description-${project._id}`}>Description</label>
                                  <textarea id={`auto-description-${project._id}`} rows={4} maxLength={5000} value={draft.description} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [project._id]: { ...draft, description: event.target.value } }))} />
                                  <label className="muted" htmlFor={`auto-tags-${project._id}`}>Tags</label>
                                  <input id={`auto-tags-${project._id}`} value={draft.tags} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [project._id]: { ...draft, tags: event.target.value } }))} />
                                  <label className="muted" htmlFor={`auto-datetime-${project._id}`}>Publish date &amp; time</label>
                                  <input id={`auto-datetime-${project._id}`} type="datetime-local" min={toLocalDateTimeValue(new Date(Date.now() + 30 * 60_000))} value={draft.publishAt} onChange={(event) => setProjectSeoDrafts((drafts) => ({ ...drafts, [project._id]: { ...draft, publishAt: event.target.value } }))} />
                                  <div className="row"><button type="button" className="btn secondary sm" disabled={job.status === "uploading"} onClick={() => void handleSaveProjectSeo(project, draft)}>Save details &amp; schedule</button><button type="button" className="btn secondary sm" disabled={job.status === "uploading"} onClick={async () => { const saved = await handleSaveProjectSeo(project, draft); if (saved) await handleRenderThumbnail(project._id); }}>Generate thumbnail</button><a href={video.mp4Url} download className="btn secondary sm"><Download size={14} /> Download original</a></div>
                                </div></details>
                              </article>
                            );
                          })}
                        </div>
                        <PaginationBar
                          page={safeCalPage}
                          pageSize={calendarQueuePageSize}
                          totalItems={upcomingJobs.length}
                          onPageChange={setCalendarQueuePage}
                          onPageSizeChange={(sz) => { setCalendarQueuePageSize(sz); setCalendarQueuePage(1); }}
                          itemLabel="scheduled"
                        />
                      </>
                    );
                  })()}
            </div>

            {/* Instagram Sources & Import History Panel */}
            <div className="card" style={{ marginTop: 20 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                    <InstagramIcon size={18} /> Instagram Sources &amp; Import History
                  </h3>
                  <span className="muted">
                    Full record of connected Instagram profiles, imported reels, and target YouTube channels.
                  </span>
                </div>
                <span className="pill purple">
                  {state.instagramHistory?.totalImports ?? 0} Videos Tracked
                </span>
              </div>

              {!state.instagramHistory?.sources?.length ? (
                <div style={{ textAlign: "center", padding: "24px 12px", color: "#94a3b8" }}>
                  <span>No Instagram profiles imported yet. Use the Instagram Importer above or our Chrome Extension to import videos.</span>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 14 }}>
                  {state.instagramHistory.sources.map((src) => {
                    const ch = getChannelDisplay(state.channels, src.channelKey);
                    return (
                      <div
                        key={src.handle}
                        style={{
                          background: "rgba(255, 255, 255, 0.03)",
                          border: "1px solid rgba(167, 139, 250, 0.2)",
                          borderRadius: 10,
                          padding: 14,
                        }}
                      >
                        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                          <div className="row" style={{ gap: 10, alignItems: "center" }}>
                            <span className="insta-badge" style={{ fontSize: 13 }}>
                              {src.handle}
                            </span>
                            <div className="channel-badge">
                              <span
                                className="channel-avatar"
                                style={{ background: ch.color, width: 20, height: 20, fontSize: 10 }}
                              >
                                {ch.initial}
                              </span>
                              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{ch.title}</span>
                            </div>
                          </div>
                          <span className="pill cyan">
                            {src.totalImported} video{src.totalImported === 1 ? "" : "s"} scheduled
                          </span>
                        </div>

                        <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                          Last imported on:{" "}
                          {new Date(src.lastImportAt).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}{" "}
                          IST
                        </div>

                        {/* Recent videos list */}
                        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
                          {src.videos.slice(0, 5).map((vid) => (
                            <div
                              key={vid._id}
                              className="yt-insta-history-row"
                            >
                              <div className="yt-insta-history-title">
                                <strong>{vid.title}</strong>
                              </div>
                              <div className="yt-insta-history-meta">
                                <span className="muted" style={{ fontSize: 11 }}>
                                  {vid.scheduledPublishAt
                                    ? new Date(vid.scheduledPublishAt).toLocaleString("en-IN", {
                                        timeZone: "Asia/Kolkata",
                                        month: "short",
                                        day: "numeric",
                                        hour: "numeric",
                                        minute: "2-digit",
                                      }) + " IST"
                                    : "Scheduled"}
                                </span>
                                {vid.postUrl ? (
                                  <a
                                    href={vid.postUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ color: "#a78bfa", fontSize: 11 }}
                                  >
                                    Reel ↗
                                  </a>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : null}

        {tab === "history" ? (
          <div className="yt-published-page">
            {/* Page Header */}
            <div className="yt-page-heading">
              <div className="yt-page-heading-copy" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: "rgba(239, 68, 68, 0.16)", color: "#ef4444", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  <YouTubeIcon size={20} />
                </div>
                <div>
                  <h2 className="yt-page-title">Published videos</h2>
                  <span className="muted hide-on-mobile" style={{ fontSize: 13 }}>
                    Confirmed uploads live on YouTube
                  </span>
                </div>
              </div>
              <div className="yt-page-heading-actions">
                <button
                  type="button"
                  className="btn secondary sm"
                  onClick={() => void handleSyncChannels()}
                  disabled={syncingChannels}
                  title="Refresh latest channel names & avatars from YouTube"
                >
                  <RefreshCw size={14} className={syncingChannels ? "vms-spin" : ""} />
                  <span>{syncingChannels ? "Syncing..." : "Sync Channels"}</span>
                </button>
              </div>
            </div>

            {/* Quick Stats Summary Bar */}
            <div className="yt-published-stats-grid">
              <div className="card yt-mini-stat-card">
                <span className="muted">Total Published</span>
                <strong>{state.history.filter((i) => !i.simulated).length}</strong>
              </div>
              <div className="card yt-mini-stat-card">
                <span className="muted">Shorts (9:16)</span>
                <strong style={{ color: "#10b981" }}>{state.history.filter((i) => !i.simulated && i.format === "short").length}</strong>
              </div>
              <div className="card yt-mini-stat-card">
                <span className="muted">Long-form (16:9)</span>
                <strong style={{ color: "#38bdf8" }}>{state.history.filter((i) => !i.simulated && i.format === "long-form").length}</strong>
              </div>
              <div className="card yt-mini-stat-card">
                <span className="muted">Active Channels</span>
                <strong style={{ color: "#a78bfa" }}>{new Set(state.history.filter((i) => !i.simulated).map((i) => i.channelKey)).size}</strong>
              </div>
            </div>

            {/* Filter and Search Toolbar */}
            <div className="yt-studio-toolbar">
              <div className="yt-published-filter-row">
                <div className="yt-studio-search-wrap">
                  <Search size={14} style={{ color: "#64748b", flexShrink: 0 }} />
                  <input
                    type="search"
                    placeholder="Search title, channel, ID..."
                    value={publishedSearch}
                    onChange={(e) => setPublishedSearch(e.target.value)}
                  />
                  {publishedSearch ? (
                    <button type="button" className="icon-btn xs" onClick={() => setPublishedSearch("")} aria-label="Clear search">
                      <X size={13} />
                    </button>
                  ) : null}
                </div>
                <select
                  value={publishedChannelFilter}
                  onChange={(e) => setPublishedChannelFilter(e.target.value)}
                  className="yt-toolbar-select"
                >
                  <option value="all">All Channels ({state.history.filter((i) => !i.simulated).length})</option>
                  {state.channels.map((ch) => (
                    <option key={ch.channelKey} value={ch.channelKey}>
                      {ch.channelTitle} {ch.customUrl ? `(${ch.customUrl})` : ""}
                    </option>
                  ))}
                </select>
                <select
                  value={publishedSortOrder}
                  onChange={(e) => setPublishedSortOrder(e.target.value as "desc" | "asc")}
                  className="yt-toolbar-select"
                >
                  <option value="desc">Newest First</option>
                  <option value="asc">Oldest First</option>
                </select>
              </div>
              <div style={{ fontSize: 12, color: "#94a3b8", flexShrink: 0 }}>
                Showing <strong>{state.history.filter((item) => !item.simulated).filter((item) => {
                  if (publishedChannelFilter !== "all" && item.channelKey !== publishedChannelFilter) return false;
                  if (!publishedSearch.trim()) return true;
                  const q = publishedSearch.toLowerCase();
                  return (
                    item.title.toLowerCase().includes(q) ||
                    item.channelTitle.toLowerCase().includes(q) ||
                    item.youtubeVideoId.toLowerCase().includes(q)
                  );
                }).length}</strong> videos
              </div>
            </div>

            {/* Perfect List Table */}
            {(() => {
              const filteredList = state.history
                .filter((item) => !item.simulated)
                .filter((item) => {
                  if (publishedChannelFilter !== "all" && item.channelKey !== publishedChannelFilter) return false;
                  if (!publishedSearch.trim()) return true;
                  const q = publishedSearch.toLowerCase();
                  return (
                    item.title.toLowerCase().includes(q) ||
                    item.channelTitle.toLowerCase().includes(q) ||
                    item.youtubeVideoId.toLowerCase().includes(q)
                  );
                })
                .sort((a, b) => {
                  const dateA = new Date(a.publishedAt || a.publishAt || 0).getTime();
                  const dateB = new Date(b.publishedAt || b.publishAt || 0).getTime();
                  return publishedSortOrder === "desc" ? dateB - dateA : dateA - dateB;
                });

              if (filteredList.length === 0) {
                return (
                  <div className="card" style={{ padding: 40, textAlign: "center", background: "rgba(14, 18, 38, 0.6)" }}>
                    <Film size={36} style={{ color: "#64748b", margin: "0 auto 12px" }} />
                    <h3 style={{ margin: "0 0 6px", fontSize: 16 }}>No published videos found</h3>
                    <span className="muted" style={{ fontSize: 13 }}>
                      {state.history.filter((i) => !i.simulated).length === 0
                        ? "Videos will appear here after they are uploaded and confirmed on YouTube."
                        : "No published videos matched your search or channel filter."}
                    </span>
                  </div>
                );
              }

              const pubTotalPages = Math.max(1, Math.ceil(filteredList.length / publishedPageSize));
              const safePubPage = Math.min(Math.max(1, publishedPage), pubTotalPages);
              const paginatedPublishedList = filteredList.slice(
                (safePubPage - 1) * publishedPageSize,
                safePubPage * publishedPageSize,
              );

              return (
                <>
                  <div className="yt-studio-table-wrap">
                    <table className="yt-studio-table">
                      <thead>
                        <tr>
                          <th style={{ width: "44%" }}>Video</th>
                          <th style={{ width: "20%" }}>Channel</th>
                          <th style={{ width: "12%" }}>Visibility</th>
                          <th style={{ width: "12%" }}>Published</th>
                          <th style={{ width: "12%", textAlign: "right" }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedPublishedList.map((item) => {
                        const ch = state.channels.find((c) => c.channelKey === item.channelKey);
                        const job = state.jobs.find((j) => j._id === item.jobId);
                        const project = state.projects.find((p) => p._id === job?.projectId);
                        const video = project ? state.renderedVideos.find((v) => v.projectId === project._id) : null;
                        const thumbUrl = video?.thumbnailUrl || `https://i.ytimg.com/vi/${item.youtubeVideoId}/mqdefault.jpg`;
                        const isShort = item.format === "short";
                        const ytLink = item.youtubeUrl || `https://www.youtube.com/watch?v=${item.youtubeVideoId}`;

                        return (
                          <tr key={item._id} className="yt-studio-row yt-published-row">
                            {/* Video Info & Thumbnail */}
                            <td className="yt-studio-video-td">
                              <div className="yt-studio-cell-video">
                                <div
                                  className="yt-studio-thumb-box"
                                  onClick={() => openVideoPreview({
                                    url: ytLink,
                                    title: item.title,
                                    youtubeId: item.youtubeVideoId,
                                    mp4Url: video?.mp4Url,
                                  })}
                                  title="Click to Play Video Preview"
                                >
                                  <img
                                    src={thumbUrl}
                                    alt={item.title}
                                    className="yt-studio-thumb-img"
                                    onError={(e) => {
                                      (e.target as HTMLImageElement).src = `https://i.ytimg.com/vi/${item.youtubeVideoId}/hqdefault.jpg`;
                                    }}
                                  />
                                  <div className="yt-studio-thumb-overlay">
                                    <Play size={18} fill="white" />
                                  </div>
                                  <span className="yt-studio-duration" style={isShort ? { background: "#ef4444", color: "#fff" } : undefined}>
                                    {isShort ? "Shorts" : "YouTube"}
                                  </span>
                                </div>
                                <div className="yt-studio-video-info">
                                  <span
                                    className="yt-studio-video-title"
                                    onClick={() => openVideoPreview({
                                      url: ytLink,
                                      title: item.title,
                                      youtubeId: item.youtubeVideoId,
                                      mp4Url: video?.mp4Url,
                                    })}
                                    title={item.title}
                                  >
                                    {item.title}
                                  </span>
                                  <div className="yt-studio-video-meta-row">
                                    <span className="yt-video-id-chip">
                                      ID: {item.youtubeVideoId}
                                    </span>
                                    <a
                                      href={ytLink}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="yt-watch-link"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <span>Watch on YouTube</span>
                                      <ExternalLink size={10} />
                                    </a>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Channel Column */}
                            <td className="yt-studio-channel-cell">
                              <div className="channel-badge yt-channel-badge-compact">
                                {ch?.profilePicture ? (
                                  <img
                                    src={ch.profilePicture}
                                    alt={ch.channelTitle}
                                    className="yt-channel-avatar-sm"
                                    style={{ borderColor: ch.brandingColor || "#8247FF" }}
                                  />
                                ) : (
                                  <span
                                    className="channel-avatar yt-channel-avatar-sm"
                                    style={{ background: ch?.brandingColor || "#8247FF" }}
                                  >
                                    {(item.channelTitle || "Y").charAt(0).toUpperCase()}
                                  </span>
                                )}
                                <strong className="yt-channel-name-truncate" style={{ color: ch?.brandingColor || "#f8fafc" }}>
                                  {item.channelTitle}
                                </strong>
                              </div>
                            </td>

                            {/* Visibility Column */}
                            <td className="yt-studio-visibility-cell">
                              <span className={item.privacyStatus === "public" ? "pill green yt-studio-visibility-badge" : item.privacyStatus === "unlisted" ? "pill cyan yt-studio-visibility-badge" : "pill slate yt-studio-visibility-badge"}>
                                <span className="status-dot rendered" />
                                <span style={{ textTransform: "capitalize" }}>{item.privacyStatus || "Public"}</span>
                              </span>
                            </td>

                            {/* Published Date */}
                            <td className="yt-studio-date-cell">
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <Clock size={12} style={{ color: "#64748b", flexShrink: 0 }} />
                                <span>{formatPublishDate(item.publishedAt || item.publishAt)}</span>
                              </div>
                            </td>

                            {/* Actions Column */}
                            <td className="yt-studio-actions-cell" style={{ textAlign: "right" }}>
                              <div className="yt-studio-actions-row">
                                <button
                                  type="button"
                                  className="btn primary sm"
                                  style={{ padding: "5px 10px", fontSize: 12 }}
                                  onClick={() => openVideoPreview({
                                    url: ytLink,
                                    title: item.title,
                                    youtubeId: item.youtubeVideoId,
                                    mp4Url: video?.mp4Url,
                                  })}
                                  title="Play Video Preview"
                                >
                                  <Play size={12} fill="white" />
                                  <span>Play</span>
                                </button>
                                <a
                                  href={ytLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="icon-btn"
                                  style={{ color: "#ef4444" }}
                                  title="Open on YouTube"
                                >
                                  <ExternalLink size={14} />
                                </a>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ color: "#94a3b8" }}
                                  onClick={() => void copyToClipboard(ytLink, "YouTube Video Link")}
                                  title="Copy YouTube Link"
                                >
                                  <Copy size={14} />
                                </button>
                                {video?.mp4Url ? (
                                  <a
                                    href={video.mp4Url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download
                                    className="icon-btn"
                                    style={{ color: "#a78bfa" }}
                                    title="Download Original MP4"
                                  >
                                    <Download size={14} />
                                  </a>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={safePubPage}
                  pageSize={publishedPageSize}
                  totalItems={filteredList.length}
                  onPageChange={setPublishedPage}
                  onPageSizeChange={setPublishedPageSize}
                  itemLabel="published"
                />
                </>
              );
            })()}
          </div>
        ) : null}

        {/* Dual-Engine Video Preview Player Modal */}
        {(previewVideoUrl || previewVideoMeta) ? (() => {
          const ytId = previewVideoMeta?.youtubeId || extractYouTubeVideoId(previewVideoUrl) || (previewVideoMeta?.url ? extractYouTubeVideoId(previewVideoMeta.url) : null);
          const effectiveMp4Url = previewVideoMeta?.mp4Url || (previewVideoUrl && !extractYouTubeVideoId(previewVideoUrl) ? previewVideoUrl : null);
          const activeSrc = previewVideoMeta?.activeSource || (ytId ? "youtube" : "mp4");
          const title = previewVideoMeta?.title || "Video Preview Player";
          const hasBoth = Boolean(ytId && effectiveMp4Url);

          return (
            <div className="video-modal-backdrop" onClick={closeVideoPreview}>
              <div className="video-modal-content" onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", padding: "12px 18px", borderBottom: "1px solid rgba(167, 139, 250, 0.2)", background: "#0c0f20" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                    <div style={{ width: 28, height: 28, borderRadius: 6, background: ytId ? "rgba(239,68,68,0.2)" : "rgba(130,71,255,0.2)", color: ytId ? "#ef4444" : "#a78bfa", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      {ytId ? <YouTubeIcon size={16} /> : <Film size={16} />}
                    </div>
                    <strong style={{ fontSize: 14, color: "#f8fafc", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {title}
                    </strong>
                  </div>

                  <div className="row" style={{ gap: 8, alignItems: "center" }}>
                    {hasBoth ? (
                      <div className="source-switcher" style={{ display: "inline-flex", background: "rgba(255,255,255,0.06)", borderRadius: 6, padding: 2 }}>
                        <button
                          type="button"
                          className={activeSrc === "youtube" ? "btn primary sm" : "btn secondary sm"}
                          style={{ padding: "3px 8px", fontSize: 11, borderRadius: 4 }}
                          onClick={() => setPreviewVideoMeta((prev) => prev ? { ...prev, activeSource: "youtube" } : null)}
                        >
                          YouTube Stream
                        </button>
                        <button
                          type="button"
                          className={activeSrc === "mp4" ? "btn primary sm" : "btn secondary sm"}
                          style={{ padding: "3px 8px", fontSize: 11, borderRadius: 4 }}
                          onClick={() => setPreviewVideoMeta((prev) => prev ? { ...prev, activeSource: "mp4" } : null)}
                        >
                          Source MP4
                        </button>
                      </div>
                    ) : null}
                    <button className="icon-btn" type="button" onClick={closeVideoPreview}>
                      <X size={18} />
                    </button>
                  </div>
                </div>

                {/* Player Area */}
                {activeSrc === "youtube" && ytId ? (
                  <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", background: "#000" }}>
                    <iframe
                      src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1`}
                      title={title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
                    />
                  </div>
                ) : previewVideoError || (!effectiveMp4Url && !ytId) ? (
                  <div style={{ padding: "40px 24px", textAlign: "center", background: "#0c0f1d", color: "#f8fafc" }}>
                    <div style={{ marginBottom: 12, display: "flex", justifyContent: "center" }}>
                      <Film size={36} color="#94a3b8" />
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 15, color: "#f87171" }}>Video preview stream not ready or available</div>
                    <p style={{ fontSize: 13, color: "#94a3b8", maxWidth: 440, margin: "8px auto 20px", lineHeight: 1.5 }}>
                      This video may be a draft that has not been rendered yet, an external reel still downloading, or undergoing YouTube ingestion.
                    </p>
                    <div className="row" style={{ justifyContent: "center", gap: 10 }}>
                      {ytId ? (
                        <a href={`https://www.youtube.com/watch?v=${ytId}`} target="_blank" rel="noreferrer" className="btn primary sm" style={{ textDecoration: "none", display: "inline-flex", gap: 6 }}>
                          <ExternalLink size={14} /> Open on YouTube
                        </a>
                      ) : null}
                      {effectiveMp4Url ? (
                        <a href={effectiveMp4Url} target="_blank" rel="noreferrer" download className="btn secondary sm" style={{ textDecoration: "none", display: "inline-flex", gap: 6 }}>
                          <Download size={14} /> Download MP4
                        </a>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div style={{ position: "relative", width: "100%", background: "#050714", display: "flex", justifyContent: "center", alignItems: "center", minHeight: 340 }}>
                    <video
                      key={effectiveMp4Url ?? "empty"}
                      src={effectiveMp4Url ?? undefined}
                      controls
                      autoPlay
                      playsInline
                      preload="metadata"
                      onError={() => setPreviewVideoError(true)}
                      style={{ width: "100%", maxHeight: "72vh", display: "block", background: "#000", objectFit: "contain" }}
                    >
                      Your browser does not support the video tag.
                    </video>
                  </div>
                )}

                {/* Footer Bar */}
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", padding: "8px 16px", background: "#0e1124", borderTop: "1px solid rgba(255,255,255,0.06)", fontSize: 12, flexWrap: "wrap", gap: 8 }}>
                  <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                    {ytId ? (
                      <a href={`https://www.youtube.com/watch?v=${ytId}`} target="_blank" rel="noreferrer" style={{ color: "#38bdf8", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <ExternalLink size={12} /> Watch on YouTube
                      </a>
                    ) : null}
                    {(previewVideoMeta?.mp4Url || (previewVideoUrl && (previewVideoUrl.includes(".mp4") || previewVideoUrl.startsWith("/api/auto-publisher/media/")))) ? (
                      <a href={previewVideoMeta?.mp4Url || previewVideoUrl || "#"} target="_blank" rel="noreferrer" download style={{ color: "#a78bfa", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Download size={12} /> Direct MP4 Download
                      </a>
                    ) : null}
                    {ytId ? (
                      <button
                        type="button"
                        style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, padding: 0 }}
                        onClick={() => void copyToClipboard(`https://youtu.be/${ytId}`, "YouTube URL")}
                      >
                        <Copy size={12} /> Copy Link
                      </button>
                    ) : null}
                  </div>
                  <span style={{ color: "#64748b" }}>Click outside or close</span>
                </div>
              </div>
            </div>
          );
        })() : null}

        {/* Global Root-Level Video Edit & Schedule Modal */}
        {editingLibraryProjectId && state ? (() => {
          const p = state.projects.find((proj) => proj._id === editingLibraryProjectId);
          if (!p) return null;
          const video = state.renderedVideos.find((v) => v.projectId === p._id);
          const job = state.jobs.find((j) => j.projectId === p._id);
          const draft: ProjectSeoDraft = projectSeoDrafts[p._id] ?? {
            title: p.seo.title,
            description: p.seo.description,
            tags: p.seo.tags.join(", "),
            privacyStatus: p.seo.privacyStatus,
            publishAt: p.seo.publishAtIso ? toLocalDateTimeValue(new Date(p.seo.publishAtIso)) : "",
            channelKey: p.channelKey || state.channels[0]?.channelKey || "channel_A",
          };
          const isScheduled = Boolean(draft.publishAt && draft.publishAt !== "");

          return (
            <div
              className="library-modal-backdrop"
              role="presentation"
              onClick={(e) => {
                if (e.target === e.currentTarget) setEditingLibraryProjectId(null);
              }}
            >
              <section
                className="card library-edit-modal"
                role="dialog"
                aria-modal="true"
                style={{
                  maxWidth: 640,
                  width: "100%",
                  maxHeight: "90vh",
                  overflowY: "auto",
                  padding: 24,
                  borderRadius: 12,
                  border: "1px solid rgba(167, 139, 250, 0.3)",
                  background: "#0c0f1d",
                  boxShadow: "0 24px 80px rgba(0,0,0,0.8)",
                }}
              >
                {/* Header */}
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: 12 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 18, color: "#fff", display: "flex", alignItems: "center", gap: 8 }}>
                      <Edit3 size={18} /> Edit Video Details &amp; Scheduling
                    </h3>
                    <span className="muted" style={{ fontSize: 12 }}>Configure metadata, thumbnail, target channel, and YouTube schedule.</span>
                  </div>
                  <button className="icon-btn" type="button" aria-label="Close editor" onClick={() => setEditingLibraryProjectId(null)}>
                    <X size={20} />
                  </button>
                </div>

                {/* Video Preview & File Info Pill */}
                <div style={{ display: "flex", gap: 12, alignItems: "center", background: "#13172c", padding: 10, borderRadius: 8, marginTop: 12 }}>
                  {video?.thumbnailUrl ? (
                    <img src={video.thumbnailUrl} alt="Thumbnail" style={{ width: 80, height: 48, objectFit: "cover", borderRadius: 4 }} onError={(e) => { (e.target as HTMLElement).style.display = "none"; }} />
                  ) : (
                    <div style={{ width: 80, height: 48, background: "#1e2442", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Film size={22} style={{ color: "#64748b" }} />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {draft.title || "Untitled Video"}
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                      {video ? `${video.durationSec ? `${video.durationSec}s · ` : ""}${video.resolution || "720x1280"} · ${video.fileSizeMb || "0"} MB` : "Video ready"}
                      {job?.status ? ` · Status: ${job.status}` : ""}
                    </div>
                  </div>
                  {video?.mp4Url ? (
                    <button
                      type="button"
                      className="btn secondary sm"
                      style={{ fontSize: 12, padding: "5px 10px", display: "inline-flex", alignItems: "center", gap: 4 }}
                      onClick={() => openVideoPreview({ url: video.mp4Url, title: draft.title || p.title, mp4Url: video.mp4Url })}
                    >
                      <Play size={12} /> Preview
                    </button>
                  ) : null}
                </div>

                {/* Form Fields */}
                <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 14 }}>
                  {/* Channel Selector */}
                  <div>
                    <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                      Target YouTube Channel
                    </label>
                    <select
                      value={draft.channelKey || p.channelKey}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)" }}
                      onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, channelKey: e.target.value } }))}
                    >
                      {state.channels.map((ch) => (
                        <option key={ch.channelKey} value={ch.channelKey}>
                          {ch.channelTitle} {ch.customUrl ? `(${ch.customUrl})` : ""} ({ch.connected ? "Authorized" : "Configured"})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Title */}
                  <div>
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <label className="muted" style={{ fontSize: 12 }}>YouTube Title</label>
                        <button
                          type="button"
                          className="btn secondary sm"
                          style={{
                            padding: "2px 8px",
                            fontSize: 11,
                            borderRadius: 4,
                            background: "rgba(139, 92, 246, 0.2)",
                            border: "1px solid rgba(167, 139, 250, 0.4)",
                            color: "#e2e8f0",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            cursor: "pointer",
                          }}
                          disabled={generatingTitleProjectId === p._id}
                          onClick={() => void handleGenerateTitle(p._id)}
                          title="Generate high-CTR viral title from video content"
                        >
                          <Sparkles size={11} style={{ color: "#ec4899" }} />
                          <span>{generatingTitleProjectId === p._id ? "Generating..." : "1-Click AI Title"}</span>
                        </button>
                      </div>
                      <span style={{ fontSize: 11, color: draft.title.length > 90 ? "#f87171" : "#94a3b8" }}>{draft.title.length}/100</span>
                    </div>
                    <input
                      maxLength={100}
                      value={draft.title}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)" }}
                      onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, title: e.target.value } }))}
                      placeholder="Catchy YouTube title (include #Shorts for shorts)"
                    />
                  </div>

                  {/* Description */}
                  <div>
                    <div className="row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                      <label className="muted" style={{ fontSize: 12 }}>Description &amp; Credits</label>
                      <span style={{ fontSize: 11, color: draft.description.length > 4800 ? "#f87171" : "#94a3b8" }}>{draft.description.length}/5000</span>
                    </div>
                    <textarea
                      rows={4}
                      maxLength={5000}
                      value={draft.description}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)", resize: "vertical" }}
                      onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, description: e.target.value } }))}
                      placeholder="Description, hashtags, links and credits..."
                    />
                  </div>

                  {/* Tags */}
                  <div>
                    <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                      Tags (comma separated)
                    </label>
                    <input
                      value={draft.tags}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)" }}
                      onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, tags: e.target.value } }))}
                      placeholder="e.g. shorts, reels, motivation, viral"
                    />
                  </div>

                  {/* Visibility */}
                  <div>
                    <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Visibility / Privacy Status</label>
                    <select
                      value={draft.privacyStatus}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)" }}
                      onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, privacyStatus: e.target.value as ProjectSeoDraft["privacyStatus"] } }))}
                    >
                      <option value="public">Public (Everyone can see)</option>
                      <option value="unlisted">Unlisted (Anyone with link can see)</option>
                      <option value="private">Private (Only you can see)</option>
                    </select>
                  </div>

                  {/* Schedule Mode */}
                  <div>
                    <label className="muted" style={{ fontSize: 12, display: "block", marginBottom: 6 }}>Publishing Timing</label>
                    <div className="publish-mode-toggle" role="group" style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                      <button
                        type="button"
                        className={`btn sm ${!isScheduled ? "" : "secondary"}`}
                        style={{ flex: 1, padding: "8px 12px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}
                        onClick={() => setProjectPublishMode(p._id, draft, "now")}
                      >
                        <Zap size={14} /> Publish Now
                      </button>
                      <button
                        type="button"
                        className={`btn sm ${isScheduled ? "" : "secondary"}`}
                        style={{ flex: 1, padding: "8px 12px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}
                        onClick={() => setProjectPublishMode(p._id, draft, "schedule")}
                      >
                        <CalendarClock size={14} /> Schedule Date &amp; Time
                      </button>
                    </div>
                    {isScheduled ? (
                      <div>
                        <label className="muted" style={{ fontSize: 11, display: "block", marginBottom: 4 }}>Publish Date &amp; Time (Local / IST)</label>
                        <input
                          type="datetime-local"
                          value={draft.publishAt}
                          style={{ width: "100%", padding: "8px 10px", borderRadius: 6, background: "#161b33", color: "#f8fafc", border: "1px solid rgba(255,255,255,0.12)" }}
                          onChange={(e) => setProjectSeoDrafts((drafts) => ({ ...drafts, [p._id]: { ...draft, publishAt: e.target.value } }))}
                        />
                      </div>
                    ) : (
                      <span className="muted" style={{ fontSize: 11 }}>Will publish immediately when triggered.</span>
                    )}
                  </div>

                  {/* Custom & On-Demand Thumbnail */}
                  <div style={{ background: "#13172c", padding: 12, borderRadius: 8, border: "1px solid rgba(255,255,255,0.06)" }}>
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                      <label className="muted" style={{ fontSize: 12 }}>
                        Video Thumbnail (Optional — OFF by default)
                      </label>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn secondary sm"
                          disabled={generatingThumbnailProjectId === p._id}
                          onClick={() => void handleRenderThumbnail(p._id)}
                          style={{ padding: "4px 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5 }}
                        >
                          <Image size={12} style={{ color: "#38bdf8" }} />
                          <span>{generatingThumbnailProjectId === p._id ? "Generating..." : "Generate HD Thumbnail"}</span>
                        </button>
                        {video?.thumbnailUrl ? (
                          <button
                            type="button"
                            className="btn secondary sm"
                            onClick={() => void handleClearThumbnail(p._id)}
                            style={{ padding: "4px 10px", fontSize: 11, color: "#f87171" }}
                          >
                            Remove Thumbnail
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                      style={{ fontSize: 12, color: "#94a3b8" }}
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        if (file.size > 5 * 1024 * 1024) {
                          setErrorBanner("Thumbnail image must be 5 MB or smaller.");
                          return;
                        }
                        const formData = new FormData();
                        formData.set("thumbnail", file);
                        setBusyMsg("Uploading custom thumbnail...");
                        try {
                          const response = await fetch(`/api/auto-publisher/${p._id}/thumbnail`, { method: "POST", credentials: "include", body: formData });
                          const result = (await response.json()) as { error?: string; warning?: string | null };
                          if (!response.ok) {
                            setErrorBanner(result.error || "Unable to save thumbnail.");
                            return;
                          }
                          await refresh();
                        } catch (error) {
                          setErrorBanner(error instanceof Error ? error.message : "Unable to save thumbnail.");
                        } finally {
                          setBusyMsg(null);
                        }
                      }}
                    />
                  </div>
                </div>

                {/* Modal Actions */}
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginTop: 20, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                  <button
                    type="button"
                    className="btn secondary sm"
                    style={{ color: "#f87171", border: "1px solid rgba(239, 68, 68, 0.4)", background: "rgba(239,68,68,0.1)" }}
                    onClick={async () => {
                      setEditingLibraryProjectId(null);
                      await handleDeleteUploadedVideo(p);
                    }}
                  >
                    <Trash2 size={14} style={{ marginRight: 4 }} /> Delete Video
                  </button>

                  <div className="row" style={{ gap: 8 }}>
                    <button type="button" className="btn secondary sm" onClick={() => setEditingLibraryProjectId(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                      disabled={busyMsg !== null}
                      onClick={async () => {
                        const saved = await handleSaveProjectSeo(p, draft);
                        if (saved) setEditingLibraryProjectId(null);
                      }}
                    >
                      <Save size={14} /> Save Changes
                    </button>
                    {video ? (
                      <button
                        type="button"
                        className="btn sm"
                        style={{ background: "linear-gradient(135deg, #8b5cf6, #ec4899)", color: "#fff", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}
                        disabled={busyMsg !== null || p.status === "published"}
                        onClick={async () => {
                          const saved = await handleSaveProjectSeo(p, draft);
                          if (saved) {
                            setEditingLibraryProjectId(null);
                            if (job?._id) {
                              await handlePublishJobNow(job._id);
                            } else {
                              await handleQueueAndPublish(saved, video);
                            }
                          }
                        }}
                      >
                        <Upload size={14} /> Publish Now
                      </button>
                    ) : null}
                  </div>
                </div>
              </section>
            </div>
          );
        })() : null}

        {viralScoreReport ? (
          <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setViralScoreReport(null)}>
            <section className="card" style={{ maxWidth: 540, width: "92%", display: "flex", flexDirection: "column", gap: 14 }} onClick={(e) => e.stopPropagation()}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <div className="row" style={{ gap: 8, alignItems: "center" }}>
                  <Zap size={18} style={{ color: "#fbbf24" }} />
                  <h3 style={{ margin: 0 }}>Viral CTR Score &amp; Hook Booster</h3>
                </div>
                <button type="button" className="icon-btn" onClick={() => setViralScoreReport(null)} aria-label="Close">
                  <X size={16} />
                </button>
              </div>
              <div className="row" style={{ gap: 10, alignItems: "center" }}>
                <span className="pill green" style={{ fontSize: 15, fontWeight: 700 }}>{viralScoreReport.score}/100</span>
                <strong>{viralScoreReport.strengthLabel}</strong>
              </div>
              <div style={{ fontSize: 12 }} className="muted">
                Current: <strong style={{ color: "#f8fafc" }}>{viralScoreReport.project.seo.title}</strong>
              </div>
              {viralScoreReport.reasons.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#cbd5e1" }}>
                  {viralScoreReport.reasons.map((r, idx) => <li key={idx}>{r}</li>)}
                </ul>
              ) : null}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>Click any high-CTR variation to apply immediately:</span>
                {viralScoreReport.suggestions.map((suggestion, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="btn secondary sm"
                    style={{ justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal", height: "auto", padding: "8px 10px" }}
                    onClick={() => void handleApplyViralTitle(viralScoreReport.project, suggestion)}
                  >
                    <Sparkles size={13} style={{ flexShrink: 0, color: "#a78bfa" }} />
                    <span>{suggestion}</span>
                  </button>
                ))}
              </div>
              {viralScoreReport.firstComment ? (
                <div style={{ fontSize: 12, padding: 10, borderRadius: 8, background: "rgba(255,255,255,0.04)" }}>
                  <span className="muted" style={{ display: "block", marginBottom: 4 }}>Suggested Pinned First Comment:</span>
                  <strong>{viralScoreReport.firstComment}</strong>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

      </main>
      </div>

      {/* Native Mobile App-Style YouTube Studio Bottom Navigation Bar */}
      <nav className="yt-mobile-bottom-nav" aria-label="Mobile Studio Navigation">
        <button
          type="button"
          className={tab === "overview" ? "active" : ""}
          onClick={() => handleSelectTab("overview")}
        >
          <LayoutDashboard size={18} />
          <span>Dashboard</span>
        </button>
        <button
          type="button"
          className={tab === "library" ? "active" : ""}
          onClick={() => handleSelectTab("library")}
        >
          <Film size={18} />
          <span>Content</span>
        </button>
        <button
          type="button"
          className={`yt-mobile-create-tab${tab === "auto-publisher" ? " active" : ""}`}
          onClick={() => handleSelectTab("auto-publisher")}
        >
          <span className="yt-mobile-create-pill">
            <Plus size={18} />
          </span>
          <span>Upload</span>
        </button>
        <button
          type="button"
          className={tab === "history" ? "active" : ""}
          onClick={() => handleSelectTab("history")}
        >
          <History size={18} />
          <span>Published</span>
        </button>
        <button
          type="button"
          className={tab === "channels" ? "active" : ""}
          onClick={() => handleSelectTab("channels")}
        >
          <Tv size={18} />
          <span>Channels</span>
        </button>
      </nav>
    </div>
  );
};
