const DEFAULT_SERVER_URL = "https://myyoutube.arionextech.in";

const statusBadge = document.getElementById("statusBadge");
const serverUrlInput = document.getElementById("serverUrl");
const channelSelect = document.getElementById("channelSelect");
const channelHint = document.getElementById("channelHint");
const instaInput = document.getElementById("instaInput");
const videoCountSelect = document.getElementById("videoCount");
const gapHoursSelect = document.getElementById("gapHours");
const scheduleForm = document.getElementById("scheduleForm");
const submitBtn = document.getElementById("submitBtn");
const submitBtnText = document.getElementById("submitBtnText");
const resultBox = document.getElementById("resultBox");

// 1. Initialize settings & load active tab info
document.addEventListener("DOMContentLoaded", async () => {
  // Load saved server URL
  const stored = await chrome.storage.local.get(["serverUrl", "lastChannelKey", "lastGapHours"]);
  if (stored.serverUrl) {
    serverUrlInput.value = stored.serverUrl;
  }
  if (stored.lastGapHours) {
    gapHoursSelect.value = stored.lastGapHours;
  }

  // Detect current active tab URL
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
      const url = tab.url;
      if (url.includes("instagram.com/reel/") || url.includes("instagram.com/p/")) {
        instaInput.value = url;
      } else if (url.includes("instagram.com/")) {
        const match = url.match(/instagram\.com\/([a-zA-Z0-9._]+)/);
        if (match && match[1] && !["explore", "direct", "stories", "reels"].includes(match[1])) {
          instaInput.value = `@${match[1]}`;
        }
      }
    }
  } catch (err) {
    console.debug("Could not read current tab URL:", err);
  }

  // Fetch connected channels
  await fetchChannels();
});

// Update server URL on change
serverUrlInput.addEventListener("change", async () => {
  const url = serverUrlInput.value.trim().replace(/\/+$/, "");
  serverUrlInput.value = url;
  await chrome.storage.local.set({ serverUrl: url });
  await fetchChannels();
});

// 2. Fetch Connected YouTube Channels
async function fetchChannels() {
  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, "");
  statusBadge.textContent = "Connecting...";
  statusBadge.className = "status-badge";
  channelSelect.innerHTML = `<option value="" disabled selected>Loading channels...</option>`;

  try {
    const res = await fetch(`${serverUrl}/api/channels`, {
      credentials: "include",
    });

    if (!res.ok) {
      if (res.status === 401) {
        statusBadge.textContent = "Please Login";
        statusBadge.className = "status-badge disconnected";
        channelHint.innerHTML = `⚠️ Please <a href="${serverUrl}" target="_blank" style="color:#a78bfa">log in to your Studio</a> first.`;
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    }

    const channels = await res.json();
    const connected = Array.isArray(channels) ? channels.filter((c) => c.connected && c.hasToken) : [];

    if (connected.length === 0) {
      statusBadge.textContent = "No Channels";
      statusBadge.className = "status-badge disconnected";
      channelSelect.innerHTML = `<option value="" disabled selected>No channels connected</option>`;
      channelHint.innerHTML = `Connect a YouTube channel in <a href="${serverUrl}" target="_blank" style="color:#a78bfa">Studio Channels tab</a>.`;
      return;
    }

    statusBadge.textContent = "Ready";
    statusBadge.className = "status-badge connected";
    channelHint.textContent = `${connected.length} active YouTube channel(s) available.`;

    channelSelect.innerHTML = connected
      .map((c) => `<option value="${c.channelKey}">${c.channelTitle} (${c.oauthEmail || "YouTube"})</option>`)
      .join("");

    const stored = await chrome.storage.local.get("lastChannelKey");
    if (stored.lastChannelKey && connected.some((c) => c.channelKey === stored.lastChannelKey)) {
      channelSelect.value = stored.lastChannelKey;
    }
  } catch (err) {
    statusBadge.textContent = "Offline";
    statusBadge.className = "status-badge disconnected";
    channelSelect.innerHTML = `<option value="" disabled selected>Cannot reach Studio</option>`;
    channelHint.textContent = `Error reaching ${serverUrl}. Is the VPS online?`;
  }
}

// 3. Handle Form Submit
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

  // Save last selected options
  await chrome.storage.local.set({
    lastChannelKey: channelKey,
    lastGapHours: gapHours,
  });

  submitBtn.disabled = true;
  submitBtnText.textContent = "Downloading & Scheduling...";
  showResult("Server is fetching Instagram videos and creating staggered schedule slots...", "loading");

  try {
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
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || "Failed to auto-schedule videos.");
    }

    showResult(
      `🎉 <strong>Success!</strong> ${data.importedCount} video(s) imported and scheduled with a ${gapHours}-hour gap!<br><br>` +
      `<a href="${serverUrl}" target="_blank" style="color:#c4b5fd; text-decoration:underline;">View in YouTube Studio Content Table &rarr;</a>`,
      "success"
    );
  } catch (err) {
    showResult(`⚠️ ${err.message}`, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtnText.textContent = "Download & Auto-Schedule (3h Gap)";
  }
});

function showResult(message, type) {
  resultBox.className = `result-box ${type}`;
  resultBox.innerHTML = message;
}
