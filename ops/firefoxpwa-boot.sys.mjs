import { importModule } from 'resource://pwa/utils/common.sys.mjs';

const { nsBrowserContentHandler } = importModule(
  'moz-src:///browser/components/BrowserContentHandler.sys.mjs',
);

const WHATSAPP_PREPATH = 'https://web.whatsapp.com';

// Upgrade default launchType (0 = duplicate window) to 3 (focus existing window)
if (Services.prefs.getIntPref('firefoxpwa.launchType', 0) === 0) {
  Services.prefs.setIntPref('firefoxpwa.launchType', 3);
}

function peekFlagParam(cmdLine, flag) {
  const idx = cmdLine.findFlag(flag, false);
  if (idx < 0 || idx + 1 >= cmdLine.length) return null;
  return cmdLine.getArgument(idx + 1);
}

function findOpenSiteWindow(siteId) {
  for (const win of Services.wm.getEnumerator('navigator:browser')) {
    if (!win.closed && win.gFFPWASiteConfig?.ulid === siteId) {
      return win;
    }
  }
  return null;
}

function resolveDeepLinkSpec(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const uri = Services.io.newURI(rawUrl);
    if (uri.prePath !== WHATSAPP_PREPATH) return null;
    const pq = uri.pathQueryRef || '/';
    if (pq === '/' || pq === '/#') return null;
    return uri.spec;
  } catch {
    return null;
  }
}

const pwaHandle = nsBrowserContentHandler.prototype.handle;
nsBrowserContentHandler.prototype.handle = function (cmdLine) {
  const isStartup = cmdLine.state === Ci.nsICommandLine.STATE_INITIAL_LAUNCH;
  if (!isStartup && cmdLine.findFlag('private-window', false) < 0) {
    const siteId = peekFlagParam(cmdLine, 'pwa');
    const existingWin = siteId ? findOpenSiteWindow(siteId) : null;

    if (existingWin) {
      cmdLine.handleFlagWithParam('pwa', false);
      let deepLink = null;
      let rawUrl;
      while ((rawUrl = cmdLine.handleFlagWithParam('url', false))) {
        if (!deepLink) deepLink = resolveDeepLinkSpec(rawUrl);
      }
      cmdLine.preventDefault = true;

      if (deepLink) {
        existingWin.openTrustedLinkIn(deepLink, 'current', {});
      }
      existingWin.focus();

      if (typeof this._handle === 'function') {
        this._handle(cmdLine);
      }
      return;
    }
  }

  return pwaHandle.call(this, cmdLine);
};
