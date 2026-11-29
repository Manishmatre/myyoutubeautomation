// ViralMotion Enhanced Content Script & Instagram Harvester
(() => {
  if (window.__viralmotion_injected) return;
  window.__viralmotion_injected = true;

  console.log("[ViralMotion v1.2] Content script initialized on:", window.location.href);

  // 1. Harvest all Instagram reels and web videos with full captions and metadata
  function extractVideosFromPage() {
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

      // Scan all reel links / posts in grid
      document.querySelectorAll("a[href*='/reel/'], a[href*='/p/']").forEach((link, idx) => {
        const href = link.href;
        const scMatch = href.match(/\/(?:reel|p)\/([a-zA-Z0-9_-]+)/);
        const shortcode = scMatch ? scMatch[1] : null;
        if (!shortcode || seenShortcodes.has(shortcode)) return;

        // Try extracting poster or image from inside link
        const img = link.querySelector("img");
        const poster = img ? img.src : null;
        const altCaption = img ? img.alt : "";

        // Try extracting video element if rendered
        const vid = link.querySelector("video") || link.closest("article")?.querySelector("video");
        const videoSrc = vid ? (vid.src || vid.currentSrc) : null;

        // Clean caption text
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

      // Scan all active <video> tags on Instagram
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
    }

    // B. GENERAL WEB VIDEO SCANNER (<video>, .mp4 links, downloaders)
    document.querySelectorAll("video").forEach((vid, index) => {
      const src = vid.src || vid.currentSrc;
      const poster = vid.poster || null;
      const dur = vid.duration && isFinite(vid.duration) ? `${Math.round(vid.duration)}s` : null;

      if (src && !src.startsWith("blob:") && !src.startsWith("data:")) {
        addVideo({
          url: src,
          title: `Video Track #${index + 1}`,
          caption: document.title,
          thumbnail: poster,
          duration: dur,
        });
      }

      vid.querySelectorAll("source").forEach((source) => {
        if (source.src && !source.src.startsWith("blob:")) {
          addVideo({
            url: source.src,
            title: `Source Track #${index + 1}`,
            caption: document.title,
            thumbnail: poster,
            duration: dur,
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
      const videos = extractVideosFromPage();
      sendResponse({
        success: true,
        title: document.title,
        url: window.location.href,
        videos,
      });
    } else if (request.type === "SCROLL_AND_HARVEST") {
      // Auto-scroll to load more reels if available
      window.scrollBy({ top: 1200, behavior: "smooth" });
      setTimeout(() => {
        const videos = extractVideosFromPage();
        sendResponse({
          success: true,
          title: document.title,
          url: window.location.href,
          videos,
        });
      }, 1000);
      return true;
    }
    return true;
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
    if (!window.location.hostname.includes("instagram.com")) return;
    const isReelOrPost = window.location.pathname.startsWith("/reel/") || window.location.pathname.startsWith("/p/");
    const existingBtn = document.getElementById("viralmotion-float-btn");

    if (isReelOrPost) {
      if (!existingBtn) createFloatingButton();
    } else {
      if (existingBtn) existingBtn.remove();
    }
  }

  let lastUrl = location.href;
  new MutationObserver(() => {
    const currentUrl = location.href;
    if (currentUrl !== lastUrl) {
      lastUrl = currentUrl;
      checkUrlAndInject();
    }
  }).observe(document, { subtree: true, childList: true });

  checkUrlAndInject();
})();
