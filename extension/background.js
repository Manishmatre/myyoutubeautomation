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
  }
  return true;
});
