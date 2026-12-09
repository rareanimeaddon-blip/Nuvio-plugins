/*
 * Watched — Nuvio plugin (scraper)
 *
 * Source: watched.cx — own first-party VOD API, TMDB-keyed, no login.
 * Flow (read from the site's own client code, chunk 6948):
 *   POST /api/vod/access {tmdbId, mediaType, season?, episode?}  (availability; best effort)
 *   POST /api/vod/server {tmdbId, mediaType, season?, episode?, server}
 *        -> {stream:{sources:[{url, kind, quality}], kind}}   (jycdn, iris, margiela)
 *   POST /api/vod/vega   {mediaType, tmdbId, season?, episode?}
 *        -> {vega:{boxes:[host], path, ticket, media}}
 *   GET  https://<box>/md<path>?ticket=<ticket>
 *        -> {streams:[{url, quality, edgeTicket}]}   (Vega mp4; host defaults to docker.surf)
 *   POST /api/vod/subtitles {tmdbId, mediaType, season?, episode?}  (best effort)
 * Servers: vega "Vega (4K)", jycdn "Phoenix", iris "Iris (multi-audio)", margiela "Raf".
 *
 * NOTE: the API refuses VPN/server networks (403 {"error":"Not available here."}).
 * It works from a residential IP (user-confirmed: plays on their phone), so this
 * provider can only be verified in-app. From this VM every API call 403s and the
 * provider returns [] cleanly — that is the gate, not a code bug.
 */
var MAIN_URL = "https://watched.cx";
var API = MAIN_URL + "/api/vod";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
var SERVERS = [
  { id: "vega", name: "Vega (4K)" },
  { id: "jycdn", name: "Phoenix" },
  { id: "iris", name: "Iris (multi-audio)" },
  { id: "margiela", name: "Raf" }
];
var DEFAULT_HOST = "docker.surf";

var jar = {};
function absorbCookies(res) {
  try {
    var list = null;
    if (res.headers && typeof res.headers.getSetCookie === "function") list = res.headers.getSetCookie();
    else if (res.headers && typeof res.headers.get === "function") {
      var sc = res.headers.get("set-cookie");
      if (sc) list = sc.split(/,(?=[^;,]+=)/);
    }
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      var pair = String(list[i]).split(";")[0];
      var j = pair.indexOf("=");
      if (j > 0) jar[pair.slice(0, j).trim()] = pair.slice(j + 1).trim();
    }
  } catch (e) {}
}
function cookieHeader() {
  var out = [];
  for (var k in jar) out.push(k + "=" + jar[k]);
  return out.join("; ");
}
function sleep(ms) {
  return new Promise(function (res) {
    try {
      if (typeof setTimeout === "function") setTimeout(res, ms);
      else { var t0 = Date.now(); while (Date.now() - t0 < ms) {} res(); }
    } catch (e) { res(); }
  });
}
function fetchTimeout(url, options, timeoutMs) {
  var ctrl = null;
  var timer = null;
  try {
    if (typeof AbortController !== "undefined") {
      ctrl = new AbortController();
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs);
    }
  } catch (e) { ctrl = null; }
  var opts = options || {};
  opts.headers = opts.headers || {};
  if (!opts.headers["User-Agent"]) opts.headers["User-Agent"] = UA;
  if (!opts.headers["Referer"]) opts.headers["Referer"] = MAIN_URL + "/";
  var ck = cookieHeader();
  if (ck && !opts.headers["Cookie"]) opts.headers["Cookie"] = ck;
  if (ctrl) opts.signal = ctrl.signal;
  var p = fetch(url, opts);
  if (timer) p = p.then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
  return p;
}
function postJson(path, body, timeoutMs) {
  return fetchTimeout(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }, timeoutMs || 10000).then(function (r) {
    absorbCookies(r);
    if (!r.ok) return null;
    return r.json().catch(function () { return null; });
  }).catch(function () { return null; });
}
function isHost(h) {
  return typeof h === "string" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h);
}
function isRelPath(u) {
  return typeof u === "string" && u.charAt(0) === "/" && u.length > 1;
}
function cleanQuality(q) {
  if (q == null) return "";
  var s = String(q).replace(/[^0-9]/g, "");
  return s ? s + "p" : String(q);
}

function fetchServer(serverId, target) {
  var body = { tmdbId: target.tmdbId, mediaType: target.mediaType, server: serverId };
  if (target.season != null) body.season = target.season;
  if (target.episode != null) body.episode = target.episode;
  var path = serverId === "vega" ? "/vega" : "/server";
  if (serverId === "vega") {
    body = { mediaType: target.mediaType, tmdbId: target.tmdbId };
    if (target.season != null) body.season = target.season;
    if (target.episode != null) body.episode = target.episode;
  }
  return postJson(path, body, 10000).then(function (j) {
    if (!j) return [];
    if (serverId === "vega") return fetchVegaStreams(j, target);
    var st = j.stream || null;
    if (!st || !st.sources || !st.sources.length) return [];
    var out = [];
    for (var i = 0; i < st.sources.length; i++) {
      var s = st.sources[i] || {};
      if (typeof s.url !== "string" || !s.url) continue;
      out.push({
        url: s.url,
        kind: (s.kind === "mp4" || s.kind === "hls") ? s.kind : "hls",
        quality: cleanQuality(s.quality),
        server: serverId
      });
    }
    return out;
  });
}

function fetchVegaStreams(j, target) {
  var v = (j && j.vega) ? j.vega : j;
  if (!v) return Promise.resolve([]);
  var boxes = v.boxes || [];
  var box = (boxes.length && typeof boxes[0] === "string") ? boxes[0] : null;
  if (!box || !v.path || !v.ticket) return Promise.resolve([]);
  var mdUrl = "https://" + box + "/md" + v.path + "?ticket=" + encodeURIComponent(v.ticket);
  return fetchTimeout(mdUrl, { headers: {} }, 10000).then(function (r) {
    absorbCookies(r);
    if (!r.ok) return [];
    return r.json().catch(function () { return null; });
  }).then(function (d) {
    if (!d || !d.streams || !d.streams.length) return [];
    var host = isHost(v.media) ? v.media : DEFAULT_HOST;
    var out = [];
    for (var i = 0; i < d.streams.length; i++) {
      var s = d.streams[i] || {};
      if (!isRelPath(s.url)) continue;
      var url = "https://" + host + s.url;
      if (s.edgeTicket && typeof s.edgeTicket === "string") {
        url += (url.indexOf("?") >= 0 ? "&" : "?") + "ticket=" + encodeURIComponent(s.edgeTicket);
      }
      out.push({ url: url, kind: "mp4", quality: cleanQuality(s.quality), server: "vega" });
    }
    out.sort(function (a, b) {
      var qa = parseInt(a.quality, 10) || 0, qb = parseInt(b.quality, 10) || 0;
      return qb - qa;
    });
    return out;
  }).catch(function () { return []; });
}

function fetchSubtitles(target) {
  var body = { tmdbId: target.tmdbId, mediaType: target.mediaType };
  if (target.season != null) body.season = target.season;
  if (target.episode != null) body.episode = target.episode;
  return postJson("/subtitles", body, 8000).then(function (j) {
    if (!j || !j.subtitles || !j.subtitles.length) return [];
    var out = [];
    for (var i = 0; i < j.subtitles.length; i++) {
      var s = j.subtitles[i] || {};
      if (typeof s.url !== "string" || !s.url) continue;
      out.push({ url: s.url, lang: s.lang || s.language || "", label: s.label || s.name || s.lang || "" });
    }
    return out;
  });
}

function serverName(id) {
  for (var i = 0; i < SERVERS.length; i++) if (SERVERS[i].id === id) return SERVERS[i].name;
  return id;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var id = parseInt(tmdbId, 10);
    if (!id) return [];
    var isTV = mediaType === "tv";
    var target = { tmdbId: id, mediaType: isTV ? "tv" : "movie" };
    if (isTV) {
      target.season = season != null ? parseInt(season, 10) : 1;
      target.episode = episode != null ? parseInt(episode, 10) : 1;
      if (!target.season || !target.episode) return [];
    }
    jar = {};
    // Availability/session handshake first (mirrors the site's own flow). Best effort.
    await postJson("/access", target, 8000);
    var subsP = fetchSubtitles(target);
    var jobs = [];
    for (var i = 0; i < SERVERS.length; i++) {
      jobs.push(fetchServer(SERVERS[i].id, target));
    }
    var results = await Promise.all(jobs);
    var subs = await subsP;
    var out = [];
    for (var k = 0; k < results.length; k++) {
      var list = results[k] || [];
      for (var m = 0; m < list.length; m++) {
        var s = list[m];
        var name = serverName(s.server) + " - Watched";
        var title = serverName(s.server) + (s.quality ? " " + s.quality : "");
        var row = {
          name: name,
          title: title,
          url: s.url,
          quality: s.quality || "",
          type: s.kind === "mp4" ? "mp4" : "hls",
          headers: { "Referer": MAIN_URL + "/", "User-Agent": UA }
        };
        if (subs.length) row.subtitles = subs;
        out.push(row);
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

if (typeof module !== "undefined" && module.exports) module.exports = { getStreams: getStreams };
if (typeof global !== "undefined") global.getStreams = getStreams;
