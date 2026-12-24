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

/* VegaMovies - ported 2026-10-23 from the user-supplied CNCVerse
   CloudStream plugin (VegaMoviesProvider_0_ajmy.cs3, logic recovered
   from its DEX). Chain:
   1. Site base: urls.json (SaurabhKaperwan/Utils) key "vegamovies",
      then GET {base}/?re=vg&t=2 and adopt the redirect's origin.
      2026-11-22: the map domain (1vegamovies.shop) stopped serving
      /search.php (404), so when its search matches nothing the chain
      retries the search on the fallback base, which still serves
      search.php and carries the titles. The fallback is search-only:
      vcloud/hubcloud links still resolve through the map's current
      origins. 2026-12-08 (v1.0.7, self-healing): the baked fallback
      (new1.vegamovies.lease) went dead, so the fallback base is now
      resolved live from phisher98's domains.json ("vegamovies" key,
      currently vegamovies.latino), with the baked host as last resort.
   2. Search: GET {base}/search.php?q=<title>&page=1 (Typesense-style
      JSON). Match EXACTLY on the hit's imdb_id vs TMDB external ids;
      title+year gate only as fallback when no hit carries an imdb_id.
   3. Post page: movies take anchors wrapping a dwd-button (nexdrive
      intermediates) -> each nexdrive page lists V-Cloud links.
      Series take per-(season, quality) sections' "Episode Links"
      nexdrive anchors (Batch/Zip skipped) -> the nexdrive page lists
      one V-Cloud link per episode, in order.
   4. VCloud extractor: swap the link's origin for the current one
      from urls.json (key vcloud/hubcloud), GET the page, take the
      download URL from var url = atob(atob('..')) (double base64) or
      var url = '..', GET that page, and map its server buttons:
      FSL / FSLv2 / Mega / Download File -> href as-is; BuzzServer ->
      GET href + "/download", read hx-redirect; "10Gbps" -> follow
      the redirect (resolveFinalUrl); Pixeldrain -> var pxl in the
      page -> /api/file/<id>?download; "link=" hrefs -> the embedded
      target. Gofile buttons are skipped (needs its own API flow).
   Sandbox note: vcloud.* is Cloudflare-challenged from datacenter
   IPs, so the last hop cannot complete from the test sandbox; the
   chain is verified up to the V-Cloud link and runs as-is on-device.
   No timers, no TextEncoder/WebCrypto - TV guest safe. */
var VEGA_URLS_JSON = "https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json";
var VEGA_DOMAINS_JSON = "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json";
var VEGA_FALLBACK_BASE = "https://new1.vegamovies.lease";
var VEGA_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";
var _vegaBase = null;
var _vegaFallbackBase = null;
var _vegaUrlMap = null;
var _vegaDomainsMap = null;

function vegaHeaders(referer) {
  var h = { "User-Agent": VEGA_UA, "Accept": "text/html,application/json,*/*", "Accept-Language": "en-US,en;q=0.9" };
  if (referer) h.Referer = referer;
  return h;
}
// Fast-path budgets (v1.0.10): anchored at getStreams entry. The
// guest has no timers and a microtask poll starves fetch I/O, so
// speed comes only from parallel discovery, ordering/waves, and
// start-deadlines checked between hops (Date.now elapsed);
// essential hops are awaited, optional work is done-flagged.
var VG_T0 = 0;
var _vegaSubsState = null;
function vegaElapsed() { return VG_T0 ? Date.now() - VG_T0 : 0; }
// Done-flag for optional pre-warmed work (subtitle attach): the
// result is applied only if already resolved when rows are ready,
// never awaited.
function vegaDoneFlag(promise, fallback) {
  var state = { done: false, value: fallback };
  Promise.resolve(promise).then(function (v) { state.done = true; state.value = v; },
    function () { state.done = true; });
  return state;
}
// Arrival collector (no timers, no polling): jobs all start as
// before; checked at each settlement, parts kept in job order.
// Abandons pending jobs once enough rows are in hand past a tier
// deadline (opts.rows1/ms1, opts.rows2/ms2), and abandons a single
// pending tail job at opts.emptyTailMs when everything else settled
// empty — a started fetch cannot be timed out in the guest, so the
// only bounds are not starting it or not waiting for it. Structural
// limit: if NO job settles after a deadline, nothing can fire.
function vegaCollect(jobs, opts) {
  opts = opts || {};
  if (!Array.isArray(jobs) || !jobs.length) return Promise.resolve([]);
  return new Promise(function (resolve) {
    var parts = [], settled = [], settledCount = 0, done = false;
    function finish() {
      if (done) return;
      done = true;
      var out = [];
      parts.forEach(function (x) { out = out.concat(Array.isArray(x) ? x : []); });
      resolve(out);
    }
    function check() {
      if (settledCount === jobs.length) return finish();
      var rows = 0;
      parts.forEach(function (x) { if (Array.isArray(x)) rows += x.length; });
      var el = vegaElapsed();
      if (rows > 0 && ((opts.rows1 && rows >= opts.rows1 && el >= opts.ms1) ||
          (opts.rows2 && rows >= opts.rows2 && el >= opts.ms2))) return finish();
      if (rows === 0 && opts.emptyTailMs && jobs.length > 1 &&
          settledCount >= jobs.length - 1 && el >= opts.emptyTailMs) finish();
    }
    jobs.forEach(function (job, idx) {
      Promise.resolve(job).then(function (r) {
        settled[idx] = true; settledCount++;
        parts[idx] = Array.isArray(r) ? r : (r ? [r] : []);
        check();
      }, function () { settled[idx] = true; settledCount++; parts[idx] = []; check(); });
    });
  });
}
// Slow-empty cache: a chain that reached search and still came back
// empty after >=15s (sandbox: vcloud Cloudflare-challenged) is
// remembered 60s so the chain-retry postlude / an immediate reopen
// returns [] instantly instead of re-walking search+nexdrive+vcloud.
// Fast empties are never cached (postlude transient retry preserved).
var _vegaEmptyCache = {};
var _vegaStage = 0;
function vegaText(url, referer) {
  // Essential hop, awaited normally; "" on failure (every caller
  // already treats "" as empty).
  return fetch(url, { headers: vegaHeaders(referer) }).then(function (r) { return r.text(); })
    .then(function (t) { return t || ""; }).catch(function () { return ""; });
}
function vegaOrigin(url) {
  var m = /^(https?:\/\/[^\/]+)/i.exec(url || "");
  return m ? m[1] : "";
}
function vegaDecodeEntities(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
}
function vegaStripTags(s) {
  return vegaDecodeEntities(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
function vegaAnchors(html) {
  var out = [];
  var re = /<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  while ((m = re.exec(html || "")) !== null) {
    out.push({ href: vegaDecodeEntities(m[1]), inner: m[2], text: vegaStripTags(m[2]), index: m.index });
  }
  return out;
}
function vegaHeadings(html) {
  var out = [];
  var re = /<h[235]\b[^>]*>([\s\S]*?)<\/h[235]>/gi;
  var m;
  while ((m = re.exec(html || "")) !== null) {
    out.push({ text: vegaStripTags(m[1]), index: m.index, end: m.index + m[0].length });
  }
  return out;
}
function vegaQualityOf(text) {
  var m = /\b(2160p|1080p|720p|480p|360p)\b/i.exec(text || "");
  if (m) return m[1].toLowerCase();
  if (/4k/i.test(text || "")) return "2160p";
  return "HD";
}
function vegaIndexQuality(text) {
  var m = /(\d{3,4})[pP]/.exec(text || "");
  if (m) return m[1] + "p";
  var low = String(text || "").toLowerCase();
  if (low.indexOf("8k") !== -1) return "4320p";
  if (low.indexOf("4k") !== -1) return "2160p";
  if (low.indexOf("2k") !== -1) return "1440p";
  return null;
}

function vegaTmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=external_ids",
    { headers: { Accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return null;
      var title = j.title || j.name || null;
      var date = j.release_date || j.first_air_date || "";
      var year = /^\d{4}/.test(date) ? parseInt(date.substring(0, 4), 10) : null;
      var imdb = (j.external_ids && j.external_ids.imdb_id) || j.imdb_id || null;
      return title ? { title: title, year: year, imdb: imdb } : null;
    }).catch(function () { return null; }).then(function (m) { return m || null; });
}

function vegaUrlMap() {
  if (_vegaUrlMap) return Promise.resolve(_vegaUrlMap);
  return vegaText(VEGA_URLS_JSON).then(function (txt) {
    var map = {};
    try { map = JSON.parse(txt || "{}") || {}; } catch (e) {}
    _vegaUrlMap = map;
    return map;
  });
}

/* Self-healing (v1.0.7): the search fallback base is resolved live from
   phisher98's domains.json ("vegamovies" key) instead of trusting the
   baked host; the baked host stays as last resort. */
function vegaDomainsMap() {
  if (_vegaDomainsMap) return Promise.resolve(_vegaDomainsMap);
  return vegaText(VEGA_DOMAINS_JSON).then(function (txt) {
    var map = {};
    try { map = JSON.parse(txt || "{}") || {}; } catch (e) {}
    _vegaDomainsMap = map;
    return map;
  });
}

function vegaSiteBase() {
  if (_vegaBase) return Promise.resolve(_vegaBase);
  return vegaUrlMap().then(function (map) {
    var start = map.vegamovies || VEGA_FALLBACK_BASE;
    start = start.replace(/\/+$/, "");
    return fetch(start + "/?re=vg&t=2", { headers: vegaHeaders(), redirect: "manual" }).then(function (r) {
      var loc = "";
      try { loc = r.headers.get("location") || ""; } catch (e) {}
      var base = start;
      if (/^https?:\/\//i.test(loc)) base = vegaOrigin(loc);
      else if (r.url && vegaOrigin(r.url) && vegaOrigin(r.url) !== vegaOrigin(start)) base = vegaOrigin(r.url);
      _vegaBase = base;
      return base;
    }).catch(function () { _vegaBase = start; return start; });
  });
}

/* Fallback base (2026-11-22): the map domain's search.php 404s, so the
   search retries here. Same redirect adoption as vegaSiteBase; cached
   separately so a recovered map domain is still tried first.
   2026-12-08 (v1.0.7): the start is resolved live from domains.json
   ("vegamovies" key, currently vegamovies.latino) — the baked
   new1.vegamovies.lease went dead — with the baked host as fallback. */
function vegaFallbackBase() {
  if (_vegaFallbackBase) return Promise.resolve(_vegaFallbackBase);
  return vegaDomainsMap().then(function (map) {
    var start = (map && map.vegamovies) || VEGA_FALLBACK_BASE;
    start = start.replace(/\/+$/, "");
    return fetch(start + "/?re=vg&t=2", { headers: vegaHeaders(), redirect: "manual" }).then(function (r) {
      var loc = "";
      try { loc = r.headers.get("location") || ""; } catch (e) {}
      var base = start;
      if (/^https?:\/\//i.test(loc)) base = vegaOrigin(loc);
      else if (r.url && vegaOrigin(r.url) && vegaOrigin(r.url) !== vegaOrigin(start)) base = vegaOrigin(r.url);
      _vegaFallbackBase = base;
      return base;
    }).catch(function () { _vegaFallbackBase = start; return start; });
  });
}

function vegaNormTitle(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function vegaSearch(base, meta) {
  var url = base + "/search.php?q=" + encodeURIComponent(meta.title) + "&page=1";
  return vegaText(url, base + "/").then(function (txt) {
    var hits = [];
    try {
      var j = JSON.parse(txt || "{}");
      hits = (j && Array.isArray(j.hits)) ? j.hits : [];
    } catch (e) {}
    var docs = hits.map(function (h) { return h && h.document; }).filter(function (d) { return d && d.permalink; });
    var matched = [];
    if (meta.imdb) {
      matched = docs.filter(function (d) { return d.imdb_id && d.imdb_id === meta.imdb; });
    }
    if (!matched.length && !docs.some(function (d) { return d.imdb_id; })) {
      var want = vegaNormTitle(meta.title);
      matched = docs.filter(function (d) {
        var t = String(d.post_title || "").replace(/^Download\s+/i, "").replace(/^\[18\+\]\s*/, "");
        var ym = /\((\d{4})\)/.exec(t);
        var candTitle = vegaNormTitle(t.replace(/\(\d{4}\)[\s\S]*$/, ""));
        if (candTitle !== want) return false;
        if (meta.year && ym && parseInt(ym[1], 10) !== meta.year) return false;
        return true;
      });
    }
    return matched.map(function (d) {
      return d.permalink.charAt(0) === "/" ? base + d.permalink : d.permalink;
    });
  }).catch(function () { return []; });
}

function vegaVcloudLinksOnPage(html) {
  return vegaAnchors(html).filter(function (a) { return /vcloud/i.test(a.href); })
    .map(function (a) { return a.href; });
}

/* Resolve one nexdrive intermediate page to its V-Cloud links. */
function vegaNexdrive(url, referer) {
  return vegaText(url, referer).then(function (html) { return vegaVcloudLinksOnPage(html); })
    .catch(function () { return []; });
}

/* VCloud extractor (see header comment). Returns [{url, label}]. */
function vegaResolveVCloud(link, referer) {
  return vegaUrlMap().then(function (map) {
    var key = /hubcloud/i.test(link) ? "hubcloud" : "vcloud";
    var latest = map[key];
    var url = link;
    if (latest && vegaOrigin(latest) && vegaOrigin(latest) !== vegaOrigin(link)) {
      url = vegaOrigin(latest) + link.substring(vegaOrigin(link).length);
    }
    return vegaText(url, referer).then(function (html) {
      if (!html) return [];
      var dl = null;
      if (url.indexOf("/video/") !== -1) {
        var vd = /<div class="vd">[\s\S]*?<a\b[^>]*\bhref="([^"]+)"/i.exec(html);
        if (vd) dl = vegaDecodeEntities(vd[1]);
      }
      if (!dl) {
        var atobM = /var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\)/.exec(html);
        if (atobM) {
          try { dl = atob(atob(atobM[1])); } catch (e) { dl = null; }
        }
      }
      if (!dl) {
        var plainM = /var url = '([^']*)'/.exec(html);
        if (plainM) dl = plainM[1];
      }
      if (!dl) return [];
      if (!/^https?:\/\//i.test(dl)) {
        dl = dl.charAt(0) === "/" ? vegaOrigin(url) + dl : vegaOrigin(url) + "/" + dl;
      }
      // Start-deadline: the download-page hop is not started past
      // 34s elapsed; rows cannot land inside the budget from there.
      if (vegaElapsed() > 34000) return [];
      return vegaText(dl, url).then(function (page) {
        if (!page) return [];
        var headerM = /<div class="card-header"[^>]*>([\s\S]*?)<\/div>/i.exec(page);
        var headerText = headerM ? vegaStripTags(headerM[1]) : "";
        var quality = (headerText && vegaIndexQuality(headerText)) || null;
        var sizeM = /<i id="size"[^>]*>([\s\S]*?)<\/i>/i.exec(page);
        var size = sizeM ? vegaStripTags(sizeM[1]) : "";
        var buttons = vegaAnchors(page).filter(function (a) {
          return a.href && /^https?:\/\//i.test(a.href) && a.text;
        });
        return vegaCollect(buttons.map(function (b) {
          return vegaMapButton(b, page, dl).catch(function () { return null; })
            .then(function (v) { return v ? [v] : []; });
        }), { rows1: 2, ms1: 24000, rows2: 1, ms2: 30000 }).then(function (mapped) {
          return mapped.filter(Boolean).map(function (s) {
            s.quality = quality || s.quality || "HD";
            s.size = size;
            s.langText = headerText;
            return s;
          });
        });
      });
    }).catch(function () { return []; });
  }).catch(function () { return []; });
}

function vegaResolveFinalUrl(u) {
  if (!u) return Promise.resolve(null);
  if (u.indexOf("link=") !== -1) {
    var after = u.substring(u.indexOf("link=") + 5);
    try { after = decodeURIComponent(after); } catch (e) {}
    if (/^https?:\/\//i.test(after)) return Promise.resolve(after);
  }
  // Optional redirect resolution: past 28s elapsed keep the raw
  // URL instead of starting the probe; once started, await it.
  if (vegaElapsed() > 28000) return Promise.resolve(u);
  return fetch(u, { headers: vegaHeaders(), redirect: "manual" }).then(function (r) {
    var loc = "";
    try { loc = r.headers.get("location") || ""; } catch (e) {}
    if (loc && r.status >= 300 && r.status < 400) {
      try { return new URL(loc, u).toString(); } catch (e) { return loc; }
    }
    if (r.url && r.url !== u) return r.url;
    return u;
  }).catch(function () { return u; });
}

function vegaMapButton(b, page, referer) {
  var text = b.text || "";
  var href = b.href;
  function simple(label) { return Promise.resolve({ url: href, label: label }); }
  if (/FSL Server/i.test(text)) return simple("FSL Server");
  if (/FSLv2/i.test(text)) return simple("FSLv2 Server");
  if (/Mega Server/i.test(text)) return simple("Mega Server");
  if (/Download File/i.test(text)) return simple("Download");
  if (/BuzzServer/i.test(text)) {
    // Optional button: don't start its probe past 28s elapsed.
    if (vegaElapsed() > 28000) return Promise.resolve(null);
    return fetch(href.replace(/\/+$/, "") + "/download", { headers: vegaHeaders(referer), redirect: "manual" })
      .then(function (r) {
        var hx = "";
        try { hx = r.headers.get("hx-redirect") || ""; } catch (e) {}
        if (!hx) return null;
        var fin = /^https?:\/\//i.test(hx) ? hx : vegaOrigin(href) + (hx.charAt(0) === "/" ? hx : "/" + hx);
        return { url: fin, label: "BuzzServer" };
      }).catch(function () { return null; });
  }
  if (/pixeldra/i.test(text) || /pixeldrain/i.test(href)) {
    var pxlM = /var\s+pxl\s*=\s*["']([^"']+)["']/.exec(page || "");
    if (!pxlM) return Promise.resolve(null);
    var pxl = pxlM[1];
    if (pxl.indexOf("download") === -1) return Promise.resolve(null);
    var fid = pxl.substring(pxl.lastIndexOf("/") + 1);
    if (!fid) return Promise.resolve(null);
    return Promise.resolve({ url: vegaOrigin(pxl) + "/api/file/" + fid + "?download", label: "Pixeldrain" });
  }
  if (/10Gbps/i.test(text)) {
    return vegaResolveFinalUrl(href).then(function (fin) { return fin ? { url: fin, label: "10Gbps" } : null; });
  }
  if (href.indexOf("link=") !== -1) {
    return vegaResolveFinalUrl(href).then(function (fin) { return fin ? { url: fin, label: "Download" } : null; });
  }
  if (/workers\.dev/i.test(href)) return simple("Server");
  return Promise.resolve(null);
}

function vegaStreamsFromVClouds(links, qualityHint, referer, mediaTitle, season, episode) {
  var seen = {};
  // Dedupe links pre-resolve (was post-hoc by final URL only).
  var seenLink = {}, uniqLinks = [];
  (Array.isArray(links) ? links : []).forEach(function (l) {
    if (!l || seenLink[l]) return;
    seenLink[l] = 1; uniqLinks.push(l);
  });
  links = uniqLinks;
  // Start-deadline: past 28s elapsed no vcloud hop is started at
  // all — in the sandbox each is a Cloudflare-challenged dead end
  // and the empty return lands inside 30s instead of ~48s.
  if (!links.length || vegaElapsed() > 28000) return Promise.resolve([]);
  function collectLinks(batch) {
    return vegaCollect(batch.map(function (l) {
      return vegaResolveVCloud(l, referer).then(function (rows) {
        return Array.isArray(rows) ? rows : [];
      }).catch(function () { return []; });
    }), { rows1: 4, ms1: 20000, rows2: 1, ms2: 30000, emptyTailMs: 30000 })
      .then(function (flat) { return [flat]; });
  }
  // Wave size shrinks as the prefix slows: 4 links when fast, 3
  // past 12s, 2 past 20s. Wave 2 starts only inside 20s, or on an
  // empty wave 1 inside 28s.
  var el0 = vegaElapsed();
  var wave1Size = el0 <= 12000 ? 4 : el0 <= 20000 ? 3 : 2;
  var wave1 = links.slice(0, wave1Size), wave2 = links.slice(wave1Size);
  return collectLinks(wave1).then(function (per1) {
    var have = 0;
    per1.forEach(function (r) { if (r) have += r.length; });
    if (!wave2.length || vegaElapsed() > 28000 || (have >= 1 && vegaElapsed() >= 20000)) return per1;
    return collectLinks(wave2).then(function (per2) { return per1.concat(per2); });
  }).then(function (perLink) {
    var out = [];
    perLink.forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (s) {
        if (!s || !s.url || seen[s.url]) return;
        seen[s.url] = 1;
        var q = s.quality && s.quality !== "HD" ? s.quality : (qualityHint || "HD");
        var streamBody = formatStreamSize({
          source: "VegaMovies", title: mediaTitle, quality: q,
          season: season, episode: episode,
          audio: audioLangsFrom(s.langText) || audioLangsFrom(referer),
          size: s.size, server: s.label, url: s.url
        });
        out.push({
          name: "VegaMovies",
          title: "VegaMovies",
          url: s.url,
          quality: q,
          size: streamBody,
          type: "direct",
          _releaseTitle: mediaTitle + " " + (q || "")
        });
      });
    });
    return out;
  });
}

// Audio labels (2026-12-22): every language tag in the release
// filename/title already in hand, in filename order, deduped (111477
// pilot pattern). No tags = no label, never invented; Dual/Multi
// labelled as written only when the text says so. A language named
// only for subtitles ("English Subs") is not an audio track and is
// stripped before parsing. Zero extra fetches; label-only.
function audioLangsFrom(text) {
  var s = String(text || "");
  try { s = decodeURIComponent(s); } catch (e) {}
  s = s.replace(/\b(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|punjabi|marathi|urdu|spanish|french|german|japanese|korean|chinese|arabic|russian)[ ._-]?(?:sub|subs|subtitle|subtitles|esub|esubs)\b/gi, " ");
  var langDefs = [["Hindi", /\bhindi\b/i], ["English", /\benglish\b/i], ["Tamil", /\btamil\b/i], ["Telugu", /\btelugu\b/i], ["Malayalam", /\bmalayalam\b/i], ["Kannada", /\bkannada\b/i], ["Bengali", /\bbengali\b/i], ["Punjabi", /\bpunjabi\b/i], ["Marathi", /\bmarathi\b/i], ["Urdu", /\burdu\b/i], ["Spanish", /\bspanish\b/i], ["French", /\bfrench\b/i], ["German", /\bgerman\b/i], ["Japanese", /\bjapanese\b/i], ["Korean", /\bkorean\b/i], ["Chinese", /\bchinese\b/i], ["Arabic", /\barabic\b/i], ["Russian", /\brussian\b/i]];
  var hits = [];
  langDefs.forEach(function (d) { var m = d[1].exec(s); if (m) hits.push({ name: d[0], at: m.index }); });
  hits.sort(function (a, b) { return a.at - b.at; });
  var langs = hits.map(function (h) { return h.name; });
  if (!langs.length && /\bdual[ ._-]audio\b/i.test(s)) langs = ["Dual Audio"];
  else if (!langs.length && /\bdual\b/i.test(s)) langs = ["Dual"];
  if (!langs.length && /\bmulti[ ._-]audio\b/i.test(s)) langs = ["Multi Audio"];
  else if (!langs.length && /\bmulti\b/i.test(s)) langs = ["Multi"];
  return langs.length ? langs : undefined;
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
      var list = (j && Array.isArray(j.subtitles)) ? j.subtitles : [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i] || {};
        var lang = String(it.lang || '').toLowerCase();
        if (lang !== 'en' && lang !== 'eng') continue;
        var u2 = typeof it.url === 'string' ? it.url : '';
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
  if (!releaseTitle || !Array.isArray(subs) || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sc = osScore(ff, osReleaseFeatures(subs[k] && subs[k].release));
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
  if (!releaseTitle || !Array.isArray(subs) || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k] && subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  if (!best) return null;
  return { sub: best, score: bestScore };
}
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg, subsState) {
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
    if (VG_T0 && Date.now() - VG_T0 > 40000) return Promise.resolve(cleanup());
    // Done-flag: attach only if the pre-warmed addon call already
    // resolved; finished rows never wait on the gist/addon.
    var adSubs = (subsState && subsState.done) ? subsState.value : null;
    if (adSubs && adSubs.length) {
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
    }
    return Promise.resolve(cleanup());
  } catch (e) { return Promise.resolve(rows); }
}

// Quality rank (v1.0.10, 2026-12-17 fast-path; rank rules 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function vegamoviesQualityRank(q) {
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
function vegamoviesStickTier(r) {
  var q = vegamoviesQualityRank(r && r.quality);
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
function vegamoviesStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function vegamoviesSortByQuality(rows) {
  if (!Array.isArray(rows)) rows = [];
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = vegamoviesStickTier(a.r) - vegamoviesStickTier(b.r);
    if (d !== 0) return d;
    d = vegamoviesStickSize(a.r) - vegamoviesStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (vegamoviesStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function vegamoviesPrefixQuality(rows) {
  (Array.isArray(rows) ? rows : []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = vegamoviesQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var type = mediaType === "tv" ? "tv" : "movie";
  VG_T0 = Date.now();
  _vegaStage = 0;
  var emptyKey = tmdbId + ":" + type + ":" + (seasonNum || "") + ":" + (episodeNum || "");
  if (_vegaEmptyCache[emptyKey] && VG_T0 - _vegaEmptyCache[emptyKey] < 60000) return Promise.resolve([]);
  _vegaSubsState = null;
  try { loadTokenFile(); } catch (e) {} // subtitle token pre-warm
  var cfg = {
    osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
    subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
    subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined
  };
  // Parallel discovery: meta + both bases are independent; the old
  // chain paid them (plus the fallback pair) sequentially.
  var metaP = vegaTmdbMeta(tmdbId, type);
  // Subtitle pre-warm as soon as meta (imdb) lands.
  metaP.then(function (meta) {
    if (meta && meta.imdb && cfg.osSubtitles !== false) {
      _vegaSubsState = vegaDoneFlag(addonSubs(meta.imdb, type === "tv", seasonNum, episodeNum, cfg)
        .catch(function () { return []; }), []);
    }
  }).catch(function () {});
  var baseP = vegaSiteBase();
  var fbP = vegaFallbackBase();
  // Fallback search starts as soon as meta + fallback base land; it
  // no longer also waits for the primary base (that wait only
  // compared origins, and a duplicate search is harmless).
  var fbSearchP = Promise.all([metaP, fbP]).then(function (vals) {
    var meta = vals[0], fb = vals[1];
    if (!meta || !fb) return { posts: [], base: fb };
    return vegaSearch(fb, meta).then(function (posts) { return { posts: posts, base: fb }; });
  }).catch(function () { return { posts: [], base: null }; });
  var primaryP = Promise.all([metaP, baseP]).then(function (vals) {
    var meta = vals[0], base = vals[1];
    if (!meta) return { posts: [], base: base, meta: null };
    return vegaSearch(base, meta).then(function (posts) {
      _vegaStage = 1;
      return { posts: posts, base: base, meta: meta };
    });
  }).catch(function () { return { posts: [], base: null, meta: null }; });
  // Primary/fallback race, checked at each settlement (no timers):
  // primary posts win when they land; fallback posts are used once
  // the primary settles empty, or — if the primary search is still
  // hanging past 10s elapsed — as soon as the fallback lands (both
  // searches pass the same imdb/title gate). A primary-empty chain
  // does not wait for a fallback tail past 26s elapsed.
  var rowsP = new Promise(function (resolve) {
    var prim = null, fb = null, decided = false;
    function decide(rowsPromise) {
      if (decided) return;
      decided = true;
      resolve(Promise.resolve(rowsPromise).catch(function () { return []; }));
    }
    function check() {
      if (decided) return;
      if (prim && prim.posts && prim.posts.length) {
        return decide(vegaRowsForPosts(prim.posts, prim.base, prim.meta, type, seasonNum, episodeNum));
      }
      if (prim && !prim.meta) return decide([]);
      if (fb && fb.posts && fb.posts.length && prim) {
        return decide(vegaRowsForPosts(fb.posts, fb.base, prim.meta, type, seasonNum, episodeNum));
      }
      if (fb && fb.posts && fb.posts.length && !prim && vegaElapsed() > 10000) {
        _vegaStage = 1;
        // Meta is known-good here (fallback search needed it); fetch
        // it from the settled metaP without waiting for primary.
        return decide(metaP.then(function (meta) {
          return meta ? vegaRowsForPosts(fb.posts, fb.base, meta, type, seasonNum, episodeNum) : [];
        }));
      }
      if (prim && fb) return decide([]);
      if (prim && !fb && vegaElapsed() > 26000) return decide([]);
    }
    primaryP.then(function (v) { prim = v; check(); });
    fbSearchP.then(function (v) { fb = v; check(); });
  });
  return rowsP.then(function (rows) {
    rows = Array.isArray(rows) ? rows : [];
    if (!rows.length && _vegaStage >= 1 && vegaElapsed() >= 15000) _vegaEmptyCache[emptyKey] = Date.now();
    return vegamoviesPrefixQuality(vegamoviesSortByQuality(rows));
  }).catch(function () { return []; });
}

function vegaRowsForPosts(posts, base, meta, type, seasonNum, episodeNum) {
  if (!Array.isArray(posts) || !posts.length || !meta) return Promise.resolve([]);
  var postUrl = posts[0];
  return vegaText(postUrl, base + "/").then(function (html) {
          if (!html) return [];
          if (type === "movie") {
            var headings = vegaHeadings(html);
            // Nexdrive fan-out shrinks as the prefix slows (5 fast,
            // 3 past 15s, 2 past 25s); the collector then abandons
            // tail nexdrive pages once enough links are in hand.
            var dwdCap = vegaElapsed() > 25000 ? 2 : vegaElapsed() > 15000 ? 3 : 5;
            var dwd = vegaAnchors(html).filter(function (a) { return a.inner.indexOf("dwd-button") !== -1; }).slice(0, dwdCap);
            if (!dwd.length) return [];
            return vegaCollect(dwd.map(function (a) {
              var hint = "HD";
              for (var i = headings.length - 1; i >= 0; i--) {
                if (headings[i].index < a.index) { hint = vegaQualityOf(headings[i].text); break; }
              }
              return vegaNexdrive(a.href, postUrl).then(function (links) {
                return (Array.isArray(links) ? links : []).slice(0, 2).map(function (l) { return { link: l, hint: hint }; });
              }).catch(function () { return []; });
            }), { rows1: 4, ms1: 18000, rows2: 2, ms2: 24000, emptyTailMs: 26000 }).then(function (jobs) {
              return vegaStreamsFromVClouds(jobs.map(function (j) { return j.link; }),
                jobs.length ? jobs[0].hint : "HD", postUrl, meta.title, undefined, undefined).then(function (rows) {
              return osAttachSubtitles(rows, meta.imdb, false, null, null, {
                osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
                subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
                subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
                year: meta.year || 0
              }, _vegaSubsState);
            });
            });
          }
          /* TV: walk sections in document order; a section starts at a
             heading carrying a season number; its Episode Links anchor
             (not Batch/Zip) opens a nexdrive page with one V-Cloud
             link per episode. */
          var wantSeason = seasonNum || 1;
          var wantEpisode = episodeNum || 1;
          var heads = vegaHeadings(html);
          var anchors = vegaAnchors(html);
          var sections = [];
          heads.forEach(function (h, i) {
            var sm = /(?:Season |S)(\d+)/i.exec(h.text);
            if (!sm) return;
            var start = h.end;
            var stop = i + 1 < heads.length ? heads[i + 1].index : html.length;
            var ep = null;
            anchors.forEach(function (a) {
              if (a.index < start || a.index >= stop || ep) return;
              if (/nexdrive/i.test(a.href) && /episode/i.test(a.text) && !/zip|batch/i.test(a.text)) ep = a;
            });
            if (ep) sections.push({ season: parseInt(sm[1], 10), quality: vegaQualityOf(h.text), nex: ep.href });
          });
          var mineCap = vegaElapsed() > 15000 ? 2 : 3;
          var mine = sections.filter(function (s) { return s.season === wantSeason; }).slice(0, mineCap);
          if (!mine.length) return [];
          return vegaCollect(mine.map(function (s) {
            return vegaNexdrive(s.nex, postUrl).then(function (links) {
              var link = (Array.isArray(links) ? links : [])[wantEpisode - 1] || null;
              return link ? [{ link: link, hint: s.quality }] : [];
            }).catch(function () { return []; });
          }), { rows1: 2, ms1: 18000, rows2: 1, ms2: 26000, emptyTailMs: 26000 }).then(function (valid) {
            if (!valid.length) return [];
            return vegaStreamsFromVClouds(valid.map(function (v) { return v.link; }), valid[0].hint, postUrl, meta.title, wantSeason, wantEpisode).then(function (rows) {
              return osAttachSubtitles(rows, meta.imdb, true, wantSeason, wantEpisode, {
                osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
                subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
                subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
                year: meta.year || 0
              }, _vegaSubsState);
            });
          });
        });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.VegaMoviesScraperModule = { getStreams: getStreams };
}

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
