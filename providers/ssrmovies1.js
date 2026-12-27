// SSR Movies (site9.ssrmovies.page, moved from site7) v1.0.0 (2026-12-27): new source at
// user order, from uploaded PlugX plug by Kotlinsyd. Chain: site search
// -> post -> LinksZilla view -> HubCloud drive -> hubcloud.php generate
// -> PixelServer -> direct Google-hosted file (older posts: Direct-Cloud
// generate -> direct file). Real direct files, no embed players.
// Adapted: exact gate (contiguous title + year/season, sequel/descriptor
// guard), v4 formatter, real audio labels only, phone quality prefixes,
// Fire Stick order/pick, explicit headers, TMDB_API_KEY global.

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


var BASE = "https://site9.ssrmovies.page";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";

function decodeEntities(s) {
  return String(s || "")
    .replace(/&#8211;|&#8212;/g, "-").replace(/&#8217;/g, "'").replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ");
}
function normWords(s) {
  return decodeEntities(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
}
function pad2(n) { return (n < 10 ? "0" : "") + n; }
async function fetchText(url, referer) {
  try {
    var r = await fetch(url, { headers: { "User-Agent": UA, "Referer": referer || (BASE + "/"),
      "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow" });
    if (!r || !r.ok) return null;
    var cookie = "";
    try {
      var sc = r.headers && r.headers.get ? r.headers.get("set-cookie") : "";
      if (sc) cookie = String(sc).split(/,(?=[^;,=]+=[^;,]*)/).map(function (c) {
        return c.split(";")[0].trim();
      }).filter(Boolean).join("; ");
    } catch (e) {}
    return { text: await r.text(), url: r.url || url, cookie: cookie };
  } catch (e) { return null; }
}
async function resolveMeta(id, isTv) {
  try {
    var key = (typeof TMDB_API_KEY !== "undefined") ? TMDB_API_KEY : "";
    if (!key) return null;
    var isImdb = typeof id === "string" && id.indexOf("tt") === 0;
    var url = isImdb
      ? "https://api.themoviedb.org/3/find/" + id + "?api_key=" + key + "&external_source=imdb_id"
      : "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + id + "?api_key=" + key;
    var r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json",
      "Accept-Language": "en-US,en;q=0.9" } });
    if (!r || !r.ok) return null;
    var d = await r.json();
    var item = isImdb ? ((isTv ? d.tv_results : d.movie_results) || [])[0] : d;
    if (!item || !(item.title || item.name)) return null;
    return { title: item.title || item.name,
      year: String(item.release_date || item.first_air_date || "").slice(0, 4),
      runtime: item.runtime || (item.episode_run_time && item.episode_run_time[0]) || null };
  } catch (e) { return null; }
}
// Exact gate: title phrase contiguous at post start (optional leading
// "the"), movie year must match, TV season must match, sequels rejected.
function scorePost(postTitle, meta, isTv, season) {
  var words = normWords(postTitle);
  var want = normWords(meta.title).filter(function (w) { return w !== "the" && w !== "a" && w !== "an"; });
  if (!want.length || !words.length) return -1;
  var startWords = words[0] === "the" ? words.slice(1) : words;
  if (startWords.slice(0, want.length).join(" ") !== want.join(" ")) return -1;
  var joined = " " + words.join(" ") + " ";
  if (isTv) {
    var sPad = pad2(season);
    var seasonOk = joined.indexOf(" s" + sPad + " ") >= 0 || joined.indexOf(" s" + season + " ") >= 0 ||
                   joined.indexOf(" season " + season + " ") >= 0 || joined.indexOf(" season " + sPad + " ") >= 0;
    if (!seasonOk) return -1;
  } else {
    if (meta.year && words.indexOf(meta.year) < 0) return -1;
    if (/\btrailer\b/i.test(postTitle)) return -1;
    var next = startWords[want.length];
    if (next && /^\d{1,2}$/.test(next) && want.indexOf(next) < 0) return -1;
    // word right after title must be year or a known descriptor, not more title
    var descriptors = { hindi:1, english:1, dual:1, multi:1, audio:1, web:1, dl:1, webrip:1, bluray:1,
      hdrip:1, dvdrip:1, hdtv:1, cam:1, ts:1, tamil:1, telugu:1, malayalam:1, kannada:1, bengali:1,
      punjabi:1, marathi:1, urdu:1, dubbed:1, subbed:1, subtitles:1, esub:1, esubs:1, "2160p":1,
      "1440p":1, "1080p":1, "720p":1, "480p":1, "360p":1, "4k":1, uhd:1, fhd:1, hd:1, hevc:1, x264:1,
      x265:1, "10bit":1, hdr:1, complete:1, season:1, part:1, chapter:1, vol:1, volume:1 };
    if (next && next !== meta.year && !descriptors[next] && !/^(19|20)\d\d$/.test(next)) return -1;
  }
  var score = 10;
  if (/hindi/i.test(postTitle)) score += 3;
  if (/dual audio/i.test(postTitle)) score += 2;
  if (/2160p|4k/i.test(postTitle)) score += 2;
  if (/1080p/i.test(postTitle)) score += 1;
  else if (/720p/i.test(postTitle)) score += 0.5;
  if (/tamil|telugu|malayalam|kannada/i.test(postTitle) && !/hindi/i.test(postTitle)) score -= 2;
  return score;
}
function parseSearch(html) {
  var out = [], seen = {}, re = /<a[^>]+href="(https:\/\/[a-z0-9]+\.ssrmovies\.page\/[^"]+)"[^>]*title="([^"]+)"/g, m;
  while ((m = re.exec(html)) !== null) {
    var url = m[1], title = decodeEntities(m[2]);
    if (seen[url]) continue; seen[url] = 1;
    if (/\/category\/|\/tag\/|\/page\//.test(url)) continue;
    out.push({ url: url, title: title });
  }
  return out;
}
function parsePostLinks(html, isTv, season, episode) {
  var links = [];
  var re = /(S(\d{1,2})E(\d{1,3})\s+via Single Links)|href="(https:\/\/secure\.linkszilla\.top\/view\/[^"]+)"[^>]*>([^<]*)/gi, m;
  var curSeason = null, curEpisode = null, sawHeading = false;
  while ((m = re.exec(html)) !== null) {
    if (m[1]) { sawHeading = true; curSeason = parseInt(m[2], 10); curEpisode = parseInt(m[3], 10); continue; }
    var label = decodeEntities(m[5] || "");
    var qm = label.match(/(2160p|1080p|720p|480p|360p)/i);
    if (!qm) continue;
    if (isTv) {
      if (!sawHeading) continue;
      if (curSeason !== season || curEpisode !== episode) continue;
    }
    var sizeM = label.match(/-\s*([\d.]+\s*(?:GB|MB))/i);
    links.push({ url: m[4], quality: qm[1].toLowerCase(), size: sizeM ? sizeM[1].replace(/\s+/g, "") : "" });
  }
  var order = { "2160p": 0, "1080p": 1, "720p": 2, "480p": 3, "360p": 4 }, byQ = {};
  links.forEach(function (l) { if (!byQ[l.quality]) byQ[l.quality] = l; });
  return Object.keys(byQ).map(function (q) { return byQ[q]; })
    .sort(function (a, b) { return order[a.quality] - order[b.quality]; }).slice(0, 3);
}
async function resolveDirectCloud(dcUrl, link) {
  var page = await fetchText(dcUrl, BASE + "/");
  if (!page) return null;
  var uidM = page.text.match(/data-uid="([^"]+)"/);
  var tokM = page.text.match(/data-token="([^"]+)"/);
  var fileNameM = page.text.match(/<title>([^<]+)<\/title>/i);
  if (!uidM || !tokM) return null;
  var origin = page.url.match(/^https:\/\/[^/]+/)[0];
  try {
    var r = await fetch(origin + "/action", {
      method: "POST",
      headers: { "User-Agent": UA, "Content-Type": "application/json; charset=UTF-8",
        "X-Requested-With": "xmlhttprequest", "Referer": page.url, "Accept-Language": "en-US,en;q=0.9",
        "Cookie": page.cookie || "" },
      body: JSON.stringify({ type: "DOWNLOAD_GENERATE", payload: { uid: uidM[1], access_token: tokM[1] } })
    });
    if (!r || !r.ok) return null;
    var d = await r.json();
    var direct = d && (d.download_url || (d.data && d.data.download_url));
    if (!direct || direct.indexOf("http") !== 0) return null;
    return { url: direct, quality: link.quality, size: link.size, server: "Direct-Cloud",
      fileName: fileNameM ? decodeEntities(fileNameM[1]).trim() : "" };
  } catch (e) { return null; }
}
async function resolveQuality(link) {
  var z = await fetchText(link.url, BASE + "/");
  if (!z) return null;
  var hub = z.text.match(/href="(https:\/\/hubcloud\.[^"]+\/drive\/[^"]+)"/i);
  if (!hub) {
    var dc = z.text.match(/href="(https:\/\/dl\.direct-cloud\.[^"]+)"/i);
    if (!dc) return null;
    return resolveDirectCloud(decodeEntities(dc[1]), link);
  }
  var h = await fetchText(decodeEntities(hub[1]), link.url);
  if (!h) return null;
  var gen = h.text.match(/href="(https:\/\/[^"]*hubcloud\.php[^"]*)"/i);
  if (!gen) return null;
  var fileNameM = h.text.match(/<title>([^<]+)<\/title>/i);
  var fileName = fileNameM ? decodeEntities(fileNameM[1]).trim() : "";
  var g = await fetchText(decodeEntities(gen[1]), hub[1]);
  if (!g) return null;
  var pix = g.text.match(/href="(https:\/\/pixel\.hubcloud\.[^"]+)"/i);
  if (!pix) {
    // Generate page now: TBOX zip + PixelServer:2 pixeldrain button
    // (often a dead id) while page HTML names other live pixeldrain
    // ids for this file. Scan all, keep first live (info success).
    var ids = [], seenId = {}, pm, pixRe = /pixeldrain\.[a-z]+\/u\/([a-zA-Z0-9]+)/g;
    while ((pm = pixRe.exec(g.text)) !== null) {
      if (!seenId[pm[1]]) { seenId[pm[1]] = 1; ids.push(pm[1]); }
    }
    var checks = await Promise.all(ids.map(function (id) {
      return fetch("https://pixeldrain.dev/api/file/" + id + "/info",
        { headers: { "User-Agent": UA, "Accept": "application/json", "Accept-Language": "en-US,en;q=0.9" } })
        .then(function (ir) { return ir && ir.ok ? ir.json() : null; })
        .then(function (ij) { return ij && ij.success === true ? id : null; })
        .catch(function () { return null; });
    }));
    for (var pi = 0; pi < checks.length; pi++) {
      if (checks[pi])
        return { url: "https://pixeldrain.dev/api/file/" + checks[pi], quality: link.quality,
          size: link.size, server: "HubCloud", fileName: fileName };
    }
    return null;
  }
  var p = await fetchText(decodeEntities(pix[1]), gen[1]);
  if (!p) return null;
  var direct = null;
  var lm = p.url.match(/[?&]link=([^&]+)/);
  if (lm) { try { direct = decodeURIComponent(lm[1]); } catch (e) {} }
  if (!direct) {
    var dm = p.text.match(/https:\/\/video-downloads\.googleusercontent\.com\/[^\s"'<>]+/);
    if (dm) direct = dm[0];
  }
  if (!direct || direct.indexOf("http") !== 0) return null;
  return { url: direct, quality: link.quality, size: link.size, server: "HubCloud", fileName: fileName };
}
function parseAudio(text) {
  var langs = ["Hindi", "English", "Tamil", "Telugu", "Malayalam", "Kannada", "Bengali",
    "Punjabi", "Marathi", "Urdu", "Japanese", "Korean", "Chinese"];
  var out = [];
  for (var i = 0; i < langs.length; i++)
    if (new RegExp("\\b" + langs[i] + "\\b", "i").test(text)) out.push(langs[i]);
  return out;
}
function sizeGB(s) {
  var m = String(s || "").match(/([\d.]+)\s*(GB|MB)/i);
  if (!m) return 0;
  var n = parseFloat(m[1]);
  return /MB/i.test(m[2]) ? n / 1024 : n;
}
function qualityRank(q) { var m = String(q || "").match(/(\d{3,4})/); return m ? parseInt(m[1], 10) : 0; }
function stickTier(r) {
  var q = qualityRank(r.quality);
  var heavy = /hevc|x265|h\.?265|av1|10bit/i.test(String(r._fileName || ""));
  if (q > 1440 || sizeGB(r._size) > 10) return 8;
  if (q >= 1080) return heavy ? 4 : 0;
  if (q >= 720) return heavy ? 5 : 1;
  if (q > 0) return 2;
  return 7;
}
function finish(rows) {
  var sorted = rows.map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) {
      var d = stickTier(a.r) - stickTier(b.r);
      if (d !== 0) return d;
      var sd = sizeGB(a.r._size) - sizeGB(b.r._size);
      return sd !== 0 ? sd : a.i - b.i;
    }).map(function (x) { return x.r; });
  for (var k = 0; k < sorted.length; k++) {
    if (stickTier(sorted[k]) <= 2) {
      if (typeof sorted[k].size === "string" && sorted[k].size.indexOf("Fire Stick pick") === -1)
        sorted[k].size += "\n\uD83D\uDCFA Fire Stick pick";
      break;
    }
  }
  sorted.forEach(function (r) {
    delete r._fileName; delete r._size;
    var rank = qualityRank(r.quality);
    var n = rank > 1440 ? 6 : rank >= 1080 ? 5 : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = ""; for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return sorted;
}
async function getStreams(tmdbId, mediaType, season, episode) {
  var out = [];
  try {
    var isTv = mediaType === "tv" || mediaType === "series";
    var sNum = parseInt(season, 10) || 1, eNum = parseInt(episode, 10) || 1;
    var meta = await resolveMeta(tmdbId, isTv);
    if (!meta) return out;
    var search = await fetchText(BASE + "/?s=" + encodeURIComponent(meta.title), BASE + "/");
    if (!search) return out;
    var posts = parseSearch(search.text)
      .map(function (p) { return { url: p.url, title: p.title, score: scorePost(p.title, meta, isTv, sNum) }; })
      .filter(function (p) { return p.score >= 0; })
      .sort(function (a, b) { return b.score - a.score; });
    if (!posts.length) return out;
    // Older titles use per-quality posts whose links may be dead file
    // hosts; try next exact post while still fast (cap 3, <25s).
    var t0 = Date.now(), resolved = [], chosen = posts[0];
    for (var ppi = 0; ppi < posts.length && ppi < 3; ppi++) {
      if (ppi > 0 && Date.now() - t0 > 25000) break;
      var post = await fetchText(posts[ppi].url, BASE + "/");
      if (!post) continue;
      var links = parsePostLinks(post.text, isTv, sNum, eNum);
      if (!links.length) continue;
      resolved = await Promise.all(links.map(function (l) {
        return resolveQuality(l).catch(function () { return null; });
      }));
      if (resolved.some(function (r) { return !!r; })) { chosen = posts[ppi]; break; }
      resolved = [];
    }
    resolved.forEach(function (r) {
      if (!r) return;
      var audio = parseAudio(chosen.title + " " + r.fileName);
      var sizeLabel = r.size ? r.size.replace(/([0-9.]+)\s*(GB|MB)/i, "$1 $2").toUpperCase() : "";
      var sz = formatStreamSize({ source: "SSR Movies", title: meta.title, year: meta.year,
        runtime: meta.runtime, quality: r.quality,
        season: isTv ? sNum : undefined, episode: isTv ? eNum : undefined,
        audio: audio, size: sizeLabel, server: r.server, url: r.url });
      out.push({ name: "SSR Movies", title: "SSR Movies", size: sz, url: r.url,
        quality: r.quality, type: "direct", _fileName: r.fileName, _size: r.size,
        headers: { "User-Agent": UA },
        behaviorHints: { proxyHeaders: { request: { "User-Agent": UA } } } });
    });
  } catch (e) {}
  return finish(out);
}
if (typeof module !== "undefined" && module.exports) { module.exports = { getStreams: getStreams }; }
try { global.getStreams = getStreams; } catch (e) {}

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
