// MyYTStudio Background Service Worker (Manifest V3 — non-stop even when popup closes or tab switches)
const KEEPALIVE_ALARM = "vms_bg_keepalive";
const DEFAULT_SERVER_URL = "https://myytstudio.arionextech.in";
const cancelRequestedTaskIds = new Set();

chrome.runtime.onInstalled.addListener(() => {
  console.log("[MyYTStudio] Extension v1.4.2 installed.");
  void recoverBackgroundImportTask();
});

chrome.runtime.onStartup.addListener(() => {
  void recoverBackgroundImportTask();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    // MV3 workers can be suspended between awaits. Reconcile import progress from the
    // server independently so the popup never remains stuck on a stale local counter.
    void reconcileBackgroundImportTask();
  }
});

async function updateBackgroundTask(patch) {
  const { activeBackgroundTask } = await chrome.storage.local.get("activeBackgroundTask");
  const next = {
    ...(activeBackgroundTask || {}),
    ...patch,
    updatedAt: Date.now(),
  };
  await chrome.storage.local.set({ activeBackgroundTask: next });
  return next;
}

async function getStudioHeaders(serverUrl) {
  let sessionCookie = null;
  try {
    sessionCookie = await chrome.cookies.get({ url: serverUrl, name: "vms_session" });
  } catch {}
  const headers = { "Content-Type": "application/json" };
  if (sessionCookie?.value) headers["Authorization"] = `Bearer ${sessionCookie.value}`;
  return headers;
}

async function isCancellationRequested(taskId) {
  if (cancelRequestedTaskIds.has(taskId)) return true;
  const { activeBackgroundTask } = await chrome.storage.local.get("activeBackgroundTask");
  return activeBackgroundTask?.taskId === taskId && Boolean(activeBackgroundTask.cancelRequested);
}

async function cancelServerImportJob(importJobId, serverUrl = DEFAULT_SERVER_URL) {
  const headers = await getStudioHeaders(serverUrl);
  const response = await fetch(`${serverUrl}/api/instagram/import-status/${encodeURIComponent(importJobId)}/cancel`, {
    method: "POST",
    headers,
    credentials: "include",
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.error || `Stop request failed (HTTP ${response.status}).`);
  return data;
}

async function reconcileBackgroundImportTask() {
  const { activeBackgroundTask: task } = await chrome.storage.local.get("activeBackgroundTask");
  if (!task || task.type !== "import" || !task.importJobId) return;

  const serverUrl = task.serverUrl || DEFAULT_SERVER_URL;
  const headers = await getStudioHeaders(serverUrl);
  try {
    if (task.cancelRequested) {
      await cancelServerImportJob(task.importJobId, serverUrl);
    }
    const response = await fetch(`${serverUrl}/api/instagram/import-status/${encodeURIComponent(task.importJobId)}`, {
      headers,
      credentials: "include",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404) {
      await updateBackgroundTask({
        status: "failed",
        error: "The server no longer has this import job (it may have restarted). Check the scheduled videos in Studio before starting again.",
        message: "Import tracking stopped because the server job is unavailable. Check Studio to avoid scheduling duplicates.",
      });
      return;
    }
    if (!response.ok) return;
    const job = await response.json();
    const terminal = ["cancelled", "completed", "failed"].includes(job.status);
    const patch = {
      total: job.totalRequested,
      processed: job.processedCount,
      imported: job.importedCount,
      skipped: job.skippedCount,
      failed: job.failedCount,
      failedItems: Array.isArray(job.failedItems) ? job.failedItems : [],
      status: terminal ? job.status : task.cancelRequested ? "cancelling" : "polling",
      message: job.currentMessage || task.message,
      ...(job.error ? { error: job.error } : {}),
    };
    await updateBackgroundTask(patch);
    if (terminal) await chrome.alarms.clear(KEEPALIVE_ALARM);
  } catch (error) {
    console.warn("[MyYTStudio] Could not reconcile import progress:", error);
  }
}

async function recoverBackgroundImportTask() {
  const { activeBackgroundTask: task } = await chrome.storage.local.get("activeBackgroundTask");
  if (!task || task.type !== "import" || !task.importJobId) return;
  if (["completed", "failed", "cancelled"].includes(task.status)) return;
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  await reconcileBackgroundImportTask();
}

async function requestBackgroundImportCancellation() {
  const { activeBackgroundTask } = await chrome.storage.local.get("activeBackgroundTask");
  const activeStatuses = new Set(["harvesting", "resolving", "uploading", "polling", "cancelling"]);
  if (!activeBackgroundTask || activeBackgroundTask.type !== "import" || !activeStatuses.has(activeBackgroundTask.status)) {
    return { success: false, error: "There is no active scheduling task to stop." };
  }

  cancelRequestedTaskIds.add(activeBackgroundTask.taskId);
  await updateBackgroundTask({
    cancelRequested: true,
    status: "cancelling",
    message: activeBackgroundTask.importJobId
      ? "Stop requested. Cancelling active downloads and stopping the remaining queue..."
      : "Stop requested. The extension will not send this batch to Studio.",
  });

  if (activeBackgroundTask.importJobId) {
    // Acknowledge the button click immediately; retry the API call on keepalive alarms
    // if the request is interrupted by popup closure or a transient network failure.
    void cancelServerImportJob(activeBackgroundTask.importJobId, activeBackgroundTask.serverUrl || DEFAULT_SERVER_URL).catch(async (error) => {
      await updateBackgroundTask({
        message: `Stop requested; waiting for the server response. ${error instanceof Error ? error.message : ""}`.trim(),
      });
    });
  }
  return { success: true };
}

async function getIgAuthHeaders() {
  const headers = {
    "X-IG-App-ID": "936619743392459",
    "X-Requested-With": "XMLHttpRequest",
    Accept: "*/*",
  };
  try {
    const cookies = await chrome.cookies.getAll({ domain: ".instagram.com" });
    const csrf = cookies.find((c) => c.name === "csrftoken")?.value;
    if (csrf) headers["X-CSRFToken"] = csrf;
  } catch {}
  return headers;
}

async function getInstagramSessionCookie() {
  try {
    const cookies = await chrome.cookies.getAll({ domain: ".instagram.com" });
    const allowed = new Set(["sessionid", "csrftoken", "ds_user_id", "mid", "rur", "ig_did"]);
    const session = cookies
      .filter((cookie) => allowed.has(cookie.name) && cookie.value && !/[;\r\n]/.test(cookie.value))
      .map((cookie) => `${cookie.name}=${cookie.value}`);
    return session.some((part) => part.startsWith("sessionid=")) ? session.join("; ") : "";
  } catch {
    return "";
  }
}

async function resolveReelInBackground(item, sourceTabId, igHeaders) {
  if (!item || !item.url) return item;
  const url = String(item.url);
  if (url.includes(".mp4") || url.includes("cdninstagram.com") || url.includes("fbcdn.net")) {
    return item;
  }

  const shortcode = item.shortcode || url.match(/\/(?:reel|p|tv)\/([a-zA-Z0-9_-]+)/)?.[1];
  if (!shortcode) return item;

  // 1. Try active tab content script (inherits exact DOM/session context)
  if (sourceTabId) {
    try {
      const pageRes = await chrome.tabs.sendMessage(sourceTabId, {
        type: "RESOLVE_REEL_MP4",
        shortcode,
        postUrl: item.postUrl || `https://www.instagram.com/reel/${shortcode}/`,
      });
      if (pageRes?.success && pageRes.directUrl) {
        return {
          ...item,
          url: pageRes.directUrl,
          caption: pageRes.caption || item.caption,
          thumbnail: pageRes.thumbnail || item.thumbnail,
          handle: pageRes.handle || item.handle,
        };
      }
    } catch {}
  }

  // 2. Fallback: Direct Chrome extension API call with user cookies
  for (const ep of [
    `https://www.instagram.com/reel/${shortcode}/?__a=1&__d=dis`,
    `https://www.instagram.com/api/v1/media/${shortcode}/info/`,
  ]) {
    try {
      const res = await fetch(ep, { headers: igHeaders, credentials: "include", signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = await res.json();
        const media = data?.graphql?.shortcode_media || data?.items?.[0];
        const direct = media?.video_url || media?.video_versions?.[0]?.url;
        if (direct) {
          return {
            ...item,
            url: direct,
            caption: media?.edge_media_to_caption?.edges?.[0]?.node?.text || media?.caption?.text || item.caption,
            thumbnail: media?.display_url || media?.image_versions2?.candidates?.[0]?.url || item.thumbnail,
            handle: media?.owner?.username || media?.user?.username || item.handle,
          };
        }
      }
    } catch {}
  }

  return item;
}

async function harvestIgProfileReelsPaginated(username, maxVideos, allowDuplicates, importedSet, taskId) {
  if (await isCancellationRequested(taskId)) return [];
  const igHeaders = await getIgAuthHeaders();
  const collected = [];
  const seenCodes = new Set();

  const profileRes = await fetch(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    { headers: igHeaders, credentials: "include", signal: AbortSignal.timeout(10_000) }
  );
  if (!profileRes.ok) return collected;
  const profileData = await profileRes.json();
  const user = profileData?.data?.user;
  const edges = [
    ...(user?.edge_felix_video_timeline?.edges ?? []),
    ...(user?.edge_owner_to_timeline_media?.edges ?? []),
  ];

  for (const edge of edges) {
    const node = edge?.node;
    if (!node?.is_video) continue;
    const sc = node.shortcode;
    if (sc) seenCodes.add(sc);
    const url = node.video_url || (sc ? `https://www.instagram.com/reel/${sc}/` : null);
    if (!url) continue;
    collected.push({
      url,
      caption: node.edge_media_to_caption?.edges?.[0]?.node?.text || `Reel from @${username}`,
      thumbnail: node.display_url,
      shortcode: sc,
      postUrl: sc ? `https://www.instagram.com/reel/${sc}/` : undefined,
      handle: username,
    });
  }

  const targetUserId = user?.id;
  if (targetUserId && collected.length < maxVideos * 2) {
    let maxId = "";
    for (let page = 0; page < 12 && collected.length < maxVideos * 2 && !(await isCancellationRequested(taskId)); page++) {
      try {
        const form = new URLSearchParams({
          target_user_id: String(targetUserId),
          page_size: "50",
          include_feed_video: "true",
        });
        if (maxId) form.set("max_id", maxId);
        const clipsRes = await fetch("https://www.instagram.com/api/v1/clips/user/", {
          method: "POST",
          headers: {
            ...igHeaders,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          credentials: "include",
          signal: AbortSignal.timeout(10_000),
        });
        if (!clipsRes.ok) break;
        const clipsData = await clipsRes.json();
        const clipItems = clipsData?.items ?? [];
        if (clipItems.length === 0) break;
        for (const ci of clipItems) {
          const m = ci?.media;
          if (!m) continue;
          const sc = m.code;
          if (sc && seenCodes.has(sc)) continue;
          if (sc) seenCodes.add(sc);
          const videoUrl = m.video_versions?.[0]?.url || (sc ? `https://www.instagram.com/reel/${sc}/` : null);
          if (!videoUrl) continue;
          collected.push({
            url: videoUrl,
            caption: m.caption?.text || `Reel from @${username}`,
            thumbnail: m.image_versions2?.candidates?.[0]?.url,
            shortcode: sc,
            postUrl: sc ? `https://www.instagram.com/reel/${sc}/` : undefined,
            handle: username,
          });
        }
        if (!clipsData?.paging_info?.more_available || !clipsData?.paging_info?.max_id) break;
        maxId = clipsData.paging_info.max_id;
      } catch {
        break;
      }
    }
  }

  if (allowDuplicates || !importedSet || importedSet.size === 0) {
    return collected.slice(0, maxVideos);
  }
  const fresh = collected.filter((v) => {
    const sc = (v.shortcode || "").toLowerCase();
    const pu = (v.postUrl || "").toLowerCase();
    const u = (v.url || "").toLowerCase();
    return !(sc && importedSet.has(sc)) && !(pu && importedSet.has(pu)) && !importedSet.has(u);
  });
  return (fresh.length > 0 ? fresh : collected).slice(0, maxVideos);
}

async function runBackgroundImportTask(req) {
  const taskId = `bg_${Date.now()}`;
  const {
    serverUrl: _requestedServerUrl,
    channelKey,
    handle,
    urls,
    items: initialItems,
    gapHours = 3,
    startMode = "after_last",
    maxVideos = 500,
    allowDuplicates = false,
    generateThumbnail = false,
    sourceTabId = null,
    importedUrls = [],
  } = req;
  const serverUrl = DEFAULT_SERVER_URL;

  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  const importedSet = new Set(importedUrls.map((u) => String(u).toLowerCase().trim()));

  try {
    await updateBackgroundTask({
      taskId,
      type: "import",
      status: "harvesting",
      serverUrl,
      channelKey,
      gapHours,
      total: Array.isArray(initialItems) ? initialItems.length : maxVideos,
      processed: 0,
      imported: 0,
      cancelRequested: false,
      skipped: 0,
      failed: 0,
      error: null,
      message: handle
        ? `Harvesting videos for @${handle} in background...`
        : `Preparing ${Array.isArray(initialItems) ? initialItems.length : 1} video(s) in background...`,
    });

    let workingItems = Array.isArray(initialItems) ? [...initialItems] : [];

    // 1. If handle/profile provided without pre-scanned items (or fewer than requested), harvest paginated reels in Chrome
    if (handle && workingItems.length === 0) {
      try {
        workingItems = await harvestIgProfileReelsPaginated(handle, maxVideos, allowDuplicates, importedSet, taskId);
      } catch (e) {
        console.warn("[Background] IG API harvest notice:", e);
      }

      if (workingItems.length === 0 && sourceTabId) {
        try {
          const scanRes = await chrome.tabs.sendMessage(sourceTabId, { type: "SCAN_VIDEOS" });
          if (scanRes?.videos?.length) {
            workingItems = scanRes.videos.slice(0, maxVideos);
          }
        } catch {}
      }
    }

    if (await isCancellationRequested(taskId)) {
      await updateBackgroundTask({
        status: "cancelled",
        imported: 0,
        message: "Stopped before any videos were sent to MyYTStudio.",
      });
      return;
    }

    // 2. Resolve any non-direct Instagram reel links in parallel batches of 5 inside Chrome before sending to VPS
    if (workingItems.length > 0) {
      const needsResolve = workingItems.filter(
        (it) => it.url && !it.url.includes(".mp4") && !it.url.includes("cdninstagram.com") && !it.url.includes("fbcdn.net") && (it.shortcode || /instagram\.com\/(?:reel|p|tv)\//i.test(it.url)),
      );
      if (needsResolve.length > 0) {
        const igHeaders = await getIgAuthHeaders();
        await updateBackgroundTask({
          status: "resolving",
          total: workingItems.length,
          message: `Resolving direct MP4 streams (0 / ${workingItems.length})... You can minimize or switch tabs safely.`,
        });
        let resolvedDone = 0;
        let cursor = 0;
        const worker = async () => {
          while (cursor < workingItems.length && !(await isCancellationRequested(taskId))) {
            const idx = cursor++;
            workingItems[idx] = await resolveReelInBackground(workingItems[idx], sourceTabId, igHeaders);
            resolvedDone++;
            if (resolvedDone % 4 === 0 || resolvedDone === workingItems.length) {
              await updateBackgroundTask({
                message: `Resolving direct MP4 streams (${resolvedDone} / ${workingItems.length})...`,
              });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(5, workingItems.length) }, () => worker()));
      }
    }

    if (await isCancellationRequested(taskId)) {
      await updateBackgroundTask({
        status: "cancelled",
        imported: 0,
        message: "Stopped before any videos were sent to MyYTStudio.",
      });
      return;
    }

    if (workingItems.length === 0 && !handle && (!urls || urls.length === 0)) {
      throw new Error("No videos found to schedule. Open an Instagram profile/reel or select videos in Web Grabber.");
    }

    await updateBackgroundTask({
      status: "uploading",
      total: workingItems.length || maxVideos,
      message: `Submitting ${workingItems.length || ""} video(s) to Studio scheduler (${gapHours}h gap)...`,
    });

    const headers = await getStudioHeaders(serverUrl);
    const payload = {
      channelKey,
      handle: handle || undefined,
      urls: urls || undefined,
      items: workingItems.length > 0 ? workingItems : undefined,
      intervalMinutes: Math.round(gapHours * 60),
      startMode,
      maxVideos: Math.min(500, Math.max(workingItems.length, maxVideos)),
      allowDuplicates,
      generateThumbnail,
      instagramCookie: await getInstagramSessionCookie(),
    };

    const res = await fetch(`${serverUrl}/api/instagram/import`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    });

    const contentType = String(res.headers.get("content-type") || "");
    const data = contentType.includes("application/json")
      ? await res.json()
      : { error: `Server returned HTTP ${res.status}` };

    if (!res.ok || !data.success) {
      throw new Error(data.error || "Failed to start Studio import.");
    }

    if (data.async && data.importJobId) {
      const jobId = data.importJobId;
      await updateBackgroundTask({ importJobId: jobId, status: "polling" });
      if (await isCancellationRequested(taskId)) {
        try {
          await cancelServerImportJob(jobId, serverUrl);
        } catch (error) {
          await updateBackgroundTask({ message: `Stop requested; retrying the server stop request. ${error instanceof Error ? error.message : ""}`.trim() });
        }
      }
      while (true) {
        await new Promise((r) => setTimeout(r, 1500));
        const statusRes = await fetch(`${serverUrl}/api/instagram/import-status/${encodeURIComponent(jobId)}`, {
          method: "GET",
          headers,
          credentials: "include",
        });
        if (!statusRes.ok) {
          throw new Error(`Lost connection while tracking background job (HTTP ${statusRes.status}).`);
        }
        const job = await statusRes.json();

        if (await isCancellationRequested(taskId) && job.status !== "cancelling" && job.status !== "cancelled" && job.status !== "completed" && job.status !== "failed") {
          try {
            await cancelServerImportJob(jobId, serverUrl);
          } catch (error) {
            await updateBackgroundTask({ message: `Stop requested; retrying the server stop request. ${error instanceof Error ? error.message : ""}`.trim() });
          }
        }

        if (job.status === "cancelled") {
          await updateBackgroundTask({
            status: "cancelled",
            total: job.totalRequested,
            processed: job.processedCount,
            imported: job.importedCount,
            skipped: job.skippedCount,
            failed: job.failedCount,
            failedItems: Array.isArray(job.failedItems) ? job.failedItems : [],
            message: job.currentMessage || `Stopped. ${job.importedCount || 0} video(s) were already scheduled.`,
          });
          return;
        }

        if (job.status === "completed") {
          const skippedMsg = job.skippedCount > 0 ? ` (${job.skippedCount} duplicates skipped)` : "";
          const failedMsg = job.failedCount > 0 ? ` (${job.failedCount} failed to download)` : "";
          await updateBackgroundTask({
            status: "completed",
            total: job.totalRequested,
            processed: job.processedCount,
            imported: job.importedCount,
            skipped: job.skippedCount,
            failed: job.failedCount,
            failedItems: Array.isArray(job.failedItems) ? job.failedItems : [],
            message: `Completed! ${job.importedCount} of ${job.totalRequested} video(s) scheduled with ${gapHours}h gap!${skippedMsg}${failedMsg}`,
          });
          return;
        }

        if (job.status === "failed") {
          await updateBackgroundTask({
            imported: job.importedCount,
            skipped: job.skippedCount,
            failed: job.failedCount,
            failedItems: Array.isArray(job.failedItems) ? job.failedItems : [],
          });
          throw new Error(job.error || job.currentMessage || "Background import failed.");
        }

        await updateBackgroundTask({
          status: job.status === "cancelling" ? "cancelling" : "polling",
          total: job.totalRequested,
          processed: job.processedCount,
          imported: job.importedCount,
          skipped: job.skippedCount,
          failed: job.failedCount,
          failedItems: Array.isArray(job.failedItems) ? job.failedItems : [],
          message: `Scheduling (${job.importedCount}/${job.totalRequested})... ${job.currentMessage || ""} You can minimize or switch tabs.`,
        });
      }
    } else {
      await updateBackgroundTask({
        status: "completed",
        imported: data.importedCount || workingItems.length,
        skipped: data.skippedCount || 0,
        message: `Completed! ${data.importedCount || workingItems.length} video(s) scheduled with ${gapHours}h gap!`,
      });
    }
  } catch (err) {
    if (await isCancellationRequested(taskId)) {
      await updateBackgroundTask({
        status: "cancelled",
        message: "Stopped. Any videos already scheduled remain in your channel calendar.",
      });
    } else {
      await updateBackgroundTask({
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
        message: err instanceof Error ? err.message : "Import failed.",
      });
    }
  } finally {
    cancelRequestedTaskIds.delete(taskId);
    await chrome.alarms.clear(KEEPALIVE_ALARM);
  }
}

async function runBackgroundDownloadTask(req) {
  const { videos = [], sourceTabId = null } = req;
  const serverUrl = DEFAULT_SERVER_URL;
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
  const igHeaders = await getIgAuthHeaders();

  try {
    await updateBackgroundTask({
      taskId: `dl_${Date.now()}`,
      type: "download",
      status: "downloading",
      serverUrl,
      total: videos.length,
      processed: 0,
      imported: 0,
      error: null,
      message: `Downloading 0 / ${videos.length} MP4 video(s) in background...`,
    });

    let successCount = 0;
    for (let i = 0; i < videos.length; i++) {
      const vid = videos[i];
      try {
        const resolved = await resolveReelInBackground(vid, sourceTabId, igHeaders);
        const rawUrl = String(resolved.url || "");
        const cleanTitle = String(resolved.title || resolved.caption || `Video_${i + 1}`)
          .replace(/^(document|untitled|instagram|download(\s+video)?)$/i, "")
          .replace(/[^a-zA-Z0-9 _-]+/g, " ")
          .replace(/\s+/g, "_")
          .slice(0, 40) || `Video_${i + 1}`;

        let useDirect = false;
        if (rawUrl && (rawUrl.includes(".mp4") || rawUrl.includes("cdninstagram.com") || rawUrl.includes("fbcdn.net"))) {
          try {
            const headRes = await fetch(rawUrl, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(5000) });
            const ct = String(headRes.headers.get("content-type") || "").toLowerCase();
            if (headRes.ok && !ct.includes("text/html") && !ct.startsWith("image/")) useDirect = true;
          } catch {}
        }

        const downloadUrl = useDirect
          ? rawUrl
          : `${serverUrl}/api/instagram/download-stream?url=${encodeURIComponent(resolved.postUrl || rawUrl)}&title=${encodeURIComponent(cleanTitle)}`;

        const filename = `MyYTStudio_${cleanTitle}_${Date.now()}_${i + 1}.mp4`;
        await chrome.downloads.download({
          url: downloadUrl,
          filename: `MyYTStudio_Videos/${filename}`,
          saveAs: false,
        });
        successCount++;
      } catch (e) {
        console.warn("[Background Download] Item failed:", vid?.url, e);
      }

      await updateBackgroundTask({
        processed: i + 1,
        imported: successCount,
        message: `Downloaded ${successCount} / ${videos.length} MP4 video(s) to PC...`,
      });
    }

    await updateBackgroundTask({
      status: "completed",
      imported: successCount,
      message: `Downloaded ${successCount} of ${videos.length} MP4 video(s) to Downloads/MyYTStudio_Videos!`,
    });
  } catch (err) {
    await updateBackgroundTask({
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
      message: err instanceof Error ? err.message : "Bulk download failed.",
    });
  } finally {
    await chrome.alarms.clear(KEEPALIVE_ALARM);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "OPEN_VIRALMOTION_POPUP") {
    if (chrome.action && chrome.action.openPopup) {
      chrome.action.openPopup().catch(() => {
        chrome.tabs.create({ url: "https://myytstudio.arionextech.in" });
      });
    } else {
      chrome.tabs.create({ url: "https://myytstudio.arionextech.in" });
    }
    sendResponse({ received: true });
    return true;
  }

  if (message.type === "START_BACKGROUND_IMPORT") {
    void runBackgroundImportTask(message);
    sendResponse({ started: true });
    return true;
  }

  if (message.type === "CANCEL_BACKGROUND_IMPORT") {
    void requestBackgroundImportCancellation()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ success: false, error: error instanceof Error ? error.message : "Could not stop scheduling." }));
    return true;
  }

  if (message.type === "START_BACKGROUND_DOWNLOAD") {
    void runBackgroundDownloadTask(message);
    sendResponse({ started: true });
    return true;
  }

  if (message.type === "CLEAR_BACKGROUND_TASK") {
    void chrome.storage.local.remove("activeBackgroundTask");
    sendResponse({ cleared: true });
    return true;
  }

  if (message.type === "SCHEDULE_ACTIVE_REEL_DIRECT") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(["lastChannelKey", "lastGapHours"]);
        const serverUrl = DEFAULT_SERVER_URL;
        let channelKey = stored.lastChannelKey;
        const gapHours = Number(stored.lastGapHours) || 3;

        if (!channelKey) {
          const headers = await getStudioHeaders(serverUrl);
          const cRes = await fetch(`${serverUrl}/api/channels`, { headers, credentials: "include" }).catch(() => null);
          if (cRes && cRes.ok) {
            const list = await cRes.json();
            if (Array.isArray(list) && list[0]?.channelKey) channelKey = list[0].channelKey;
          }
        }
        if (!channelKey) {
          sendResponse({ success: false, error: "Please open extension once to select your target YouTube channel." });
          return;
        }
        const reel = message.reel;
        void runBackgroundImportTask({
          serverUrl,
          channelKey,
          items: [{
            url: reel.url,
            caption: reel.caption,
            thumbnail: reel.thumbnail,
            shortcode: reel.shortcode,
            postUrl: reel.postUrl,
            handle: reel.handle,
          }],
          gapHours,
          startMode: "after_last",
          maxVideos: 1,
        });
        sendResponse({ success: true, count: 1 });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  return true;
});
