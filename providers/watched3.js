/*
 * Watched — Nuvio plugin (scraper) v1.0.2
 *
 * Source: watched.cx — own first-party VOD API, TMDB-keyed, no login.
 * Flow (read from the site's own client code, chunk 6948):
 *   0. GET the player page first (priming): establishes the DDoS-Guard session
 *      cookies (__ddg*) exactly as a browser does when it loads the page
 *      before calling the API. v1.0.1 posted /access with an empty jar.
 *   1. POST /api/vod/access {tmdbId, mediaType, season?, episode?}
 *      -> {access:{routes:{<server>:{path, ticket, boxes?, media?}}, boxes:[...],
 *                    vega:{boxes:[host], path, ticket, media}, expiresAt}}
 *   2. Vega:  GET https://<vega.boxes[0]>/md<vega.path>?ticket=<vega.ticket>
 *      -> {streams:[{url, quality, edgeTicket}]}  (mp4; host = vega.media or docker.surf)
 *      On 401, re-POST /access once and retry.
 *   3. Iris / Raf (margiela): routed box fetch. Route = access.routes[<server>];
 *      boxes = route.boxes || access.boxes. For each box (in order):
 *      GET <boxUrl><route.path>?server=auto&ticket=<route.ticket>[&after=<slug>]
 *      boxUrl: iris -> https://<box>/i ; margiela -> https://<box>/g
 *              (margiela regional box eu|east|west.<host> -> https://<media||clubpenguin.quest>/<region>/g ;
 *               box "local" -> same-origin https://watched.cx/<letter>)
 *      -> {ok:true, source:"<slug>"?, streams:[{url:"/m/<slug>/", kind, height, captions?}]}
 *      Final URL = <boxUrl> + <stream.url>. Follow "source" slugs up to 4 pages.
 *      Margiela sources pointing at watched.cx are decoys — drop them.
 *   4. Phoenix (jycdn): NOT routed — POST /api/vod/server
 *      {tmdbId, mediaType, season?, episode?, server:"jycdn"}
 *      -> {stream:{sources:[{url, kind, quality}], kind}}
 *   5. Subtitles (best effort): POST /api/vod/subtitles -> {subtitles:[...]}
 *
 * v1.0.0 used /api/vod/server for iris/margiela and /api/vod/vega for Vega —
 * the client never calls those endpoints for those servers, so PHM returned 0
 * streams in-app. v1.0.1 follows the access-driven flow above.
 *
 * NOTE: the API refuses VPN/server networks (403 {"error":"Not available here."}).
 * It works from a residential IP (user-confirmed: plays on their phone), so this
 * provider can only be verified in-app. From this VM every API call 403s and the
 * provider returns [] cleanly — that is the gate, not a code bug.
 */
var MAIN_URL = "https://watched.cx";
var API = MAIN_URL + "/api/vod";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
var LETTER = { iris: "i", margiela: "g", prism: "p", kitsune: "k", tanuki: "n", astra: "a", trojan: "t" };
var SERVER_NAME = { vega: "Vega (4K)", jycdn: "Phoenix", iris: "Iris (multi-audio)", margiela: "Raf" };
var DEFAULT_HOST = "docker.surf";
var ROUTED = ["iris", "margiela"];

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
function fetchTimeout(url, options, timeoutMs, noCookies) {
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
  if (!noCookies) {
    var ck = cookieHeader();
    if (ck && !opts.headers["Cookie"]) opts.headers["Cookie"] = ck;
  }
  if (ctrl) opts.signal = ctrl.signal;
  var p = fetch(url, opts);
  if (timer) p = p.then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
  return p;
}
function postJson(path, body, timeoutMs, referer) {
  var headers = { "Content-Type": "application/json", "Origin": MAIN_URL };
  if (referer) headers["Referer"] = referer;
  return fetchTimeout(API + path, { method: "POST", headers: headers, body: JSON.stringify(body) }, timeoutMs || 10000, false).then(function (r) {
    absorbCookies(r);
    if (!r.ok) return null;
    return r.json().catch(function () { return null; });
  }).catch(function () { return null; });
}
function getJson(url, timeoutMs, referer) {
  var headers = {};
  if (referer) headers["Referer"] = referer;
  return fetchTimeout(url, { headers: headers }, timeoutMs || 12000, true).then(function (r) {
    if (r.status === 401) return { __status: 401 };
    if (!r.ok) return null;
    return r.json().catch(function () { return null; });
  }).catch(function () { return null; });
}
function isHost(h) {
  return typeof h === "string" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h);
}
function isRelM(u) {
  return typeof u === "string" && /^\/m\/[\w-]+\/$/.test(u);
}
function isVegaStreamUrl(u) {
  return typeof u === "string" && /^\/m\/[a-f0-9-]{36}(?:\.(?:mp4|jpg|png))?\?grant=[\w-]{43}(?:&tie=n1\.[\w-]{1,96}\.\d{1,10})?$/.test(u);
}
function cleanQuality(q) {
  if (q == null) return "";
  var s = String(q).replace(/[^0-9]/g, "");
  return s ? s + "p" : String(q);
}
function qualityOf(s) {
  if (s && typeof s.height === "number" && s.height > 0) return s.height + "p";
  return cleanQuality(s && s.quality);
}
function playerUrl(target) {
  return MAIN_URL + (target.mediaType === "tv" ? "/tv/" : "/movie/") + target.tmdbId;
}

// --- Vega (via access.vega) ---
function fetchVega(vega, target, getAccess) {
  if (!vega) return Promise.resolve([]);
  var boxes = vega.boxes || [];
  var box = (boxes.length && typeof boxes[0] === "string") ? boxes[0] : null;
  if (!box || !vega.path || !vega.ticket) return Promise.resolve([]);
  var mdUrl = "https://" + box + "/md" + vega.path + "?ticket=" + encodeURIComponent(vega.ticket);
  function parse(d) {
    if (!d || !d.streams || !d.streams.length) return [];
    var host = isHost(vega.media) ? vega.media : DEFAULT_HOST;
    var out = [];
    for (var i = 0; i < d.streams.length; i++) {
      var s = d.streams[i] || {};
      if (!isVegaStreamUrl(s.url) && !(typeof s.url === "string" && s.url.charAt(0) === "/")) continue;
      var url = "https://" + host + s.url;
      if (s.edgeTicket && typeof s.edgeTicket === "string") {
        url += (url.indexOf("?") >= 0 ? "&" : "?") + "ticket=" + encodeURIComponent(s.edgeTicket);
      }
      out.push({ url: url, kind: "mp4", quality: qualityOf(s), server: "vega" });
    }
    out.sort(function (a, b) {
      var qa = parseInt(a.quality, 10) || 0, qb = parseInt(b.quality, 10) || 0;
      return qb - qa;
    });
    return out;
  }
  return getJson(mdUrl, 12000, playerUrl(target)).then(function (d) {
    if (d && d.__status === 401 && getAccess) {
      return getAccess().then(function (acc2) {
        if (!acc2 || !acc2.vega) return [];
        var v2 = acc2.vega;
        var b2 = (v2.boxes || [])[0];
        if (!b2 || !v2.path || !v2.ticket) return [];
        return getJson("https://" + b2 + "/md" + v2.path + "?ticket=" + encodeURIComponent(v2.ticket), 12000, playerUrl(target)).then(function (d2) {
          if (!d2 || d2.__status) return [];
          var save = vega.media; vega.media = v2.media;
          var out = parse(d2);
          vega.media = save;
          return out;
        });
      });
    }
    if (!d || d.__status) return [];
    return parse(d);
  });
}

// --- Routed servers (iris, margiela) ---
function boxBase(box, serverId, media) {
  var letter = LETTER[serverId] || serverId.charAt(0);
  if (box === "local") return "/" + letter;
  if (serverId === "margiela") {
    var m = /^(eu|east|west)\.(?:watched\.cx|voltality\.xyz|brightside\.rest)$/.exec(box);
    if (m) return "https://" + (isHost(media) ? media : "clubpenguin.quest") + "/" + m[1] + "/g";
  }
  return "https://" + box + "/" + letter;
}
function buildBoxUrl(box, serverId, pathWithQuery, media) {
  var base = boxBase(box, serverId, media);
  if (base.charAt(0) === "/") return MAIN_URL + base + pathWithQuery;
  return base + pathWithQuery;
}
function routedSources(body, base, serverId) {
  var out = [];
  if (!body || body.ok !== true || !body.streams) return out;
  for (var i = 0; i < body.streams.length; i++) {
    var s = body.streams[i] || {};
    if (s.kind !== "hls" && s.kind !== "mp4") continue;
    if (s.relay !== undefined) continue;
    if (!isRelM(s.url)) continue;
    var url = base + s.url;
    if (serverId === "margiela" && url.indexOf("watched.cx") >= 0) continue;
    var row = { url: url, kind: s.kind, quality: qualityOf(s), server: null };
    if (s.captions && s.captions.length) {
      var subs = [];
      for (var j = 0; j < s.captions.length; j++) {
        var c = s.captions[j] || {};
        if (!isRelM(c.url)) continue;
        var lang = (typeof c.language === "string" && c.language) || (typeof c.lang === "string" && c.lang) || (typeof c.srclang === "string" && c.srclang) || "";
        var label = (typeof c.label === "string" && c.label) || (typeof c.name === "string" && c.name) || lang || "Subtitles";
        subs.push({ url: base + c.url, lang: lang, label: label });
      }
      if (subs.length) row.subtitles = subs;
    }
    out.push(row);
  }
  return out;
}
function fetchRouted(serverId, route, globalBoxes, target) {
  if (!route || !route.path || !route.ticket) return Promise.resolve([]);
  var boxes = (route.boxes && route.boxes.length) ? route.boxes : (globalBoxes || []);
  if (!boxes.length) return Promise.resolve([]);
  var after = null;
  var tried = {};
  var referer = playerUrl(target);
  function onePage() {
    var params = "server=auto&ticket=" + encodeURIComponent(route.ticket);
    if (after) params += "&after=" + encodeURIComponent(after);
    var pathWithQuery = route.path + "?" + params;
    var chain = Promise.resolve(null);
    for (var b = 0; b < boxes.length; b++) {
      (function (box) {
        chain = chain.then(function (found) {
          if (found) return found;
          var url = buildBoxUrl(box, serverId, pathWithQuery, route.media);
          return getJson(url, 12000, referer).then(function (body) {
            if (!body || body.__status) return null;
            return { box: box, body: body };
          });
        });
      })(boxes[b]);
    }
    return chain;
  }
  function loop(page) {
    if (page >= 4) return Promise.resolve([]);
    return onePage().then(function (res) {
      if (!res) return [];
      var body = res.body;
      if (body.ok !== true) return [];
      var base = boxBase(res.box, serverId, route.media);
      if (base.charAt(0) === "/") base = MAIN_URL + base;
      var srcs = routedSources(body, base, serverId);
      if (srcs.length) {
        for (var i = 0; i < srcs.length; i++) srcs[i].server = serverId;
        return srcs;
      }
      var slug = (typeof body.source === "string" && /^[\w-]{1,40}$/.test(body.source)) ? body.source : null;
      if (slug && !tried[slug]) {
        tried[slug] = true;
        after = slug;
        return loop(page + 1);
      }
      return [];
    });
  }
  return loop(0);
}

// --- Phoenix (jycdn): direct /api/vod/server POST ---
function fetchJycdn(target, referer) {
  var body = { tmdbId: target.tmdbId, mediaType: target.mediaType, server: "jycdn" };
  if (target.season != null) body.season = target.season;
  if (target.episode != null) body.episode = target.episode;
  return postJson("/server", body, 10000, referer).then(function (j) {
    if (!j) return [];
    var st = j.stream || null;
    if (!st || !st.sources || !st.sources.length) return [];
    var out = [];
    for (var i = 0; i < st.sources.length; i++) {
      var s = st.sources[i] || {};
      if (typeof s.url !== "string" || !s.url) continue;
      out.push({ url: s.url, kind: (s.kind === "mp4" || s.kind === "hls") ? s.kind : "hls", quality: qualityOf(s), server: "jycdn" });
    }
    return out;
  });
}

function fetchSubtitles(target, referer) {
  var body = { tmdbId: target.tmdbId, mediaType: target.mediaType };
  if (target.season != null) body.season = target.season;
  if (target.episode != null) body.episode = target.episode;
  return postJson("/subtitles", body, 8000, referer).then(function (j) {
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
    var referer = playerUrl(target);
    // Priming GET: load the player page first so the DDoS-Guard session
    // cookies (__ddg*) are in the jar before any API call, like a browser.
    await fetchTimeout(referer, { headers: {} }, 10000, false).then(function (r) {
      absorbCookies(r);
      return r.text().catch(function () { return ""; });
    }).catch(function () {});
    var access = null;
    function getAccess() {
      return postJson("/access", target, 10000, referer).then(function (j) {
        if (!j) return null;
        var acc = (j && j.access) ? j.access : j;
        if (acc && typeof acc === "object") { access = acc; return acc; }
        return null;
      });
    }
    access = await getAccess();
    var subsP = fetchSubtitles(target, referer);
    var jobs = [];
    jobs.push(access && access.vega ? fetchVega(access.vega, target, getAccess) : Promise.resolve([]));
    var routes = (access && access.routes) ? access.routes : {};
    var gBoxes = (access && access.boxes) ? access.boxes : [];
    jobs.push(fetchRouted("iris", routes.iris, gBoxes, target));
    jobs.push(fetchRouted("margiela", routes.margiela, gBoxes, target));
    jobs.push(fetchJycdn(target, referer));
    var results = await Promise.all(jobs);
    var subs = await subsP;
    var out = [];
    for (var k = 0; k < results.length; k++) {
      var list = results[k] || [];
      for (var m = 0; m < list.length; m++) {
        var s = list[m];
        var name = (SERVER_NAME[s.server] || s.server) + " - Watched";
        var title = (SERVER_NAME[s.server] || s.server) + (s.quality ? " " + s.quality : "");
        var row = {
          name: name,
          title: title,
          url: s.url,
          quality: s.quality || "",
          type: s.kind === "mp4" ? "mp4" : "hls",
          headers: { "Referer": referer, "User-Agent": UA }
        };
        if (s.subtitles && s.subtitles.length) row.subtitles = s.subtitles;
        else if (subs.length) row.subtitles = subs;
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
