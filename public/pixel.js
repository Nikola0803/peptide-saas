/**
 * Command Center tracking pixel + Analytics.
 *
 * Usage, on any page of the storefront:
 *   <script src="https://<your-command-center-domain>/pixel.js" data-key="pk_xxx" async></script>
 *
 * Auto-fires a `page_view` on load and on every in-app navigation (SPA
 * history changes). For conversions, call from your theme/checkout:
 *   window.cc('track', 'purchase', { valueCents: 4999, currency: 'USD', email: 'buyer@example.com' });
 * Any other event name is stored too and shows up under Analytics > Funnel
 * as a goal (e.g. window.cc('track', 'signup')).
 *
 * Runs entirely first-party on the brand's own domain: the visitor id
 * cookie (_cc_vid, 1 year) and visit cookie (_cc_sid, 30 min sliding) are
 * set on the shop's domain, not the Command Center's, so neither is a
 * third-party cookie. No fingerprinting, no cross-site ids.
 *
 * Own traffic: open any page once with ?cc_ignore=1 to stop this browser
 * counting in Analytics (?cc_ignore=0 to undo).
 */
(function () {
  var script = document.currentScript;
  var publicKey = script && script.getAttribute("data-key");
  if (!publicKey) {
    console.warn("[cc-pixel] missing data-key attribute, tracking disabled");
    return;
  }
  if (window.__ccPixelLoaded) return;
  window.__ccPixelLoaded = true;
  if (navigator.webdriver) return; // automated browsers

  var endpoint = script.src.replace(/\/pixel\.js.*$/, "/api/t");
  var VID = "_cc_vid";
  var SID = "_cc_sid";
  var SESSION_MIN = 30;

  function readCookie(name) {
    var match = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return match ? decodeURIComponent(match[1]) : null;
  }
  function writeCookie(name, value, minutes) {
    var expires = new Date(Date.now() + minutes * 60 * 1000).toUTCString();
    document.cookie =
      name + "=" + encodeURIComponent(value) + "; expires=" + expires + "; path=/; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
  }
  function uuid() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  function store(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) {}
  }
  function load(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  var params = new URLSearchParams(location.search);
  if (params.get("cc_ignore") === "1") store("cc_ignore", "1");
  if (params.get("cc_ignore") === "0") store("cc_ignore", null);
  var ignore = load("cc_ignore") === "1";

  var visitorId = readCookie(VID);
  if (!visitorId) {
    visitorId = uuid();
    writeCookie(VID, visitorId, 365 * 24 * 60);
  }

  // A visit ends after 30 min without activity, or when a new campaign link
  // (utm / ad click id) is opened mid-visit, so each campaign gets credit.
  var CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "gclid", "fbclid", "ttclid", "msclkid"];
  function campaignSig() {
    var p = new URLSearchParams(location.search);
    var parts = [];
    CAMPAIGN_KEYS.forEach(function (k) {
      if (p.get(k)) parts.push(k + "=" + p.get(k));
    });
    return parts.join("&");
  }
  var sessionId = readCookie(SID);
  var sig = campaignSig();
  var newSession = !sessionId || (sig && sig !== load("cc_sig"));
  if (newSession) {
    sessionId = uuid();
    if (sig) store("cc_sig", sig);
  }
  var lastActivity = Date.now();
  function touchSession() {
    lastActivity = Date.now();
    writeCookie(SID, sessionId, SESSION_MIN);
  }
  touchSession();

  function clickIdsFromUrl() {
    var p = new URLSearchParams(location.search);
    var ids = {};
    ["fbclid", "ttclid", "gclid"].forEach(function (key) {
      var value = p.get(key);
      if (value) ids[key] = value;
    });
    return ids;
  }

  var referrerSent = false;
  function send(eventName, extra) {
    // Session may have expired while the tab sat idle.
    if (!readCookie(SID)) {
      sessionId = uuid();
      referrerSent = true; // came back to an open tab: no new referrer
    }
    if (eventName !== "ping") touchSession();
    var payload = Object.assign(
      {
        publicKey: publicKey,
        event: eventName,
        visitorId: visitorId,
        sessionId: sessionId,
        pageUrl: location.href,
        clickIds: clickIdsFromUrl(),
      },
      extra || {}
    );
    if (!referrerSent) {
      payload.referrer = document.referrer || "";
      referrerSent = true;
    }
    if (ignore) payload.ignore = true;

    var body = JSON.stringify(payload);
    // sendBeacon survives page navigation (important for events fired right
    // before a redirect); fall back to fetch with keepalive.
    if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: "application/json" }))) return;
    if (window.fetch) {
      fetch(endpoint, { method: "POST", body: body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(
        function () {}
      );
    }
  }

  window.cc = function (command, eventName, extra) {
    if (command === "track") send(eventName, extra);
  };

  // In-app navigations (Next.js and other SPAs use history.pushState).
  var lastPath = location.pathname;
  function onNavigate() {
    setTimeout(function () {
      var path = location.pathname;
      if (path === lastPath) return;
      lastPath = path;
      send("page_view", { spa: true });
    }, 50);
  }
  ["pushState", "replaceState"].forEach(function (fn) {
    var original = history[fn];
    if (typeof original !== "function") return;
    history[fn] = function () {
      var result = original.apply(this, arguments);
      onNavigate();
      return result;
    };
  });
  window.addEventListener("popstate", onNavigate);

  // Heartbeat for "live visitors": every 60s while the tab is visible, for up
  // to 30 min after the last real activity. Stores nothing but last-seen.
  setInterval(function () {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastActivity > SESSION_MIN * 60 * 1000) return;
    send("ping");
  }, 60 * 1000);

  send("page_view");
})();
