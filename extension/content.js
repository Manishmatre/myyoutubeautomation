// MyYTStudio Enhanced Content Script & Instagram Harvester
(() => {
  if (window.__viralmotion_injected) return;
  window.__viralmotion_injected = true;

  console.log("[MyYTStudio v1.4.2] Content script initialized on:", window.location.href);

  function isGarbageTitle(str) {
    if (!str) return true;
    const s = str.trim().toLowerCase();
    if (s.length < 2) return true;
    return /^(document|untitled|instagram|download(\s+video)?|watch|reel|video(\s*#?\d*)?|mp4|web\s*video(\s*download)?|click\s*here|save)$/i.test(s);
  }

  function cleanTextSnippet(raw) {
    return (raw || "")
      .replace(/\s+/g, " ")
      .replace(/^["'\s]+|["'\s]+$/g, "")
      .trim();
  }

  function hasAdAncestor(element) {
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const clues = [node.id, typeof node.className === "string" ? node.className : "", node.getAttribute("aria-label"), node.getAttribute("data-testid")]
        .filter(Boolean)
        .join(" ");
      if (/\b(ad|ads|advert|advertisement|sponsored|promoted|preroll|midroll)\b/i.test(clues) || node.hasAttribute("data-ad")) return true;
    }
    return false;
  }

  function isVisibleOnPage(element) {
    if (!element || hasAdAncestor(element)) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }

  function isRealVisibleVideo(video) {
    if (!isVisibleOnPage(video)) return false;
    const rect = video.getBoundingClientRect();
    const visibleArea = rect.width * rect.height;
    const playing = !video.paused && video.currentTime > 0;
    return visibleArea >= 12000 || playing;
  }

  function getPageFallbackMeta() {
    const ogTitle = cleanTextSnippet(document.querySelector('meta[property="og:title"]')?.getAttribute("content") || "");
    const ogDesc = cleanTextSnippet(
      document.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
      document.querySelector('meta[name="description"]')?.getAttribute("content") || ""
    );
    const docTitle = !isGarbageTitle(document.title) ? cleanTextSnippet(document.title) : "";
    const bestDesc = !isGarbageTitle(ogDesc) ? ogDesc : docTitle;
    const bestTitle = !isGarbageTitle(ogTitle) ? ogTitle : !isGarbageTitle(bestDesc) ? bestDesc : docTitle;
    return { bestTitle, bestDesc };
  }

  function extractCardMetadata(el, fallbackIdx) {
    const container =
      el.closest("article, [role='dialog'], .output-item, .download-item, .result-item, .media-card, .card, .item, .download-box, figure, li") ||
      el.parentElement;
    const candidates = [];
    if (container) {
      container.querySelectorAll("h1, h2, h3, h4, h5, figcaption, .caption, .desc, .title, .info, .card-text, p, span._ap3a, div._a9zs, [dir='auto']").forEach((node) => {
        const txt = cleanTextSnippet(node.innerText || node.textContent || "");
        if (txt && !isGarbageTitle(txt)) candidates.push(txt);
      });
      const img = container.querySelector("img");
      const alt = cleanTextSnippet(img?.getAttribute("alt") || "");
      if (alt && !/thumbnail|avatar|profile\s+picture|download/i.test(alt)) {
        const stripped = alt.replace(/^(Photo|Video)\s+by\s+[^:]+:\s*/i, "").trim();
        if (stripped && !isGarbageTitle(stripped)) candidates.push(stripped);
      }
    }
    const attrTitle = cleanTextSnippet(el.getAttribute("title") || el.getAttribute("aria-label") || el.getAttribute("data-title") || "");
    if (attrTitle && !isGarbageTitle(attrTitle)) candidates.push(attrTitle);

    const { bestTitle, bestDesc } = getPageFallbackMeta();
    const rawCaption = candidates.sort((a, b) => b.length - a.length)[0] || bestDesc || bestTitle || "";
    const firstLine = (candidates[0] || rawCaption || "").split(/[\r\n|]+/)[0].trim();
    const title = !isGarbageTitle(firstLine)
      ? firstLine.slice(0, 85)
      : !isGarbageTitle(bestTitle)
        ? bestTitle.slice(0, 85)
        : `Captured Video #${fallbackIdx + 1}`;
    const description = !isGarbageTitle(rawCaption) ? rawCaption : title;
    return { title, description };
  }

  // 1. Harvest all Instagram reels and web videos with full captions and metadata
  async function extractVideosFromPageAsync() {
    const found = [];
    const seenUrls = new Set();
    const seenShortcodes = new Set();

    function addVideo(item) {
      if (!item || !item.url) return;
      const cleanUrl = item.url.trim();
      if (!cleanUrl || cleanUrl.startsWith("blob:") || cleanUrl.startsWith("data:") || cleanUrl.startsWith("javascript:")) return;
      if (/\.(jpe?g|png|webp|gif|svg|css|js)(\?.*)?$/i.test(cleanUrl)) return;

      const key = item.shortcode ? `sc_${item.shortcode}` : cleanUrl;
      if (seenUrls.has(key)) return;
      seenUrls.add(key);
      if (item.shortcode) seenShortcodes.add(item.shortcode);

      const safeTitle = !isGarbageTitle(item.title)
        ? cleanTextSnippet(item.title).slice(0, 85)
        : !isGarbageTitle(item.caption)
          ? cleanTextSnippet(item.caption).slice(0, 85)
          : `Captured Video #${found.length + 1}`;
      const safeCaption = !isGarbageTitle(item.caption) ? cleanTextSnippet(item.caption) : safeTitle;

      found.push({
        url: cleanUrl,
        title: safeTitle,
        caption: safeCaption,
        thumbnail: item.thumbnail || null,
        duration: item.duration || null,
        shortcode: item.shortcode || null,
        postUrl: item.postUrl || (item.shortcode ? `https://www.instagram.com/reel/${item.shortcode}/` : cleanUrl),
        handle: item.handle || null,
      });
    }

    const isInstagram = window.location.hostname.includes("instagram.com");

    // A. INSTAGRAM SPECIFIC HARVESTER
    if (isInstagram) {
      // Detect handle from URL (e.g. instagram.com/ai_video_1253/)
      const handleMatch = window.location.pathname.match(/^\/([a-zA-Z0-9._]+)/);
      const currentHandle = handleMatch && !["explore", "direct", "stories", "reels"].includes(handleMatch[1])
        ? handleMatch[1]
        : null;

      // 1. First, attempt in-page authenticated profile API call (bypasses all blocks since it runs in the real browser!)
      if (currentHandle) {
        try {
          const profileRes = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(currentHandle)}`, {
            headers: {
              "X-IG-App-ID": "936619743392459",
              "X-Requested-With": "XMLHttpRequest",
              "Accept": "*/*",
            },
            credentials: "include",
          });
          if (profileRes.ok) {
            const profileData = await profileRes.json();
            const user = profileData?.data?.user;
            const timelineEdges = user?.edge_owner_to_timeline_media?.edges ?? [];
            const reelEdges = user?.edge_felix_video_timeline?.edges ?? [];
            const allEdges = [...reelEdges, ...timelineEdges];

            for (const edge of allEdges) {
              const node = edge?.node;
              if (!node) continue;

              const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text ?? `Reel from @${currentHandle}`;
              const shortcode = node.shortcode;

              // Check direct video URL or shortcode on node
              if (node.is_video && (node.video_url || shortcode)) {
                addVideo({
                  url: node.video_url || `https://www.instagram.com/reel/${shortcode}/`,
                  title: caption ? caption.slice(0, 85) : `Reel (${shortcode})`,
                  caption,
                  thumbnail: node.display_url,
                  shortcode,
                  postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : undefined,
                  handle: currentHandle,
                });
              }

              // Check sidecar / carousel videos
              const sidecarChildren = node.edge_sidecar_to_children?.edges ?? [];
              for (const childEdge of sidecarChildren) {
                const childNode = childEdge?.node;
                if (childNode?.is_video && (childNode?.video_url || childNode?.shortcode || shortcode)) {
                  const sc = childNode.shortcode || shortcode;
                  addVideo({
                    url: childNode.video_url || `https://www.instagram.com/reel/${sc}/`,
                    title: caption ? caption.slice(0, 85) : `Reel (${sc})`,
                    caption,
                    thumbnail: childNode.display_url,
                    shortcode: sc,
                    postUrl: `https://www.instagram.com/reel/${sc}/`,
                    handle: currentHandle,
                  });
                }
              }
            }

            // Paginate Reels clips API in-browser so 30-150+ reels are captured cleanly
            const targetUserId = user?.id;
            if (targetUserId) {
              const csrfMatch = document.cookie.match(/csrftoken=([^;]+)/);
              const csrfToken = csrfMatch ? decodeURIComponent(csrfMatch[1]) : "";
              let maxId = "";
              for (let page = 0; page < 8; page++) {
                try {
                  const form = new URLSearchParams({
                    target_user_id: String(targetUserId),
                    page_size: "50",
                    include_feed_video: "true",
                  });
                  if (maxId) form.set("max_id", maxId);
                  const clipsRes = await fetch("/api/v1/clips/user/", {
                    method: "POST",
                    headers: {
                      "X-IG-App-ID": "936619743392459",
                      "X-Requested-With": "XMLHttpRequest",
                      ...(csrfToken ? { "X-CSRFToken": csrfToken } : {}),
                      "Content-Type": "application/x-www-form-urlencoded",
                    },
                    body: form.toString(),
                    credentials: "include",
                  });
                  if (!clipsRes.ok) break;
                  const clipsData = await clipsRes.json();
                  const clipItems = clipsData?.items ?? [];
                  if (clipItems.length === 0) break;
                  for (const ci of clipItems) {
                    const m = ci?.media;
                    if (!m) continue;
                    const sc = m.code;
                    const directUrl = m.video_versions?.[0]?.url || (sc ? `https://www.instagram.com/reel/${sc}/` : null);
                    if (!directUrl) continue;
                    const cap = m.caption?.text || `Reel from @${currentHandle}`;
                    addVideo({
                      url: directUrl,
                      title: cap.slice(0, 85),
                      caption: cap,
                      thumbnail: m.image_versions2?.candidates?.[0]?.url || null,
                      shortcode: sc,
                      postUrl: sc ? `https://www.instagram.com/reel/${sc}/` : undefined,
                      handle: currentHandle,
                    });
                  }
                  if (!clipsData?.paging_info?.more_available || !clipsData?.paging_info?.max_id) break;
                  maxId = clipsData.paging_info.max_id;
                } catch {
                  break;
                }
              }
            }
          }
        } catch (err) {
          console.debug("[MyYTStudio] In-page API notice:", err);
        }
      }

      // 2. Scan all active <video> tags on Instagram (direct CDN .mp4)
      document.querySelectorAll("video").forEach((vid, idx) => {
        const src = vid.src || vid.currentSrc;
        if (!src) return;

        const parentArticle = vid.closest("article") || vid.closest("[role='dialog']");
        const reelLink = parentArticle?.querySelector("a[href*='/reel/'], a[href*='/p/']");
        const shortcode = reelLink?.href.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/)?.[1] || null;

        // Caption from article or alt
        const captionEl = parentArticle?.querySelector("h1, span._ap3a, div._a9zs");
        const caption = captionEl?.innerText?.trim() || "";
        const poster = vid.poster || null;

        addVideo({
          url: src,
          title: caption ? caption.slice(0, 60) : `Instagram Reel #${idx + 1}`,
          caption: caption || `Instagram Reel #${idx + 1}`,
          thumbnail: poster,
          shortcode,
          postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : window.location.href,
          handle: currentHandle,
        });
      });

      // 3. Scan all reel links in grid
      document.querySelectorAll("a[href*='/reel/'], a[href*='/p/']").forEach((link, idx) => {
        const href = link.href;
        const scMatch = href.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/);
        const shortcode = scMatch ? scMatch[1] : null;
        if (!shortcode || seenShortcodes.has(shortcode)) return;

        const img = link.querySelector("img");
        const poster = img ? img.src : null;
        const altCaption = img ? img.alt : "";

        const vid = link.querySelector("video") || link.closest("article")?.querySelector("video");
        const videoSrc = vid ? (vid.src || vid.currentSrc) : null;

        let caption = altCaption || "";
        if (caption.startsWith("Photo by ") || caption.startsWith("Video by ")) {
          const parts = caption.split(/ on .*: /);
          if (parts[1]) caption = parts[1];
        }

        addVideo({
          url: videoSrc || href,
          title: caption ? caption.slice(0, 60) : `Reel #${idx + 1} (${shortcode})`,
          caption: caption || `Instagram Reel from @${currentHandle || "creator"}`,
          thumbnail: poster,
          shortcode,
          postUrl: `https://www.instagram.com/reel/${shortcode}/`,
          handle: currentHandle,
        });
      });
    }

    // B. GENERAL HTML5 <video> TAGS
    document.querySelectorAll("video").forEach((vid, idx) => {
      if (!isRealVisibleVideo(vid)) return;
      const meta = extractCardMetadata(vid, idx);
      const src = vid.src || vid.currentSrc;
      if (src && !src.startsWith("blob:") && !src.startsWith("data:")) {
        addVideo({
          url: src,
          title: meta.title,
          thumbnail: vid.poster || null,
          duration: vid.duration ? Math.round(vid.duration) : null,
          caption: meta.description,
        });
      }

      // Check <source> tags inside <video>
      vid.querySelectorAll("source").forEach((source) => {
        if (source.src && !source.src.startsWith("blob:")) {
          addVideo({
            url: source.src,
            title: meta.title,
            thumbnail: vid.poster || null,
            duration: vid.duration ? Math.round(vid.duration) : null,
            caption: meta.description,
          });
        }
      });
    });

    // C. Direct file links (.mp4, .webm, .mov)
    document.querySelectorAll("a[href]").forEach((link, idx) => {
      const href = link.href;
      if (!isVisibleOnPage(link)) return;
      if (/\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(href) || link.getAttribute("download")) {
        if (/\.(jpe?g|png|webp|gif|pdf|zip|html?)(\?.*)?$/i.test(href)) return;
        const meta = extractCardMetadata(link, idx);
        addVideo({
          url: href,
          title: meta.title,
          caption: meta.description,
        });
      }
    });

    // D. Comprehensive Downloader Sites (FastDL, SaveInsta, SnapInsta, InDown, etc.)
    const isDownloaderSite =
      /fastdl|snapinsta|saveinsta|indown|sssinstagram|instagramdownloader|instaviewer|igdownloader/i.test(window.location.hostname) ||
      Boolean(document.querySelector("input[placeholder*='Instagram'], input[placeholder*='username'], .download-wrapper, .search-form"));

    if (isDownloaderSite) {
      const cardSelectors = [
        ".output-item",
        ".download-item",
        ".result-item",
        ".item",
        ".card",
        ".media-card",
        ".download-wrapper .row > div",
        ".list-unstyled > li",
        ".download-box",
        "article",
      ];
      const cardNodes = document.querySelectorAll(cardSelectors.join(", "));

      cardNodes.forEach((card, idx) => {
        const link = card.querySelector(
          "a.btn-download, a[data-event='download_btn'], a.download-btn, a[download], a[href*='.mp4'], a[href*='fbcdn'], a[href*='cdninstagram'], a.btn-primary, a[href*='download']"
        );
        if (!link || !link.href || link.href.startsWith("javascript:")) return;

        const img = card.querySelector("img");
        const thumbnail = img ? (img.getAttribute("data-src") || img.src) : null;

        const textEl = card.querySelector(".caption, .desc, .text, p, h3, h4, h5, .title, .info, .card-text");
        let caption = textEl ? textEl.innerText.trim() : "";
        if (!caption && img) {
          const alt = img.getAttribute("alt") || "";
          if (alt && !alt.toLowerCase().includes("thumbnail") && !alt.toLowerCase().includes("download")) {
            caption = alt.trim();
          }
        }
        if (!caption) {
          caption = `Reel from ${window.location.hostname} #${idx + 1}`;
        }

        const cleanedTitle = caption.replace(/^(download|video|reel)\s*/i, "").trim().slice(0, 60) || `Video #${idx + 1}`;
        const igLink = card.querySelector("a[href*='instagram.com/reel/'], a[href*='instagram.com/p/']");
        const postUrl = igLink ? igLink.href : null;
        const shortcode = postUrl ? postUrl.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/)?.[1] : null;

        addVideo({
          url: link.href,
          title: cleanedTitle,
          caption: caption,
          thumbnail: thumbnail,
          shortcode: shortcode,
          postUrl: postUrl || link.href,
          duration: null,
        });
      });
    }

    // Generic fallback for popular downloader site buttons
    document
      .querySelectorAll(".download-bottom a, .download-items__btn a, a.btn-download, a[data-event='download_btn'], a.download-btn")
      .forEach((btn, idx) => {
        if (btn.href && !btn.href.startsWith("javascript:")) {
          if (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(btn.href)) return;
          const meta = extractCardMetadata(btn, idx);
          addVideo({
            url: btn.href,
            title: meta.title,
            caption: meta.description,
          });
        }
      });

    return found;
  }

  // Active reel detector on Instagram
  function getActiveReelInfo() {
    const isInstagram = window.location.hostname.includes("instagram.com");
    if (!isInstagram) return null;

    const allVideos = Array.from(document.querySelectorAll("video"));
    if (allVideos.length === 0) return null;

    let activeVid = allVideos.find((v) => !v.paused && v.currentTime > 0);
    if (!activeVid) {
      const centerY = window.innerHeight / 2;
      activeVid = allVideos.reduce((best, v) => {
        const rect = v.getBoundingClientRect();
        const dist = Math.abs(rect.top + rect.height / 2 - centerY);
        return dist < best.dist ? { vid: v, dist } : best;
      }, { vid: allVideos[0], dist: Infinity }).vid;
    }

    if (!activeVid) return null;

    const parent = activeVid.closest("article") || activeVid.closest("[role='dialog']") || activeVid.parentElement?.parentElement;

    let reelUrl = window.location.href;
    const reelLink = parent?.querySelector("a[href*='/reel/'], a[href*='/p/']");
    if (reelLink?.href) reelUrl = reelLink.href;

    const shortcode = reelUrl.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/)?.[1] || null;

    const captionEl = parent?.querySelector("h1, span._ap3a, div._a9zs, [dir='auto']");
    let caption = captionEl?.innerText?.trim() || "";

    let handle = null;
    const handleEl = parent?.querySelector("a[role='link'][href^='/']");
    if (handleEl) {
      const m = handleEl.getAttribute("href")?.match(/^\/([a-zA-Z0-9._]+)/);
      if (m && !["explore", "reels", "direct", "stories"].includes(m[1])) {
        handle = m[1];
      }
    }

    const thumbnail = activeVid.poster || parent?.querySelector("img")?.src || null;
    const directMp4 = activeVid.src || activeVid.currentSrc || null;

    return {
      url: directMp4 || reelUrl,
      directMp4,
      postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : reelUrl,
      shortcode,
      handle,
      caption: caption || `Instagram Reel #${shortcode || "Active"}`,
      title: (caption || `Instagram Reel #${shortcode || "Active"}`).slice(0, 60),
      thumbnail,
    };
  }

  // 2. Respond to extension requests
  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.type === "SCAN_VIDEOS") {
      extractVideosFromPageAsync().then((videos) => {
        sendResponse({
          success: true,
          title: document.title,
          url: window.location.href,
          videos,
        });
      });
      return true; // Keep message channel open for async response
    } else if (request.type === "SCROLL_AND_HARVEST") {
      // Auto-scroll to load more reels if available
      window.scrollBy({ top: 1200, behavior: "smooth" });
      setTimeout(async () => {
        const videos = await extractVideosFromPageAsync();
        sendResponse({
          success: true,
          title: document.title,
          url: window.location.href,
          videos,
        });
      }, 1000);
      return true;
    } else if (request.type === "RESOLVE_REEL_MP4") {
      const shortcode = request.shortcode;
      if (!shortcode) {
        sendResponse({ success: false, error: "No shortcode provided" });
        return true;
      }

      (async () => {
        let foundCaption = null;
        let foundThumb = null;
        let foundHandle = null;

        // 1. Try in-page fetch of reel JSON via /reel/ and /p/ endpoints (inherits active user session)
        const endpoints = [
          `/reel/${shortcode}/?__a=1&__d=dis`,
          `/p/${shortcode}/?__a=1&__d=dis`,
          `/api/v1/media/${shortcode}/info/`,
        ];

        for (const ep of endpoints) {
          try {
            const res = await fetch(ep, {
              headers: {
                "X-IG-App-ID": "936619743392459",
                "X-Requested-With": "XMLHttpRequest",
                "Accept": "*/*",
              },
              credentials: "include",
            });
            if (res.ok) {
              const data = await res.json();
              const media = data?.graphql?.shortcode_media || data?.items?.[0];
              const direct = media?.video_url || media?.video_versions?.[0]?.url;
              foundCaption = media?.edge_media_to_caption?.edges?.[0]?.node?.text || media?.caption?.text || foundCaption;
              foundThumb = media?.display_url || media?.image_versions2?.candidates?.[0]?.url || foundThumb;
              foundHandle = media?.owner?.username || media?.user?.username || foundHandle;

              if (direct && (direct.includes(".mp4") || direct.includes("cdninstagram") || direct.includes("fbcdn"))) {
                sendResponse({
                  success: true,
                  directUrl: direct,
                  caption: foundCaption,
                  thumbnail: foundThumb,
                  handle: foundHandle,
                });
                return;
              }
            }
          } catch (err) {
            console.debug("[MyYTStudio] Reel JSON fetch notice:", err);
          }
        }

        // 2. Try in-page GraphQL query
        try {
          const gRes = await fetch(`/graphql/query/?query_hash=b3055c2c477986a80b3084f8e6819713&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`, {
            credentials: "include",
          });
          if (gRes.ok) {
            const gData = await gRes.json();
            const media = gData?.data?.shortcode_media;
            const direct = media?.video_url;
            foundCaption = media?.edge_media_to_caption?.edges?.[0]?.node?.text || foundCaption;
            foundThumb = media?.display_url || foundThumb;
            foundHandle = media?.owner?.username || foundHandle;

            if (direct) {
              sendResponse({
                success: true,
                directUrl: direct,
                caption: foundCaption,
                thumbnail: foundThumb,
                handle: foundHandle,
              });
              return;
            }
          }
        } catch (err) {
          console.debug("[MyYTStudio] GraphQL notice:", err);
        }

        // 3. Inspect in-page mounted video elements
        const allVids = Array.from(document.querySelectorAll("video"));
        for (const v of allVids) {
          const src = v.src || v.currentSrc;
          if (src && (src.includes(".mp4") || src.includes("cdninstagram") || src.includes("fbcdn")) && !src.startsWith("blob:")) {
            const parent = v.closest("article") || v.closest("[role='dialog']") || v.parentElement?.parentElement;
            const caption = parent?.querySelector("h1, span._ap3a, div._a9zs")?.innerText?.trim() || "";
            const thumb = v.poster || parent?.querySelector("img")?.src || null;
            sendResponse({
              success: true,
              directUrl: src,
              caption: caption || foundCaption,
              thumbnail: thumb || foundThumb,
              handle: foundHandle,
            });
            return;
          }
        }

        // 4. Inspect meta tags
        const metaVid = document.querySelector('meta[property="og:video"]')?.getAttribute("content");
        if (metaVid && (metaVid.includes(".mp4") || metaVid.includes("cdninstagram") || metaVid.includes("fbcdn"))) {
          sendResponse({
            success: true,
            directUrl: metaVid,
            caption: document.querySelector('meta[property="og:title"]')?.getAttribute("content") || foundCaption,
            thumbnail: document.querySelector('meta[property="og:image"]')?.getAttribute("content") || foundThumb,
            handle: foundHandle,
          });
          return;
        }

        sendResponse({ success: false, error: "Could not resolve stream in page" });
      })();
      return true;
    } else if (request.type === "GET_ACTIVE_REEL") {
      const active = getActiveReelInfo();
      sendResponse({ success: Boolean(active), reel: active });
      return true;
    }
  });

  // 3. Floating Button & In-Page Toast on Instagram Reels
  function showToast(text, isError = false) {
    let toast = document.getElementById("viralmotion-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "viralmotion-toast";
      document.body.appendChild(toast);
    }
    toast.style.borderColor = isError ? "#f87171" : "#8b5cf6";
    toast.innerHTML = `<span>${isError ? "⚠️" : "⚡"}</span><span>${text}</span>`;
    toast.style.display = "flex";
    setTimeout(() => {
      toast.style.display = "none";
    }, 4500);
  }

  function createFloatingButton() {
    if (document.getElementById("viralmotion-float-btn")) return;

    const btn = document.createElement("button");
    btn.id = "viralmotion-float-btn";
    btn.innerHTML = `<span style="font-size:16px;">⚡</span><span>Schedule Reel</span>`;
    btn.title = "1-Click Auto-Schedule This Active Reel to YouTube (3h Gap)";

    btn.addEventListener("click", () => {
      const active = getActiveReelInfo();
      chrome.runtime.sendMessage({
        type: "SCHEDULE_ACTIVE_REEL_DIRECT",
        reel: active,
      }, (res) => {
        if (res && res.success) {
          showToast(`🎉 Scheduled "${(active?.title || 'Reel').slice(0, 30)}..." to YouTube!`, false);
        } else if (res && res.error) {
          showToast(res.error, true);
        } else {
          chrome.runtime.sendMessage({
            type: "OPEN_VIRALMOTION_POPUP",
            url: window.location.href,
          });
        }
      });
    });

    document.body.appendChild(btn);
  }

  function checkUrlAndInject() {
    if (
      window.location.href.includes("instagram.com/reel/") ||
      window.location.href.includes("instagram.com/reels/") ||
      window.location.href.includes("instagram.com/p/")
    ) {
      createFloatingButton();
    }
  }

  checkUrlAndInject();
  setInterval(checkUrlAndInject, 2000);
})();
