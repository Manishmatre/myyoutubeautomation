const DEFAULT_SERVER_URL = "https://myyoutube.arionextech.in";

// Elements
const statusBadge = document.getElementById("statusBadge");
const refreshConnBtn = document.getElementById("refreshConnBtn");
const serverUrlInput = document.getElementById("serverUrl");
const serverSettingsDetails = document.getElementById("serverSettingsDetails");

// Tabs
const tabSchedulerBtn = document.getElementById("tabSchedulerBtn");
const tabGrabberBtn = document.getElementById("tabGrabberBtn");
const tabScheduler = document.getElementById("tabScheduler");
const tabGrabber = document.getElementById("tabGrabber");
const grabberCountBadge = document.getElementById("grabberCountBadge");

// Tab 1 Elements
const scheduleForm = document.getElementById("scheduleForm");
const channelSelect = document.getElementById("channelSelect");
const channelCountPill = document.getElementById("channelCountPill");
const channelHint = document.getElementById("channelHint");
const instaInput = document.getElementById("instaInput");
const videoCountSelect = document.getElementById("videoCount");
const gapHoursSelect = document.getElementById("gapHours");
const submitBtn = document.getElementById("submitBtn");
const submitBtnText = document.getElementById("submitBtnText");

// Tab 2 Elements
const pageTitle = document.getElementById("pageTitle");
const pageUrl = document.getElementById("pageUrl");
const rescanBtn = document.getElementById("rescanBtn");
const selectAllCheckbox = document.getElementById("selectAllCheckbox");
const selectedCountText = document.getElementById("selectedCountText");
const videoListContainer = document.getElementById("videoListContainer");
const bulkDownloadBtn = document.getElementById("bulkDownloadBtn");
const bulkScheduleBtn = document.getElementById("bulkScheduleBtn");

// Shared Result Box
const resultBox = document.getElementById("resultBox");

// State
let discoveredVideos = [];
let selectedVideoIndices = new Set();
let activeTab = null;

// ---------------- 1. INITIALIZATION ----------------
document.addEventListener("DOMContentLoaded", async () => {
  // Setup Tab Navigation
  tabSchedulerBtn.addEventListener("click", () => switchTab("scheduler"));
  tabGrabberBtn.addEventListener("click", () => switchTab("grabber"));

  // Load saved preferences
  const stored = await chrome.storage.local.get(["serverUrl", "lastChannelKey", "lastGapHours"]);
  if (stored.serverUrl) serverUrlInput.value = stored.serverUrl;
  if (stored.lastGapHours) gapHoursSelect.value = stored.lastGapHours;

  // Server URL change listener
  serverUrlInput.addEventListener("change", async () => {
    const cleanUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
    serverUrlInput.value = cleanUrl;
    await chrome.storage.local.set({ serverUrl: cleanUrl });
    await fetchChannels();
  });

  refreshConnBtn.addEventListener("click", () => void fetchChannels());

  // Detect Active Tab
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab;
    if (tab && tab.url) {
      pageTitle.textContent = tab.title || "Webpage";
      pageUrl.textContent = tab.url;

      // Auto-detect Instagram profile or reel
      if (tab.url.includes("instagram.com/reel/") || tab.url.includes("instagram.com/p/")) {
        instaInput.value = tab.url;
      } else if (tab.url.includes("instagram.com/")) {
        const match = tab.url.match(/instagram\.com\/([a-zA-Z0-9._]+)/);
        if (match && match[1] && !["explore", "direct", "stories", "reels"].includes(match[1])) {
          instaInput.value = `@${match[1]}`;
        }
      }

      // Automatically scan active tab for videos in background
      void scanWebpageVideos();
    }
  } catch (err) {
    console.debug("Error querying active tab:", err);
  }

  // Connect to Studio Server
  await fetchChannels();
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
    if (discoveredVideos.length === 0) void scanWebpageVideos();
  }
}

// ---------------- 2. STUDIO SERVER & CHANNELS ----------------
async function fetchChannels() {
  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  statusBadge.textContent = "Connecting...";
  statusBadge.className = "status-badge";
  channelSelect.innerHTML = `<option value="" disabled selected>Loading channels...</option>`;
  channelCountPill.textContent = "--";

  try {
    // Read session cookie if available
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {
      // cookies permission fallback
    }

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie && sessionCookie.value) {
      headers["Authorization"] = `Bearer ${sessionCookie.value}`;
    }

    const res = await fetch(`${serverUrl}/api/channels`, {
      method: "GET",
      headers,
      credentials: "include",
    });

    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}`);
    }

    const channels = await res.json();
    const list = Array.isArray(channels) ? channels : [];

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
    channelHint.textContent = `Connected to Studio on ${new URL(serverUrl).host}`;

    channelSelect.innerHTML = list
      .map((c) => `<option value="${c.channelKey}">${c.channelTitle} (${c.connected ? "Authorized" : "Configured"})</option>`)
      .join("");

    const stored = await chrome.storage.local.get("lastChannelKey");
    if (stored.lastChannelKey && list.some((c) => c.channelKey === stored.lastChannelKey)) {
      channelSelect.value = stored.lastChannelKey;
    }
  } catch (err) {
    statusBadge.textContent = "Offline";
    statusBadge.className = "status-badge disconnected";
    channelSelect.innerHTML = `<option value="" disabled selected>Cannot reach Studio</option>`;
    channelHint.innerHTML = `Error reaching ${serverUrl}. Click ⚙️ Settings above to verify URL.`;
    channelCountPill.textContent = "Offline";
  }
}

// ---------------- 3. TAB 1: SCHEDULE FORM ----------------
scheduleForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  const channelKey = channelSelect.value;
  const inputVal = instaInput.value.trim();
  const maxVideos = Number(videoCountSelect.value) || 6;
  const gapHours = Number(gapHoursSelect.value) || 3;

  if (!channelKey) {
    showResult("Please select a target YouTube channel.", "error");
    return;
  }
  if (!inputVal) {
    showResult("Please enter an Instagram handle or Reel URL.", "error");
    return;
  }

  await chrome.storage.local.set({ lastChannelKey: channelKey, lastGapHours: gapHours });

  submitBtn.disabled = true;
  submitBtnText.textContent = "Downloading & Scheduling...";
  showResult("Server is fetching videos server-to-server and scheduling with 3-hour gaps...", "loading");

  try {
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {}

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;

    const isUrl = inputVal.startsWith("http");
    const payload = {
      channelKey,
      handle: isUrl ? undefined : inputVal,
      urls: isUrl ? [inputVal] : undefined,
      intervalMinutes: Math.round(gapHours * 60),
      startMode: "now",
      maxVideos,
    };

    const res = await fetch(`${serverUrl}/api/instagram/import`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || "Failed to schedule videos.");
    }

    showResult(
      `🎉 <strong>Success!</strong> ${data.importedCount} video(s) scheduled to your channel with ${gapHours}h gap!<br>` +
      `<a href="${serverUrl}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View in YouTube Studio Content Table &rarr;</a>`,
      "success"
    );
  } catch (err) {
    showResult(`⚠️ ${err.message}`, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtnText.textContent = `Download & Auto-Schedule (${gapHours}h Gap)`;
  }
});

// ---------------- 4. TAB 2: WEB VIDEO GRABBER ----------------
rescanBtn.addEventListener("click", () => void scanWebpageVideos());

async function scanWebpageVideos() {
  if (!activeTab || !activeTab.id) return;
  videoListContainer.innerHTML = `<div class="empty-state">Scanning active page for video streams &amp; downloads...</div>`;

  try {
    // Try sending message to content script
    let response;
    try {
      response = await chrome.tabs.sendMessage(activeTab.id, { type: "SCAN_VIDEOS" });
    } catch {
      // If content script was not injected yet, inject dynamically
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"],
      });
      response = await chrome.tabs.sendMessage(activeTab.id, { type: "SCAN_VIDEOS" });
    }

    if (response && Array.isArray(response.videos) && response.videos.length > 0) {
      discoveredVideos = response.videos;
      selectedVideoIndices = new Set(discoveredVideos.map((_, i) => i)); // select all by default
      grabberCountBadge.textContent = String(discoveredVideos.length);
      renderVideoList();
    } else {
      discoveredVideos = [];
      selectedVideoIndices.clear();
      grabberCountBadge.textContent = "0";
      videoListContainer.innerHTML = `
        <div class="empty-state">
          No video elements found directly on this webpage.<br>
          <span style="font-size:11px; color:#64748b;">Tip: Open a specific Reel or video post and click Rescan.</span>
        </div>`;
      updateSelectionUI();
    }
  } catch (err) {
    videoListContainer.innerHTML = `
      <div class="empty-state">
        Unable to scan this page (${err.message}).<br>
        <span style="font-size:11px; color:#64748b;">Chrome internal pages cannot be scanned.</span>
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
      : `<div class="video-card-thumb" style="display:flex;align-items:center;justify-content:center;color:#64748b;font-size:16px;">🎬</div>`;

    card.innerHTML = `
      <input type="checkbox" data-idx="${idx}" ${isChecked ? "checked" : ""} />
      ${thumbHtml}
      <div class="video-card-info">
        <div class="video-card-title" title="${vid.title}">${vid.title}</div>
        <div class="video-card-meta">
          <span>${vid.duration ? `⏱️ ${vid.duration}` : "Video stream"}</span>
          <a href="${vid.url}" target="_blank" class="video-card-link">Preview ↗</a>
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
  selectedCountText.textContent = `${count} of ${discoveredVideos.length} selected`;
  selectAllCheckbox.checked = count > 0 && count === discoveredVideos.length;
  selectAllCheckbox.indeterminate = count > 0 && count < discoveredVideos.length;

  bulkDownloadBtn.disabled = count === 0;
  bulkScheduleBtn.disabled = count === 0;
}

selectAllCheckbox.addEventListener("change", (e) => {
  if (e.target.checked) {
    selectedVideoIndices = new Set(discoveredVideos.map((_, i) => i));
  } else {
    selectedVideoIndices.clear();
  }
  renderVideoList();
});

// ---------------- 5. BULK ACTIONS ----------------
// A. Download Selected to PC
bulkDownloadBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]);
  if (selected.length === 0) return;

  bulkDownloadBtn.disabled = true;
  showResult(`Starting download of ${selected.length} video(s) to your PC...`, "loading");

  let successCount = 0;
  for (let i = 0; i < selected.length; i++) {
    const vid = selected[i];
    try {
      const filename = `ViralMotion_${Date.now()}_${i + 1}.mp4`;
      await chrome.downloads.download({
        url: vid.url,
        filename: `ViralMotion_Videos/${filename}`,
        saveAs: false,
      });
      successCount++;
    } catch (err) {
      console.warn("Download failed for:", vid.url, err);
    }
  }

  showResult(`📥 Downloaded ${successCount} of ${selected.length} video(s) to your Downloads/ViralMotion_Videos folder!`, "success");
  bulkDownloadBtn.disabled = false;
});

// B. Send Selected to YouTube Studio (3h Gap)
bulkScheduleBtn.addEventListener("click", async () => {
  const selected = Array.from(selectedVideoIndices).map((i) => discoveredVideos[i]);
  if (selected.length === 0) return;

  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  const channelKey = channelSelect.value;
  const gapHours = Number(gapHoursSelect.value) || 3;

  if (!channelKey) {
    showResult("Please select a target YouTube channel first (in Auto-Scheduler tab).", "error");
    switchTab("scheduler");
    return;
  }

  bulkScheduleBtn.disabled = true;
  showResult(`Sending ${selected.length} video(s) to Studio for staggered scheduling...`, "loading");

  try {
    let sessionCookie = null;
    try {
      sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
    } catch {}

    const headers = { "Content-Type": "application/json" };
    if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;

    const res = await fetch(`${serverUrl}/api/instagram/import`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        channelKey,
        urls: selected.map((v) => v.url),
        intervalMinutes: Math.round(gapHours * 60),
        startMode: "now",
        maxVideos: selected.length,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || "Failed to schedule selected videos.");
    }

    showResult(
      `🎉 <strong>Success!</strong> ${data.importedCount} selected video(s) scheduled to your channel with ${gapHours}h gap!<br>` +
      `<a href="${serverUrl}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View in YouTube Studio Content Table &rarr;</a>`,
      "success"
    );
  } catch (err) {
    showResult(`⚠️ ${err.message}`, "error");
  } finally {
    bulkScheduleBtn.disabled = false;
  }
});

function showResult(message, type) {
  resultBox.className = `result-box ${type}`;
  resultBox.innerHTML = message;
}
