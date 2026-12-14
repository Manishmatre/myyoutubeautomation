# MyYTStudio Video Organizer

Chrome extension for signed-in MyYTStudio users. It checks the live Studio connection, lists only linked YouTube channels, scans visible video content in the current tab after the popup is opened, and lets the user choose what to import or schedule.

## Load locally

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** and choose **Load unpacked**.
3. Select this `extension` folder.
4. Open [MyYTStudio](https://myytstudio.arionextech.in), sign in, and link a YouTube channel.
5. Reload this extension from `chrome://extensions`, then open it on an Instagram page or a webpage containing video content.

The extension connects to `https://myytstudio.arionextech.in` automatically. The server URL is fixed to the live product host; local server editing was removed to avoid stale or misspelled URLs.

## Package for the Chrome Web Store

From the repository root in PowerShell:

```powershell
$releaseZip = Join-Path $PWD "myytstudio-extension-1.4.1.zip"
Compress-Archive -Path ".\extension\*" -DestinationPath $releaseZip -Force
```

The ZIP contains `manifest.json` at its root. Upload it in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/), complete the listing and Privacy practices declarations, and submit for review. A Chrome Web Store developer account and its one-time registration fee are required. Approval is decided by Google; remove any unnecessary permissions and ensure the privacy policy and data disclosures accurately match the extension before submission.

After Chrome assigns the published extension ID, add `CHROME_EXTENSION_ORIGINS=chrome-extension://<32-character-id>` to the VPS `.env` and rebuild/restart the app. The API allows only explicitly listed extension IDs; this prevents unrelated browser extensions from making authenticated cross-origin calls. For an unpacked local test build, temporarily list that build's `chrome-extension://...` ID in the same variable.

## Permission purpose

- `activeTab` and `scripting`: inspect the current page only after the user opens the extension.
- `tabs`: open or focus the Instagram page requested by the user and return to the source page during a job.
- `cookies`: read the signed-in MyYTStudio session so extension API requests can authenticate. Instagram requests use the browser session and are not sent to the Studio as login cookies.
- `storage` and `alarms`: remember the selected channel and schedule interval, and keep track of background task progress.
- `downloads`: save selected media through Chrome's downloads manager.
- Host access is limited to MyYTStudio and Instagram. General webpage scanning uses the temporary `activeTab` grant.

## Notes

- The extension does not guess a target channel: the user selects a linked channel before scheduling.
- Only visible, sufficiently sized page videos are listed; ad-tagged video containers are excluded. Scanning a page does not itself publish or schedule anything.
- A YouTube channel must be connected in MyYTStudio and the user's Studio session must be active in Chrome.
- Instagram access depends on Instagram's site behavior, account access, and availability. Do not upload content unless you have permission to use it.
