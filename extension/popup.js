const DEFAULT_SERVER_URL = "https://myytstudio.arionextech.in";

// Elements
const statusBadge = document.getElementById("statusBadge");
const refreshConnBtn = document.getElementById("refreshConnBtn");

// Tabs
const tabSchedulerBtn = document.getElementById("tabSchedulerBtn");
const tabGrabberBtn = document.getElementById("tabGrabberBtn");
const tabScheduler = document.getElementById("tabScheduler");
const tabGrabber = document.getElementById("tabGrabber");
const grabberCountBadge = document.getElementById("grabberCountBadge");

// Active Reel Elements
const activeReelCard = document.getElementById("activeReelCard");
const activeReelHandle = document.getElementById("activeReelHandle");
const activeReelThumb = document.getElementById("activeReelThumb");
const activeReelTitle = document.getElementById("activeReelTitle");
const activeReelMeta = document.getElementById("activeReelMeta");
const scheduleActiveReelBtn = document.getElementById("scheduleActiveReelBtn");
const downloadActiveReelBtn = document.getElementById("downloadActiveReelBtn");
let currentActiveReel = null;

// Tab 1 Elements
const scheduleForm = document.getElementById("scheduleForm");
const channelSelect = document.getElementById("channelSelect");
const channelCountPill = document.getElementById("channelCountPill");
const channelHint = document.getElementById("channelHint");
const instaInput = document.getElementById("instaInput");
const openAndHarvestBtn = document.getElementById("openAndHarvestBtn");
const videoCountSelect = document.getElementById("videoCount");
const gapHoursSelect = document.getElementById("gapHours");
const submitBtn = document.getElementById("submitBtn");
const submitBtnText = document.getElementById("submitBtnText");

// Tab 2 Elements
const pageTitle = document.getElementById("pageTitle");
const pageUrl = document.getElementById("pageUrl");
const rescanBtn = document.getElementById("rescanBtn");
const scrollMoreBtn = document.getElementById("scrollMoreBtn");
const selectAllCheckbox = document.getElementById("selectAllCheckbox");
const selectAllLabel = document.getElementById("selectAllLabel");
const selectedCountText = document.getElementById("selectedCountText");
const videoListContainer = document.getElementById("videoListContainer");
const bulkDownloadBtn = document.getElementById("bulkDownloadBtn");
const bulkScheduleBtn = document.getElementById("bulkScheduleBtn");

// Shared Result Box
const resultBox = document.getElementById("resultBox");

// State
let discoveredVideos = [];
let selectedVideoIndices = new Set();
let importedUrlsSet = new Set();
let channelsCache = [];
let activeTab = null;

function syncGapAndScheduleUI() {
  const gapHours = Number(gapHoursSelect?.value) || 3;
  if (submitBtnText) {
    submitBtnText.textContent = `Download & Auto-Schedule (${gapHours}h Gap)`;
  }
  if (bulkScheduleBtn) {
    bulkScheduleBtn.textContent = `Send Selected to YouTube (${gapHours}h Gap)`;
  }

  const hintEl = document.getElementById("schedulePreviewHint");
  const startModeEl = document.getElementById("startModeSelect");
  const mode = startModeEl?.value || "after_last";
  const selectedCh = channelsCache.find((c) => c.channelKey === channelSelect?.value);

  if (hintEl) {
    if (mode === "now") {
      hintEl.textContent = `Starts in ~15 mins · Gap: ${gapHours}h${selectedCh ? ` · Limit: ${selectedCh.dailyLimit || 8}/day` : ""}`;
    } else if (selectedCh?.lastScheduledAt) {
      const lastMs = Date.parse(selectedCh.lastScheduledAt);
      const nextMs = Math.max(Date.now() + 15 * 60_000, lastMs + gapHours * 60 * 60_000);
      const fmt = (ms) =>
        new Date(ms).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });
      hintEl.textContent = `Last: ${fmt(lastMs)} IST -> Next starts ~${fmt(nextMs)} IST (Max ${selectedCh.dailyLimit || 8}/day)`;
    } else if (selectedCh) {
      hintEl.textContent = `No future queue on this channel · Starts in 15m (Max ${selectedCh.dailyLimit || 8}/day)`;
    } else {
      hintEl.textContent = "Continues after selected channel's last scheduled video.";
    }
  }
}

// ---------------- 1. INITIALIZATION ----------------
document.addEventListener("DOMContentLoaded", async () => {
  // Setup Tab Navigation
  tabSchedulerBtn.addEventListener("click", () => switchTab("scheduler"));
  tabGrabberBtn.addEventListener("click", () => switchTab("grabber"));

  // Load preferences
  const stored = await chrome.storage.local.get(["lastChannelKey", "lastGapHours"]);
  await chrome.storage.local.remove("serverUrl"); // discard the obsolete editable URL from earlier builds
  if (stored.lastGapHours) gapHoursSelect.value = stored.lastGapHours;
  syncGapAndScheduleUI();

  if (gapHoursSelect) {
    gapHoursSelect.addEventListener("change", () => {
      chrome.storage.local.set({ lastGapHours: Number(gapHoursSelect.value) || 3 });
      syncGapAndScheduleUI();
    });
  }
  const startModeInitEl = document.getElementById("startModeSelect");
  if (startModeInitEl) {
    startModeInitEl.addEventListener("change", () => syncGapAndScheduleUI());
  }

  refreshConnBtn.addEventListener("click", () => void fetchChannelsAndHistory());
  rescanBtn.addEventListener("click", () => void scanWebpageVideos(false));
  if (scrollMoreBtn) {
    scrollMoreBtn.addEventListener("click", () => void scanWebpageVideos(true));
  }

  // "Open Profile & Harvest All Reels" button
  if (openAndHarvestBtn) {
    openAndHarvestBtn.addEventListener("click", async () => {
      const inputVal = instaInput.value.trim();
      if (!inputVal) {
        showResult("Enter an Instagram handle (e.g. @ai_video_1253) first.", "error");
        return;
      }
      const handle = inputVal.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split("/")[0].split("?")[0].trim();
      const targetUrl = `https://www.instagram.com/${handle}/reels/`;
      showResult(`Opening @${handle} in Chrome to harvest all reels...`, "loading");

      const tabs = await chrome.tabs.query({});
      const existingTab = tabs.find((t) => t.url && t.url.includes(`instagram.com/${handle}`));

      if (existingTab && existingTab.id) {
        await chrome.tabs.update(existingTab.id, { active: true });
        activeTab = existingTab;
      } else {
        activeTab = await chrome.tabs.create({ url: targetUrl, active: true });
      }

      setTimeout(() => {
        switchTab("grabber");
        scanWebpageVideos(false);
      }, 2500);
    });
  }

  // Detect Active Tab & Query for Active Reel / Downloader Page
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab;
    if (tab && tab.url) {
      pageTitle.textContent = tab.title || "Webpage";
      pageUrl.textContent = tab.url;

      const isDownloader = /fastdl|snapinsta|saveinsta|indown|sssinstagram|instagramdownloader|instaviewer/i.test(tab.url);

      if (isDownloader) {
        // Auto-switch to Web Video Grabber for FastDL/SaveInsta tools
        setTimeout(() => switchTab("grabber"), 200);
      } else if (tab.url.includes("instagram.com")) {
        const isSinglePostUrl = /instagram\.com\/(?:reel|p|tv)\//i.test(tab.url);
        const profileMatch = !isSinglePostUrl ? tab.url.match(/instagram\.com\/([a-zA-Z0-9._]+)/) : null;
        const detectedProfile =
          profileMatch && profileMatch[1] && !["explore", "direct", "stories", "reels", "p", "reel", "tv"].includes(profileMatch[1].toLowerCase())
            ? profileMatch[1]
            : null;

        // Auto-detect Instagram profile handle OR single reel URL into input
        if (isSinglePostUrl) {
          instaInput.value = tab.url;
        } else if (detectedProfile) {
          instaInput.value = `@${detectedProfile}`;
        }

        // Ask content script for currently playing/visible reel (for the quick-action card only; do not overwrite a profile URL!)
        try {
          const reelRes = await chrome.tabs.sendMessage(tab.id, { type: "GET_ACTIVE_REEL" });
          if (reelRes?.success && reelRes.reel) {
            currentActiveReel = reelRes.reel;
            if (activeReelCard) {
              activeReelCard.classList.remove("hidden");
              if (activeReelHandle) activeReelHandle.textContent = currentActiveReel.handle ? `@${currentActiveReel.handle}` : "Active Reel";
              if (activeReelTitle) activeReelTitle.textContent = currentActiveReel.title || "Instagram Reel";
              if (activeReelThumb && currentActiveReel.thumbnail) activeReelThumb.src = currentActiveReel.thumbnail;
              if (activeReelMeta) activeReelMeta.textContent = `Ready for 1-click schedule (${currentActiveReel.shortcode || "Reel"})`;
            }
            if (instaInput && isSinglePostUrl && !instaInput.value) {
              instaInput.value = currentActiveReel.postUrl || tab.url;
            }
          }
        } catch {
          // Content script not ready or not on a reel
        }
      }

      // Automatically scan active tab for videos in background
      void scanWebpageVideos(false);
    }
  } catch (err) {
    console.debug("Error querying active tab:", err);
  }

  // Restore any ongoing/recent non-stop background task & subscribe to live updates
  try {
    const { activeBackgroundTask } = await chrome.storage.local.get("activeBackgroundTask");
    if (activeBackgroundTask) {
      const ageMs = Date.now() - (activeBackgroundTask.updatedAt || 0);
      const isActive = ["harvesting", "resolving", "uploading", "polling", "downloading", "cancelling", "fetching"].includes(activeBackgroundTask.status);
      if (isActive || ageMs < 10 * 60_000) {
        renderBackgroundTaskState(activeBackgroundTask);
      } else {
        void chrome.runtime.sendMessage({ type: "CLEAR_BACKGROUND_TASK" });
      }
    }
  } catch {}

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.activeBackgroundTask) {
      renderBackgroundTaskState(changes.activeBackgroundTask.newValue);
    }
  });

  // Active Reel Quick Action Button Listeners
  if (scheduleActiveReelBtn) {
    scheduleActiveReelBtn.addEventListener("click", async () => {
      if (!currentActiveReel) return;
      const serverUrl = DEFAULT_SERVER_URL;
      const channelKey = channelSelect.value;
      const gapHours = Number(gapHoursSelect.value) || 3;

      if (!channelKey) {
        showResult("Please select a target YouTube channel first.", "error");
        return;
      }

      const startMode = document.getElementById("startModeSelect")?.value || "after_last";
      const generateThumbnail = Boolean(document.getElementById("autoGenerateThumb")?.checked);
      await chrome.storage.local.set({ lastChannelKey: channelKey, lastGapHours: gapHours });

      showResult(`Starting background schedule for "${(currentActiveReel.title || "Reel").slice(0, 32)}..." — you can minimize or switch tabs safely.`, "loading");
      await chrome.runtime.sendMessage({
        type: "START_BACKGROUND_IMPORT",
        serverUrl,
        channelKey,
        items: [{
          url: currentActiveReel.url,
          caption: currentActiveReel.caption,
          thumbnail: currentActiveReel.thumbnail,
          shortcode: currentActiveReel.shortcode,
          postUrl: currentActiveReel.postUrl,
          handle: currentActiveReel.handle,
        }],
        gapHours,
        startMode,
        maxVideos: 1,
        allowDuplicates: true,
        generateThumbnail,
        sourceTabId: activeTab?.id || null,
      });
    });
  }

  if (downloadActiveReelBtn) {
    downloadActiveReelBtn.addEventListener("click", async () => {
      if (!currentActiveReel) return;
      const serverUrl = DEFAULT_SERVER_URL;
      showResult("Starting background MP4 download for active reel...", "loading");
      await chrome.runtime.sendMessage({
        type: "START_BACKGROUND_DOWNLOAD",
        serverUrl,
        videos: [currentActiveReel],
        sourceTabId: activeTab?.id || null,
      });
    });
  }

  // Connect to Studio and load only the signed-in user's linked channels.
  await fetchChannelsAndHistory();
});

function switchTab(tabName) {
  if (tabName === "scheduler") {
    tabSchedulerBtn.classList.add("active");
    tabGrabberBtn.classList.remove("active");
    tabScheduler.classList.add("active");
    tabGrabber.classList.remove("active");
  } else {
    tabGrabberBtn.classList.add("active");
    tabSchedulerBtn.classList.remove("active");
    tabGrabber.classList.add("active");
    tabScheduler.classList.remove("active");
    if (discoveredVideos.length === 0) void scanWebpageVideos(false);
  }
}

// ---------------- 2. STUDIO SERVER & CHANNELS & HISTORY ----------------
async function fetchChannelsAndHistory() {
  const serverUrl = DEFAULT_SERVER_URL;
  statusBadge.textContent = "Connecting...";
  statusBadge.className = "status-badge";
  channelSelect.innerHTML = `<option value="" disabled selected>Loading channels...</option>`;
  channelCountPill.textContent = "--";

  try {
    const headers = await getStudioHeaders(serverUrl);

    const healthRes = await fetch(`${serverUrl}/api/health`, { method: "GET", signal: AbortSignal.timeout(10000) });
    if (!healthRes.ok) throw new Error(`Studio health check returned HTTP ${healthRes.status}.`);

    const authRes = await fetch(`${serverUrl}/api/auth/me`, { method: "GET", headers, credentials: "include", signal: AbortSignal.timeout(10000) });
    if (!authRes.ok) throw new Error(`Sign-in check returned HTTP ${authRes.status}.`);
    const authData = await authRes.json();
    if (!authData.authenticated) {
      statusBadge.textContent = "Sign in required";
      statusBadge.className = "status-badge needs-auth";
      channelCountPill.textContent = "—";
      channelSelect.disabled = true;
      channelSelect.innerHTML = `<option value="" disabled selected>Sign in to MyYTStudio</option>`;
      channelHint.innerHTML = `Studio is online. <a href="${serverUrl}/login" target="_blank" rel="noreferrer" style="color:#a9c5ff">Sign in to load your channels</a>.`;
      return;
    }

    const chanRes = await fetch(`${serverUrl}/api/channels`, { method: "GET", headers, credentials: "include", signal: AbortSignal.timeout(15000) });
    if (chanRes.status === 401) {
      statusBadge.textContent = "Sign in required";
      statusBadge.className = "status-badge needs-auth";
      channelSelect.disabled = true;
      channelSelect.innerHTML = `<option value="" disabled selected>Sign in to MyYTStudio</option>`;
      channelHint.innerHTML = `Your Studio session is missing or expired. <a href="${serverUrl}/login" target="_blank" rel="noreferrer" style="color:#a9c5ff">Sign in again</a>, then refresh this popup.`;
      return;
    }
    if (!chanRes.ok) {
      const details = await chanRes.json().catch(() => ({}));
      throw new Error(details.error || `Channels request returned HTTP ${chanRes.status}.`);
    }

    const channels = await chanRes.json();
    const list = Array.isArray(channels) ? channels.filter((channel) => channel.connected && channel.hasToken) : [];
    channelsCache = list;
    channelSelect.disabled = false;

    const fetchChannelHistory = async (targetKey) => {
      try {
        const query = targetKey ? `?channelKey=${encodeURIComponent(targetKey)}` : "";
        const importedRes = await fetch(`${serverUrl}/api/instagram/imported-urls${query}`, { method: "GET", headers, credentials: "include" });
        if (importedRes && importedRes.ok) {
          const arr = await importedRes.json();
          if (Array.isArray(arr)) {
            importedUrlsSet = new Set(arr.map((u) => String(u).toLowerCase().trim()));
            channelHint.textContent = `Connected to Studio (${importedUrlsSet.size} videos tracked for selected channel)`;
            if (discoveredVideos.length > 0) renderVideoList();
          }
        }
      } catch {}
    };

    if (list.length === 0) {
      statusBadge.textContent = "Online";
      statusBadge.className = "status-badge connected";
      channelSelect.disabled = true;
      channelSelect.innerHTML = `<option value="" disabled selected>No linked channels</option>`;
      channelHint.innerHTML = `Studio is online. Link a YouTube channel in <a href="${serverUrl}/app/channels" target="_blank" rel="noreferrer" style="color:#a9c5ff">MyYTStudio Channels</a>, then refresh.`;
      channelCountPill.textContent = "0";
      return;
    }

    statusBadge.textContent = "Online";
    statusBadge.className = "status-badge connected";
    channelCountPill.textContent = `${list.length} channel${list.length > 1 ? "s" : ""}`;

    const avatarEl = document.getElementById("channelAvatarPreview");
    channelSelect.innerHTML = list
      .map((c) => {
        const handle = c.customUrl ? ` (${c.customUrl})` : "";
        const auth = c.connected ? "Authorized" : "Configured";
        return `<option value="${c.channelKey}" data-avatar="${c.profilePicture || ''}">${c.channelTitle}${handle} [${auth}]</option>`;
      })
      .join("");

    const updateChannelSelection = () => {
      const selectedOption = channelSelect.options[channelSelect.selectedIndex];
      const avatarUrl = selectedOption?.getAttribute("data-avatar");
      if (avatarEl) {
        if (avatarUrl) {
          avatarEl.src = avatarUrl;
          avatarEl.classList.remove("hidden");
        } else {
          avatarEl.classList.add("hidden");
        }
      }
      if (channelSelect.value) {
        chrome.storage.local.set({ lastChannelKey: channelSelect.value });
        void fetchChannelHistory(channelSelect.value);
      }
      syncGapAndScheduleUI();
    };
    channelSelect.removeEventListener("change", updateChannelSelection);
    channelSelect.addEventListener("change", updateChannelSelection);

    const stored = await chrome.storage.local.get("lastChannelKey");
    if (stored.lastChannelKey && list.some((c) => c.channelKey === stored.lastChannelKey)) {
      channelSelect.value = stored.lastChannelKey;
    }
    updateChannelSelection();

    // Initial fetch for selected channel
    await fetchChannelHistory(channelSelect.value);

    // If videos were already scanned, re-render to reflect deduplication status
    if (discoveredVideos.length > 0) renderVideoList();
  } catch (err) {
    const message = err?.name === "TimeoutError" ? "Connection timed out. Try again." : (err?.message || "Network request failed.");
    statusBadge.textContent = "Offline";
    statusBadge.className = "status-badge disconnected";
    channelSelect.disabled = true;
    channelSelect.innerHTML = `<option value="" disabled selected>Studio unavailable</option>`;
    channelHint.innerHTML = `Could not connect to MyYTStudio: ${message.replace(/[<>]/g, "")}. <button type="button" id="quickRetryBtn" style="background:#4f46e5;color:#fff;border:none;padding:1px 7px;border-radius:4px;cursor:pointer;font-size:11px;margin-left:4px;">Retry ⟳</button>`;
    channelCountPill.textContent = "Offline";
    setTimeout(() => {
      document.getElementById("quickRetryBtn")?.addEventListener("click", () => void fetchChannelsAndHistory());
    }, 50);
  }
}

async function getStudioHeaders(serverUrl = DEFAULT_SERVER_URL) {
  let sessionCookie = null;
  try {
    sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
  } catch {}
  const headers = { "Content-Type": "application/json" };
  if (sessionCookie?.value) headers.Authorization = `Bearer ${sessionCookie.value}`;
  return headers;
}

// ---------------- 3. TAB 1: SCHEDULE FORM (NON-STOP BACKGROUND WORKER) ----------------
scheduleForm.addEventListener("submit", async (e) => {
  e.preventDefault();

      const serverUrl = DEFAULT_SERVER_URL;
  const channelKey = channelSelect.value;
  let inputVal = instaInput.value.trim();
  const maxVideos = Number(videoCountSelect.value) || 50;
  const gapHours = Number(gapHoursSelect.value) || 3;

  // Auto-detect from active tab (prioritize profile handle on profile tabs; single reel only on /reel/ tabs)
  if (!inputVal) {
    if (activeTab?.url && /instagram\.com\/(?:reel|p|tv)\//i.test(activeTab.url)) {
      inputVal = activeTab.url;
      instaInput.value = inputVal;
    } else if (activeTab?.url && activeTab.url.includes("instagram.com/")) {
      const match = activeTab.url.match(/instagram\.com\/([a-zA-Z0-9._]+)/);
      if (match && match[1] && !["explore", "direct", "stories", "reels", "reel", "p", "tv"].includes(match[1].toLowerCase())) {
        inputVal = `@${match[1]}`;
        instaInput.value = inputVal;
      }
    } else if (currentActiveReel?.postUrl || currentActiveReel?.url) {
      inputVal = currentActiveReel.postUrl || currentActiveReel.url;
      instaInput.value = inputVal;
    }
  }

  if (!channelKey) {
    showResult("Please select a target YouTube channel.", "error");
    return;
  }
  if (!inputVal) {
    showResult("Please open an Instagram Reel, profile, or enter a handle/URL.", "error");
    return;
  }

  const allowDuplicates = Boolean(document.getElementById("allowDuplicates")?.checked);
  const generateThumbnail = Boolean(document.getElementById("autoGenerateThumb")?.checked);
  const startMode = document.getElementById("startModeSelect")?.value || "after_last";

  await chrome.storage.local.set({ lastChannelKey: channelKey, lastGapHours: gapHours });

  // Classify single video URL vs Instagram profile URL/handle properly
  const isSingleMediaUrl =
    /^https?:\/\//i.test(inputVal) &&
    (/instagram\.com\/(?:reel|p|tv)\//i.test(inputVal) ||
      /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(inputVal) ||
      /cdninstagram|fbcdn|googlevideo|fastdl|snapinsta/i.test(inputVal));

  try {
    if (isSingleMediaUrl) {
      const targetShortcode = inputVal.match(/\/(?:reel|p|tv)\/([a-zA-Z0-9_-]+)/)?.[1];
      let singleItem = null;
      if (currentActiveReel && targetShortcode && (currentActiveReel.shortcode === targetShortcode || currentActiveReel.postUrl?.includes(targetShortcode))) {
        singleItem = {
          url: currentActiveReel.directMp4 || currentActiveReel.url,
          caption: currentActiveReel.caption,
          thumbnail: currentActiveReel.thumbnail,
          shortcode: currentActiveReel.shortcode,
          postUrl: currentActiveReel.postUrl,
          handle: currentActiveReel.handle,
        };
      } else if (discoveredVideos.length > 0 && targetShortcode) {
        const found = discoveredVideos.find((v) => v.shortcode === targetShortcode || v.postUrl?.includes(targetShortcode));
        if (found) {
          singleItem = {
            url: found.url,
            caption: found.caption,
            thumbnail: found.thumbnail,
            shortcode: found.shortcode,
            postUrl: found.postUrl,
            handle: found.handle,
          };
        }
      }

      showResult("Scheduling video in background... You can minimize or switch tabs safely.", "loading");
      await chrome.runtime.sendMessage({
        type: "START_BACKGROUND_IMPORT",
        serverUrl,
        channelKey,
        urls: [inputVal],
        items: singleItem ? [singleItem] : undefined,
        gapHours,
        startMode,
        maxVideos: 1,
        allowDuplicates,
        generateThumbnail,
        sourceTabId: activeTab?.id || null,
      });
    } else {
      const cleanUser = inputVal
        .replace(/^@/, "")
        .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
        .split("/")[0]
        .split("?")[0]
        .trim();

      if (!cleanUser) {
        showResult("Invalid Instagram profile handle or URL.", "error");
        return;
      }

      // If user already scanned enough videos on this exact profile tab, pass them directly; otherwise let background worker paginate up to maxVideos
      const onSameProfile = Boolean(activeTab?.url && activeTab.url.toLowerCase().includes(`instagram.com/${cleanUser.toLowerCase()}`));
      const eligiblePreScanned = onSameProfile
        ? (allowDuplicates ? discoveredVideos : discoveredVideos.filter((v) => !v.isAlreadyImported))
        : [];
      const preScannedSlice =
        eligiblePreScanned.length >= maxVideos
          ? eligiblePreScanned.slice(0, maxVideos).map((v) => ({
              url: v.url,
              caption: v.caption,
              thumbnail: v.thumbnail,
              shortcode: v.shortcode,
              postUrl: v.postUrl,
              handle: v.handle || cleanUser,
            }))
          : undefined;

      showResult(
        `Starting background harvest & auto-schedule for @${cleanUser} (up to ${maxVideos} video(s), ${gapHours}h gap)... You can minimize or switch tabs safely.`,
        "loading",
      );

      await chrome.runtime.sendMessage({
        type: "START_BACKGROUND_IMPORT",
        serverUrl,
        channelKey,
        handle: cleanUser,
        items: preScannedSlice,
        gapHours,
        startMode,
        maxVideos: Math.min(500, maxVideos),
        allowDuplicates,
        generateThumbnail,
        sourceTabId: activeTab?.id || null,
        importedUrls: Array.from(importedUrlsSet),
      });
    }
  } catch (err) {
    showResult(err?.message || "Failed to start background schedule.", "error");
  }
});

// ---------------- 4. TAB 2: WEB VIDEO GRABBER ----------------
async function scanWebpageVideos(scrollDown = false) {
  if (!activeTab || !activeTab.id) return;
  if (!scrollDown) {
    videoListContainer.innerHTML = `<div class="empty-state">Scanning active page for all video streams &amp; reels...</div>`;
  }

  try {
    const msgType = scrollDown ? "SCROLL_AND_HARVEST" : "SCAN_VIDEOS";
    let response;
    try {
      response = await chrome.tabs.sendMessage(activeTab.id, { type: msgType });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"],
      });
      response = await chrome.tabs.sendMessage(activeTab.id, { type: msgType });
    }

    if (response && Array.isArray(response.videos) && response.videos.length > 0) {
      discoveredVideos = response.videos;

      // Mark deduplication status
      discoveredVideos.forEach((vid) => {
        const sc = (vid.shortcode || "").toLowerCase().trim();
        const pu = (vid.postUrl || "").toLowerCase().trim();
        const u = (vid.url || "").toLowerCase().trim();

        vid.isAlreadyImported =
          (sc && importedUrlsSet.has(sc)) ||
          (pu && importedUrlsSet.has(pu)) ||
          importedUrlsSet.has(u);
      });

      // Require an explicit user selection so an incidental page/ad video
      // cannot accidentally enter the publishing queue.
      selectedVideoIndices.clear();

      grabberCountBadge.textContent = String(discoveredVideos.length);
      renderVideoList();
    } else {
      discoveredVideos = [];
      selectedVideoIndices.clear();
      grabberCountBadge.textContent = "0";
      videoListContainer.innerHTML = `
        <div class="empty-state">
          No visible video files found in the current viewport.<br>
          <span style="font-size:11px; color:#64748b;">Scroll the page to load more content, then click Load More or Rescan. Protected streams may not expose a downloadable file.</span>
        </div>`;
      updateSelectionUI();
    }
  } catch (err) {
    videoListContainer.innerHTML = `
      <div class="empty-state">
        Unable to scan this page (${err.message}).<br>
        <span style="font-size:11px; color:#64748b;">Internal browser pages cannot be scanned.</span>
      </div>`;
    grabberCountBadge.textContent = "0";
    updateSelectionUI();
  }
}

function renderVideoList() {
  videoListContainer.innerHTML = "";

  discoveredVideos.forEach((vid, idx) => {
    const isChecked = selectedVideoIndices.has(idx);
    const card = document.createElement("div");
    card.className = `video-card ${isChecked ? "selected" : ""}`;

    const thumbHtml = vid.thumbnail
      ? `<img src="${vid.thumbnail}" class="video-card-thumb" alt="Thumbnail" />`
      : `<div class="video-card-thumb" style="display:flex;align-items:center;justify-content:center;color:#64748b;font-size:12px;">MP4</div>`;

    const statusPill = vid.isAlreadyImported
      ? `<span style="font-size:10px; color:#10b981; background:rgba(16,185,129,0.15); padding:1px 6px; border-radius:6px; font-weight:600; border:1px solid rgba(16,185,129,0.3);">Scheduled</span>`
      : `<span style="font-size:10px; color:#a78bfa; background:rgba(167,139,250,0.12); padding:1px 6px; border-radius:6px; font-weight:500;">New Reel</span>`;

    card.innerHTML = `
      <input type="checkbox" data-idx="${idx}" ${isChecked ? "checked" : ""} />
      ${thumbHtml}
      <div class="video-card-info">
        <div class="video-card-title" title="${vid.caption || vid.title}">${vid.title}</div>
        <div class="video-card-meta">
          ${statusPill}
          <span>${vid.duration ? `${vid.duration}` : "Video"}</span>
          <a href="${vid.postUrl || vid.url}" target="_blank" class="video-card-link">View ↗</a>
        </div>
      </div>
    `;

    const checkbox = card.querySelector("input[type='checkbox']");
    checkbox.addEventListener("change", (e) => {
      if (e.target.checked) {
        selectedVideoIndices.add(idx);
        card.classList.add("selected");
      } else {
        selectedVideoIndices.delete(idx);
        card.classList.remove("selected");
      }
      updateSelectionUI();
    });

    videoListContainer.appendChild(card);
  });

  updateSelectionUI();
}

function updateSelectionUI() {
  const count = selectedVideoIndices.size;
  const unimportedCount = discoveredVideos.filter((v) => !v.isAlreadyImported).length;
  selectedCountText.textContent = `${count} of ${discoveredVideos.length} selected`;

  selectAllCheckbox.checked = count > 0 && count === discoveredVideos.length;
  selectAllCheckbox.indeterminate = count > 0 && count < discoveredVideos.length;

  if (selectAllLabel) {
    selectAllLabel.textContent = unimportedCount < discoveredVideos.length
      ? `Select All New (${unimportedCount})`
      : "Select All Videos";
  }

  bulkDownloadBtn.disabled = count === 0;
  bulkScheduleBtn.disabled = count === 0;
}

selectAllCheckbox.addEventListener("change", (e) => {
  if (e.target.checked) {
    // Select all unimported first, or all if none
    const unimportedIndices = discoveredVideos
      .map((v, i) => (!v.isAlreadyImported ? i : -1))
      .filter((i) => i >= 0);
    selectedVideoIndices = new Set(unimportedIndices.length > 0 ? unimportedIndices : discoveredVideos.map((_, i) => i));
  } else {
    selectedVideoIndices.clear();
  }
  renderVideoList();
});

async function verifyDirectMp4Header(url) {
  if (!url || !/^https?:/i.test(url)) return false;
  if (/\.(jpe?g|png|webp|gif|html?)(\?.*)?$/i.test(url)) return false;
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow" });
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html") || ct.startsWith("image/")) return false;
    if (res.ok && (ct.includes("video/") || ct.includes("octet-stream") || url.includes(".mp4"))) return true;
  } catch {
    // CORS/network blocks HEAD on third-party CDNs -> prefer server stream proxy
  }
  return false;
}

function buildSafeDownloadName(rawTitle, index) {
  const clean = (rawTitle || "")
    .replace(/^(document|untitled|instagram|download(\s+video)?|web\s*video)$/i, "")
    .replace(/[^a-zA-Z0-9 _-]+/g, " ")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 42);
  return clean || `Captured_Video_${index + 1}`;
}

async function resolveDirectVideoDownloadUrl(vid) {
  if (!vid) return null;
  const serverUrl = DEFAULT_SERVER_URL;
  const sanitizedTitle = buildSafeDownloadName(vid.title || vid.caption, 0);

  // 1. If already a direct CDN MP4 stream, verify it is actually video/mp4 (not HTML Document!)
  if (vid.url && (vid.url.includes(".mp4") || vid.url.includes("cdninstagram.com") || vid.url.includes("fbcdn.net"))) {
    if (await verifyDirectMp4Header(vid.url)) {
      return vid.url;
    }
  }

  const shortcode = vid.shortcode || vid.url?.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/)?.[1];
  const postUrl = vid.postUrl || (shortcode ? `https://www.instagram.com/reel/${shortcode}/` : vid.url);

  // 2. Ask active tab in-page content script to resolve same-origin (inherits active user session)
  if (activeTab?.id && shortcode) {
    try {
      const pageRes = await chrome.tabs.sendMessage(activeTab.id, {
        type: "RESOLVE_REEL_MP4",
        shortcode,
        postUrl,
      });
      if (pageRes?.success && pageRes.directUrl && await verifyDirectMp4Header(pageRes.directUrl)) {
        return pageRes.directUrl;
      }
    } catch {
      // Content script message failed or tab not active
    }
  }

  // 3. Try Studio server direct URL resolver
  if (shortcode) {
    try {
      const headers = await getStudioHeaders(serverUrl);
      const sRes = await fetch(`${serverUrl}/api/instagram/resolve-direct?shortcode=${encodeURIComponent(shortcode)}`, { headers, credentials: "include" });
      if (sRes.ok) {
        const d = await sRes.json();
        if (d?.directMp4Url && await verifyDirectMp4Header(d.directMp4Url)) return d.directMp4Url;
      }
    } catch {}
  }

  // 4. Universal server stream proxy fallback (downloads, normalizes, and guarantees Content-Type: video/mp4)
  return `${serverUrl}/api/instagram/download-stream?url=${encodeURIComponent(postUrl || vid.url)}&title=${encodeURIComponent(sanitizedTitle)}`;
}

// ---------------- 5. BULK ACTIONS (NON-STOP BACKGROUND WORKER) ----------------
function setActionButtonsDisabled(disabled) {
  if (submitBtn) submitBtn.disabled = disabled;
  if (bulkScheduleBtn) bulkScheduleBtn.disabled = disabled;
  if (bulkDownloadBtn) bulkDownloadBtn.disabled = disabled;
  if (scheduleActiveReelBtn) scheduleActiveReelBtn.disabled = disabled;
  if (downloadActiveReelBtn) downloadActiveReelBtn.disabled = disabled;
}

function renderBackgroundTaskState(task) {
  if (!task) return;
  const activeStates = new Set(["harvesting", "resolving", "uploading", "polling", "downloading", "cancelling"]);
  const isRunning = activeStates.has(task.status);
  setActionButtonsDisabled(isRunning);

  if (isRunning) {
    if (submitBtnText) {
      submitBtnText.textContent = task.total
        ? `Running (${task.imported || task.processed || 0}/${task.total})...`
        : "Running in Background...";
    }
    const progressText =
      task.total > 0
        ? `<strong>${task.type === "download" ? "Downloading MP4s" : "Auto-Scheduling"} (${task.imported || task.processed || 0}/${task.total})</strong>`
        : `<strong>${task.type === "download" ? "Downloading MP4s" : "Auto-Scheduling"} in Background...</strong>`;
    showResult(
      `${progressText}<br>` +
      `<span style="font-size:11px; color:#cbd5e1;">${task.message || "Working..."}</span><br>` +
      `<span style="font-size:10px; color:#94a3b8;">Runs in the background if you close this popup or switch tabs.</span>` +
      (task.type === "import" && !task.cancelRequested
        ? `<button type="button" id="stopScheduleBtn" class="btn danger stop-schedule-btn">Stop scheduling</button>`
        : ""),
      "loading",
    );
    document.getElementById("stopScheduleBtn")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "Stopping…";
      try {
        const response = await chrome.runtime.sendMessage({ type: "CANCEL_BACKGROUND_IMPORT" });
        if (!response?.success) throw new Error(response?.error || "Could not stop scheduling.");
      } catch (error) {
        showResult(error instanceof Error ? error.message : "Could not stop scheduling. Try again.", "error");
      }
    });
    return;
  }

  syncGapAndScheduleUI();
  if (scheduleActiveReelBtn) scheduleActiveReelBtn.textContent = "Schedule This Reel Now";
  if (downloadActiveReelBtn) downloadActiveReelBtn.textContent = "Download MP4";

  if (task.status === "completed") {
    void fetchChannelsAndHistory();
    if (task.type === "download") {
      showResult(
        `<strong>Download Complete!</strong><br>${task.message || "Videos downloaded to Downloads/MyYTStudio_Videos."}`,
        "success",
      );
    } else {
      const studioUrl = task.serverUrl || DEFAULT_SERVER_URL;
      const failedItems = Array.isArray(task.failedItems) ? task.failedItems : [];
      const failedDetails = failedItems.length
        ? `<details style="margin-top:10px"><summary>Why videos failed (${task.failed || failedItems.length})</summary><ul style="padding-left:18px">${failedItems.slice(0, 12).map((item) => `<li style="margin-top:6px"><strong>${escapeHtml(item.title || "Video")}</strong> · ${escapeHtml(item.reason || "Download failed")}<br><span style="font-size:10px;opacity:.8">${escapeHtml(item.source || "")}</span></li>`).join("")}</ul>${failedItems.length > 12 ? `<span>Showing first 12 of ${failedItems.length} failures.</span>` : ""}</details>`
        : "";
      showResult(
        `<strong>${Number(task.failed || 0) > 0 ? "Import finished with failures" : "Import complete"}</strong><br>${escapeHtml(task.message || `${task.imported || 0} video(s) scheduled!`)}<br><br>` +
        `<a href="${escapeHtml(studioUrl)}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View scheduled videos in Studio &rarr;</a>${failedDetails}`,
        Number(task.failed || 0) > 0 ? "error" : "success",
      );
    }
  } else if (task.status === "failed") {
    const failedItems = Array.isArray(task.failedItems) ? task.failedItems : [];
    const failedDetails = failedItems.length
      ? `<details style="margin-top:10px"><summary>Per-video download errors (${task.failed || failedItems.length})</summary><ul style="padding-left:18px">${failedItems.slice(0, 12).map((item) => `<li style="margin-top:6px"><strong>${escapeHtml(item.title || "Video")}</strong> · ${escapeHtml(item.reason || "Download failed")}<br><span style="font-size:10px;opacity:.8">${escapeHtml(item.source || "")}</span></li>`).join("")}</ul>${failedItems.length > 12 ? `<span>Showing first 12 of ${failedItems.length} failures.</span>` : ""}</details>`
      : "";
    showResult(`<strong>Import failed:</strong> ${escapeHtml(task.error || task.message || "Background task failed.")}${failedDetails}`, "error");
  } else if (task.status === "cancelled") {
    const scheduled = Number(task.imported || 0);
    showResult(
      `<strong>Scheduling stopped.</strong><br>${task.message || `${scheduled} video(s) were already scheduled.`}<br>` +
      `<span style="font-size:11px; color:#cbd5e1;">Already scheduled videos remain in the channel calendar.</span>`,
      "cancelled",
    );
  }
}

// A. Download Selected to PC (Non-stop background downloads)
bulkDownloadBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]).filter(Boolean);
  if (selected.length === 0) return;

  const serverUrl = DEFAULT_SERVER_URL;
  showResult(`Starting non-stop background download for ${selected.length} video(s)... You can minimize or switch tabs safely.`, "loading");
  await chrome.runtime.sendMessage({
    type: "START_BACKGROUND_DOWNLOAD",
    serverUrl,
    videos: selected,
    sourceTabId: activeTab?.id || null,
  });
});

// Keep Start Schedule From selectors synced across tabs
const startModeSelectEl = document.getElementById("startModeSelect");
const grabberStartModeEl = document.getElementById("grabberStartMode");
if (startModeSelectEl && grabberStartModeEl) {
  startModeSelectEl.addEventListener("change", () => {
    grabberStartModeEl.value = startModeSelectEl.value;
    syncGapAndScheduleUI();
  });
  grabberStartModeEl.addEventListener("change", () => {
    startModeSelectEl.value = grabberStartModeEl.value;
    syncGapAndScheduleUI();
  });
}

// B. Send Selected to YouTube Studio (Non-stop background worker for ALL 30+ selected videos)
bulkScheduleBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]).filter(Boolean);
  if (selected.length === 0) return;

  const serverUrl = DEFAULT_SERVER_URL;
  const channelKey = channelSelect.value;
  const gapHours = Number(gapHoursSelect.value) || 3;
  const startMode = grabberStartModeEl?.value || startModeSelectEl?.value || "after_last";

  if (!channelKey) {
    showResult("Please select a target YouTube channel first (in Auto-Scheduler tab).", "error");
    switchTab("scheduler");
    return;
  }

  await chrome.storage.local.set({ lastChannelKey: channelKey, lastGapHours: gapHours });
  showResult(
    `Starting non-stop background scheduling for all ${selected.length} selected video(s) (${gapHours}h gap)... You can minimize or switch tabs safely.`,
    "loading",
  );

  await chrome.runtime.sendMessage({
    type: "START_BACKGROUND_IMPORT",
    serverUrl,
    channelKey,
    allowDuplicates: true,
    generateThumbnail: Boolean(document.getElementById("autoGenerateThumb")?.checked),
    items: selected.map((v) => ({
      url: v.url,
      caption: v.caption || v.title,
      thumbnail: v.thumbnail,
      shortcode: v.shortcode,
      postUrl: v.postUrl,
      handle: v.handle,
    })),
    gapHours,
    startMode,
    maxVideos: Math.min(500, selected.length),
    sourceTabId: activeTab?.id || null,
    importedUrls: Array.from(importedUrlsSet),
  });
});

function showResult(message, type) {
  resultBox.className = `result-box ${type}`;
  resultBox.innerHTML = message;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}
