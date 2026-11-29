// ViralMotion Content Script & Web Video Scanner
(() => {
  if (window.__viralmotion_injected) return;
  window.__viralmotion_injected = true;

  console.log("[ViralMotion] Content script initialized on:", window.location.href);

  // 1. Scan page for all video sources
  function extractVideosFromPage() {
    const found = [];
    const seenUrls = new Set();

    function addVideo(url, title, thumbnail, duration) {
      if (!url || typeof url !== "string") return;
      const cleanUrl = url.trim();
      if (!cleanUrl || cleanUrl.startsWith("blob:") || cleanUrl.startsWith("data:")) {
        // Blob URLs can still be captured if there's no other direct link
        if (!cleanUrl.startsWith("blob:") && !cleanUrl.startsWith("data:")) return;
      }
      if (seenUrls.has(cleanUrl)) return;
      seenUrls.add(cleanUrl);

      found.push({
        url: cleanUrl,
        title: title || document.title || `Video ${found.length + 1}`,
        thumbnail: thumbnail || null,
        duration: duration || null,
      });
    }

    // A. Check <video> elements
    document.querySelectorAll("video").forEach((vid, index) => {
      const src = vid.src || vid.currentSrc;
      const poster = vid.poster || null;
      const dur = vid.duration ? `${Math.round(vid.duration)}s` : null;

      if (src) {
        addVideo(src, `Video Player #${index + 1}`, poster, dur);
      }

      // Check <source> tags inside <video>
      vid.querySelectorAll("source").forEach((source) => {
        if (source.src) {
          addVideo(source.src, `Video Track #${index + 1}`, poster, dur);
        }
      });
    });

    // B. Check links to MP4/WebM/MOV files
    document.querySelectorAll("a[href]").forEach((link) => {
      const href = link.href;
      if (/\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(href) || link.getAttribute("download")) {
        const text = link.innerText.trim() || link.getAttribute("title") || link.getAttribute("aria-label");
        addVideo(href, text || "Direct Video Link", null, null);
      }
    });

    // C. Special detection for Instagram
    if (window.location.hostname.includes("instagram.com")) {
      document.querySelectorAll("article, [role='dialog']").forEach((el, idx) => {
        const vid = el.querySelector("video");
        const link = el.querySelector("a[href*='/reel/'], a[href*='/p/']");
        const reelUrl = link ? link.href : window.location.href;
        const poster = vid?.poster || null;

        if (vid && (vid.src || vid.currentSrc)) {
          addVideo(vid.src || vid.currentSrc, `Instagram Reel #${idx + 1}`, poster, null);
        } else if (reelUrl) {
          addVideo(reelUrl, `Instagram Reel Link`, poster, null);
        }
      });
    }

    // D. Special detection for video downloader websites (Snapinsta, Saveinsta, Fastdl, etc.)
    document.querySelectorAll(".download-bottom a, .download-items__btn a, a.btn-download, a[data-event='download_btn']").forEach((btn) => {
      if (btn.href && !btn.href.startsWith("javascript:")) {
        addVideo(btn.href, btn.innerText.trim() || "Downloadable Video", null, null);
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
