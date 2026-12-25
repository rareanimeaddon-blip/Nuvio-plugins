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



// RareAnime scraper for Nuvio (Hindi-dubbed anime)
// Standalone, sandbox-compatible (no Node APIs, no external deps).
// Source: RareAnime provider — rareanimes.foo search → episode page →
// v1.0.19: the site's per-episode links moved from codedew.com to
// animetoonhindi.com/zipper/?url=<enc> (WatchMultQuality buttons).
// parseEpisodes now captures those per-episode zipper links, and a new
// resolver follows them: zipper 302 -> /multiquality/?url=<token>, and
// the argon embed ID is that token (the multiquality page embeds
// argon.razorshell.space/embed/<token>). Old codedew links still work.
// (v1.0.18: linker-archive follow-through for posts with no episode links.)
// (site moved rareanimes.fans -> rareanimes.foo; .fans 301-redirects.
//  The old .fans domain broke the result parser: its regexes hardcoded
//  .fans while the served pages link .foo, so every search returned 0.)
// codedew multiquality/zipper links → argon.razorshell.space embed → m3u8.
//
// The argon embed page serves its stream URL through an obfuscated
// _juicycodes payload. This is decoded in pure JS (base64 + symbolMap +
// 4-char chunk arithmetic, reverse-engineered 2026-10-19) to extract the
// JWPlayer config containing the m3u8 URL. No eval, no browser globals needed.
//
// NOTE: set TMDB_API_KEY below (free key from themoviedb.org) — used to turn
// the TMDB ID Nuvio passes in into a title for searching.

var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";

var BASE_URL = "https://www.rareanimes.foo";
var ARGON_BASE = "https://argon.razorshell.space";

var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// ---------- helpers ----------

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function fetchHtml(url, referer, timeoutMs) {
  return fetchWithTimeout(url, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: referer || BASE_URL + "/",
    },
  }, timeoutMs || 20000).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.text();
  });
}

function slugFromUrl(url) {
  try {
    var parts = new URL(url).pathname.replace(/^\/|\/$/g, "").split("/");
    return parts[parts.length - 1] || "";
  } catch (e) {
    var m = /\/([^/]+)\/?$/.exec(url);
    return m ? m[1] : "";
  }
}

function cleanTitle(t) {
  return String(t || "")
    .replace(/\s*[-–|]\s*Rare (?:Toons|Animes?) India.*$/i, "")
    .replace(/\s*[-–|]\s*rareanimes\.[a-z]+.*$/i, "")
    .replace(/\s*Download.*$/i, "")
    .replace(/\s*Episodes?\s*$/i, "")
    .replace(/\s+/g, " ").trim();
}

function normTitle(t) {
  return cleanTitle(t).toLowerCase().replace(/[^\w\s]/g, "").replace(/\s+/g, " ").trim();
}

function titleScore(a, b) {
  var na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  var wa = na.split(" "), wb = nb.split(" ");
  var hit = 0;
  wa.forEach(function (w) { if (wb.indexOf(w) !== -1) hit++; });
  return (2 * hit) / (wa.length + wb.length);
}

// Exact-title gate (zero-mismatch): every distinctive word of the TMDB title
// must appear as a whole word in the candidate, and the word sets must be
// near-identical (dice >= 0.8) once release/season noise words are dropped.
// Kills false hits like "Breaking Bad" -> "The Bad Guys: Breaking In".
var TITLE_NOISE = { the: 1, a: 1, an: 1, with: 1, season: 1, seasons: 1, episode: 1, episodes: 1, ep: 1,
  english: 1, hindi: 1, dub: 1, dubbed: 1, sub: 1, subbed: 1, subtitle: 1, subtitles: 1, subs: 1, multi: 1, audio: 1, complete: 1,
  hevc: 1, x264: 1, x265: 1, h264: 1, webdl: 1, hdtv: 1, bluray: 1, brrip: 1, hdrip: 1,
  "480p": 1, "720p": 1, "1080p": 1, "1440p": 1, "2160p": 1, "4k": 1, uhd: 1, hd: 1,
  watch: 1, download: 1, online: 1, sony: 1, yay: 1, uncensored: 1, uncut: 1, hungama: 1, tamil: 1, telugu: 1 };
var ACCENT_MAP = { "ā": "a", "á": "a", "à": "a", "â": "a", "ä": "a", "ã": "a", "å": "a",
  "ē": "e", "é": "e", "è": "e", "ê": "e", "ë": "e", "ī": "i", "í": "i", "ì": "i", "î": "i", "ï": "i",
  "ō": "o", "ó": "o", "ò": "o", "ô": "o", "ö": "o", "õ": "o", "ū": "u", "ú": "u", "ù": "u", "û": "u",
  "ü": "u", "ñ": "n", "ç": "c", "ý": "y", "ÿ": "y" };
function foldAccents(s) {
  return String(s).replace(/[āáàâäãåēéèêëīíìîïōóòôöõūúùûüñçýÿ]/g, function (ch) { return ACCENT_MAP[ch] || ch; });
}
function exactWords(t) {
  var seen = {}, out = [];
  var cleaned = foldAccents(String(t).toLowerCase()).replace(/^download\s+/, "");
  cleaned.replace(/[^a-z0-9]+/g, " ").split(" ").forEach(function (w) {
    if (!w || TITLE_NOISE[w] || /^\d+$/.test(w) || /^s\d{1,2}(e\d{1,2})?$/.test(w) || /^e\d{1,2}$/.test(w)) return;
    if (!seen[w]) { seen[w] = 1; out.push(w); }
  });
  return out;
}
var TAIL_JUNK = { mal: 1, ben: 1, jap: 1, kor: 1, chi: 1, eng: 1, hq: 1, dvdrip: 1, xvid: 1, aac: 1,
  proper: 1, repack: 1, extended: 1, unrated: 1, remastered: 1, dual: 1, web: 1, dl: 1 };
function isTailJunk(w) { return !!TAIL_JUNK[w] || /^\d{3,4}p$/.test(w) || /^\d+bit$/.test(w); }
function isExactTitle(queryTitle, candTitle) {
  var q = exactWords(queryTitle), c = exactWords(candTitle);
  if (!q.length || !c.length) return false;
  if (q.join("") === c.join("")) return true; // one-word listings: "Shinchan" == "Shin Chan"
  var cset = {};
  c.forEach(function (w) { cset[w] = 1; });
  var contained = true;
  for (var i = 0; i < q.length; i++) if (!cset[q[i]]) { contained = false; break; }
    if (contained && (2 * q.length) / (q.length + c.length) >= 0.8) return true;
  // Release-junk tail: the title words lead and only tech/release tokens
  // follow (e.g. "Shinchan Season 1 ... 480p HQ DVDRip 10bit HEVC").
  var stripped = [];
  for (var j = 0; j < c.length; j++) { if (!isTailJunk(c[j])) stripped.push(c[j]); }
  if (stripped.length && stripped.join("") === q.join("") && c.slice(0, stripped.length).join("") === q.join("")) return true;
  return false;
}

function tmdbTitle(tmdbId, mediaType) {
  if (!TMDB_API_KEY || TMDB_API_KEY === "<redacted>") return Promise.resolve(null);
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY, {}, 12000
  ).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { return j ? (j.title || j.name || null) : null; })
    .catch(function () { return null; });
}

// TMDB alternative titles (e.g. "Shin Chan" for "Crayon Shin-chan"):
// the site often lists a show under an alias, so when the canonical
// name fails the exact gate, each Latin-script alias gets the same try.
function tmdbAltTitles(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY, {}, 12000
  ).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return [];
      var arr = j.results || j.titles || [];
      var out = [], seen = {};
      arr.forEach(function (it) {
        var t = (it && typeof it.title === "string") ? it.title.trim() : "";
        if (!t) return;
        if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0590-\u05ff\u0600-\u06ff]/.test(t)) return;
        var k = t.toLowerCase();
        if (seen[k]) return;
        seen[k] = 1;
        out.push(t);
      });
      out.sort(function (a, b) { return a.length - b.length; });
      return out.slice(0, 4);
    })
    .catch(function () { return []; });
}

// extract season number from a slug like "shinchan-season-1-hindi-episodes"
function seasonFromSlug(slug) {
  var m = /-season-0*(\d+)/i.exec(slug);
  return m ? parseInt(m[1], 10) : 1;
}

// ---------- search ----------

function searchCatalog(query) {
  var url = BASE_URL + "/?s=" + encodeURIComponent(query);
  return fetchHtml(url, null, 20000).then(function (html) {
    var results = [], seen = {};
    // entry-title headings hold the post title link
    var re = /class="[^"]*entry-title[^"]*"[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/(?:www\.)?rareanimes\.[a-z]+\/[^"]+)"[^>]*>([^<]+)<\/a>/gi, m;
    while ((m = re.exec(html)) !== null) {
      var href = m[1];
      var slug = slugFromUrl(href);
      if (!slug || slug.length < 4 || seen[slug]) continue;
      seen[slug] = 1;
      var titleText = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      // try to find a better title nearby (h2/h3)
      results.push({ slug: slug, title: cleanTitle(titleText) || slug.replace(/-/g, " "), pageUrl: href });
      if (results.length >= 30) break;
    }
    if (!results.length) {
      // fallback: any /hindi/ links
      var re2 = /href="https?:\/\/(?:www\.)?rareanimes\.[a-z]+\/hindi\/([^"/?#]+)\/"/gi;
      while ((m = re2.exec(html)) !== null) {
        if (!seen[m[1]]) { seen[m[1]] = 1; results.push({ slug: m[1], title: m[1].replace(/-/g, " "), pageUrl: BASE_URL + "/hindi/" + m[1] + "/" }); }
        if (results.length >= 30) break;
      }
    }
    return results;
  }).catch(function () { return []; });
}

// ---------- episode links (regex port of parseEpisodesFromHtml) ----------

function isStreamUrl(url) {
  return /codedew\.com\/(?:multiquality|zipper)\//i.test(url);
}
function isBatchLabel(label) {
  // Batch/collection links: any ZIP, any "download all", or whole-
  // catalogue links ("All Seasons", "All Movies", "All Episodes").
  // Per-episode links never carry these words, so this cannot eat a
  // real episode link. (The S3 post's only codedew links are a ZIP
  // batch and All-Seasons/All-Movies cross-links; the old narrow
  // patterns missed them, so the batch ZIP was misread as episode 1
  // and blocked the linker follow-through.)
  return /zip/i.test(label) || /download\s+all/i.test(label) ||
    /all\s+(seasons?|movies?|episodes?)/i.test(label);
}

function parseEpisodes(html) {
  var links = [];
  var sections = html.split(/<hr\s*\/?>/i);
  sections.forEach(function (section) {
    var epM = /Episode\s+(\d+)/i.exec(section);
    if (!epM) return;
    var epNum = parseInt(epM[1], 10);
    if (isNaN(epNum)) return;
    var are = /href="([^"]*codedew\.com[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, m;
    var anchors = [];
    while ((m = are.exec(section)) !== null) {
      anchors.push({ url: m[1], label: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() });
    }
    var streamAnchors = anchors.filter(function (a) { return isStreamUrl(a.url) && !isBatchLabel(a.label); });
    var pick = null;
    for (var i = 0; i < streamAnchors.length; i++) {
      if (/watch|multi/i.test(streamAnchors[i].label)) { pick = streamAnchors[i]; break; }
    }
    pick = pick || streamAnchors[0];
    if (pick && !links.some(function (l) { return l.episodeNumber === epNum; })) {
      links.push({ episodeNumber: epNum, codedewUrl: pick.url });
      return;
    }
    // v1.0.19: per-episode WatchMultQuality links now point to
    // animetoonhindi.com/zipper/?url=<enc> instead of codedew.com.
    var zare = /href="([^"]*animetoonhindi\.com\/zipper\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, zm;
    var zAnchors = [];
    while ((zm = zare.exec(section)) !== null) {
      zAnchors.push({ url: zm[1], label: zm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() });
    }
    var zPick = null;
    for (var k = 0; k < zAnchors.length; k++) {
      if (/watch|multi/i.test(zAnchors[k].label) && !isBatchLabel(zAnchors[k].label)) { zPick = zAnchors[k]; break; }
    }
    if (!zPick && zAnchors.length && !isBatchLabel(zAnchors[0].label)) zPick = zAnchors[0];
    if (zPick && !links.some(function (l) { return l.episodeNumber === epNum; })) {
      links.push({ episodeNumber: epNum, zipperUrl: zPick.url });
    }
  });
  if (!links.length) {
    var re = /href="(https?:\/\/codedew\.com\/(?:multiquality|zipper)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m2;
    var idx = 0;
    while ((m2 = re.exec(html)) !== null) {
      var label = m2[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (isBatchLabel(label)) continue;
      var em = label.match(/Episode\s*(\d+)/i) || label.match(/Ep\.?\s*(\d+)/i) ||
               label.match(/S\d{1,2}E(\d+)/i) || label.match(/\bE(\d{1,4})\b/);
      var epNum = em ? parseInt(em[1], 10) : ++idx;
      if (!epNum || epNum <= 0 || epNum > 9999) continue;
      if (!links.some(function (l) { return l.episodeNumber === epNum; })) {
        links.push({ episodeNumber: epNum, codedewUrl: m2[1] });
      }
    }
    // v1.0.19: fallback for animetoonhindi zipper links (labels carrying
    // an episode number, e.g. linker-archive pages with "S03E01" labels).
    var zre = /href="(https?:\/\/animetoonhindi\.com\/zipper\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m3;
    while ((m3 = zre.exec(html)) !== null) {
      var zlabel = m3[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (isBatchLabel(zlabel)) continue;
      var zem = zlabel.match(/Episode\s*(\d+)/i) || zlabel.match(/Ep\.?\s*(\d+)/i) ||
               zlabel.match(/S\d{1,2}E(\d+)/i) || zlabel.match(/\bE(\d{1,4})\b/);
      var zepNum = zem ? parseInt(zem[1], 10) : 0;
      if (!zepNum || zepNum <= 0 || zepNum > 9999) continue;
      if (!links.some(function (l) { return l.episodeNumber === zepNum; })) {
        links.push({ episodeNumber: zepNum, zipperUrl: m3[1] });
      }
    }
  }
  links.sort(function (a, b) { return a.episodeNumber - b.episodeNumber; });
  return links;
}

// Some posts list no per-episode links themselves: their only episode
// link is a "WatchMultiQuality" button to an external Linker archive
// (e.g. store.animetoonhindi.com/archives/3441) whose page lists one
// codedew link per episode ("Shinchan S03E01" ... "S03E52"). When the
// post yields nothing, follow that one archive link and parse it.
// Generic: any external (non-codedew, non-rareanimes) link whose label
// says watch/multi/linker or whose path is /archives/<id>.
function findLinkerUrl(html) {
  var re = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
  while ((m = re.exec(html)) !== null) {
    var href = m[1];
    var label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!/^https?:\/\//i.test(href)) continue;
    if (/rareanimes\.[a-z]+|codedew\.com/i.test(href)) continue;
    if (/watch|multi|linker/i.test(label) || /\/archives?\/\d+/i.test(href)) return href;
  }
  return null;
}

function getEpisodeLinks(pageUrl) {
  return fetchHtml(pageUrl, null, 20000).then(function (html) {
    var links = parseEpisodes(html);
    if (links.length) return links;
    var linker = findLinkerUrl(html);
    if (!linker) return [];
    return fetchHtml(linker, pageUrl, 20000).then(parseEpisodes).catch(function () { return []; });
  }).catch(function () { return []; });
}

// ---------- codedew → argon ID ----------

function noRedirectFetch(url, timeoutMs) {
  // fetch with manual redirect handling (need the Location header)
  return fetchWithTimeout(url, {
    headers: { "User-Agent": UA, Referer: BASE_URL + "/" },
    redirect: "manual",
  }, timeoutMs || 12000).then(function (res) {
    var loc = res.headers.get("location");
    return { status: res.status, location: loc, res: res };
  });
}

function extractArgonIdFromMultiquality(multiqUrl, referer) {
  return fetchHtml(multiqUrl, referer || BASE_URL + "/", 20000).then(function (html) {
    var m = /<iframe[^>]*src=['"]([^'"]*argon\.razorshell\.space[^'"]*)['"]/i.exec(html) ||
            /argon\.razorshell\.space\/embed\/([^"'&\s/]+)/.exec(html);
    if (m) {
      var em = /\/embed\/([^/?#]+)/.exec(m[1] || m[0]);
      if (em) return em[1];
      if (m[1] && !/^https?:/.test(m[1])) return m[1];
    }
    try {
      var u = new URL(multiqUrl);
      var up = u.searchParams.get("url");
      if (up) return up;
    } catch (e) {}
    return null;
  }).catch(function () {
    try { return new URL(multiqUrl).searchParams.get("url"); } catch (e) { return null; }
  });
}

function resolveCodedewToArgonId(codedewUrl) {
  if (codedewUrl.indexOf("/multiquality/") !== -1) {
    return extractArgonIdFromMultiquality(codedewUrl);
  }
  if (codedewUrl.indexOf("/zipper/") !== -1) {
    return noRedirectFetch(codedewUrl, 12000).then(function (r) {
      if (r.location) {
        if (/mega\.nz|drive\.google/i.test(r.location)) return null;
        var mq = r.location.indexOf("http") === 0 ? r.location : "https://codedew.com" + r.location;
        return extractArgonIdFromMultiquality(mq);
      }
      return r.res.text().then(function (html) {
        var m = /argon\.razorshell\.space\/embed\/([^"'&\s/]+)/.exec(html);
        return m ? m[1] : null;
      }).catch(function () { return null; });
    }).catch(function () { return null; });
  }
  return Promise.resolve(null);
}

// v1.0.19: resolve an animetoonhindi.com/zipper/?url=<enc> link to an
// argon embed ID. The zipper 302-redirects to /multiquality/?url=<token>
// and the multiquality page embeds argon.razorshell.space/embed/<token>,
// so the token IS the argon ID; the page fetch verifies it (and falls
// back to the token itself if the page cannot be read).
function resolveZipperToArgonId(zipperUrl) {
  return noRedirectFetch(zipperUrl, 12000).then(function (r) {
    var loc = r.location || "";
    var tm = /[?&]url=([^&#]+)/.exec(loc);
    var token = tm ? decodeURIComponent(tm[1]) : null;
    var mqUrl = loc.indexOf("http") === 0 ? loc : (loc ? "https://animetoonhindi.com" + loc : null);
    if (!mqUrl) return token;
    return extractArgonIdFromMultiquality(mqUrl, zipperUrl).then(function (id) {
      return id || token;
    }).catch(function () { return token; });
  }).catch(function () { return null; });
}

// ---------- argon embed → m3u8 (direct regex strategies only) ----------

function decodeJuicycodes(obfuscated) {
  // Reverse-engineered juicycodes decoder (2026-10-19).
  // The embed page contains _juicycodes("..."+...+"...") with an obfuscated
  // payload. Decode: last 3 chars = salt (each charCode-100 concatenated),
  // base64-decode the rest, map symbols to digits via symbolMap,
  // split into 4-char chunks, (parseInt(chunk) % 1000) - salt -> charCode.
  try {
    if (!obfuscated || obfuscated.length < 10) return null;
    var saltStr = obfuscated.slice(-3);
    var salt = "";
    for (var i = 0; i < saltStr.length; i++) {
      salt += String(saltStr.charCodeAt(i) - 100);
    }
    var saltNum = parseInt(salt, 10);
    if (isNaN(saltNum)) return null;

    var main = obfuscated.slice(0, -3);
    // base64 decode (URL-safe variants)
    var b64 = main.replace(/_/g, "+").replace(/-/g, "/");
    while (b64.length % 4) b64 += "=";
    var binary;
    try {
      binary = atob(b64);
    } catch (e) { return null; }

    var symbolMap = { "`": "0", "%": "1", "-": "2", "+": "3", "*": "4",
                      "$": "5", "!": "6", "_": "7", "^": "8", "=": "9" };
    var digits = "";
    for (var j = 0; j < binary.length; j++) {
      var d = symbolMap[binary.charAt(j)];
      if (d === undefined) return null;
      digits += d;
    }

    var decoded = "";
    for (var k = 0; k + 4 <= digits.length; k += 4) {
      var chunk = digits.substr(k, 4);
      var num = (parseInt(chunk, 10) % 1000) - saltNum;
      if (num < 0 || num > 1114111) continue;
      decoded += String.fromCharCode(num);
    }
    return decoded;
  } catch (e) { return null; }
}

var ARGON_SESSION_COOKIE = "";
function harvestArgonCookies(res) {
  try {
    var raw = null;
    if (res.headers && typeof res.headers.getSetCookie === "function") raw = res.headers.getSetCookie();
    else if (res.headers && res.headers.get) { var sc = res.headers.get("set-cookie"); if (sc) raw = [sc]; }
    if (!raw) return;
    var jar = {};
    (Array.isArray(raw) ? raw : [raw]).forEach(function (line) {
      String(line).split(/,\s*(?=[A-Za-z0-9_.\-]+)/).forEach(function (part) {
        var m = /^\s*([A-Za-z0-9_.\-]+)=([^;]*)/.exec(part);
        if (m && m[2] && part.indexOf("=") < part.indexOf(";")) jar[m[1]] = m[2];
      });
    });
    var ks = Object.keys(jar);
    if (ks.length) ARGON_SESSION_COOKIE = ks.map(function (k) { return k + "=" + jar[k]; }).join("; ");
  } catch (e) {}
}

function extractArgonStream(videoId) {
  var url = ARGON_BASE + "/embed/" + videoId;
  return fetchWithTimeout(url, {
    headers: {
      "User-Agent": UA,
      Referer: "https://codedew.com/",
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
    },
  }, 18000).then(function (res) {
    if (!res.ok) return null;
    harvestArgonCookies(res);
    return res.text();
  }).then(function (html) {
    if (!html) return null;
    // Strategy 1: decode the _juicycodes obfuscated payload
    var jm = /_juicycodes\(([^)]+)\)/.exec(html);
    if (jm) {
      var parts = jm[1].match(/"([^"]*)"/g);
      if (parts) {
        var obfuscated = parts.map(function (p) { return p.slice(1, -1); }).join("");
        var decoded = decodeJuicycodes(obfuscated);
        if (decoded) {
          // The decoded JS is a JWPlayer config with the m3u8 URL
          var clean = decoded.replace(/\\\//g, "/");
          var m3u8 = /https?:\/\/[^"'\s<>]*\.m3u8[^"'\s<>]*/.exec(clean);
          if (m3u8) return m3u8[0];
        }
      }
    }
    // Strategy 2: direct regex (fallback for non-obfuscated pages)
    var clean = html.replace(/\\\//g, "/");
    var m = /https?:\/\/[^"'\s<>]*groovy\.monster[^"'\s<>]*\.m3u8(?:[^"'\s<>]*)?/.exec(clean);
    if (m) return m[0];
    m = /https?:\/\/[^"'\\s<>]+\.m3u8(?:[^"'\s<>]*)?/.exec(clean);
    if (m) return m[0];
    return null;
  }).catch(function () { return null; });
}

// Fetch the master playlist with the playback headers and, when it
// is a multi-variant master, hand the player the best variant's
// media playlist directly - the same single-variant reduction the
// user's addon proxy applies (its notes blame mid-playback ABR
// switches for decoder failures). Any failure keeps the master URL.
function resolveBestVariant(masterUrl, headers) {
  return fetchWithTimeout(masterUrl, { headers: headers }, 12000)
    .then(function (res) { return res && res.ok ? res.text() : null; })
    .then(function (text) {
      if (!text || text.indexOf("#EXT-X-STREAM-INF") === -1) return masterUrl;
      var lines = text.split("\n");
      var best = null, bestBw = -1;
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].indexOf("#EXT-X-STREAM-INF") === 0) {
          var bwM = /BANDWIDTH=(\d+)/.exec(lines[i]);
          var bw = bwM ? parseInt(bwM[1], 10) : 0;
          var j = i + 1;
          while (j < lines.length && (!lines[j].trim() || lines[j].trim().charAt(0) === "#")) j++;
          if (j < lines.length && bw >= bestBw) { bestBw = bw; best = lines[j].trim(); }
        }
      }
      if (!best) return masterUrl;
      if (best.indexOf("http") === 0) return best;
      if (best.charAt(0) === "/") {
        var om = /^https?:\/\/[^/]+/.exec(masterUrl);
        return (om ? om[0] : "") + best;
      }
      return masterUrl.slice(0, masterUrl.lastIndexOf("/") + 1) + best;
    })
    .catch(function () { return masterUrl; });
}

// ---------- main ----------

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

// Quality rank (v1.0.21, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function rareanimeQualityRank(q) {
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
function rareanimeStickTier(r) {
  var q = rareanimeQualityRank(r && r.quality);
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
function rareanimeStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function rareanimeSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = rareanimeStickTier(a.r) - rareanimeStickTier(b.r);
    if (d !== 0) return d;
    d = rareanimeStickSize(a.r) - rareanimeStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (rareanimeStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function rareanimePrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = rareanimeQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  if (mediaType !== "tv") return Promise.resolve([]); // rareanime is anime series (Hindi dubbed)
  return tmdbTitle(tmdbId, mediaType).then(function (title) {
    if (!title) return [];
    // Sites index some shows under a squashed name ("Shinchan" for "Shin Chan")
    // and per-season posts rank poorly under the bare title - search variants
    // and merge the results. When the canonical TMDB title gates out (TMDB
    // renamed this show "Crayon Shin-chan"), TMDB alternative titles get
    // the same gated search.
    var season = seasonNum || 1;
    var pickPost = function (candTitle) {
      var squashed = candTitle.replace(/\s+/g, "");
      var queries = [candTitle];
      if (squashed !== candTitle) queries.push(squashed);
      queries.push(squashed + " Season " + season);
      if (squashed !== candTitle) queries.push(candTitle + " Season " + season);
      return Promise.all(queries.map(function (q) {
        return searchCatalog(q).catch(function () { return []; });
      })).then(function (lists) {
        var seen = {}, results = [];
        lists.forEach(function (list) {
          (list || []).forEach(function (r) {
            if (r && r.slug && !seen[r.slug]) { seen[r.slug] = 1; results.push(r); }
          });
        });
        // Exact title only, and if the post is for a specific season it must be
        // the requested one (per-season posts carry their own episode numbering).
        var best = null, bestScore = 0;
        results.forEach(function (r) {
          if (!isExactTitle(candTitle, r.title)) return; // zero-mismatch gate
          var rSeason = seasonFromSlug(r.slug);
          if (rSeason !== season) return;
          var s = titleScore(r.title, candTitle);
          s += 0.2;
          if (s > bestScore) { bestScore = s; best = r; }
        });
        return best;
      });
    };
    return pickPost(title).then(function (best) {
      if (best) return best;
      return tmdbAltTitles(tmdbId, mediaType).then(function (alts) {
        var chain = Promise.resolve(null);
        alts.forEach(function (alt) {
          chain = chain.then(function (got) { return got || pickPost(alt); });
        });
        return chain;
      });
    }).then(function (best) {
      if (!best) return [];
      return getEpisodeLinks(best.pageUrl).then(function (episodes) {
        var ep = null;
        for (var i = 0; i < episodes.length; i++) {
          if (episodes[i].episodeNumber === (episodeNum || 1)) { ep = episodes[i]; break; }
        }
        if (!ep) return [];
        var argonP = ep.zipperUrl ? resolveZipperToArgonId(ep.zipperUrl) : resolveCodedewToArgonId(ep.codedewUrl);
        return argonP.then(function (argonId) {
          if (!argonId) return [];
          return extractArgonStream(argonId).then(function (streamUrl) {
            if (!streamUrl) return [];
            // Header set copied from the user's WORKING Stremio
            // addon (its HLS proxy config): the CDN validates the
            // argon session cookie on every request, and expects
            // its OWN origin as Referer/Origin - not the embed page.
            var ph = {
              Referer: "https://groovy.monster/",
              Origin: "https://groovy.monster",
              "User-Agent": UA,
              Accept: "*/*",
              "Accept-Language": "en-US,en;q=0.9",
            };
            if (ARGON_SESSION_COOKIE) ph.Cookie = ARGON_SESSION_COOKIE;
            // Presentation now matches the working addon exactly:
            // the MASTER playlist URL (all token minting happens on
            // the player's own requests) and notWebReady: false.
            // The 1.2.50 in-provider variant fetch moved minting to
            // the provider's fetch path and playback stalled at
            // buffering - segment tokens are bound to the session
            // that mints them.
            var lbl = formatStreamLabel({ source: "RareAnime", title: title, quality: "Unknown", season: season, episode: episodeNum || 1, audio: "Hindi", url: streamUrl });
            var sz = formatStreamSize({ source: "RareAnime", title: title, quality: "Unknown", season: season, episode: episodeNum || 1, audio: "Hindi", url: streamUrl });
            return [{
              name: "RareAnime",
              title: "RareAnime",
              size: sz,
              url: streamUrl,
              quality: "Unknown",
              type: "direct",
              headers: ph,
              behaviorHints: { notWebReady: false, proxyHeaders: { request: ph } },
            }];
          });
        });
      });
    });
  }).then(function (rows) { return rareanimePrefixQuality(rareanimeSortByQuality(rows || [])); }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.RareAnimeScraperModule = { getStreams: getStreams };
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
