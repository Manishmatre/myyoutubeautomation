// ViralMotion Background Service Worker
chrome.runtime.onInstalled.addListener(() => {
  console.log("[ViralMotion] Extension installed.");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "OPEN_VIRALMOTION_POPUP") {
    // Open action popup if supported or open Studio dashboard
    if (chrome.action && chrome.action.openPopup) {
      chrome.action.openPopup().catch(() => {
        chrome.tabs.create({ url: "https://myyoutube.arionextech.in" });
      });
    } else {
      chrome.tabs.create({ url: "https://myyoutube.arionextech.in" });
    }
    sendResponse({ received: true });
    return true;
  }

  if (message.type === "SCHEDULE_ACTIVE_REEL_DIRECT") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(["serverUrl", "lastChannelKey", "lastGapHours"]);
        const serverUrl = (stored.serverUrl || "https://myyoutube.arionextech.in").replace(/\/+$/, "");
        let channelKey = stored.lastChannelKey;
        const gapHours = Number(stored.lastGapHours) || 3;

        // If no channelKey stored, fetch from Studio channels
        if (!channelKey) {
          const cRes = await fetch(`${serverUrl}/api/channels`).catch(() => null);
          if (cRes && cRes.ok) {
            const list = await cRes.json();
            if (Array.isArray(list) && list[0]?.channelKey) {
              channelKey = list[0].channelKey;
            }
          }
        }

        if (!channelKey) {
          sendResponse({ success: false, error: "Please open extension once to select your target YouTube channel." });
          return;
        }

        const reel = message.reel;
        const payload = {
          channelKey,
          items: [
            {
              url: reel.url,
              caption: reel.caption,
              thumbnail: reel.thumbnail,
              shortcode: reel.shortcode,
              postUrl: reel.postUrl,
              handle: reel.handle,
            },
          ],
          intervalMinutes: Math.round(gapHours * 60),
          startMode: "after_last",
          maxVideos: 1,
        };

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
          body: JSON.stringify(payload),
        });

        const contentType = String(res.headers.get("content-type") || "");
        let data;
        if (contentType.includes("application/json")) {
          data = await res.json();
        } else {
          const resText = await res.text();
          const cleanErr = resText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          sendResponse({ success: false, error: `Studio server returned HTTP ${res.status}: ${cleanErr.slice(0, 100) || "Server took too long to download video."}` });
          return;
        }

        if (res.ok && data.success) {
          sendResponse({ success: true, count: data.importedCount });
        } else {
          sendResponse({ success: false, error: data.error || "Failed to schedule reel." });
        }
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  return true;
});
