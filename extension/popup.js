const DEFAULT_SERVER_URL = "https://myyoutube.arionextech.in";

// Elements
const statusBadge = document.getElementById("statusBadge");
const refreshConnBtn = document.getElementById("refreshConnBtn");
const serverUrlInput = document.getElementById("serverUrl");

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
  const stored = await chrome.storage.local.get(["serverUrl", "lastChannelKey", "lastGapHours"]);
  if (stored.serverUrl) serverUrlInput.value = stored.serverUrl;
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

  serverUrlInput.addEventListener("change", async () => {
    const cleanUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
    serverUrlInput.value = cleanUrl;
    await chrome.storage.local.set({ serverUrl: cleanUrl });
    await fetchChannelsAndHistory();
  });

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
        // Ask content script for currently playing/visible reel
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
            if (instaInput) {
              instaInput.value = currentActiveReel.postUrl || tab.url;
            }
          }
        } catch {
          // Content script not ready or not on a reel
        }

        // Auto-detect Instagram profile or reel URL into input
        if (tab.url.includes("instagram.com/reel/") || tab.url.includes("instagram.com/p/")) {
          instaInput.value = tab.url;
        } else if (tab.url.includes("instagram.com/")) {
          const match = tab.url.match(/instagram\.com\/([a-zA-Z0-9._]+)/);
          if (match && match[1] && !["explore", "direct", "stories", "reels"].includes(match[1])) {
            instaInput.value = `@${match[1]}`;
          }
        }
      }

      // Automatically scan active tab for videos in background
      void scanWebpageVideos(false);
    }
  } catch (err) {
    console.debug("Error querying active tab:", err);
  }

  // Active Reel Quick Action Button Listeners
  if (scheduleActiveReelBtn) {
    scheduleActiveReelBtn.addEventListener("click", async () => {
      if (!currentActiveReel) return;
      const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
      const channelKey = channelSelect.value;
      const gapHours = Number(gapHoursSelect.value) || 3;

      if (!channelKey) {
        showResult("Please select a target YouTube channel first.", "error");
        return;
      }

      scheduleActiveReelBtn.disabled = true;
      scheduleActiveReelBtn.textContent = "Scheduling...";
      showResult(`Scheduling active reel "${currentActiveReel.title.slice(0, 30)}..." to YouTube...`, "loading");

      try {
        let sessionCookie = null;
        try {
          sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
        } catch {}

        const headers = { "Content-Type": "application/json" };
        if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;

        const startMode = document.getElementById("startModeSelect")?.value || "after_last";
        const generateThumbnail = Boolean(document.getElementById("autoGenerateThumb")?.checked);
        const payload = {
          channelKey,
          items: [{
            url: currentActiveReel.url,
            caption: currentActiveReel.caption,
            thumbnail: currentActiveReel.thumbnail,
            shortcode: currentActiveReel.shortcode,
            postUrl: currentActiveReel.postUrl,
            handle: currentActiveReel.handle,
          }],
          intervalMinutes: Math.round(gapHours * 60),
          startMode,
          generateThumbnail,
          maxVideos: 1,
        };

        await submitImportAndPoll(serverUrl, headers, payload, gapHours);
      } catch (err) {
        showResult(err.message, "error");
      } finally {
        scheduleActiveReelBtn.disabled = false;
        scheduleActiveReelBtn.textContent = "Schedule This Reel Now";
      }
    });
  }

  if (downloadActiveReelBtn) {
    downloadActiveReelBtn.addEventListener("click", async () => {
      if (!currentActiveReel) return;
      downloadActiveReelBtn.disabled = true;
      downloadActiveReelBtn.textContent = "Resolving...";
      showResult("Resolving direct MP4 stream for active reel...", "loading");

      try {
        const directUrl = await resolveDirectVideoDownloadUrl(currentActiveReel);
        if (!directUrl) {
          throw new Error("Could not resolve MP4 stream for this reel.");
        }

        const sanitized = buildSafeDownloadName(currentActiveReel.title || currentActiveReel.caption, 0);
        const filename = `ViralMotion_${sanitized}_${Date.now()}.mp4`;

        await chrome.downloads.download({
          url: directUrl,
          filename: `ViralMotion_Videos/${filename}`,
          saveAs: false,
        });

        showResult(`Downloaded active reel to Downloads/ViralMotion_Videos/${filename}!`, "success");
      } catch (err) {
        showResult(err.message, "error");
      } finally {
        downloadActiveReelBtn.disabled = false;
        downloadActiveReelBtn.textContent = "Download MP4";
      }
    });
  }

  // Connect to Studio Server & sync Instagram session
  await fetchChannelsAndHistory();
  void syncInstagramSession();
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
async function syncInstagramSession() {
  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  try {
    const cookies = await chrome.cookies.getAll({ domain: ".instagram.com" });
    if (!cookies || cookies.length === 0) return;

    const sessionCookie = cookies.find((c) => c.name === "sessionid");
    const csrfCookie = cookies.find((c) => c.name === "csrftoken");
    const userCookie = cookies.find((c) => c.name === "ds_user_id");

    if (sessionCookie && sessionCookie.value) {
      const fullCookie = `sessionid=${sessionCookie.value}; ${csrfCookie ? `csrftoken=${csrfCookie.value}; ` : ""}${userCookie ? `ds_user_id=${userCookie.value};` : ""}`;
      await fetch(`${serverUrl}/api/instagram/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cookie: fullCookie,
          sessionId: sessionCookie.value,
          csrfToken: csrfCookie?.value,
          dsUserId: userCookie?.value,
        }),
      });
      console.log("[ViralMotion] Instagram session cookie synced to Studio.");
    }
  } catch (err) {
    console.debug("[ViralMotion] Cookie sync notice:", err);
  }
}

async function fetchChannelsAndHistory() {
  const serverUrl = (serverUrlInput?.value?.trim() || "https://myyoutube.arionextech.in").replace(/\/+$/, "");
  statusBadge.textContent = "Connecting...";
  statusBadge.className = "status-badge";
  channelSelect.innerHTML = `<option value="" disabled selected>Loading channels...</option>`;
  channelCountPill.textContent = "--";

  try {
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {}

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie?.value) {
      headers["Authorization"] = `Bearer ${sessionCookie.value}`;
    }

    // 1. Fetch connected channels (try with auth headers & credentials, then fallback with retry)
    let chanRes = null;
    try {
      chanRes = await fetch(`${serverUrl}/api/channels`, { method: "GET", headers, credentials: "include" });
    } catch {
      try {
        chanRes = await fetch(`${serverUrl}/api/channels`, { method: "GET" });
      } catch {
        // Retry once after 1000ms in case server was momentarily restarting
        await new Promise((r) => setTimeout(r, 1000));
        chanRes = await fetch(`${serverUrl}/api/channels`, { method: "GET" });
      }
    }

    if (!chanRes.ok) {
      throw new Error(`Server returned HTTP ${chanRes.status}`);
    }

    const channels = await chanRes.json();
    const list = Array.isArray(channels) ? channels : [];
    channelsCache = list;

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
      statusBadge.textContent = "Online (No Channels)";
      statusBadge.className = "status-badge connected";
      channelSelect.innerHTML = `<option value="" disabled selected>No channels in Studio</option>`;
      channelHint.innerHTML = `Connect a YouTube channel in <a href="${serverUrl}" target="_blank" style="color:#a78bfa">Studio Channels tab</a>.`;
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
    statusBadge.textContent = "Offline";
    statusBadge.className = "status-badge disconnected";
    channelSelect.innerHTML = `<option value="" disabled selected>Cannot reach Studio</option>`;
    channelHint.innerHTML = `Error reaching ${serverUrl}. <button type="button" id="quickRetryBtn" style="background:#4f46e5;color:#fff;border:none;padding:1px 7px;border-radius:4px;cursor:pointer;font-size:11px;margin-left:4px;">Retry ⟳</button>`;
    channelCountPill.textContent = "Offline";
    setTimeout(() => {
      document.getElementById("quickRetryBtn")?.addEventListener("click", () => void fetchChannelsAndHistory());
    }, 50);
  }
}

// ---------------- 3. TAB 1: SCHEDULE FORM ----------------
scheduleForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  const channelKey = channelSelect.value;
  let inputVal = instaInput.value.trim();
  const maxVideos = Number(videoCountSelect.value) || 50;
  const gapHours = Number(gapHoursSelect.value) || 3;

  // Auto-detect from currently playing reel or active tab URL if input was left blank
  if (!inputVal) {
    if (currentActiveReel?.postUrl || currentActiveReel?.url) {
      inputVal = currentActiveReel.postUrl || currentActiveReel.url;
      instaInput.value = inputVal;
    } else if (activeTab?.url && (activeTab.url.includes("instagram.com/reel/") || activeTab.url.includes("instagram.com/p/"))) {
      inputVal = activeTab.url;
      instaInput.value = inputVal;
    } else if (activeTab?.url && activeTab.url.includes("instagram.com/")) {
      const match = activeTab.url.match(/instagram\.com\/([a-zA-Z0-9._]+)/);
      if (match && match[1] && !["explore", "direct", "stories", "reels"].includes(match[1])) {
        inputVal = `@${match[1]}`;
        instaInput.value = inputVal;
      }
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

  await chrome.storage.local.set({ lastChannelKey: channelKey, lastGapHours: gapHours });

  submitBtn.disabled = true;
  submitBtnText.textContent = "Downloading & Scheduling...";
  showResult("Server is importing videos, generating titles & captions, and scheduling with 3-hour gaps...", "loading");

  try {
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {}

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;

    // 1. If user entered a direct video/reel URL -> Schedule ONLY this 1 video
    let payloadItems = undefined;
    const isUrl = inputVal.startsWith("http");

    if (isUrl) {
      const targetShortcode = inputVal.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/)?.[1];

      if (currentActiveReel && (currentActiveReel.shortcode === targetShortcode || currentActiveReel.postUrl?.includes(targetShortcode))) {
        payloadItems = [{
          url: currentActiveReel.directMp4 || currentActiveReel.url,
          caption: currentActiveReel.caption,
          thumbnail: currentActiveReel.thumbnail,
          shortcode: currentActiveReel.shortcode,
          postUrl: currentActiveReel.postUrl,
          handle: currentActiveReel.handle,
        }];
      } else if (discoveredVideos.length > 0 && targetShortcode) {
        const found = discoveredVideos.find((v) => (v.shortcode === targetShortcode || v.postUrl?.includes(targetShortcode)));
        if (found) {
          payloadItems = [{
            url: found.url,
            caption: found.caption,
            thumbnail: found.thumbnail,
            shortcode: found.shortcode,
            postUrl: found.postUrl,
            handle: found.handle,
          }];
        }
      }

      // If not yet resolved from memory, query active tab in-page resolver (runs with browser session)
      if (!payloadItems || payloadItems.length === 0) {
        if (activeTab?.id && targetShortcode) {
          showResult("Resolving reel video stream from browser...", "loading");
          try {
            const pageRes = await chrome.tabs.sendMessage(activeTab.id, {
              type: "RESOLVE_REEL_MP4",
              shortcode: targetShortcode,
              postUrl: inputVal,
            });
            if (pageRes?.success && pageRes.directUrl) {
              payloadItems = [{
                url: pageRes.directUrl,
                caption: pageRes.caption || currentActiveReel?.caption || `Instagram Reel #${targetShortcode}`,
                thumbnail: pageRes.thumbnail || currentActiveReel?.thumbnail,
                shortcode: targetShortcode,
                postUrl: inputVal,
                handle: pageRes.handle || currentActiveReel?.handle,
              }];
            }
          } catch {}
        }
      }
    } else {
      // User entered an @handle: Check if we already scanned this profile in active tab
      const cleanUser = inputVal.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split("/")[0].split("?")[0].trim();
      const isInstagramProfile = activeTab?.url && (activeTab.url.includes(`instagram.com/${cleanUser}`) || inputVal.startsWith("@"));

      if (isInstagramProfile && discoveredVideos.length > 0) {
        const candidateList = allowDuplicates ? discoveredVideos : discoveredVideos.filter((v) => !v.isAlreadyImported);
        const toSend = (candidateList.length > 0 ? candidateList : discoveredVideos).slice(0, maxVideos);
        if (toSend.length > 0) {
          payloadItems = toSend.map((v) => ({
            url: v.url,
            caption: v.caption,
            thumbnail: v.thumbnail,
            shortcode: v.shortcode,
            postUrl: v.postUrl,
            handle: v.handle || cleanUser,
          }));
        }
      }

      // 1. Try direct browser-origin API fetch with user's Chrome session & cookies
      if (!payloadItems || payloadItems.length === 0) {
        showResult(`Fetching public reels for @${cleanUser} directly from Chrome...`, "loading");
        try {
          const igApiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(cleanUser)}`;
          const igRes = await fetch(igApiUrl, {
            headers: {
              "X-IG-App-ID": "936619743392459",
              Accept: "*/*",
            },
            signal: AbortSignal.timeout(6000),
          });
          if (igRes.ok) {
            const igData = await igRes.json();
            const edges = igData?.data?.user?.edge_owner_to_timeline_media?.edges ?? [];
            const candidateVideos = [];
            for (const edge of edges) {
              const node = edge.node;
              if (!node || !node.is_video) continue;
              const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${cleanUser}`;
              const shortcode = node.shortcode;
              const directUrl = node.video_url || (shortcode ? `https://www.instagram.com/reel/${shortcode}/` : null);
              if (directUrl) {
                candidateVideos.push({
                  url: directUrl,
                  caption,
                  thumbnail: node.display_url,
                  shortcode,
                  postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined,
                  handle: cleanUser,
                });
              }
            }
            if (candidateVideos.length > 0) {
              discoveredVideos = candidateVideos.map((v) => ({
                ...v,
                isAlreadyImported: importedUrlsSet.has(v.url.toLowerCase()) || (v.postUrl ? importedUrlsSet.has(v.postUrl.toLowerCase()) : false),
              }));
              const candidateList = allowDuplicates
                ? candidateVideos
                : candidateVideos.filter((v) => !importedUrlsSet.has(v.url.toLowerCase()) && (!v.postUrl || !importedUrlsSet.has(v.postUrl.toLowerCase())));
              payloadItems = (candidateList.length > 0 ? candidateList : candidateVideos).slice(0, maxVideos);
            }
          }
        } catch (err) {
          console.warn("Direct browser IG API fetch error:", err);
        }
      }

      // 2. Fallback: Query or open profile tab in active Chrome window
      if (!payloadItems || payloadItems.length === 0) {
        const targetProfileUrl = `https://www.instagram.com/${cleanUser}/reels/`;
        const allTabs = await chrome.tabs.query({});
        let igTab = allTabs.find((t) => t.url && t.url.includes(`instagram.com/${cleanUser}`));

        if (!igTab || !igTab.id) {
          igTab = await chrome.tabs.create({ url: targetProfileUrl, active: true });
          showResult(`Opened @${cleanUser} profile in Chrome! Harvesting reels from active page...`, "loading");
          await new Promise((r) => setTimeout(r, 2500));
        } else {
          await chrome.tabs.update(igTab.id, { active: true });
        }

        try {
          let scanRes = await chrome.tabs.sendMessage(igTab.id, { type: "SCAN_VIDEOS" }).catch(() => null);
          if (!scanRes || !scanRes.videos || scanRes.videos.length === 0) {
            await chrome.scripting.executeScript({ target: { tabId: igTab.id }, files: ["content.js"] }).catch(() => null);
            await new Promise((r) => setTimeout(r, 800));
            scanRes = await chrome.tabs.sendMessage(igTab.id, { type: "SCAN_VIDEOS" }).catch(() => null);
          }

          if (scanRes && Array.isArray(scanRes.videos) && scanRes.videos.length > 0) {
            discoveredVideos = scanRes.videos;
            const candidateList = allowDuplicates ? discoveredVideos : discoveredVideos.filter((v) => !v.isAlreadyImported);
            const toSend = (candidateList.length > 0 ? candidateList : discoveredVideos).slice(0, maxVideos);
            payloadItems = toSend.map((v) => ({
              url: v.url,
              caption: v.caption,
              thumbnail: v.thumbnail,
              shortcode: v.shortcode,
              postUrl: v.postUrl,
              handle: cleanUser,
            }));
          }
        } catch {}
      }

      if (!payloadItems || payloadItems.length === 0) {
        throw new Error(
          `Could not harvest reels for @${cleanUser}. Please click "Open Profile & Harvest All Reels" to load the profile in your browser first, then click Download!`
        );
      }
    }

    const allowDuplicates = Boolean(document.getElementById("allowDuplicates")?.checked);
    const generateThumbnail = Boolean(document.getElementById("autoGenerateThumb")?.checked);
    const startMode = document.getElementById("startModeSelect")?.value || "after_last";

    const payload = {
      channelKey,
      handle: isUrl ? undefined : inputVal,
      urls: isUrl ? [inputVal] : undefined,
      items: payloadItems,
      intervalMinutes: Math.round(gapHours * 60),
      startMode,
      maxVideos: Math.min(500, maxVideos),
      allowDuplicates,
      generateThumbnail,
    };

    await submitImportAndPoll(serverUrl, headers, payload, gapHours);
  } catch (err) {
    showResult(err.message, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtnText.textContent = `Download & Auto-Schedule (${gapHours}h Gap)`;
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

      // By default, select all unimported videos
      selectedVideoIndices = new Set(
        discoveredVideos
          .map((v, i) => (!v.isAlreadyImported ? i : -1))
          .filter((i) => i >= 0)
      );

      // If all are already imported, select all
      if (selectedVideoIndices.size === 0) {
        selectedVideoIndices = new Set(discoveredVideos.map((_, i) => i));
      }

      grabberCountBadge.textContent = String(discoveredVideos.length);
      renderVideoList();
    } else {
      discoveredVideos = [];
      selectedVideoIndices.clear();
      grabberCountBadge.textContent = "0";
      videoListContainer.innerHTML = `
        <div class="empty-state">
          No video elements found directly on this webpage.<br>
          <span style="font-size:11px; color:#64748b;">Tip: Open an Instagram profile, Reel, or video post and click Rescan.</span>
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
  const serverUrl = (serverUrlInput?.value?.trim() || DEFAULT_SERVER_URL).replace(/\/+$/, "");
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
      const sRes = await fetch(`${serverUrl}/api/instagram/resolve-direct?shortcode=${encodeURIComponent(shortcode)}`);
      if (sRes.ok) {
        const d = await sRes.json();
        if (d?.directMp4Url && await verifyDirectMp4Header(d.directMp4Url)) return d.directMp4Url;
      }
    } catch {}
  }

  // 4. Universal server stream proxy fallback (downloads, normalizes, and guarantees Content-Type: video/mp4)
  return `${serverUrl}/api/instagram/download-stream?url=${encodeURIComponent(postUrl || vid.url)}&title=${encodeURIComponent(sanitizedTitle)}`;
}

// ---------------- 5. BULK ACTIONS ----------------
// A. Download Selected to PC
bulkDownloadBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]);
  if (selected.length === 0) return;

  bulkDownloadBtn.disabled = true;
  showResult(`Starting bulk download of ${selected.length} video(s) to PC...`, "loading");

  let successCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < selected.length; i++) {
    const vid = selected[i];
    try {
      showResult(`Downloading video ${i + 1} of ${selected.length}...`, "loading");
      const directUrl = await resolveDirectVideoDownloadUrl(vid);

      if (!directUrl || (!directUrl.includes(".mp4") && !directUrl.includes("cdninstagram") && !directUrl.includes("fbcdn") && !directUrl.includes("/api/instagram/download-stream"))) {
        console.warn(`[Bulk Download] Skipping ${vid.url} - could not resolve stream.`);
        skippedCount++;
        continue;
      }

      const sanitized = buildSafeDownloadName(vid.title || vid.caption, i);
      const filename = `ViralMotion_${sanitized}_${Date.now()}_${i + 1}.mp4`;

      await chrome.downloads.download({
        url: directUrl,
        filename: `ViralMotion_Videos/${filename}`,
        saveAs: false,
      });
      successCount++;
    } catch (err) {
      console.warn("Download failed for:", vid.url, err);
    }
  }

  if (successCount > 0) {
    showResult(`Downloaded ${successCount} MP4 video(s) directly to your PC (Downloads/ViralMotion_Videos).${skippedCount > 0 ? ` (${skippedCount} non-video pages skipped).` : ""}`, "success");
  } else {
    showResult(`Could not resolve MP4 video stream for ${selected.length} video(s). Please use "Send Selected to YouTube" for direct server-side import.`, "error");
  }
  bulkDownloadBtn.disabled = false;
});

// Shared background import submit & live progress tracker (zero 504 timeouts for 100+ videos)
async function submitImportAndPoll(serverUrl, headers, payload, gapHours) {
  const res = await fetch(`${serverUrl}/api/instagram/import`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });

  const contentType = String(res.headers.get("content-type") || "");
  let data;
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else {
    const resText = await res.text();
    const cleanErr = resText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    throw new Error(`Server returned HTTP ${res.status}: ${cleanErr.slice(0, 100) || "Unexpected response"}`);
  }

  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to start import.");
  }

  if (data.async && data.importJobId) {
    showResult(
      `<strong>Background Import Started!</strong> (${data.totalRequested || payload.items?.length || ""} video(s))<br>` +
      `<span style="font-size:11px; color:#cbd5e1;">${data.currentMessage || "Downloading & scheduling in background..."}</span>`,
      "loading"
    );

    const jobId = data.importJobId;
    while (true) {
      await new Promise((r) => setTimeout(r, 1500));
      const statusRes = await fetch(`${serverUrl}/api/instagram/import-status/${encodeURIComponent(jobId)}`, {
        method: "GET",
        headers,
        credentials: "include",
      });
      if (!statusRes.ok) break;
      const job = await statusRes.json();

      if (job.status === "completed") {
        void fetchChannelsAndHistory();
        const skippedMsg = job.skippedCount > 0 ? ` (${job.skippedCount} duplicates skipped)` : "";
        showResult(
          `<strong>Success!</strong> ${job.importedCount} video(s) scheduled with a ${gapHours}h gap!${skippedMsg}<br><br>` +
          `<a href="${serverUrl}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View in YouTube Studio Content Table &rarr;</a>`,
          "success"
        );
        return;
      }

      if (job.status === "failed") {
        throw new Error(job.error || job.currentMessage || "Background import failed.");
      }

      showResult(
        `<strong>Importing in Background (${job.importedCount}/${job.totalRequested})...</strong><br>` +
        `<span style="font-size:11px; color:#cbd5e1;">${job.currentMessage || "Processing videos..."} You can keep using your browser safely.</span>`,
        "loading"
      );
    }
  } else {
    void fetchChannelsAndHistory();
    const skippedMsg = data.skippedCount > 0 ? ` (${data.skippedCount} duplicates skipped)` : "";
    showResult(
      `<strong>Success!</strong> ${data.importedCount} video(s) scheduled with a ${gapHours}h gap!${skippedMsg}<br><br>` +
      `<a href="${serverUrl}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View in YouTube Studio Content Table &rarr;</a>`,
      "success"
    );
  }
}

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

// B. Send Selected to YouTube Studio (3h Gap)
bulkScheduleBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]);
  if (selected.length === 0) return;

  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  const channelKey = channelSelect.value;
  const gapHours = Number(gapHoursSelect.value) || 3;
  const startMode = grabberStartModeEl?.value || startModeSelectEl?.value || "after_last";

  if (!channelKey) {
    showResult("Please select a target YouTube channel first (in Auto-Scheduler tab).", "error");
    switchTab("scheduler");
    return;
  }

  bulkScheduleBtn.disabled = true;
  showResult(`Sending ${selected.length} video(s) to Studio background scheduler (${startMode === "after_last" ? "after last scheduled video" : "starting in 15 mins"})...`, "loading");

  try {
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {}

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;

    const payload = {
      channelKey,
      allowDuplicates: true,
      generateThumbnail: Boolean(document.getElementById("autoGenerateThumb")?.checked),
      items: selected.map((v) => ({
        url: v.url,
        caption: v.caption,
        thumbnail: v.thumbnail,
        shortcode: v.shortcode,
        postUrl: v.postUrl,
        handle: v.handle,
      })),
      intervalMinutes: Math.round(gapHours * 60),
      startMode,
      maxVideos: Math.min(500, selected.length),
    };

    await submitImportAndPoll(serverUrl, headers, payload, gapHours);
  } catch (err) {
    showResult(err.message, "error");
  } finally {
    bulkScheduleBtn.disabled = false;
    syncGapAndScheduleUI();
  }
});

function showResult(message, type) {
  resultBox.className = `result-box ${type}`;
  resultBox.innerHTML = message;
}
