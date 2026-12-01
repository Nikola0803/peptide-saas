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
 * Goals without code: data-cc-goal="name" (+ data-cc-goal-<param>="v") on
 * any clickable element; data-cc-scroll="name" (+ -threshold 0..1, -delay ms)
 * fires once per page view when the element scrolls into view. Or from JS:
 *   window.cc('goal', 'signup', { plan: 'pro' })
 * Calls before load: add window.cc = window.cc || function(){(window.cc.q=window.cc.q||[]).push(arguments)}
 * Links to other sites are tracked as outbound_click. data-hash="true" for
 * hash-routed sites.
 *
 * Own traffic: open any page once with ?cc_ignore=1 (or set
 * localStorage.cc_ignore = "true") to stop this browser counting in
 * Analytics (?cc_ignore=0 to undo).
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

  // data-api: events go to this URL instead (a first-party proxy on the
  // shop's own domain, so tracker blockers don't drop them).
  var endpoint = script.getAttribute("data-api") || script.src.replace(/\/pixel\.js.*$/, "/api/t");
  // data-hash="true": hash-routed sites (#/pricing) count each hash as a page.
  var hashMode = script.getAttribute("data-hash") === "true";
  // Calls made before this script loaded (see the queue stub in the README
  // above): window.cc = window.cc || function(){(window.cc.q=window.cc.q||[]).push(arguments)}
  var queued = (window.cc && window.cc.q) || [];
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
  // Own visits: ?cc_ignore=1 once, or localStorage.cc_ignore = "true" in the console.
  var ignore = load("cc_ignore") === "1" || load("cc_ignore") === "true";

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
    if (hashMode) payload.hash = true;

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

  // Goal names: lowercase letters, digits, _ - : (max 64). Params: up to 10,
  // names max 64, values max 255 chars.
  function cleanName(n) {
    return String(n || "").toLowerCase().trim().replace(/[^a-z0-9_:\-]+/g, "_").slice(0, 64);
  }
  function cleanParams(obj) {
    var out = {};
    var n = 0;
    for (var k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k) || n >= 10) continue;
      var v = obj[k];
      if (v === undefined || v === null || typeof v === "object") continue;
      out[cleanName(k)] = String(v).slice(0, 255);
      n++;
    }
    return out;
  }

  // window.cc("track", name, extra)   full event (value, email, properties...)
  // window.cc("goal", name, params)   custom goal with up to 10 params
  window.cc = function (command, eventName, extra) {
    if (command === "track") send(eventName, extra);
    else if (command === "goal") send(cleanName(eventName), { properties: cleanParams(extra || {}), goal: true });
  };
  for (var qi = 0; qi < queued.length; qi++) {
    try {
      window.cc.apply(null, queued[qi]);
    } catch (e) {}
  }

  function paramsFromData(el, prefix) {
    var out = {};
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i].name;
      if (a.indexOf(prefix) === 0 && a !== "data-cc-scroll-threshold" && a !== "data-cc-scroll-delay") {
        out[a.slice(prefix.length).replace(/-/g, "_")] = el.attributes[i].value;
      }
    }
    return out;
  }

  // Click goals: <button data-cc-goal="start_quiz" data-cc-goal-plan="pro">
  // and outbound link clicks (links to another site).
  document.addEventListener(
    "click",
    function (e) {
      var el = e.target && e.target.closest ? e.target.closest("[data-cc-goal]") : null;
      if (el) {
        window.cc("goal", el.getAttribute("data-cc-goal"), paramsFromData(el, "data-cc-goal-"));
      }
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (a && a.hostname && /^https?:$/.test(a.protocol)) {
        var here = location.hostname.replace(/^www\./, "");
        var there = a.hostname.replace(/^www\./, "");
        if (there !== here && there.slice(-here.length - 1) !== "." + here) {
          send("outbound_click", { properties: { url: a.href.split("?")[0].slice(0, 255), host: there } });
        }
      }
    },
    true
  );

  // Scroll goals: <section data-cc-scroll="saw_pricing" data-cc-scroll-threshold="0.5"
  // data-cc-scroll-delay="0">: fires once per page view when visible enough.
  var scrollSeen = [];
  function watchScrollGoals() {
    if (!window.IntersectionObserver) return;
    var els = document.querySelectorAll("[data-cc-scroll]");
    for (var i = 0; i < els.length; i++) {
      (function (el) {
        if (el.__ccWatched) return;
        el.__ccWatched = true;
        var threshold = parseFloat(el.getAttribute("data-cc-scroll-threshold"));
        if (!(threshold >= 0 && threshold <= 1)) threshold = 0.5;
        var delay = parseInt(el.getAttribute("data-cc-scroll-delay") || "0", 10) || 0;
        var timer = null;
        var io = new IntersectionObserver(
          function (entries) {
            entries.forEach(function (entry) {
              var name = el.getAttribute("data-cc-scroll");
              var key = location.pathname + "|" + name;
              if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
                if (scrollSeen.indexOf(key) !== -1) return;
                timer = setTimeout(function () {
                  if (scrollSeen.indexOf(key) !== -1) return;
                  scrollSeen.push(key);
                  window.cc("goal", name, paramsFromData(el, "data-cc-scroll-"));
                  io.disconnect();
                }, delay);
              } else if (timer) {
                clearTimeout(timer);
                timer = null;
              }
            });
          },
          { threshold: [threshold || 0.01] }
        );
        io.observe(el);
      })(els[i]);
    }
  }

  // In-app navigations (Next.js and other SPAs use history.pushState).
  function currentPath() {
    return location.pathname + (hashMode ? location.hash : "");
  }
  var lastPath = currentPath();
  function onNavigate() {
    setTimeout(function () {
      var path = currentPath();
      if (path === lastPath) return;
      lastPath = path;
      scrollSeen = [];
      send("page_view", { spa: true });
      setTimeout(watchScrollGoals, 500);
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
  if (hashMode) window.addEventListener("hashchange", onNavigate);

  // Heartbeat for "live visitors": every 60s while the tab is visible, for up
  // to 30 min after the last real activity. Stores nothing but last-seen.
  setInterval(function () {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastActivity > SESSION_MIN * 60 * 1000) return;
    send("ping");
  }, 60 * 1000);

  send("page_view");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchScrollGoals);
  else watchScrollGoals();
})();
