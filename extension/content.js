// ViralMotion Enhanced Content Script & Instagram Harvester
(() => {
  if (window.__viralmotion_injected) return;
  window.__viralmotion_injected = true;

  console.log("[ViralMotion v1.2] Content script initialized on:", window.location.href);

  // 1. Harvest all Instagram reels and web videos with full captions and metadata
  async function extractVideosFromPageAsync() {
    const found = [];
    const seenUrls = new Set();
    const seenShortcodes = new Set();

    function addVideo(item) {
      if (!item || !item.url) return;
      const cleanUrl = item.url.trim();
      if (!cleanUrl) return;

      const key = item.shortcode ? `sc_${item.shortcode}` : cleanUrl;
      if (seenUrls.has(key)) return;
      seenUrls.add(key);
      if (item.shortcode) seenShortcodes.add(item.shortcode);

      found.push({
        url: cleanUrl,
        title: item.title || document.title || `Video ${found.length + 1}`,
        caption: item.caption || item.title || "",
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

              // Check direct video URL on node
              if (node.is_video && node.video_url) {
                addVideo({
                  url: node.video_url,
                  title: caption ? caption.slice(0, 60) : `Reel (${shortcode})`,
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
                if (childNode?.is_video && childNode?.video_url) {
                  addVideo({
                    url: childNode.video_url,
                    title: caption ? caption.slice(0, 60) : `Reel (${childNode.shortcode || shortcode})`,
                    caption,
                    thumbnail: childNode.display_url,
                    shortcode: childNode.shortcode || shortcode,
                    postUrl: `https://www.instagram.com/reel/${childNode.shortcode || shortcode}/`,
                    handle: currentHandle,
                  });
                }
              }
            }
          }
        } catch (err) {
          console.debug("[ViralMotion] In-page API notice:", err);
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
      const src = vid.src || vid.currentSrc;
      if (src && !src.startsWith("blob:") && !src.startsWith("data:")) {
        addVideo({
          url: src,
          title: vid.getAttribute("title") || vid.getAttribute("aria-label") || document.title || `Video ${idx + 1}`,
          thumbnail: vid.poster || null,
          duration: vid.duration ? Math.round(vid.duration) : null,
          caption: vid.getAttribute("title") || document.title,
        });
      }

      // Check <source> tags inside <video>
      vid.querySelectorAll("source").forEach((source) => {
        if (source.src && !source.src.startsWith("blob:")) {
          addVideo({
            url: source.src,
            title: vid.getAttribute("title") || document.title,
            thumbnail: vid.poster || null,
            duration: vid.duration ? Math.round(vid.duration) : null,
            caption: document.title,
          });
        }
      });
    });

    // C. Direct file links (.mp4, .webm, .mov)
    document.querySelectorAll("a[href]").forEach((link) => {
      const href = link.href;
      if (/\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(href) || link.getAttribute("download")) {
        const text = link.innerText.trim() || link.getAttribute("title") || link.getAttribute("aria-label");
        addVideo({
          url: href,
          title: text || "Direct Video File",
          caption: text || document.title,
        });
      }
    });

    // D. Popular Downloader Sites (SnapInsta, SaveInsta, FastDL, etc.)
    document
      .querySelectorAll(".download-bottom a, .download-items__btn a, a.btn-download, a[data-event='download_btn'], a.download-btn")
      .forEach((btn) => {
        if (btn.href && !btn.href.startsWith("javascript:")) {
          addVideo({
            url: btn.href,
            title: btn.innerText.trim() || "Downloadable Video",
            caption: btn.innerText.trim() || "Web Video Download",
          });
        }
      });

    return found;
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
        // 1. Try in-page fetch of reel JSON (runs same-origin with active cookies)
        try {
          const res = await fetch(`/p/${shortcode}/?__a=1&__d=dis`, {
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
            if (direct && (direct.includes(".mp4") || direct.includes("cdninstagram") || direct.includes("fbcdn"))) {
              sendResponse({ success: true, directUrl: direct });
              return;
            }
          }
        } catch (err) {
          console.debug("[ViralMotion] Reel JSON fetch notice:", err);
        }

        // 2. Try in-page GraphQL query
        try {
          const gRes = await fetch(`/graphql/query/?query_hash=b3055c2c477986a80b3084f8e6819713&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`, {
            credentials: "include",
          });
          if (gRes.ok) {
            const gData = await gRes.json();
            const direct = gData?.data?.shortcode_media?.video_url;
            if (direct) {
              sendResponse({ success: true, directUrl: direct });
              return;
            }
          }
        } catch (err) {
          console.debug("[ViralMotion] GraphQL notice:", err);
        }

        // 3. Inspect in-page mounted video elements or meta tags matching this reel
        const metaVid = document.querySelector('meta[property="og:video"]')?.getAttribute("content");
        if (metaVid && (metaVid.includes(".mp4") || metaVid.includes("cdninstagram") || metaVid.includes("fbcdn"))) {
          sendResponse({ success: true, directUrl: metaVid });
          return;
        }

        sendResponse({ success: false, error: "Could not resolve stream in page" });
      })();
      return true;
    }
  });

  // 3. Floating Button on Instagram Reels
  function createFloatingButton() {
    if (document.getElementById("viralmotion-float-btn")) return;

    const btn = document.createElement("button");
    btn.id = "viralmotion-float-btn";
    btn.innerHTML = `<span style="font-size:16px;">⚡</span><span>Schedule to YouTube</span>`;
    btn.title = "Auto-Schedule this Reel to YouTube with 3-Hour Gap";

    btn.addEventListener("click", () => {
      chrome.runtime.sendMessage({
        type: "OPEN_VIRALMOTION_POPUP",
        url: window.location.href,
      });
    });

    document.body.appendChild(btn);
  }

  function checkUrlAndInject() {
    if (window.location.href.includes("instagram.com/reel/") || window.location.href.includes("instagram.com/p/")) {
      createFloatingButton();
    }
  }

  checkUrlAndInject();
  setInterval(checkUrlAndInject, 2000);
})();
