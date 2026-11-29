// ViralMotion Content Script for Instagram
(() => {
  if (window.__viralmotion_injected) return;
  window.__viralmotion_injected = true;

  console.log("[ViralMotion] Content script active on Instagram.");

  function createFloatingButton() {
    if (document.getElementById("viralmotion-float-btn")) return;

    const btn = document.createElement("button");
    btn.id = "viralmotion-float-btn";
    btn.innerHTML = `<span style="font-size:16px;">⚡</span><span>Schedule to YouTube</span>`;
    btn.title = "Auto-Schedule this Reel to YouTube with 3-Hour Gap";

    btn.addEventListener("click", () => {
      // Send message to background to open popup or handle import
      chrome.runtime.sendMessage({
        type: "OPEN_VIRALMOTION_POPUP",
        url: window.location.href,
      });
    });

    document.body.appendChild(btn);
  }

  // Only show on Reel or Post pages
  function checkUrlAndInject() {
    const isReelOrPost = window.location.pathname.startsWith("/reel/") || window.location.pathname.startsWith("/p/");
    const existingBtn = document.getElementById("viralmotion-float-btn");

    if (isReelOrPost) {
      if (!existingBtn) createFloatingButton();
    } else {
      if (existingBtn) existingBtn.remove();
    }
  }

  // Monitor SPA URL changes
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
