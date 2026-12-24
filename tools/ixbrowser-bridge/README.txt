Reese's ixBrowser Local Bridge
==============================

Why this exists:
Chrome blocks HTTPS websites (like Reese's on Vercel) from calling ixBrowser's
local API directly on port 53200 if CORS / Private Network headers are missing.
This tiny Node.js bridge listens on http://127.0.0.1:27843 with the required
headers and forwards Launch commands to ixBrowser on http://127.0.0.1:53200.

Prerequisites:
1. Node.js 18+ installed on Windows (https://nodejs.org)
2. ixBrowser Desktop app open with Local API enabled on port 53200

Setup:
1. Extract this folder somewhere permanent (e.g. C:\ixbrowser-bridge).
2. Double-click install.bat (runs silently now + adds a Windows Startup item).
   Or double-click start.bat to run it in a terminal window for testing.
3. Keep ixBrowser Desktop running, then click Sync ixBrowser or Launch in Reese's -> Browser Profiles.

Running profiles behind a maximized window:
- Launching from Reese's / Bridge automatically passes flags so covered windows keep running.
- Optional: if you also open profiles manually inside the ixBrowser app and cover them
  with a maximized Chrome window, double-click disable-ixbrowser-occlusion.reg once
  (accept the Admin prompt). It only configures Chromium policies for ixBrowser and does
  not affect your personal Google Chrome.
