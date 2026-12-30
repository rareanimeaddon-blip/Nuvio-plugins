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



// AnimeSalt scraper for Nuvio
// Standalone, sandbox-compatible (no Node APIs, no external deps).
// Source: AnimeSalt provider (https://animesalt.cx)
// Anime/animation only (TMDB genre check). Resolves the site's own HLS
// player: episode page -> as-cdn iframe (/video/<hash>) -> POST getVideo -> m3u8.
// The provider's embedded Abyss Player links are intentionally NOT exposed
// (the original addon keeps them internal too).

var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";
var BASE = "https://animesalt.pw"; // domain moved .cx -> .pw (2026-12-30 healthcheck: .cx 301s to .pw, link regexes missed .pw)
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function httpGet(url, referer) {
  return fetchWithTimeout(url, {
    headers: { "User-Agent": UA, Referer: referer || BASE + "/" },
  }, 20000).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.text();
  });
}

function httpPostForm(url, params, headers) {
  var body = Object.keys(params).map(function (k) {
    return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
  }).join("&");
  return fetchWithTimeout(url, {
    method: "POST",
    headers: Object.assign(
      { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
      headers || {}
    ),
    body: body,
  }, 15000).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  });
}

// ---- TMDB meta (title + year + animation flag, one request) ----

function tmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY,
    { headers: { Accept: "application/json" } },
    10000
  )
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return null;
      var date = j.release_date || j.first_air_date || "";
      var genres = j.genres || [];
      var isAnimation = false, i;
      for (i = 0; i < genres.length; i++) {
        if (genres[i] && genres[i].id === 16) { isAnimation = true; break; }
      }
      if (!isAnimation && j.origin_country && j.origin_country.indexOf("JP") !== -1) isAnimation = true;
      return {
        title: j.title || j.name || null,
        year: date ? parseInt(date.split("-")[0], 10) : null,
        isAnimation: isAnimation,
      };
    })
    .catch(function () { return null; });
}

// ---- compact title matching ----

function normTitle(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function compactTitle(s) {
  return normTitle(s).replace(/\s+/g, "");
}

// Exact acceptance only (user rule: zero mismatch tolerance). The old
// scorer accepted containment/Dice matches - "Crayon Shin-chan
// Spin-off" contains the query, so Shinchan S1E1 played the spinoff.
// Accepted forms:
//   - normalized titles identical
//   - identical with spaces removed ("Shin-chan" vs "Shinchan")
//   - the catalog entry equals the query minus its first word, spaced
//     or compact (AnimeSalt lists "Crayon Shin-chan" as "Shinchan")
// A conflicting year (both known, >1 apart) rejects even an exact
// title (remake protection).
function titleAccepted(query, candidate, year, candYear) {
  var q = normTitle(query), c = normTitle(candidate);
  if (!q || !c) return false;
  var ok = false;
  if (q === c) ok = true;
  else if (compactTitle(query) === compactTitle(candidate)) ok = true;
  else {
    var qw = q.split(" ");
    if (qw.length > 1) {
      var rest = qw.slice(1).join(" ");
      if (rest === c || rest.replace(/\s+/g, "") === compactTitle(candidate)) ok = true;
    }
  }
  if (!ok) return false;
  if (year && candYear && Math.abs(year - candYear) > 1) return false;
  return true;
}

function bestMatch(results, title, year) {
  var i;
  for (i = 0; i < results.length; i++) {
    if (titleAccepted(title, results[i].title, year, results[i].year)) return results[i];
  }
  return null;
}

function titleVariants(title) {
  var variants = [title], v;
  v = title.split(/[:\-,]/)[0].trim();
  if (v && v !== title) variants.push(v);
  v = title.split(" ").slice(0, 2).join(" ");
  if (v && variants.indexOf(v) === -1) variants.push(v);
  v = title.split(" ")[0];
  if (v && v.length > 3 && variants.indexOf(v) === -1) variants.push(v);
  var words = title.split(" ");
  if (words.length > 1) {
    v = words.slice(1).join(" ");
    if (v && variants.indexOf(v) === -1) variants.push(v);
    v = words.slice(1).join("");
    if (v && v.length > 3 && variants.indexOf(v) === -1) variants.push(v);
  }
  return variants;
}

// ---- site search (regex HTML parsing, no cheerio) ----

function parseLiResults(html) {
  var results = [];
  var liRegex = /<li id="post-\d+" class="([^"]+)">([\s\S]*?)<\/li>/g;
  var liMatch, classes, content, type, linkMatch, titleMatch, yearMatch, slug;
  while ((liMatch = liRegex.exec(html)) !== null) {
    classes = liMatch[1];
    content = liMatch[2];
    type = classes.indexOf("type-series") !== -1 ? "series"
      : classes.indexOf("type-movies") !== -1 ? "movies" : null;
    if (!type) continue;
    linkMatch = content.match(/href="(https:\/\/animesalt\.(?:ac|link|cx|pw)\/(series|movies)\/([^\/"]+)\/?)"/);
    titleMatch = content.match(/entry-title[^>]*>([^<]+)</);
    yearMatch = content.match(/class="year[^"]*">(\d{4})/);
    if (linkMatch && titleMatch) {
      slug = linkMatch[3];
      var dup = false, i;
      for (i = 0; i < results.length; i++) if (results[i].slug === slug) { dup = true; break; }
      if (!dup && slug && slug !== "page") {
        results.push({
          url: linkMatch[1],
          type: type,
          slug: slug,
          title: titleMatch[1].trim(),
          year: yearMatch ? parseInt(yearMatch[1], 10) : null,
        });
      }
    }
  }
  return results;
}

function searchSite(title, mediaType, year) {
  var wantType = mediaType === "movie" ? "movies" : "series";
  var url = BASE + "/?s=" + encodeURIComponent(title);
  return httpGet(url).then(function (html) {
    var results = parseLiResults(html);
    if (results.length === 0 && html.indexOf('class="navigation pagination"') !== -1) {
      return httpGet(BASE + "/page/2/?s=" + encodeURIComponent(title))
        .then(parseLiResults)
        .catch(function () { return []; });
    }
    return results;
  }).then(function (results) {
    var filtered = results.filter(function (r) { return r.type === wantType; });
    return bestMatch(filtered, title, year);
  }).catch(function () { return null; });
}

function tryDirectUrl(title, mediaType) {
  var prefix = mediaType === "movie" ? "movies" : "series";
  var slugs = [
    title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    title.toLowerCase().replace(/[^a-z0-9]/g, ""),
    (title.split(" ")[0] || "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  ];
  var seen = {}, chain = Promise.resolve(null);
  slugs.forEach(function (slug) {
    if (!slug || seen[slug]) return;
    seen[slug] = 1;
    chain = chain.then(function (found) {
      if (found) return found;
      var url = BASE + "/" + prefix + "/" + slug + "/";
      return httpGet(url).then(function (html) {
        if (html.length <= 5000) return null;
        // Verify the page is the requested show, not a redirect target
        // like a spin-off: "Crayon Shin-chan" must not resolve to
        // "Crayon Shin-chan Spin-off". titleAccepted enforces the
        // exact gate (query minus first word allowed, e.g. "Shinchan").
        var base = pageBaseTitle(html);
        if (!base || !titleAccepted(title, base, null, null)) return null;
        return { url: url, type: prefix, slug: slug, title: base, year: null, html: html };
      }).catch(function () { return null; });
    });
  });
  return chain;
}

// Fast path (2026-12-30, domain move to animesalt.pw): the new host
// takes ~1.7s+ per request, so the old search-every-variant chain
// blew the 60s phone kill for Shinchan (search never lists the main
// series; only the direct /series/shinchan/ slug resolves it). Try
// the likely direct slugs first - full title, then title minus its
// first word (the site lists "Crayon Shin-chan" as "Shinchan") -
// with the same exact title gate. Misses fall through to the full
// search chain unchanged.
function tryDirectFast(title, mediaType) {
  var prefix = mediaType === "movie" ? "movies" : "series";
  function hyph(t) { return t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
  function comp(t) { return t.toLowerCase().replace(/[^a-z0-9]/g, ""); }
  var words = title.split(" ");
  var rest = words.length > 1 ? words.slice(1).join(" ") : "";
  var pre = title.split(/[:\-,]/)[0].trim();
  var cand = [hyph(title), comp(title)];
  if (rest) { cand.push(hyph(rest)); cand.push(comp(rest)); }
  if (pre && pre !== title) cand.push(hyph(pre));
  var seen = {}, slugs = [];
  cand.forEach(function (sl) { if (sl && !seen[sl]) { seen[sl] = 1; slugs.push(sl); } });
  var chain = Promise.resolve(null);
  slugs.slice(0, 5).forEach(function (slug) {
    chain = chain.then(function (found) {
      if (found) return found;
      var url = BASE + "/" + prefix + "/" + slug + "/";
      return httpGet(url).then(function (html) {
        if (html.length <= 5000) return null;
        var base = pageBaseTitle(html);
        if (!base || !titleAccepted(title, base, null, null)) return null;
        return { url: url, type: prefix, slug: slug, title: base, year: null, html: html };
      }).catch(function () { return null; });
    });
  });
  return chain;
}

// Audio labels (2026-12-22): the series/movie page <title> names the dub
// languages per title ("Shinchan - Watch Now in Hindi, Tamil &
// Telugu", verified live 2026-12-22) and that page is already
// fetched — parse it instead of the vague hardcoded Multi-Audio.
// Episode pages carry no language list, so the series-page label
// is threaded through; Multi-Audio stays only when nothing is named.
// Every language named in the text, in order — full names anywhere,
// abbreviations (Hin/Tel/Mal/Ben/Jap...) only inside []/() tags or in
// a hyphen/slash chain, so a title word like "Ben" cannot invent
// Bengali. A language next to sub/subs/esub is a subtitle language,
// not audio, and is skipped. No language named => [] (never guess);
// Dual/Multi-Audio is returned only when the text itself says so.
var as_AUDIO_LANGS = { hindi: "Hindi", english: "English", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", kannada: "Kannada", bengali: "Bengali", punjabi: "Punjabi", marathi: "Marathi", urdu: "Urdu", gujarati: "Gujarati", odia: "Odia", oriya: "Odia", assamese: "Assamese", nepali: "Nepali", japanese: "Japanese", korean: "Korean", chinese: "Chinese", arabic: "Arabic", russian: "Russian", spanish: "Spanish", french: "French", german: "German", italian: "Italian", portuguese: "Portuguese", thai: "Thai", vietnamese: "Vietnamese", indonesian: "Indonesian", malay: "Malay", filipino: "Filipino", sinhala: "Sinhala", persian: "Persian", turkish: "Turkish", dutch: "Dutch", polish: "Polish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", hungarian: "Hungarian", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian" };
var as_AUDIO_ABBR = { hin: "Hindi", eng: "English", tam: "Tamil", tel: "Telugu", mal: "Malayalam", kan: "Kannada", ben: "Bengali", pun: "Punjabi", mar: "Marathi", urd: "Urdu", guj: "Gujarati", ori: "Odia", asm: "Assamese", nep: "Nepali", jap: "Japanese", jpn: "Japanese", kor: "Korean", chi: "Chinese", spa: "Spanish", fre: "French", fra: "French", ger: "German", deu: "German", ita: "Italian", por: "Portuguese", ara: "Arabic", rus: "Russian", tha: "Thai", vie: "Vietnamese", ind: "Indonesian" };
function asAudioFromText(text) {
  var s = String(text || "");
  if (!s) return [];
  var bracket = "", bm, bre = /[\[\(]([^\]\)]*)[\]\)]/g;
  while ((bm = bre.exec(s)) !== null) bracket += " " + bm[1];
  var btoks = {};
  bracket.toLowerCase().split(/[^a-z]+/).forEach(function (t) { if (t) btoks[t] = 1; });
  var toks = [], tm, tre = /[a-z]+/gi;
  while ((tm = tre.exec(s)) !== null) toks.push({ t: tm[0].toLowerCase(), at: tm.index, end: tm.index + tm[0].length });
  var out = [], seen = {};
  function push(name) { if (name && !seen[name]) { seen[name] = 1; out.push(name); } }
  function isLangTok(t) { return !!(as_AUDIO_LANGS[t] || as_AUDIO_ABBR[t]); }
  for (var i = 0; i < toks.length; i++) {
    var t = toks[i].t;
    var prev = i > 0 ? toks[i - 1].t : "";
    var next = i + 1 < toks.length ? toks[i + 1].t : "";
    if (/^(sub|subs|subtitle|subtitles|subtitled|subbed|esub)$/.test(next)) continue;
    if (/^(sub|subs|subtitle|subtitles)$/.test(prev)) continue;
    if (as_AUDIO_LANGS[t]) { push(as_AUDIO_LANGS[t]); continue; }
    if (as_AUDIO_ABBR[t]) {
      var chain = false;
      if (i > 0 && isLangTok(prev) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i - 1].end, toks[i].at))) chain = true;
      if (i + 1 < toks.length && isLangTok(next) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i].end, toks[i + 1].at))) chain = true;
      if (btoks[t] || chain) push(as_AUDIO_ABBR[t]);
    }
  }
  if (out.length) return out;
  if (/\bdual[ ._-]?audio\b/i.test(s) || /\(dual\)/i.test(s)) return ["Dual Audio"];
  if (/\bmulti[ ._-]?(audio|dub)\b/i.test(s) || /\(multi\)/i.test(s)) return ["Multi Audio"];
  if (/\boriginal[ ._-]?audio\b/i.test(s)) return ["Original"];
  return [];
}
function asAudioFromValue(v) {
  if (!v) return [];
  if (Array.isArray(v)) {
    var out = [], seen = {};
    v.forEach(function (item) {
      asAudioFromValue(item).forEach(function (name) {
        if (!seen[name]) { seen[name] = 1; out.push(name); }
      });
    });
    return out;
  }
  if (typeof v === "object") return asAudioFromValue(v.language || v.lang || v.name || v.label || v.code || "");
  var raw = String(v).trim();
  var code = raw.toLowerCase().replace(/[^a-z]/g, "");
  var codes = { hi: "Hindi", hin: "Hindi", en: "English", eng: "English", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German" };
  if (codes[code]) return [codes[code]];
  return asAudioFromText(raw);
}
function asAudioFromPageTitle(title) {
  var s = String(title || "").replace(/&amp;/g, "&");
  var tail = /(?:watch|available)(?:\s+now)?\s+in\s+(.+)$/i.exec(s);
  if (tail) { var a = asAudioFromText(tail[1]); if (a.length) return a; }
  var bracket = "", bm, bre = /[\[\(]([^\]\)]*)[\]\)]/g;
  while ((bm = bre.exec(s)) !== null) bracket += " " + bm[1];
  if (bracket) { var b = asAudioFromText(bracket); if (b.length) return b; }
  var dub = /([a-z]+(?:\s*[-+&]\s*[a-z]+)*)\s+(?:dubbed|dub|audio)\b/i.exec(s);
  if (dub) return asAudioFromText(dub[1]);
  return [];
}

function asAudioFromHtml(html) {
  var m = /<title>([^<]*)<\/title>/i.exec(String(html || ""));
  return asAudioFromPageTitle(m ? m[1] : "");
}
// Base title of a series/movie page, e.g. "Shinchan" from
// "<title>Shinchan - Watch Now in Hindi, Tamil & Telugu</title>".
function pageBaseTitle(html) {
  var m = html.match(/<title>([^<]*)<\/title>/i);
  if (!m) return "";
  var t = m[1].replace(/&amp;/g, "&").trim();
  t = t.split(" - ")[0].trim();
  return t;
}

// ---- episode + player resolution ----

function episodeUrlFromHtml(html, season, episode) {
  var re = new RegExp('href="(https://animesalt\\.(?:ac|link|cx|pw)/episode/[^"]*' + season + "x" + episode + '[^"]*)"');
  var m = html.match(re);
  return m ? m[1] : null;
}

function getEpisodeUrl(seriesUrl, season, episode, cachedHtml) {
  var pageP = cachedHtml ? Promise.resolve(cachedHtml) : httpGet(seriesUrl);
  return pageP.then(function (html) {
    var seriesAudio = asAudioFromHtml(html);
    var seasons = [], m;
    var seasonRegex = /data-post="(\d+)"\s+data-season="(\d+)"/g;
    while ((m = seasonRegex.exec(html)) !== null) {
      seasons.push({ post: m[1], season: parseInt(m[2], 10) });
    }
    if (seasons.length === 0) {
      var directEp = episodeUrlFromHtml(html, season, episode);
      return directEp ? { url: directEp, audio: seriesAudio } : null;
    }
    var target = null, i;
    for (i = 0; i < seasons.length; i++) {
      if (seasons[i].season === season) { target = seasons[i]; break; }
    }
    if (!target) return null;
    var ajaxUrl = BASE + "/wp-admin/admin-ajax.php?action=action_select_season&season=" +
      season + "&post=" + target.post;
    return httpGet(ajaxUrl, seriesUrl).then(function (epHtml) {
      var ep = episodeUrlFromHtml(epHtml, season, episode);
      return ep ? { url: ep, audio: seriesAudio } : null;
    });
  }).catch(function () { return null; });
}

function getM3u8(pageUrl) {
  return httpGet(pageUrl).then(function (html) {
    var pageAudio = asAudioFromHtml(html);
    var iframeMatch = html.match(/src="(https?:\/\/as-cdn\d+\.top\/video\/([a-f0-9]+))"/);
    if (!iframeMatch) {
      iframeMatch = html.match(/src="(https?:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/video\/([a-f0-9]{16,}))"/);
    }
    if (!iframeMatch) {
      iframeMatch = html.match(/src="(https?:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}[^"]*[?&]data=([a-f0-9]{16,})[^"]*)"/);
    }
    if (!iframeMatch) return null; // caller keeps series-page audio
    var playerUrl = iframeMatch[1], hash = iframeMatch[2];
    var playerCdn = playerUrl.indexOf("/video/") !== -1
      ? playerUrl.split("/video/")[0]
      : playerUrl.split("/").slice(0, 3).join("/");

    var postUrl = playerCdn + "/player/index.php?data=" + hash + "&do=getVideo";
    return httpPostForm(postUrl, { hash: hash, r: BASE + "/" }, {
      Referer: BASE + "/",
      Origin: playerCdn,
      "X-Requested-With": "XMLHttpRequest",
    }).then(function (data) {
      var url = data && (data.videoSource || data.securedLink || data.file ||
        data.url || data.hls || data.src) || null;
      var jsonAudio = [];
      if (data) [data.audio, data.language, data.lang, data.languages, data.audioTracks].forEach(function (v) {
        if (!jsonAudio.length) jsonAudio = asAudioFromValue(v);
      });
      return url ? { url: url, audio: jsonAudio.length ? jsonAudio : pageAudio } : null;
    }).catch(function () { return null; })
    .then(function (found) {
      if (found) return found;
      // Fallback: scrape the player page HTML for an m3u8 URL.
      return httpGet(playerUrl, BASE + "/").then(function (playerHtml) {
        var m = playerHtml.match(/["'](https?:\/\/[^"'\s]+\.m3u8[^"'\s]*?)["']/);
        if (!m) return null;
        var playerAudio = asAudioFromHtml(playerHtml);
        return { url: m[1], audio: playerAudio.length ? playerAudio : pageAudio };
      }).catch(function () { return null; });
    });
  }).catch(function () { return null; });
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

// Quality rank (v1.1.2, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function animesaltQualityRank(q) {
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
function animesaltStickTier(r) {
  var q = animesaltQualityRank(r && r.quality);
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
function animesaltStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function animesaltSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = animesaltStickTier(a.r) - animesaltStickTier(b.r);
    if (d !== 0) return d;
    d = animesaltStickSize(a.r) - animesaltStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (animesaltStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function animesaltPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = animesaltQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var isTv = mediaType === "tv";
  var kind = isTv ? "series" : "movie";
  if (isTv && (seasonNum == null || episodeNum == null)) return Promise.resolve([]);

  return tmdbMeta(tmdbId, mediaType).then(function (meta) {
    if (!meta || !meta.title || !meta.isAnimation) return [];
    var variants = titleVariants(meta.title);
    return tryDirectFast(meta.title, kind).then(function (fast) {
      if (fast) return fast;
    var chain = Promise.resolve(null);
    variants.forEach(function (v) {
      chain = chain.then(function (found) {
        if (found) return found;
        return searchSite(v, kind, meta.year);
      });
    });
    return chain.then(function (target) {
      if (target) return target;
      // Direct slugs for every variant, not just the canonical title:
      // the site lists "Crayon Shin-chan" as "Shinchan", so the main
      // series lives at /series/shinchan/ while /series/crayon-shin-chan/
      // redirects to the spin-off (rejected by the title check above).
      var dChain = Promise.resolve(null);
      variants.forEach(function (v) {
        dChain = dChain.then(function (found) {
          if (found) return found;
          return tryDirectUrl(v, kind);
        });
      });
      return dChain;
    });
    });
  }).then(function (target) {
    if (!target) return [];
    var pagePromise = isTv
      ? getEpisodeUrl(target.url, seasonNum, episodeNum, target.html)
      : Promise.resolve({ url: target.url, audio: [] });
    return pagePromise.then(function (page) {
      if (!page || !page.url) return [];
      return getM3u8(page.url).then(function (found) {
        var m3u8 = found && found.url;
        if (!m3u8 || !/^https?:\/\//.test(m3u8)) return [];
        var rowAudio = (found.audio && found.audio.length) ? found.audio
          : ((page.audio && page.audio.length) ? page.audio : "Multi-Audio");
        var streamLabel = formatStreamSize({ title: target.title, quality: "Unknown", season: isTv ? seasonNum : undefined, episode: isTv ? episodeNum : undefined, audio: rowAudio, source: "AnimeSalt", url: m3u8 });
        return animesaltPrefixQuality(animesaltSortByQuality([{
          name: "AnimeSalt",
          title: "AnimeSalt",
          size: streamLabel,
          url: m3u8,
          quality: "Unknown",
          type: "direct",
        }]));
      });
    });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.AnimeSaltScraperModule = { getStreams: getStreams };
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
