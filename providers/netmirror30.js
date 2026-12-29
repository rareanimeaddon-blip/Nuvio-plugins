/* __FETCH_RETRY_PRELUDE__ v5 (webOS TV): the TV plugin fetch service
   intermittently returns status-0 transport failures, sometimes in
   host-specific dead windows lasting tens of seconds. Wrap the global
   fetch: retry a rejection or status-0 up to 4 attempts with SHORT
   spin pauses (0.3/0.9/2s, ~3.2s span, no timers exist in the guest).
   Longer window-spanning is left to the chain-retry postlude, which
   re-runs the whole provider chain seconds later. v3's ~31s ladder
   blew the per-provider budget on long chains; v4's instant retries
   all landed inside dead windows and regressed medium chains. */
(function () {
  try {
    var cur = (typeof fetch !== "undefined") ? fetch : null;
    if (!cur || cur.__nuvioRetry) return;
    var raw = cur;
    var PAUSES = [300, 900, 2000];
    function spin(ms) { var t = Date.now(); while (Date.now() - t < ms) {} }
    var wrapped = function (url, opts) {
      var tries = 0;
      var attempt = function () {
        tries++;
        return raw(url, opts).then(function (r) {
          if (r && r.status === 0 && tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          return r;
        }, function (e) {
          if (tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          throw e;
        });
      };
      return attempt();
    };
    wrapped.__nuvioRetry = true;
    try { fetch = wrapped; } catch (e) {}
    if (typeof globalThis !== "undefined") { try { globalThis.fetch = wrapped; } catch (e) {} }
  } catch (e) {}
})();

// NetMirror - REPLACED per user direction (2026-10-21)
// v1.3.9 (netmirror29, 2026-12-29): aoneroom subject/download now
// serves a 22s MovieBox "Installation Failed" promo MP4 instead of
// the title (user device screenshot, PHM; proven same placeholder
// for PHM original+Hindi+Tamil+Malayalam+Kannada subjects, Matrix
// and Breaking Bad: resolution 0, duration 23, size 824720,
// macdn.aoneroom.com/other/...). Promo/placeholder downloads are
// filtered (duration <=120s, or resolution 0 + size <2MB, or an
// aoneroom /other/ path) so the chain falls through to the embed /
// NewTV / net52 sources instead of emitting wrong media; a title
// with only promo sources returns 0. Embed rows get the same
// /other/ promo-URL guard. Gate/formatter/order unchanged.
// v1.4.0 (netmirror30, 2026-12-29): zero-stream fix. Aoneroom now
// called exactly like the site player (x-fetch-thief header +
// Bearer data-vip from watch page, no moviebox Origin/Referer -
// that pattern served the promo on device); promo guard kept.
// New dl-links lane (site's own download files, TMDB-keyed):
// smallest 1080/720/480 candidates resolved via go= in parallel,
// direct media rows only (landing hosts dropped). HLS verify
// base net52.cc 301s to net90.cc; unverified slideshow never
// emitted (nmReal guard), verify failure no longer zeroes chain
// before dl-links/embed. Gate/formatter/order unchanged.
// v1.3.7 (netmirror27, 2026-12-24): aoneroom subject/play is dead
// on every origin (403 "invalid request" on moviebox01.com,
// movie-box.co and h5-api.aoneroom.com). The site now plays via
// subject/download on h5-api.aoneroom.com, which only answers with
// a moviebox detail-page Referer (the site's "mb-referer" extension
// adds it; without it hasResource:false). Primary chain switched to
// subject/download with that Referer: free MP4 rows (VIP-locked
// skipped) + captions. Resolve/gate/formatter/fallbacks unchanged.
// v1.3.6 (netmirror26, 2026-12-23): embed/resolve host rotated
// net78.cc (DNS gone, empty replies) -> netmirror.film
// (netmirror.movie 301s there; resolve exact for PHM proven).
// Chain/gate/formatter unchanged.
// v1.3.5 (netmirror25, 2026-12-22): site playback moved. The net78
// embed API now answers mode:"none"/noSource for carried titles
// (PHM/Breaking Bad proven), and the watch page resolves browser-
// primary via /api/aoneroom/resolve (exact title+year+lang ->
// subjectId/detailPath + dub subjects) then direct aoneroom H5
// play. New primary chain mirrors that: resolve (confidence must
// be "exact" and the detailPath slug must match the TMDB title -
// gate v3 honesty kept, Matrix still honestly 0), then subject/play
// on the current H5 origin (moviebox01.com; movie-box.co answers
// PLAY_V2_REQUIRED, kept as second origin) for the original subject
// plus dub subjects (Indian dubs first, cap 6 subjects, sub-only
// variants skipped), each row labelled with its real dub language.
// Embed -> verified NewTV/net52 remain as fallbacks unchanged.
// v1.3.4 (netmirror24, 2026-12-22): audio labels - TYPE=AUDIO
// renditions into the formatter. NewTV/net52 rows reuse the master
// text nmReal already fetches (no extra fetch for that row); other
// .m3u8 rows get a capped master fetch (max 4 unique, parallel, no
// start past 25s elapsed (chain-retry attempts share the 60s kill), row playback headers, fail-open to no
// label). Gate/order/quality unchanged.
// v1.3.2 (netmirror22, 2026-12-06): embed API now gates behind a
// per-title token (needToken) — mint it from the watch page (data-et)
// and send &et= on the embed call (see nmEmbedToken). Otherwise as
// v1.3.0 (netmirror20, 2026-11-28): embed host rotated net27.cc ->
// net78.cc (net27 is a retired domain, 522 after a 22s hang); movies
// try the embed FIRST (1 fetch, no session) and return its rows at
// once; when verification fails the HLS chains are skipped outright
// (unverified they return 0 kept rows) instead of burning ~15s.
// Infinite Subtitles addon-only attach (osAttachSubtitles);
// own captions kept, addon subtitle overwrites on a release-fit hit. with the
// community build the user supplied and device-verified for playback
// (net52.cc mobile chain: verified-cookie session, playlist HLS with
// WebView playback headers). Adaptations for this plugin only:
// timer-free delay, regex host parsing (no new URL), guarded
// String.normalize, v5 fetch prelude + chain-retry postlude.
/**
 * netmirror - Built from src/netmirror/
 * Generated: 2026-09-26T18:41:31.637Z
 */
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};

// src/netmirror/constants.js
var TMDB_API_KEY = "1865f43a0549ca50d341dd9ab8b29f49";
var PLATFORM_MAP = {
  netflix: {
    ott: "nf",
    search: "/mobile/search.php",
    post: "/mobile/post.php",
    episodes: "/mobile/episodes.php",
    playlist: "/mobile/playlist.php",
    img: "poster/v",
    epImg: "epimg/150"
  },
  primevideo: {
    ott: "pv",
    search: "/mobile/pv/search.php",
    post: "/mobile/pv/post.php",
    episodes: "/mobile/pv/episodes.php",
    playlist: "/mobile/pv/playlist.php",
    img: "pv/v",
    epImg: "pvepimg"
  },
  hotstar: {
    ott: "hs",
    search: "/mobile/hs/search.php",
    post: "/mobile/hs/post.php",
    episodes: "/mobile/hs/episodes.php",
    playlist: "/mobile/hs/playlist.php",
    img: "hs/v",
    epImg: "hsepimg"
  },
  disney: {
    ott: "hs",
    search: "/mobile/hs/search.php",
    post: "/mobile/hs/post.php",
    episodes: "/mobile/hs/episodes.php",
    playlist: "/mobile/hs/playlist.php",
    img: "hs/v",
    epImg: "hsepimg"
  }
};
var BASE_HEADERS = {
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
  "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
  "Cache-Control": "max-age=0",
  "Connection": "keep-alive",
  "sec-ch-ua": '"Not(A:Brand";v="8", "Chromium";v="144", "Android WebView";v="144"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Android"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
  "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 5 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/144.0.7559.132 Safari/537.36 /OS.Gatu v3.0",
  "X-Requested-With": "XMLHttpRequest"
};

// src/netmirror/utils.js
var COOKIE_TTL = 54e6;
var VERIFY_ATTEMPTS = 3;
var VERIFY_DELAY = 3e3; // netmirror20 (2026-11-28): was 1e4. The 10s
// spins made a failed verify cost 30s and pushed the whole chain to
// 59-78s, past the 60s device budget — Matrix timed out even on the
// run where verify completed. 3s keeps 3 attempts in ~9s; verify is
// flaky either way (1 success in 3 runs at 10s), so the shorter budget
// is worth the faster chain.
var VERIFY_FAIL_TTL = 300000;
var verifyFailedAt = 0;
var APP_USER_AGENT = "Mozilla/5.0 (Linux; Android 12; RMX2117 Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/147.0.7727.55 Mobile Safari/537.36 /OS.Gatu v3.0";
var cookieValue = "";
var cookieTimestamp = 0;
var cookieJar = [];
var delayModeLogged = false;
function hostOf(u) {
  var m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(String(u || ""));
  return m ? m[1].toLowerCase() : "";
}
function setCookieValues(headers) {
  var _a, _b;
  if (!headers)
    return [];
  if (typeof headers.getSetCookie === "function") {
    try {
      return headers.getSetCookie();
    } catch (e) {
    }
  }
  const raw = ((_a = headers.get) == null ? void 0 : _a.call(headers, "set-cookie")) || ((_b = headers.get) == null ? void 0 : _b.call(headers, "Set-Cookie")) || "";
  return raw.split(/,(?=\s*[^;,\s]+=)/g).map((value) => value.trim()).filter(Boolean);
}
function rememberResponseCookies(headers, responseUrl) {
  const host = hostOf(responseUrl);
  for (const raw of setCookieValues(headers)) {
    const pair = raw.split(";", 1)[0];
    const equals = pair.indexOf("=");
    if (equals <= 0)
      continue;
    const name = pair.slice(0, equals).trim();
    const value = pair.slice(equals + 1).trim();
    const domainMatch = raw.match(/(?:^|;)\s*domain=([^;]+)/i);
    const domain = (domainMatch ? domainMatch[1] : host).trim().replace(/^\./, "").toLowerCase();
    const index = cookieJar.findIndex((cookie2) => cookie2.name === name && cookie2.domain === domain);
    if (/max-age\s*=\s*0/i.test(raw) || !value) {
      if (index >= 0)
        cookieJar.splice(index, 1);
      continue;
    }
    const cookie = { name, value, domain };
    if (index >= 0)
      cookieJar[index] = cookie;
    else
      cookieJar.push(cookie);
  }
}
function cookieHeaderFor(url) {
  const host = hostOf(url);
  return cookieJar.filter((cookie) => host === cookie.domain || host.endsWith(`.${cookie.domain}`)).map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}
function request(_0) {
  return __async(this, arguments, function* (url, options = {}) {
    const headers = __spreadValues({}, options.headers || {});
    const cookieHeader = cookieHeaderFor(url);
    if (cookieHeader)
      headers.Cookie = cookieHeader;
    const response = yield fetch(url, __spreadProps(__spreadValues({}, options), { headers }));
    rememberResponseCookies(response.headers, response.url || url);
    return response;
  });
}
function getCookie(name) {
  var _a;
  return ((_a = cookieJar.find((cookie) => cookie.name === name)) == null ? void 0 : _a.value) || "";
}
function logDelayMode(mode) {
  if (delayModeLogged)
    return;
  delayModeLogged = true;
  console.log(`[NetMirror] Delay implementation: ${mode}`);
}
function delay(ms) {
  // Timer-free spin (the TV QuickJS guest has no setTimeout/Atomics);
  // the verification polling below needs real elapsed time to pass.
  var deadline = Date.now() + ms;
  while (Date.now() < deadline) {
  }
  return Promise.resolve();
}
function bypass(mainUrl) {
  return __async(this, null, function* () {
    var _a;
    if (cookieValue && Date.now() - cookieTimestamp < COOKIE_TTL)
      return cookieValue;
    /* 2026-10-24 (netmirror10): when verification cannot complete, do not
       pay the poll cost on every platform - one failed cycle covers the
       whole search for 5 minutes. Unverified search + playlist still
       serve movies (see the post fallback below), so a failed cycle must
       be cheap, not 70s x 4 platforms. */
    if (verifyFailedAt && Date.now() - verifyFailedAt < VERIFY_FAIL_TTL)
      return "";
    const base = String(mainUrl || "https://net52.cc").replace(/\/$/, "");
    const homeUrl = `${base}/mobile/home?app=1`;
    const appHeaders = {
      "User-Agent": APP_USER_AGENT,
      "X-Requested-With": "app.netmirror.netmirrornew"
    };
    try {
      console.log("[NetMirror] Starting mobile cookie verification...");
      cookieJar = [];
      const homeResponse = yield request(homeUrl, { headers: appHeaders });
      const homeHtml = yield homeResponse.text();
      if (!homeResponse.ok)
        throw new Error(`Mobile home returned HTTP ${homeResponse.status}`);
      let addhash = (_a = homeHtml.match(/data-addhash\s*=\s*["']([^"']+)["']/i)) == null ? void 0 : _a[1];
      if (!addhash) {
        // Fallback (2026-11-01): the home response also sets an `addhash`
        // cookie carrying the same token even when the body is cut short
        // by the flaky origin; the cookie value is URL-encoded, decode it.
        // Proven live: a cookie token completes userver + verify2.
        try { addhash = decodeURIComponent(getCookie("addhash") || ""); } catch (e) { addhash = ""; }
      }
      if (!addhash)
        throw new Error("NetMirror mobile home did not provide data-addhash");
      const userverUrl = `https://userver.net52.cc/?hee5=${encodeURIComponent(addhash)}&a=y&t=${Math.random()}`;
      /* The click-registration host is currently dead (connection reset,
         no HTTP response) - without it verify2 can never say "All Done",
         so polling is futile. Fail fast instead of burning the poll
         loop: a thrown or non-2xx userver answer ends verification for
         this search. A 2xx answer still proceeds to the poll loop, so a
         recovered userver resumes normal verification. */
      let userverResponse = null;
      try {
        userverResponse = yield request(userverUrl, { headers: appHeaders });
      } catch (e) {
        userverResponse = null;
      }
      if (!userverResponse || !userverResponse.ok) {
        verifyFailedAt = Date.now();
        console.log("[NetMirror] Click-registration host unreachable; skipping cookie verification.");
        return "";
      }
      yield userverResponse.text();
      const verifyUrl = `${base}/mobile/verify2.php`;
      const verifyHeaders = {
        "User-Agent": APP_USER_AGENT,
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded"
      };
      for (let attempt = 1; attempt <= VERIFY_ATTEMPTS; attempt++) {
        yield delay(VERIFY_DELAY);
        const response = yield request(verifyUrl, {
          method: "POST",
          headers: verifyHeaders,
          body: `verify=${encodeURIComponent(addhash)}`
        });
        const text = yield response.text();
        let allDone = text.includes('"statusup":"All Done"');
        if (!allDone) {
          try {
            allDone = JSON.parse(text).statusup === "All Done";
          } catch (e) {
          }
        }
        if (!allDone) {
          console.log(`[NetMirror] Cookie verification pending (attempt ${attempt}/${VERIFY_ATTEMPTS}).`);
          continue;
        }
        const verifiedCookie = getCookie("t_hash_t");
        if (!verifiedCookie)
          throw new Error("Verification completed without a t_hash_t cookie");
        cookieValue = verifiedCookie;
        cookieTimestamp = Date.now();
        console.log("[NetMirror] Mobile cookie verified.");
        return cookieValue;
      }
      throw new Error("Mobile verification did not complete; NetMirror may be waiting for an ad click");
    } catch (error) {
      cookieValue = "";
      cookieTimestamp = 0;
      verifyFailedAt = Date.now();
      console.error("[NetMirror] Mobile cookie verification failed:", error.message);
      return "";
    }
  });
}

// src/netmirror/index.js
/* __NETMIRROR11__ (2026-10-24): full remake from the user's Stremio addon
   (Infinite Streams NetMirror provider). Three branches, in order:
   1. net78.cc embed API (TMDB-keyed, no session, no search): direct MP4 +
      resolution variants. This is the addon's primary path. (net27.cc
      was the old host; it is a retired domain now, 522 after a 22s hang.)
   2. NewTV API (discovered via mobidetect* /checknewtv.php token_hash):
      title search -> post -> episodes -> one-time player link. The addon
      takes the FIRST search result; this port applies the house exact
      gate instead (normalized title equality, zero mismatch tolerance).
   3. net52.cc mobile chain (the netmirror10 fallback, kept verbatim):
      verified-cookie session + search/post/playlist. This is the proven
      Matrix path - dropping it would regress Matrix, which the embed API
      does not carry (noSource) and NewTV currently does not serve
      (discovered host answers 403 "Page Not Found" on /newtv/*).
   Playback headers are preserved exactly as the addon ships them
   (embed: Referer videodownloader.site/ + UA; NewTV: player referer + UA;
   net52: the WebView header set). NOTE: the embed file host answers 426
   to datacenter IPs, so sandbox byte-fetching cannot prove playback -
   the device press-play verdict is the playback proof, as always. */
var NM_EMBED_BASE = "https://netmirror.film";
var NM_STREAM_REFERER = "https://videodownloader.site/";
var NM_NEWTV_DOMAINS = ["https://mobiledetects.com", "https://mobiledetect.app", "https://mobidetect.art", "https://mobidetect.cc", "https://mobidetect.click", "https://mobidetect.ink", "https://mobidetect.live", "https://mobidetect.pro", "https://mobidetect.shop", "https://mobidetect.site", "https://mobidetect.space", "https://mobidetect.store", "https://mobidetect.vip", "https://mobidetect.wiki", "https://mobidetect.xyz", "https://mobidetects.art", "https://mobidetects.cc", "https://mobidetects.info", "https://mobidetects.ink", "https://mobidetects.live", "https://mobidetects.pro", "https://mobidetects.store", "https://mobidetects.top", "https://mobidetects.xyz"];
// netmirror20 (2026-11-28): the 9 "mobidetects.*" domains are the app's
// own discovery list (from the NetMirrorTV APK, base64 in its bundle).
// They sit AFTER the 15 known-good ones, so they cost nothing normally
// (nmNewTvApi stops at the first domain that answers) and only get
// tried when all 15 are down — the app's "never down" list. Note: the
// 9 are unconfirmed from the sandbox (DNS resolves, HTTPS times out);
// they may answer on a real device, or be dead — either way they are
// harmless here because they are only reached as a last resort.
var nmResolvedApi = "";
var nmUaIndex = 0;
var nmUaPool = ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0", "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Safari/605.1.15", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"];
function nmNextUA() { return nmUaPool[nmUaIndex++ % nmUaPool.length]; }
function nmNorm(s) { var v = String(s || "").toLowerCase(); try { v = v.normalize("NFD"); } catch (e) {} return v.replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function nmB64Decode(s) { try { if (typeof atob === "function") return atob(s); } catch (e) {} return ""; }
function nmJson(url, headers) {
  return fetch(url, { headers: headers || {} }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).catch(function () { return null; });
}
// netmirror21 (2026-12-06): the embed API now gates behind a per-title
// token (bare calls answer {"ok":false,"needToken":true} for every title
// since ~Dec 5). The site's own watch page bakes the token in as
// data-et; the embed call needs &et=<token> (et alone suffices, no
// sid/dp needed — proven live: PHM + BB return streams, Matrix stays
// an honest noSource 0). The token is per-title and stable across page
// loads, but it is fetched fresh from the watch page on every title so
// a rotation heals itself on the next chain retry.
function nmEmbedToken(tmdbId, mediaType, season, episode) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var url = NM_EMBED_BASE + "/watch-tmdb/" + tmdbId + "?type=" + type + (type === "tv" ? ("&se=" + (season || 1) + "&ep=" + (episode || 1)) : "");
  return fetch(url, { "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Referer": NM_EMBED_BASE + "/", "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" }).then(function (r) {
    if (!r.ok) return "";
    return r.text();
  }).then(function (html) {
    if (!html) return "";
    var m = html.match(/data-et="([^"]+)"/);
    return m ? m[1] : "";
  }).catch(function () { return ""; });
}
/* Audio labels (2026-12-22): reuse nmReal master text where present; capped fetch otherwise.
   Parse every #EXT-X-MEDIA:TYPE=AUDIO rendition (MultiMovies pilot
   pattern): label = NAME when meaningful, else LANGUAGE name, 5.1/7.1
   from CHANNELS, deduped, capped 16. Muxed masters with no TYPE=AUDIO
   lines yield [] - never invent a language. Label-only. */
var nmAudioLangs = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function nmParseMasterAudio(text) {
  var out = [], seen = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length && out.length < 16; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") !== 0) continue;
    if (!/TYPE=AUDIO(,|$)/.test(line)) continue;
    var nm = /NAME="([^"]+)"/.exec(line);
    var name = nm ? nm[1].trim() : "";
    var lm = /LANGUAGE="([^"]+)"/.exec(line);
    var code = lm ? lm[1].toLowerCase().split(/[^a-z]+/)[0] : "";
    var label = "";
    if (name && !/^(audio|default|track|und|unknown|main|stereo|surround)[\s\d]*$/i.test(name)) label = nmAudioLangs[name.toLowerCase()] || name;
    else if (nmAudioLangs[code]) label = nmAudioLangs[code];
    else if (name) label = name;
    if (!label) continue;
    var ch = /CHANNELS="(\d+)"/.exec(line);
    if (ch && ch[1] === "6" && label.indexOf("5.1") === -1) label += " 5.1";
    else if (ch && ch[1] === "8" && label.indexOf("7.1") === -1) label += " 7.1";
    var key = label.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(label);
  }
  return out;
}
/* Capped master fetch for audio labels only: .m3u8 URLs only, no start
   past the deadline, fail-open to [] (no label) on any error. */
function nmFetchMasterAudio(url, headers, t0, deadlineMs) {
  if (!url || String(url).toLowerCase().indexOf(".m3u8") === -1) return Promise.resolve([]);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) return Promise.resolve([]);
  try {
    return fetch(url, { headers: headers || {} }).then(function (r) {
      return r && r.ok ? r.text() : "";
    }).then(function (t) {
      return t && t.indexOf("#EXTM3U") !== -1 ? nmParseMasterAudio(t) : [];
    }).catch(function () { return []; });
  } catch (e) { return Promise.resolve([]); }
}
function nmApplyAudio(row, labels) {
  try {
    var o = {}, k;
    for (k in row._nmFmt) o[k] = row._nmFmt[k];
    o.audio = labels;
    row.size = formatStreamSize(o);
  } catch (e) {}
}
/* Capped parallel enrich: at most `cap` unique .m3u8 masters fetched,
   none started past the deadline, fail-open (rows keep no audio line).
   Internal formatter params are stripped on every path. Row order,
   quality and URLs are untouched. */
function nmEnrichAudio(rows, t0, cap, deadlineMs, fallbackHeaders) {
  rows = rows || [];
  var groups = {}, order = [];
  rows.forEach(function (row) {
    if (!row || !row._nmFmt) return;
    if (row._nmAudioLabels && row._nmAudioLabels.length) { nmApplyAudio(row, row._nmAudioLabels); return; }
    if (!row.url || String(row.url).toLowerCase().indexOf(".m3u8") === -1) return;
    if (!groups[row.url]) { groups[row.url] = []; order.push(row.url); }
    groups[row.url].push(row);
  });
  var urls = order.slice(0, cap);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) urls = [];
  var jobs = urls.map(function (url) {
    var row0 = groups[url][0];
    return nmFetchMasterAudio(url, row0.headers || fallbackHeaders, t0, deadlineMs).then(function (labels) {
      if (labels && labels.length) groups[url].forEach(function (row) { nmApplyAudio(row, labels); });
    });
  });
  var strip = function () {
    rows.forEach(function (row) { if (row) { delete row._nmFmt; delete row._nmAudioLabels; } });
    return rows;
  };
  return Promise.all(jobs).then(strip, strip);
}
function nmEmbed(tmdbId, mediaType, season, episode, title) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var base = NM_EMBED_BASE + "/api/embed-tmdb/" + tmdbId + (type === "tv" ? ("?type=tv&se=" + (season || 1) + "&ep=" + (episode || 1)) : "");
  return nmEmbedToken(tmdbId, mediaType, season, episode).then(function (tok) {
    var url = base + (tok ? ((base.indexOf("?") === -1 ? "?" : "&") + "et=" + encodeURIComponent(tok)) : "");
    return nmJson(url, { "Accept": "application/json, text/plain, */*", "Referer": NM_EMBED_BASE + "/", "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" }).then(function (d) {
    if (!d || d.ok !== true) return [];
    var headers = { "Referer": NM_STREAM_REFERER, "User-Agent": nmNextUA() };
    var disp = title || "NetMirror";
    // The embed API returns d.captions[] with real subtitle files
    // ({lang, name, url, source}) — the URL is relative
    // (/api/proxy/video?url=...), so prepend NM_EMBED_BASE. Attach in
    // the app's SubtitleDto shape {id, url, lang}. `language` is kept
    // so formatStreamSize still shows the language in the row label.
    var subs = [];
    if (Array.isArray(d.captions)) {
      for (var ci = 0; ci < d.captions.length; ci++) {
        var c = d.captions[ci];
        if (!c || typeof c.url !== "string" || !c.url) continue;
        var curl = c.url;
        if (curl.charAt(0) === "/") curl = NM_EMBED_BASE + curl;
        if (!/^https?:\/\//i.test(curl)) continue;
        var clang = String(c.lang || "en").toLowerCase();
        subs.push({ id: "netmirror-" + clang + "-" + ci, url: curl, lang: clang, label: c.name || c.lang || "Subtitle", language: clang });
      }
    }
    var out = [];
    (d.streams || []).forEach(function (st) {
      if (!st || !st.url) return;
      if (/aoneroom\.com\/other\//i.test(String(st.url))) return;
      var q = st.resolution ? (st.resolution + "p") : "Auto";
      var lbl = formatStreamLabel({ source: "NetMirror", title: title, quality: q,
        season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
        server: "Netflix", url: st.url });
      var nmFmt = { source: "NetMirror", title: title, quality: q,
        season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
        server: "Netflix", subtitles: subs, url: st.url };
      var sz = formatStreamSize(nmFmt);
      var row = { name: "NetMirror", title: "NetMirror", size: sz, url: st.url, quality: q, headers: headers, _releaseTitle: (title || "NetMirror") + " " + q, _nmFmt: nmFmt };
      if (subs.length) row.subtitles = subs;
      out.push(row);
    });
    if (out.length) return out;
    if (d.mp4 && !/aoneroom\.com\/other\//i.test(String(d.mp4))) {
      var mlbl = formatStreamLabel({ source: "NetMirror", title: title, quality: "Auto",
        season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
        server: "Netflix", url: d.mp4 });
      var nmMFmt = { source: "NetMirror", title: title, quality: "Auto",
        season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
        server: "Netflix", subtitles: subs, url: d.mp4 };
      var msz = formatStreamSize(nmMFmt);
      var mrow = { name: "NetMirror", title: "NetMirror", size: msz, url: d.mp4, quality: "Auto", headers: headers, _releaseTitle: (title || "NetMirror") + " Auto", _nmFmt: nmMFmt };
      if (subs.length) mrow.subtitles = subs;
      return [mrow];
    }
    return [];
    });
  });
}
/* Aoneroom chain (netmirror25, 2026-12-22): the site's current
   Server-1 playback. Resolve is the site's own exact matcher
   (title+year+lang); we additionally require confidence "exact"
   and a detailPath slug matching the TMDB title, so a fuzzy site
   answer can never become a wrong-title row. Play answers on the
   current H5 origin; the retired origin answers PLAY_V2_REQUIRED,
   so origins are tried in order and only a streams-bearing answer
   counts. Dub subjects are separate subjects per language - rows
   are labelled with the dub's real language, never invented. */
var NM_AONEROOM_ORIGINS = ["https://moviebox01.com", "https://movie-box.co"];
var NM_H5_UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36";
function nmSlugMatches(detailPath, title) {
  var slug = String(detailPath || "").toLowerCase();
  var want = nmNorm(title).replace(/ /g, "-");
  if (!slug || !want) return false;
  if (slug === want || slug.indexOf(want + "-") === 0) return true;
  var noArticle = want.replace(/^(the|a|an)-/, "");
  return noArticle !== want && (slug === noArticle || slug.indexOf(noArticle + "-") === 0);
}
function nmDubAudioLabel(dub) {
  var code = String((dub && dub.lanCode) || "").toLowerCase().split(/[^a-z]+/)[0];
  if (nmAudioLangs[code]) return nmAudioLangs[code];
  var name = String((dub && dub.lanName) || "").replace(/\s+(dub|sub|audio)$/i, "").trim();
  return name || "";
}
function nmDashUrl(signCookie) {
  if (!signCookie) return "";
  var edge = /Edge-Cache-Cookie=urlprefix=([^:;\s]+)/.exec(signCookie);
  if (edge) {
    var dec = nmB64Decode(edge[1].replace(/-/g, "+").replace(/_/g, "/"));
    if (dec) return dec.replace(/\/+$/, "") + "/index.mpd";
  }
  return "";
}
function nmAoneroomPlay(subject, se, ep, title, year, mediaType, season, episode, vip) {
  var sid = String(subject.subjectId || "");
  var dp = String(subject.detailPath || "");
  if (!sid || !dp) return Promise.resolve([]);
  /* v1.3.7: subject/play is dead on every origin (403 "invalid
     request", proven 2026-12-24 on moviebox01.com, movie-box.co and
     h5-api.aoneroom.com). The site now plays via subject/download on
     h5-api.aoneroom.com, and that API only answers with a moviebox
     detail-page Referer (the "mb-referer" browser extension adds it
     on the site; without it hasResource:false, empty downloads).
     Rows are the free MP4 downloads (VIP-locked rows have no URL and
     are skipped) plus the subject's captions. */
  var qs = "subjectId=" + encodeURIComponent(sid) + "&se=" + se + "&ep=" + ep +
    "&detailPath=" + encodeURIComponent(dp);
  var audio = nmDubAudioLabel(subject);
  var oi = 0;
  function attempt() {
    if (oi >= NM_AONEROOM_ORIGINS.length) return Promise.resolve([]);
    var origin = NM_AONEROOM_ORIGINS[oi++];
    var referer = origin + "/movies/" + encodeURIComponent(dp) + "?id=" + encodeURIComponent(sid) +
      "&type=/movie/detail&detailSe=&detailEp=&lang=en";
    var dlHeaders = { "Accept": "application/json", "x-fetch-thief": "everyday ",
      "User-Agent": NM_H5_UA, "Accept-Language": "en-US,en;q=0.9" };
    if (vip) dlHeaders["Authorization"] = "Bearer " + vip;
    return fetch("https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/download?" + qs, {
      headers: dlHeaders
    }).then(function (r) { return r.json(); }).then(function (j) {
      var d = (j && j.data) || {};
      var subs = (Array.isArray(d.captions) ? d.captions : [])
        .filter(function (c) { return c && c.url; })
        .map(function (c) { return { id: String(c.id || c.url), url: String(c.url), lang: String(c.lan || "en") }; });
      var out = [];
      (Array.isArray(d.downloads) ? d.downloads : []).forEach(function (it) {
        if (!it || !it.url || it.vipLocked) return;
        var url = String(it.url);
        /* Promo placeholder guard (netmirror29): subject/download
           currently answers every subject with the same 22s MovieBox
           update clip (duration 23, resolution 0, 824720 bytes,
           macdn.aoneroom.com/other/...). A real movie/episode file
           is never <=120s or <2MB at resolution 0, so drop those
           rows; the caller then falls through to embed/HLS. */
        var durNum = parseInt(it.duration, 10) || 0;
        var byteNum = parseInt(it.size, 10) || 0;
        if (durNum > 0 && durNum <= 120) return;
        if (!(parseInt(it.resolution, 10) || 0) && byteNum > 0 && byteNum < 2097152) return;
        if (/aoneroom\.com\/other\//i.test(url)) return;
        var format = String(it.format || "MP4").toUpperCase();
        var resNum = parseInt(it.resolution, 10) || 0;
        var q = resNum ? (resNum + "p") : "Auto";
        var bytes = parseInt(it.size, 10) || 0;
        var sizeStr = bytes >= 1073741824 ? (Math.round(bytes / 107374182.4) / 10) + " GB"
          : bytes >= 1048576 ? Math.round(bytes / 1048576) + " MB" : "";
        var headers = { "User-Agent": NM_H5_UA, "Accept": "*/*" };
        var fmt = { source: "NetMirror", title: title, year: year, quality: q,
          season: mediaType === "tv" ? season : undefined,
          episode: mediaType === "tv" ? episode : undefined,
          audio: audio ? [audio] : undefined, size: sizeStr || undefined,
          server: "Server 1", url: url };
        var row = { name: "NetMirror", title: "NetMirror", size: formatStreamSize(fmt),
          url: url, quality: q, headers: headers,
          _releaseTitle: (title || "NetMirror") + " " + q + (it.codecName ? " " + it.codecName : ""),
          _nmFmt: fmt };
        if (subs.length) row.subtitles = subs;
        out.push(row);
      });
      /* Downloads present but every row filtered (promo/VIP): the
         second origin hits the same API and answers identically
         (proven 2026-12-29), so do not burn a second round per
         subject. Retry only on a truly empty downloads list. */
      if (out.length) return out;
      if (Array.isArray(d.downloads) && d.downloads.length) return [];
      return attempt();
    }).catch(function () { return attempt(); });
  }
  return attempt();
}
function nmAoneroom(title, year, lang, mediaType, season, episode, tmdbId) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var url = NM_EMBED_BASE + "/api/aoneroom/resolve?type=" + type +
    "&title=" + encodeURIComponent(title) +
    (year ? "&year=" + encodeURIComponent(year) : "") +
    "&lang=" + encodeURIComponent(lang || "en");
  var vipP = tmdbId ? fetch(NM_EMBED_BASE + "/watch-tmdb/" + tmdbId + "?type=" + type +
    (type === "tv" ? ("&se=" + (season || 1) + "&ep=" + (episode || 1)) : ""),
    { headers: { "Accept": "text/html", "Referer": NM_EMBED_BASE + "/", "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" } })
    .then(function (r) { return r.ok ? r.text() : ""; })
    .then(function (h) { var m = /data-vip="([^"]+)"/.exec(h || ""); return m ? m[1].trim() : ""; })
    .catch(function () { return ""; }) : Promise.resolve("");
  return nmJson(url, { "Accept": "application/json, text/plain, */*",
    "Referer": NM_EMBED_BASE + "/", "User-Agent": nmNextUA(),
    "Accept-Language": "en-US,en;q=0.9" }).then(function (r) {
    if (!r || r.ok !== true || !r.subjectId || !r.detailPath) return [];
    if (r.confidence && String(r.confidence).toLowerCase() !== "exact") return [];
    if (!nmSlugMatches(r.detailPath, title)) return [];
    var dubs = Array.isArray(r.dubs) ? r.dubs : [];
    var original = null;
    var dubList = [];
    dubs.forEach(function (d) {
      if (!d || !d.subjectId || !d.detailPath) return;
      if (String(d.subjectId) === String(r.subjectId)) { original = d; return; }
      if (/\bsub$/i.test(String(d.lanName || "").trim())) return;
      dubList.push(d);
    });
    if (!original) original = { subjectId: r.subjectId, detailPath: r.detailPath, lanName: "Original Audio", lanCode: lang || "en" };
    var priority = ["hi", "ta", "te", "ml", "kn", "bn", "pa", "mr", "ur"];
    dubList.sort(function (a, b) {
      var pa = priority.indexOf(String(a.lanCode || "").toLowerCase());
      var pb = priority.indexOf(String(b.lanCode || "").toLowerCase());
      return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
    });
    var subjects = [original].concat(dubList.slice(0, 5));
    var se = mediaType === "tv" ? (season || 1) : 0;
    var ep = mediaType === "tv" ? (episode || 1) : 0;
    /* Probe original + top dub first (netmirror29): the promo
       placeholder is served identically for every subject (proven
       PHM original/Hindi/Tamil/Malayalam/Kannada), so when both
       probes yield no real rows, probing the remaining dubs only
       burns the 60s budget before the embed/HLS fallback. When
       either probe returns real rows, fetch the rest as before. */
    var probe = subjects.slice(0, 2);
    var rest = subjects.slice(2);
    function fetchSubjects(list) {
      return vipP.then(function (vip) {
        return Promise.all(list.map(function (s) {
          return nmAoneroomPlay(s, se, ep, title, year, mediaType, season, episode, vip)
            .catch(function () { return []; });
        }));
      });
    }
    return fetchSubjects(probe).then(function (probeRows) {
      var any = probeRows.some(function (rows) { return rows && rows.length; });
      if (!any || !rest.length) return probeRows;
      return fetchSubjects(rest).then(function (restRows) {
        return probeRows.concat(restRows);
      });
    }).then(function (perSubject) {
      var out = [], seen = {};
      perSubject.forEach(function (rows) {
        (rows || []).forEach(function (row) {
          if (!row || !row.url || seen[row.url]) return;
          seen[row.url] = 1;
          out.push(row);
        });
      });
      return out.slice(0, 40);
    });
  }).catch(function () { return []; });
}
/* dl-links lane (netmirror30): the site's own download files,
   TMDB-keyed (exact by construction; bogus id answers 0 links).
   Candidates: smallest files at 1080/720/480 (+ one 4K), resolved
   via go= in parallel; only direct media URLs kept (hubcloud /
   landing hosts dropped). Audio labels come from the link's own
   lang field, never invented. */
function nmDlSizeMb(size) {
  var m = /([\d.]+)\s*(GB|MB)/i.exec(String(size || ""));
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function nmDlLinks(tmdbId, mediaType, season, episode, title, year) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var url = NM_EMBED_BASE + "/api/dl-links?type=" + type + "&id=" + encodeURIComponent(tmdbId) +
    (type === "tv" ? ("&se=" + (season || 1) + "&ep=" + (episode || 1)) : "");
  var hdrs = { "Accept": "application/json", "Referer": NM_EMBED_BASE + "/watch-tmdb/" + tmdbId + "?type=" + type,
    "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" };
  return nmJson(url, hdrs).then(function (d) {
    var links = (d && d.ok && Array.isArray(d.links)) ? d.links.filter(function (l) { return l && l.k && l.q; }) : [];
    if (!links.length) return [];
    function pick(qre, n) {
      return links.filter(function (l) { return qre.test(String(l.q)); })
        .sort(function (a, b) { return nmDlSizeMb(a.size) - nmDlSizeMb(b.size); }).slice(0, n);
    }
    var cands = pick(/1080/, 3).concat(pick(/720/, 3), pick(/480/, 1));
    return Promise.all(cands.map(function (l) {
      return nmJson(NM_EMBED_BASE + "/api/dl-links?go=" + encodeURIComponent(l.k), hdrs)
        .then(function (g) { return { link: l, url: (g && (g.url || g.direct)) || "" }; })
        .catch(function () { return { link: l, url: "" }; });
    })).then(function (resolved) {
      var out = [], seen = {};
      resolved.forEach(function (r) {
        var u = String(r.url || "");
        if (!/^https?:\/\//i.test(u) || seen[u]) return;
        if (/hubcloud\.|hubdrive\.|aoneroom\.com\/other\//i.test(u)) return;
        var path = u.split("?")[0];
        if (!/\.(mkv|mp4|m4v|webm)$/i.test(path) && !/googleusercontent\.com/i.test(u)) return;
        seen[u] = 1;
        var q = /4K/i.test(String(r.link.q)) ? "2160p" : String(r.link.q);
        var audio = String(r.link.lang || "").split(/\s*\+\s*/).filter(Boolean);
        var codec = /hevc|x265/i.test(path) ? " HEVC" : (/x264|h264/i.test(path) ? " x264" : "");
        var fmt = { source: "NetMirror", title: title, year: year, quality: q,
          season: mediaType === "tv" ? season : undefined,
          episode: mediaType === "tv" ? episode : undefined,
          audio: audio.length ? audio : undefined,
          size: r.link.size || undefined, server: "Vault", url: u };
        out.push({ name: "NetMirror", title: "NetMirror", size: formatStreamSize(fmt),
          url: u, quality: q,
          headers: { "User-Agent": nmNextUA(), "Accept": "*/*" },
          _releaseTitle: (title || "NetMirror") + " " + q + codec, _nmFmt: fmt });
      });
      return out.slice(0, 6);
    });
  }).catch(function () { return []; });
}
function nmNewTvApi() {
  if (nmResolvedApi) return Promise.resolve(nmResolvedApi);
  var i = 0;
  function next() {
    if (i >= NM_NEWTV_DOMAINS.length) return Promise.resolve("");
    var dom = NM_NEWTV_DOMAINS[i++];
    return nmJson(dom + "/checknewtv.php", { "Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0", "X-Requested-With": "NetmirrorNewTV v1.0", "Accept": "application/json, text/plain, */*", "Ott": "nf", "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" }).then(function (d) {
      var th = d && d.token_hash;
      var api = th ? nmB64Decode(th).replace(/\/$/, "") : "";
      if (api) { nmResolvedApi = api; return api; }
      return next();
    });
  }
  return next();
}
function nmNewTvHeaders(ott, extra) {
  var h = { "Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0", "X-Requested-With": "NetmirrorNewTV v1.0", "Accept": "application/json, text/plain, */*", "Ott": ott, "User-Agent": nmNextUA(), "Accept-Language": "en-US,en;q=0.9" };
  if (extra) { for (var k in extra) h[k] = extra[k]; }
  return h;
}
function nmParseNum(v) {
  if (v === undefined || v === null) return null;
  var n = parseInt(String(v).replace(/\D/g, ""), 10);
  return isFinite(n) ? n : null;
}
function nmSeasonOf(ep, fallbackSeason) {
  var s = nmParseNum(ep.sNum);
  if (s !== null) return s;
  s = nmParseNum(ep.s);
  if (s !== null) return s;
  if (ep.info) {
    for (var i = 0; i < ep.info.length; i++) {
      var m = /S(\d+)/i.exec(String(ep.info[i]));
      if (m) return parseInt(m[1], 10);
    }
  }
  return fallbackSeason;
}
function nmNewTvEpisode(api, ott, post, season, episode) {
  function findIn(eps) {
    for (var i = 0; i < (eps || []).length; i++) {
      var ep = eps[i];
      if (!ep || !ep.id) continue;
      if (nmSeasonOf(ep, season) === season && nmParseNum(ep.ep !== undefined ? ep.ep : ep.epNum) === episode) return ep.id;
    }
    return null;
  }
  var found = findIn(post.episodes);
  if (found) return Promise.resolve(found);
  var seasons = post.season || [];
  var targetSeasonId = null;
  for (var si = 0; si < seasons.length; si++) {
    var label = seasons[si].s || "";
    var lm = /season\s*(\d+)/i.exec(label);
    var num = lm ? parseInt(lm[1], 10) : (si + 1);
    if (num === season && seasons[si].id) { targetSeasonId = seasons[si].id; break; }
  }
  if (!targetSeasonId) return Promise.resolve(null);
  var page = 1;
  function nextPage() {
    if (page > 10) return Promise.resolve(null);
    var p = page++;
    return nmJson(api + "/newtv/episodes.php?id=" + encodeURIComponent(targetSeasonId) + "&page=" + p, nmNewTvHeaders(ott)).then(function (data) {
      if (!data) return null;
      var f = findIn(data.episodes);
      if (f) return f;
      if (data.nextPageShow === 1) return nextPage();
      return null;
    });
  }
  return nextPage();
}
function nmNewTvPlayer(api, ott, targetId, title, platform, mediaType, season, episode, usertoken) {
  return nmJson(api + "/newtv/player.php?id=" + encodeURIComponent(targetId), nmNewTvHeaders(ott, { "Usertoken": usertoken || "" })).then(function (pl) {
    if (!pl || !pl.video_link) return null;
    var st = String(pl.status || "").toLowerCase();
    if (st !== "ok" && st !== "otp") return null;
    var label = platform === "primevideo" ? "Prime Video" : (platform.charAt(0).toUpperCase() + platform.slice(1));
    var nlbl = formatStreamLabel({ source: "NetMirror", title: title, quality: "Auto",
      season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
      server: label, url: pl.video_link });
    var nmNFmt = { source: "NetMirror", title: title, quality: "Auto",
      season: mediaType === "tv" ? season : undefined, episode: mediaType === "tv" ? episode : undefined,
      server: label, url: pl.video_link };
    var nsz = formatStreamSize(nmNFmt);
    return { name: "NetMirror", title: "NetMirror", size: nsz, url: pl.video_link, quality: "Auto", headers: { "Referer": pl.referer || api, "User-Agent": nmNextUA() }, _releaseTitle: (title || "NetMirror") + " Auto", _nmFmt: nmNFmt };
  });
}
function nmNewTvPlatform(api, platform, ott, title, mediaType, season, episode, usertoken) {
  return nmJson(api + "/newtv/search.php?s=" + encodeURIComponent(title), nmNewTvHeaders(ott)).then(function (sd) {
    var results = (sd && sd.searchResult) || [];
    var wanted = nmNorm(title);
    var exact = results.filter(function (it) { return it && it.id && nmNorm(it.t || it.title) === wanted; });
    if (!exact.length) return [];
    var j = 0;
    function attempt() {
      if (j >= Math.min(exact.length, 3)) return Promise.resolve([]);
      var id = exact[j++].id;
      return nmJson(api + "/newtv/post.php?id=" + encodeURIComponent(id), nmNewTvHeaders(ott, { "Lastep": "", "Usertoken": usertoken || "" })).then(function (post) {
        if (!post) return attempt();
        if (mediaType === "tv") {
          return nmNewTvEpisode(api, ott, post, season, episode).then(function (epId) {
            if (!epId) return attempt();
            return nmNewTvPlayer(api, ott, epId, title, platform, mediaType, season, episode, usertoken).then(function (st) { return st ? [st] : attempt(); });
          });
        }
        if (post.type === "t" || ((post.episodes || []).filter(Boolean).length > 0)) return attempt();
        var targetId = post.main_id || id;
        return nmNewTvPlayer(api, ott, targetId, title, platform, mediaType, season, episode, usertoken).then(function (st) { return st ? [st] : attempt(); });
      });
    }
    return attempt();
  });
}
function nmNewTvAll(title, mediaType, season, episode, preferred, usertoken) {
  return nmNewTvApi().then(function (api) {
    if (!api) return [];
    var plats = [["netflix", "nf"], ["primevideo", "pv"], ["hotstar", "hs"]];
    if (preferred && preferred !== "all") {
      var want = preferred === "disney" ? "hotstar" : preferred;
      plats.sort(function (a, b) { return (a[0] === want ? 0 : 1) - (b[0] === want ? 0 : 1); });
    }
    var out = [], k = 0;
    function nextPlat() {
      if (k >= plats.length) return out;
      if (out.length) return out;
      var p = plats[k++];
      return nmNewTvPlatform(api, p[0], p[1], title, mediaType, season, episode, usertoken).then(function (ss) {
        return nmReal(ss).then(function (kept) {
          (kept || []).forEach(function (s) { out.push(s); });
          return nextPlat();
        });
      });
    }
    return nextPlat();
  });
}
/* Fake/removed guard (netmirror16, 2026-11-01): extends the netmirror12
   net52 guard to EVERY HLS result (NewTV + net52). Unverified sessions
   serve a STOP slideshow (60 JPEG segments / 599.7s) or full-length
   stills, and deleted titles serve a "File Has been Removed" playlist -
   all three are dropped ONLY when positively identified. Fetch failures
   and the "Only Valid Users Allowed" auth page FAIL OPEN (streams kept):
   the auth page is a sandbox-egress artifact - the variant session is
   bound to the requesting IP, so it cannot validate from sandbox egress
   but can on a device's stable IP, and the device is the decider. Real
   playlists (.ts segments) pass untouched. */
function nmReal(streams) {
  if (!streams || !streams.length) return Promise.resolve([]);
  var first = streams[0];
  var headers = first.headers || {};
  function isFakeText(t) {
    if (!t) return false;
    if (t.indexOf("File Has been Removed") !== -1) return true;
    var segs = t.split("\n");
    for (var i = 0; i < segs.length; i++) {
      var l = segs[i].trim();
      if (l && l.charAt(0) !== "#" && /\.(jpg|jpeg|png|webp)(\?|#|$)/i.test(l)) return true;
    }
    return false;
  }
  return fetch(first.url, { headers: headers }).then(function (r) { return r.text(); }).then(function (master) {
    // Audio labels: reuse this master fetch (no extra hop). Applied
    // in the getStreams tail enrich; stripped there on every path.
    try { var nmLabels = nmParseMasterAudio(master); if (nmLabels.length) first._nmAudioLabels = nmLabels; } catch (e) {}
    if (master.indexOf("Only Valid Users Allowed") !== -1) return streams;
    var variant = null;
    var lines = master.split("\n");
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].indexOf("#EXT-X-STREAM-INF") === 0) {
        for (var j = i + 1; j < lines.length; j++) {
          var u = (lines[j] || "").trim();
          if (u && u.charAt(0) !== "#") { variant = u; break; }
        }
        break;
      }
    }
    if (!variant) {
      if (isFakeText(master)) return [];
      return streams;
    }
    var vurl = /^https?:\/\//i.test(variant) ? variant : (first.url.split("?")[0].replace(/[^\/]*$/, "") + variant);
    return fetch(vurl, { headers: headers }).then(function (r) { return r.text(); }).then(function (vt) {
      if (vt.indexOf("Only Valid Users Allowed") !== -1) return streams;
      if (isFakeText(vt)) return [];
      return streams;
    }).catch(function () { return streams; });
  }).catch(function () { return streams; });
}
function nmNet52Mobile(title, mediaType, season, episode, preferred) {
  var platforms = ["netflix", "primevideo", "hotstar", "disney"];
  if (preferred && preferred !== "all") {
    platforms = [preferred].concat(platforms.filter(function (p) { return p !== preferred; }));
  }
  var k = 0;
  function nextPlat() {
    if (k >= platforms.length) return Promise.resolve([]);
    var key = platforms[k++];
    return Promise.resolve().then(function () { return fetchFromPlatform(key, title, mediaType, season, episode); }).then(function (streams) {
      if (streams && streams.length) return streams;
      return nextPlat();
    }).catch(function () { return nextPlat(); });
  }
  return nextPlat();
}
// __STREAM_LABEL_FORMATTER__ v2: one-line emoji label for every stream.
// Movie:  🎬 <Title> • 📺 <Quality> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Series: 🎬 <Title> • 📺 <Quality> • 📂 Season <N> • 🎞️ Episode <N> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Segments with no data are omitted, except Quality (always shown, "Unknown" fallback).
// Server = explicit server label when the provider knows one, else the stream URL's hostname.
// Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamLabel(o) {
  try {
    o = o || {};
    var parts = [];
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", spa: "Spanish", fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German",
        it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ru: "Russian", rus: "Russian",
        ar: "Arabic", ara: "Arabic", bn: "Bengali", ben: "Bengali", zh: "Chinese", chi: "Chinese", zho: "Chinese",
        ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu",
        ml: "Malayalam", mal: "Malayalam", mr: "Marathi", mar: "Marathi", pa: "Punjabi", pan: "Punjabi",
        ur: "Urdu", urd: "Urdu", id: "Indonesian", ind: "Indonesian", ms: "Malay", msa: "Malay", vi: "Vietnamese",
        vie: "Vietnamese", th: "Thai", tha: "Thai", tl: "Filipino", fil: "Filipino", nl: "Dutch", nld: "Dutch",
        sv: "Swedish", swe: "Swedish", da: "Danish", dan: "Danish", fi: "Finnish", fin: "Finnish",
        no: "Norwegian", nor: "Norwegian", pl: "Polish", pol: "Polish", tr: "Turkish", tur: "Turkish",
        uk: "Ukrainian", ukr: "Ukrainian", cs: "Czech", ces: "Czech", cze: "Czech", el: "Greek", ell: "Greek",
        he: "Hebrew", heb: "Hebrew", ro: "Romanian", ron: "Romanian", rum: "Romanian", hu: "Hungarian", hun: "Hungarian", arabic: "Arabic", bengali: "Bengali", chinese: "Chinese", filipino: "Filipino", indonesian: "Indonesian", portuguese: "Portuguese", russian: "Russian", urdu: "Urdu", spanish: "Spanish", french: "French", german: "German", italian: "Italian", japanese: "Japanese", korean: "Korean", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", marathi: "Marathi", punjabi: "Punjabi", vietnamese: "Vietnamese", thai: "Thai", dutch: "Dutch", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian", polish: "Polish", turkish: "Turkish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", malay: "Malay" };
      if (map[k]) return map[k];
      return str(v);
    }
    var title = str(o.title);
    if (title) parts.push("🎬 " + title);
    var q = str(o.quality);
    if (!q || q.toLowerCase() === "unknown") q = "Unknown";
    parts.push("📺 " + q);
    if (o.season !== undefined && o.season !== null && String(o.season) !== "") parts.push("📂 Season " + o.season);
    if (o.episode !== undefined && o.episode !== null && String(o.episode) !== "") parts.push("🎞️ Episode " + o.episode);
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") parts.push("🔊 " + audio);
    var subs = o.subtitles;
    var langs = [];
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var lg = (subs[i] && typeof subs[i] === "object") ? (subs[i].language || subs[i].name) : subs[i];
        lg = langName(lg);
        if (lg && langs.indexOf(lg) === -1) langs.push(lg);
      }
    } else if (typeof subs === "string" && str(subs)) { langs = [langName(subs)]; }
    if (langs.length) {
      var shown = langs.slice(0, 3).join(", ");
      if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
      parts.push("💬 " + shown);
    }
    var size = str(o.size);
    if (size) parts.push("📦 " + size);
    var extra = str(o.extra);
    if (extra) parts.push(extra);
    var src = str(o.source) || str(o.provider);
    if (src) parts.push("🖥️ " + src);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) parts.push("🗄️ " + server);
    return parts.join(" • ");
  } catch (e) {
    try { return (o && (o.source || o.provider) ? String(o.source || o.provider) : "Stream") + " • " + (o && o.quality ? String(o.quality) : "Unknown"); } catch (e2) { return "Stream"; }
  }
}

// __STREAM_LABEL_FORMATTER__ v4 (size): user-spec body — heading is the provider name (in `name`), body is the essential info.
// Body lines: 🎬 Title [(Year)] | 📂 Season N • 🎞️ Episode N (series only) | 💎 Quality | ⏱️ Runtime | 🔊 Audio | 💾 File size | 🗄️ Server | 💬 Subtitles.
// Only lines with data are shown. Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamSize(o) {
  try {
    o = o || {};
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", ru: "Russian",
        ar: "Arabic", bn: "Bengali", zh: "Chinese", ja: "Japanese", ko: "Korean", ta: "Tamil", te: "Telugu",
        ml: "Malayalam", mr: "Marathi", pa: "Punjabi", ur: "Urdu", id: "Indonesian", ms: "Malay",
        vi: "Vietnamese", th: "Thai", tl: "Filipino", nl: "Dutch", sv: "Swedish", da: "Danish",
        fi: "Finnish", no: "Norwegian", pl: "Polish", tr: "Turkish", uk: "Ukrainian", cs: "Czech",
        el: "Greek", he: "Hebrew", ro: "Romanian", hu: "Hungarian" };
      if (map[k]) return map[k];
      return str(v);
    }
    var lines = [];
    var title = str(o.title);
    if (title) {
      var t = "🎬 " + title;
      var year = str(o.year);
      if (year) t += " (" + year + ")";
      lines.push(t);
    }
    if (o.season !== undefined && o.season !== null && String(o.season) !== "" &&
        o.episode !== undefined && o.episode !== null && String(o.episode) !== "")
      lines.push("📂 Season " + o.season + " • 🎞️ Episode " + o.episode);
    var q = str(o.quality);
    if (q && q.toLowerCase() !== "unknown") lines.push("💎 " + q);
    var rt = o.runtime;
    var rtMin = 0;
    if (typeof rt === "number" && rt > 0) rtMin = Math.round(rt);
    else if (typeof rt === "string" && /^\d+$/.test(rt.trim())) rtMin = parseInt(rt.trim(), 10);
    if (rtMin > 0) {
      var rh = Math.floor(rtMin / 60), rm = rtMin % 60;
      lines.push("⏱️ " + (rh > 0 ? rh + "h " + (rm < 10 ? "0" : "") + rm + "m" : rm + "m"));
    }
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") lines.push("🔊 " + audio);
    var size = str(o.size);
    if (size) lines.push("💾 " + size);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) lines.push("🗄️ " + server);
    var subs = o.subtitles;
    var langs = [];
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var lg = (subs[i] && typeof subs[i] === "object") ? (subs[i].language || subs[i].name) : subs[i];
        lg = langName(lg);
        if (lg && langs.indexOf(lg) === -1) langs.push(lg);
      }
    } else if (typeof subs === "string" && str(subs)) { langs = [langName(subs)]; }
    if (langs.length) {
      var shown = langs.slice(0, 3).join(", ");
      if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
      lines.push("💬 " + shown);
    }
    return lines.join("\n");
  } catch (e) { return ""; }
}

// Secret gist holding the user's tokens (same file the showbox/gramcinema
// tokens live in). SCRAPER_SETTINGS always wins; the gist is only read when
// a key is missing from settings. The keys are never in the repo.
var TOKEN_FILE_URL = 'https://gist.githubusercontent.com/rareanimeaddon-blip/6fc363ac74cb8921d61c07a2c6bb59d6/raw/gistfile1.txt';
var _fileTokens = null;
var _fileTokensPromise = null;
function loadTokenFile() {
  if (_fileTokens) return Promise.resolve(_fileTokens);
  if (_fileTokensPromise) return _fileTokensPromise;
  if (!TOKEN_FILE_URL) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  try {
    _fileTokensPromise = fetch(TOKEN_FILE_URL).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) { _fileTokens = j || {}; return _fileTokens; }).catch(function () { _fileTokens = {}; return _fileTokens; });
  } catch (e) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  return _fileTokensPromise;
}
function _setting(cfg, key) {
  try {
    if (cfg && cfg[key]) return String(cfg[key]).trim();
  } catch (e) {}
  return '';
}
function getSubdlKeys(cfg) {
  var k1 = _setting(cfg, 'subdlApiKey');
  var k2 = _setting(cfg, 'subdlApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.subdlApiKey) k1 = String(t.subdlApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.subdlApiKey2) k2 = String(t.subdlApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
function getWyzieKeys(cfg) {
  var k1 = _setting(cfg, 'wyzieApiKey');
  var k2 = _setting(cfg, 'wyzieApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.wyzieApiKey) k1 = String(t.wyzieApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.wyzieApiKey2) k2 = String(t.wyzieApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
// ---- Subtitle addon (Infinite Streams Subtitles, Cloudflare Worker) ----
// The provider asks the addon for this title's subtitles instead of
// calling SubDL/Wyzie/mirror directly. The addon returns its ranked list
// (Sunsync pre-synced first, then SubDL, Wyzie, mirror); the provider
// picks the best match per row with the existing token scorer, so each
// stream carries the subtitle that fits its own release. The addon needs
// the user's keys in the URL config to return SubDL/Wyzie results —
// without them it returns Sunsync + mirror only. Pure-JS base64url
// (no Buffer/btoa in the TV guest); keys are ASCII so one char = one byte.
var ADDON_BASE = 'https://infinite-subtitles.teghvirsingh-work.workers.dev';
function b64urlEncodeAscii(str) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  for (var i = 0; i < str.length; i += 3) {
    var c1 = str.charCodeAt(i) & 255;
    var c2 = (i + 1 < str.length) ? str.charCodeAt(i + 1) & 255 : NaN;
    var c3 = (i + 2 < str.length) ? str.charCodeAt(i + 2) & 255 : NaN;
    var n = (c1 << 16) | ((isNaN(c2) ? 0 : c2) << 8) | (isNaN(c3) ? 0 : c3);
    out += chars[(n >>> 18) & 63] + chars[(n >>> 12) & 63] + (isNaN(c2) ? '=' : chars[(n >>> 6) & 63]) + (isNaN(c3) ? '=' : chars[n & 63]);
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function addonConfigStr(sdKeys, wzKeys) {
  var o = {};
  if (sdKeys && sdKeys[0]) o.s = sdKeys[0];
  if (sdKeys && sdKeys[1] && sdKeys[1] !== sdKeys[0]) o.s2 = sdKeys[1];
  if (wzKeys && wzKeys[0]) o.w = wzKeys[0];
  if (wzKeys && wzKeys[1] && wzKeys[1] !== wzKeys[0]) o.w2 = wzKeys[1];
  var has = o.s || o.s2 || o.w || o.w2;
  if (!has) return '';
  return b64urlEncodeAscii(JSON.stringify(o));
}
// One addon call per title; returns the addon's ranked English subtitles
// as {id, url, release} for the per-row matcher. [] on any failure.
function addonSubs(imdbId, isSeries, season, episode, cfg) {
  return Promise.all([getSubdlKeys(cfg), getWyzieKeys(cfg)]).then(function (ks) {
    var cfgStr = addonConfigStr(ks[0], ks[1]);
    var path = isSeries
      ? '/subtitles/series/' + imdbId + ':' + season + ':' + episode + '.json'
      : '/subtitles/movie/' + imdbId + '.json';
    var url = ADDON_BASE + (cfgStr ? '/' + cfgStr : '') + path;
    return fetch(url).then(function (r) {
      if (!r.ok) return [];
      return r.json();
    }).then(function (j) {
      var list = (j && j.subtitles) || [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i] || {};
        var lang = String(it.lang || '').toLowerCase();
        if (lang !== 'en' && lang !== 'eng') continue;
        var u2 = it.url || '';
        if (u2.indexOf('https://') !== 0) continue;
        var rel = it.movieReleaseName || it.subtitleFileName || '';
        if (!rel) continue;
        out.push({ id: it.id, url: u2, release: rel });
      }
      return out;
    }).catch(function () { return []; });
  }).catch(function () { return []; });
}
function osTokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (t) { return t.length > 0; });
}
function osGroup(name) {
  var s = String(name || '');
  // Last parenthesised chunk that is NOT just a year (e.g. "(2026)") — the
  // year is not a release group, and treating it as one makes every
  // same-year release "match" (+4). Skip pure years / pure numbers.
  var groups = s.match(/\(([^)]+)\)/g) || [];
  for (var gi = groups.length - 1; gi >= 0; gi--) {
    var g = groups[gi].replace(/[()]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s*4khdhub\s*$/, '').trim();
    if (!g) continue;
    if (/^\d{4}$/.test(g) || /^\d+$/.test(g)) continue;
    return g;
  }
  var m = s.match(/[-.]([A-Za-z][A-Za-z0-9]{1,})\s*$/);
  if (m) return m[1].toLowerCase();
  return '';
}
function osReleaseFeatures(name) {
  var toks = osTokens(name);
  var set = {};
  for (var i = 0; i < toks.length; i++) set[toks[i]] = true;
  var squashed = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  var source = '';
  if (squashed.indexOf('bluray') !== -1) source = 'bluray';
  else if (squashed.indexOf('webdl') !== -1) source = 'webdl';
  else if (squashed.indexOf('webrip') !== -1) source = 'webrip';
  else if (squashed.indexOf('hdtv') !== -1) source = 'hdtv';
  else if (squashed.indexOf('dvdrip') !== -1) source = 'dvdrip';
  else if (set['ts'] || set['telesync']) source = 'ts';
  return {
    group: osGroup(name),
    source: source,
    res: set['2160p'] ? '2160p' : set['1080p'] ? '1080p' : set['720p'] ? '720p' : set['480p'] ? '480p' : '',
    codec: (set['x265'] || set['hevc'] || squashed.indexOf('h265') !== -1) ? 'hevc' : (set['x264'] || set['avc'] || squashed.indexOf('h264') !== -1) ? 'avc' : '',
    imax: !!set['imax'],
    remux: !!set['remux']
  };
}
function osScore(fileF, subF) {
  var s = 0;
  if (fileF.group && subF.group && fileF.group === subF.group) s += 4;
  else if (fileF.group && subF.group) {
    var fg = fileF.group.split(' '), sg = subF.group.split(' ');
    for (var i = 0; i < fg.length; i++) { if (sg.indexOf(fg[i]) !== -1) { s += 2; break; } }
  }
  if (fileF.source && fileF.source === subF.source) s += 2;
  if (fileF.res && fileF.res === subF.res) s += 1;
  if (fileF.codec && fileF.codec === subF.codec) s += 1;
  if (fileF.imax && subF.imax) s += 1;
  if (fileF.remux && subF.remux) s += 1;
  return s;
}
function osBestMatch(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sc = osScore(ff, osReleaseFeatures(subs[k].release));
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  return (best && bestScore >= 4) ? best : null;
}
// Best subtitle by release fit, with no threshold — returns {sub, score}.
// Used as the fallback when osBestMatch finds nothing: the highest-scoring
// subtitle for this row's release (same resolution class at least) is
// far better than the addon's top-ranked one, which is ranked by source
// quality, not by how well it fits this row. A BluRay-synced subtitle on
// a CAM row scores 0 here and is never picked.
function osBestAny(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  if (!best) return null;
  return { sub: best, score: bestScore };
}
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
  // Subtitles come ONLY from the Infinite Subtitles addon. One addon call
  // per title; the best subtitle for each row’s own release is attached
  // automatically. No direct SubDL/Wyzie/mirror calls from this provider.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
    var cleanup = function () {
      for (var c = 0; c < rows.length; c++) { try { delete rows[c]._rel; delete rows[c]._releaseTitle; } catch (e) {} }
      return rows;
    };
    var prep = function () {
      for (var i = 0; i < rows.length; i++) {
        var rel = rows[i]._releaseTitle || '';
        if (!rel && rows[i].url) {
          try { rel = decodeURIComponent(String(rows[i].url).split('/').pop() || '').replace(/.[^.]+$/, ''); } catch (e) {}
        }
        rows[i]._rel = rel;
      }
    };
    prep();
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
      for (var i = 0; i < rows.length; i++) {
        var hit = osBestMatch(rows[i]._rel, adSubs);
        if (!hit) {
          var any = osBestAny(rows[i]._rel, adSubs);
          if (any && any.score >= 1) hit = any.sub;
        }
        if (!hit && adSubs.length) {
          // No release fit at all (e.g. a 480p row when the addon only has
          // 1080p subtitles). The addon only returns subtitles for THIS
          // title, so the top-ranked non-Sunsync one is the right movie —
          // attach it, unless the row is a CAM/TS, where no proper-release
          // subtitle can match the recording's timing.
          var rl = (rows[i]._rel || '').toLowerCase();
          if (rl.indexOf('cam') === -1 && rl.indexOf('ts') === -1) {
            for (var k = 0; k < adSubs.length; k++) {
              var cand = adSubs[k];
              var cid = String(cand.id || '').toLowerCase();
              var crel = String(cand.release || '').toLowerCase();
              if (cid.indexOf('sunsync') === -1 && crel.indexOf('sunsync') === -1) { hit = cand; break; }
            }
          }
        }
        if (hit) rows[i].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
      }
      return cleanup();
    }).catch(function () { return cleanup(); });
  } catch (e) { return Promise.resolve(rows); }
}

// Quality rank (v1.3.3, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function netmirrorQualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (/4k|2160|uhd/.test(s)) return 2160;
  var m = s.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/hd/.test(s)) return 720;
  if (/sd/.test(s)) return 480;
  return 0;
}
// Fire Stick compat (2026-12-24): TV app keeps provider return order,
// phone re-sorts by quality prefix (highest first, unchanged). So return
// stick-playable rows first: 1080p/720p x264, then unknown-codec, then
// HEVC/AV1, 2160p/Original last; smaller file first inside a tier.
// First stick-safe row gets a visible pick label.
function netmirrorStickTier(r) {
  var q = netmirrorQualityRank(r && r.quality);
  var t = String((r && r.quality) || "") + " " + String((r && r.size) || "") + " " + String((r && r.title) || "") + " " + String((r && r.name) || "");
  var heavy = /hevc|x265|h\.?265|av1|10\s*-?bit/i.test(t);
  var light = /x264|h\.?264|\bavc\b/i.test(t);
  var __szm = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*GB/i); if (__szm && parseFloat(__szm[1]) > 10 && q >= 720) return 8;
  if (q >= 2160) return heavy ? 9 : 8;
  if (q >= 1080) return light ? 0 : heavy ? 4 : 2;
  if (q >= 720) return light ? 1 : heavy ? 5 : 3;
  if (q > 0) return 6;
  return 7;
}
function netmirrorStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function netmirrorSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = netmirrorStickTier(a.r) - netmirrorStickTier(b.r);
    if (d !== 0) return d;
    d = netmirrorStickSize(a.r) - netmirrorStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (netmirrorStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function netmirrorPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = netmirrorQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, season, episode) {
  var nmT0 = Date.now();
  var nmImdbId = "";
  var settings = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) || {};
  var preferred = settings.preferredPlatform || "all";
  var tmdbType = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + tmdbType + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=external_ids", {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
      "Accept": "application/json"
    }
  }).then(function (r) { return r.json(); }).catch(function () { return null; }).then(function (tmdbData) {
    nmImdbId = (tmdbData && (tmdbData.imdb_id || (tmdbData.external_ids && tmdbData.external_ids.imdb_id))) || "";
    var title = tmdbData ? (mediaType === "tv" ? tmdbData.name : tmdbData.title) : "";
    var effTitle = title || "";
    var nmYear = tmdbData ? String(tmdbData.release_date || tmdbData.first_air_date || "").slice(0, 4) : "";
    var nmLang = tmdbData ? String(tmdbData.original_language || "en") : "en";
    // netmirror17 (2026-11-01): HLS FIRST for TV. The TV native player
    // stalls on every embed mp4 (proven 480p + 1080p PHM), while the TV
    // has played NetMirror HLS before. Order is now verify -> NewTV ->
    // net52, with embed as the FINAL fallback only (phone keeps its mp4
    // path; gate, formatter, chains untouched). If TMDB gave no title,
    // HLS cannot search, so embed-by-ID stays the path.
    if (!effTitle) return nmEmbed(tmdbId, mediaType, season, episode, effTitle);
      // netmirror20 (2026-11-28): the verify loop usually fails now
      // (verify2 "Waiting for your ads click"), and unverified the HLS
      // chains return 0 kept rows while the whole chain runs 59-78s,
      // past the 60s device budget. Two changes: (1) the embed is tried
      // FIRST for movies AND TV (net78, 1 fetch, no session) and its
      // rows are returned at once — only when the embed has no source
      // (Matrix) do we fall through to verify -> HLS. TV used to be
      // HLS-first (the TV player stalls on embed MP4s, proven
      // 2026-11-01), but the bypass itself now HANGS when net52.cc is
      // slow (observed 2026-11-28: /mobile/home never answers, so the
      // whole provider times out at 60s with 0 rows) — and the user's
      // standing goal is to never miss streams and never hit rate
      // limits, which embed-first serves: 1 fetch instead of ~14, no
      // verify traffic at all when the embed has the title. HLS stays
      // as the fallback when the embed is empty. (2) When verification
      // fails, skip the HLS chains outright and return [] (embed
      // already tried). If a show's embed rows stall on the stick,
      // report it and HLS-first for TV can be revisited.
      // netmirror25: aoneroom chain first (the site's current
      // Server-1 playback); embed/HLS below stay as fallbacks for
      // titles the resolve matcher does not carry.
      return Promise.all([
        nmAoneroom(effTitle, nmYear, nmLang, mediaType, season, episode, tmdbId).catch(function () { return []; }),
        nmDlLinks(tmdbId, mediaType, season, episode, effTitle, nmYear).catch(function () { return []; })
      ]).then(function (both) {
        if (both[0] && both[0].length) return both[0];
        if (both[1] && both[1].length) return both[1];
        return nmEmbed(tmdbId, mediaType, season, episode, effTitle);
      }).then(function (emb) {
        if (emb && emb.length) return emb;
        /* Start-deadline (netmirror29): with promo rows filtered,
           every title now reaches this HLS fallback; its verify
           host can hang on retry and eat the whole 60s phone kill.
           Starting verify+NewTV/net52 past 30s elapsed cannot
           finish inside the budget, so return honest 0 instead. */
        if (Date.now() - nmT0 > 30000) return [];
        // Verify FIRST (netmirror16, 2026-11-01): a verified session is what
        // turns NewTV/net52 playlists from the STOP slideshow into real
        // video. Proven live: userver answers again, verify2 says "All Done"
        // on attempt 2 and mints t_hash_t, and player.php with that token
        // as Usertoken mints a verified video_link. net52 reuses the cached
        // cookie via its own bypass() call, so verification is paid once.
        // When verification fails the chain continues unverified and the
        // guard drops any slideshow/removed results instead of serving them.
        return bypass("https://net90.cc").then(function (verified) {
          // The t_hash_t cookie arrives URL-encoded (%3A); player.php only
          // accepts the decoded (::) form as Usertoken - the encoded form
          // silently returns an unverified ("otp") link. Proven live
          // 2026-11-01: decoded -> "ok" + verified video_link, encoded ->
          // "otp" + plain link. The raw form stays correct for the Cookie
          // header net52 uses, so decode only here, for NewTV.
          try { verified = decodeURIComponent(verified || ""); } catch (e) {}
          if (!verified) return [];
          return nmNewTvAll(effTitle, mediaType, season, episode, preferred, verified).then(function (ntv) {
            if (ntv && ntv.length) return ntv;
            return nmNet52Mobile(effTitle, mediaType, season, episode, preferred).then(function (m) { return nmReal(m); });
          });
        });
      });
  }).then(function (rows) {
    return nmEnrichAudio(rows || [], nmT0, 4, 25000, null);
  }).then(function (rows) {
    if (rows && rows.length) rows = netmirrorSortByQuality(rows);
    return osAttachSubtitles(rows, nmImdbId, mediaType === "tv", season || 1, episode || 1, {
      osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
      subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
      subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
      year: 0
    }).then(netmirrorPrefixQuality);
  }).catch(function () { return []; });
}
function fetchFromPlatform(platformKey, title, mediaType, season, episode) {
  return __async(this, null, function* () {
    const platform = PLATFORM_MAP[platformKey];
    return fetchMobileContent(platformKey, platform, title, mediaType, season, episode);
  });
}
function fetchMobileContent(platformKey, platform, title, mediaType, season, episode) {
  return __async(this, null, function* () {
    var _a, _b;
    const base = "https://net52.cc";
    const cookie = yield bypass(base);
    const settings = globalThis.SCRAPER_SETTINGS || {};
    const cookies = [];
    if (cookie)
      cookies.push(`t_hash_t=${cookie}`);
    cookies.push(`ott=${platform.ott}`);
    if (settings.forceHd !== false)
      cookies.push("hd=on");
    const headers = __spreadProps(__spreadValues({}, BASE_HEADERS), { Cookie: cookies.join("; ") });
    const getJson = (_0, ..._1) => __async(this, [_0, ..._1], function* (url, referer = `${base}/home`, extraHeaders = {}) {
      const response = yield fetch(url, {
        headers: __spreadValues(__spreadProps(__spreadValues({}, headers), { Referer: referer }), extraHeaders)
      });
      if (!response.ok)
        throw new Error(`NetMirror mobile returned HTTP ${response.status}`);
      return response.json();
    });
    const search = yield getJson(`${base}${platform.search}?s=${encodeURIComponent(title)}&t=${Math.floor(Date.now() / 1e3)}`);
    const results = Array.isArray(search.searchResult) ? search.searchResult : [];
    if (!results.length)
      return null;
    const normalize = (value) => { let v = String(value || "").toLowerCase(); try { v = v.normalize("NFD"); } catch (e) {} return v.replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); };
    const wanted = normalize(title);
    // House gate (user rule: exact matches, zero mismatch tolerance):
    // the community build only SORTED by closeness and would fall
    // through to unrelated titles when the exact one yielded nothing -
    // that played the wrong movie on-device. Exact normalized title
    // or nothing.
    const exactResults = results.filter((item) => item && normalize(item.t || item.title) === wanted);
    const wantedSeason = Number(season);
    const wantedEpisode = Number(episode);
    for (const result of exactResults.slice(0, 8)) {
      if (!result.id)
        continue;
      /* 2026-10-24 (netmirror10): the verified-cookie bootstrap is dead -
         net52.cc/mobile/home?app=1 404s, so no t_hash_t can be minted and
         post.php answers {"status":"n","error":"Invalid User"} for every
         title - while the playlist endpoint still serves without the
         cookie. For movies the post step only validated, so fall through
         to the playlist with the search result's own id when post is
         unusable. TV still requires post (episode resolution lives
         there), so it keeps skipping. */
      let post = null;
      try {
        post = yield getJson(`${base}${platform.post}?id=${encodeURIComponent(result.id)}&t=${Math.floor(Date.now() / 1e3)}`);
      } catch (e) {
        post = null;
      }
      const postUsable = post && !(post.status === "n" && post.error);
      let targetId = result.id;
      if (mediaType === "tv") {
        if (!postUsable)
          continue;
        if (post.type !== "t" && !(post.episodes || []).some(Boolean))
          continue;
        let episodeEntry = findMobileEpisode(
          post.episodes,
          wantedSeason,
          wantedEpisode,
          ((_b = (_a = post.season) == null ? void 0 : _a.findIndex((s) => s.selected === true)) != null ? _b : -1) + 1
        );
        const seasonEntry = Array.isArray(post.season) ? post.season.find((s) => Number(String(s.s || "").replace(/\D/g, "")) === wantedSeason) : null;
        if (!episodeEntry && (seasonEntry == null ? void 0 : seasonEntry.id)) {
          let page = 1;
          while (page <= 30) {
            const url = `${base}${platform.episodes}?s=${encodeURIComponent(seasonEntry.id)}&series=${encodeURIComponent(result.id)}&t=${Math.floor(Date.now() / 1e3)}&page=${page}`;
            const data = yield getJson(url);
            episodeEntry = findMobileEpisode(data.episodes, wantedSeason, wantedEpisode, wantedSeason);
            if (episodeEntry || !data.nextPageShow || Number(data.nextPageShow) === 0)
              break;
            page++;
          }
        }
        if (!(episodeEntry == null ? void 0 : episodeEntry.id))
          continue;
        targetId = episodeEntry.id;
      } else if (postUsable && (post.type === "t" || (post.episodes || []).some(Boolean))) {
        continue;
      }
      const playlistUrl = `${base}${platform.playlist}?id=${encodeURIComponent(targetId)}&t=${encodeURIComponent(title)}&tm=${Math.floor(Date.now() / 1e3)}`;
      const playlist = yield getJson(playlistUrl, `${base}/mobile/home?app=1`, {
        "X-Requested-With": "app.netmirror.netmirrornew",
        "Accept": "*/*",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors"
      });
      const entries = Array.isArray(playlist) ? playlist : playlist.playlist || playlist.data || [];
      const streams = [];
      for (const entry of entries) {
        for (const source of entry.sources || []) {
          if (!source.file)
            continue;
          const streamUrl = /^https?:\/\//i.test(source.file) ? source.file : source.file.startsWith("//") ? `https:${source.file}` : `${base}${source.file.startsWith("/") ? "" : "/"}${source.file}`;
          const label = source.label || "Auto";
          const quality = (String(label).match(/\d{3,4}p?/i) || [])[0] || (/full\s*hd/i.test(label) ? "1080p" : /mid\s*hd/i.test(label) ? "720p" : /low\s*hd/i.test(label) ? "480p" : "Auto");
          const playbackHeaders = {
            "Accept": "*/*",
            "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
            "Connection": "keep-alive",
            "Referer": `${base}/mobile/home?app=1`,
            "sec-ch-ua": '"Android WebView";v="149", "Chromium";v="149", "Not)A;Brand";v="24"',
            "sec-ch-ua-mobile": "?0",
            "sec-ch-ua-platform": '"Android"',
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin",
            "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 5 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/149.0.7827.91 Safari/537.36 /OS.Gatu v3.0",
            "X-Requested-With": "app.netmirror.netmirrornew"
          };
          if (settings.forceHd !== false)
            playbackHeaders.Cookie = "hd=on";
          var n52lbl = formatStreamLabel({ source: "NetMirror", title: title, quality: quality,
            season: mediaType === "tv" ? wantedSeason : undefined, episode: mediaType === "tv" ? wantedEpisode : undefined,
            server: platformKey, url: streamUrl });
          var nm52Fmt = { source: "NetMirror", title: title, quality: quality,
            season: mediaType === "tv" ? wantedSeason : undefined, episode: mediaType === "tv" ? wantedEpisode : undefined,
            server: platformKey, url: streamUrl };
          var n52sz = formatStreamSize(nm52Fmt);
          streams.push({
            name: "NetMirror",
            title: "NetMirror",
            size: n52sz,
            url: streamUrl,
            quality,
            headers: playbackHeaders,
            _releaseTitle: (title || "NetMirror") + " " + quality,
            _nmFmt: nm52Fmt
          });
        }
      }
      if (streams.length)
        return streams;
    }
    return null;
  });
}
function findMobileEpisode(episodes, season, episode, fallbackSeason) {
  if (!Array.isArray(episodes))
    return null;
  return episodes.find((item) => {
    if (!item)
      return false;
    const epNumber = Number(String(item.ep || "").replace(/\D/g, ""));
    const seasonNumber = Number(String(item.s || item.sNum || "").replace(/\D/g, "")) || fallbackSeason;
    return epNumber === episode && seasonNumber === season;
  }) || null;
}
function onSettings() {
  return __async(this, null, function* () {
    return [
      { type: "header", label: "Source Selection" },
      {
        type: "select",
        key: "preferredPlatform",
        label: "Preferred Streaming Source",
        description: "Select which platform to try first. If content isn't found, others will be searched as fallback.",
        options: [
          { label: "All Sources (Ordered)", value: "all" },
          { label: "Netflix", value: "netflix" },
          { label: "Prime Video", value: "primevideo" },
          { label: "Hotstar / Disney+", value: "hotstar" }
        ],
        defaultValue: "all"
      },
      { type: "header", label: "Advanced" },
      {
        type: "toggle",
        key: "forceHd",
        label: "Force HD Quality",
        description: "Attempts to force the player into HD mode when possible.",
        defaultValue: true
      }
    ];
  });
}
module.exports = { getStreams, onSettings };

/* __CHAIN_RETRY_POSTLUDE__ v2: in a full TV search, providers die when
   the fetch service drops a hop or sits in a dead window. If a chain
   comes back empty, re-run it - the re-run is naturally spaced by the
   first attempt's own duration, which spans the short windows. Up to
   3 attempts, gated on total elapsed (<20s for #2, <38s for #3) so a
   slow provider never overruns the app budget. */
(function () {
  try {
    var g = (typeof globalThis !== "undefined") ? globalThis : null;
    var orig = null;
    if (typeof module !== "undefined" && module.exports && typeof module.exports.getStreams === "function") orig = module.exports.getStreams;
    else if (g && typeof g.getStreams === "function") orig = g.getStreams;
    if (!orig || orig.__chainRetry) return;
    var wrapped = function () {
      var args = arguments;
      var t0 = Date.now();
      var tries = 0;
      var run = function () {
        tries++;
        return Promise.resolve().then(function () { return orig.apply(null, args); }).then(function (res) {
          var el = Date.now() - t0;
          if (Array.isArray(res) && res.length === 0 && ((tries === 1 && el < 20000) || (tries === 2 && el < 38000))) return run();
          return res;
        }, function () {
          var el = Date.now() - t0;
          if ((tries === 1 && el < 20000) || (tries === 2 && el < 38000)) return run();
          return [];
        });
      };
      return run();
    };
    wrapped.__chainRetry = true;
    if (typeof module !== "undefined" && module.exports) module.exports.getStreams = wrapped;
    if (g) { try { g.getStreams = wrapped; } catch (e) {} }
  } catch (e) {}
})();
