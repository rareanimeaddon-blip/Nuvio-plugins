/*
 * ThugTV — Nuvio plugin (scraper)
 *
 * Source: thugtv.st / embed.thugtv.st — own first-party stream API, TMDB-keyed,
 * no login, no API key, no bot gate (verified live 2026-12-06).
 *
 *   GET https://api.thugtv.online/api/stream/movie/{tmdbId}
 *   GET https://api.thugtv.online/api/stream/tv/{tmdbId}/{season}/{episode}
 *     -> { sources: [...], pending: false }
 *
 * ONLY the site's own direct servers are used (user rule: original servers,
 * nothing scraped or re-framed from anywhere else):
 *
 *   Citadel (server-direct-castle): direct signed HLS on img1.hscow.com,
 *     720p + 480p variants, .vtt subtitles, per-language audio playlists
 *     (EN, HI, TA, ...). Playlist + first segment verified live (200, 206,
 *     segment starts with MPEG-TS sync byte 0x47).
 *   Prime (server-direct-prime): resolvePath -> GET {api}/stream/direct/prime/...
 *     -> { status: "ready", source: { url } } — direct HLS on thugtvrelay.icu,
 *     quality "Auto". Playlist verified live (200, real VOD playlist).
 *
 * DELIBERATELY EXCLUDED:
 *   MovieBox (server-direct-moviebox) — banned by name.
 *   Velvet (server-direct-moviebox-tv) — MovieBox content re-served through
 *     ThugTV's own worker (URL path /moviebox/...) AND currently down
 *     (503 "Storage box upstream authentication not configured").
 *   All 11 embed lanes — third-party re-frames, not ThugTV servers:
 *     Vidrift, Vidly, VidBolt, Vixsrc (banned vidfamily), Vidrock,
 *     VidSrc (banned vidfamily), AnyEmbed, AutoEmbed, VidLink (banned
 *     vidfamily), Videasy, MultiEmbed.
 *
 * Coverage (verified live 2026-12-06): Hollywood + TV strong
 * (Matrix, Inception, Project Hail Mary, Sinners 2025: Citadel + Prime;
 * Breaking Bad S1E1: Citadel 720p EN+HI audio + Prime).
 * Bollywood / sitcoms are Prime-only (Dangal, 3 Idiots, Friends S1E1:
 * no Citadel). Unknown TMDB ids return no direct streams (never throws).
 *
 * Stream URLs are signed and short-lived (Citadel Expires ~2 days, Prime
 * ticket per resolve) — resolved fresh on every call, never cached.
 *
 * v1.0.1: v4 stream formatter — every row reads "ThugTV" with a body of
 * season/episode (TV), quality, audio, server (Citadel/Prime) and subtitles.
 *
 * v1.0.2: all audio tracks surfaced — same-file audio entries are muxed
 * tracks inside the main file (ffprobe-verified: BB S1E1 carries EN+HI in
 * one file), so their languages now label the main row instead of being
 * dropped by the path dedup; separate-file audios still get own rows.
 *
 * v1.0.3 (2026-12-10): re-ship under a new filename, code unchanged —
 * the app was still running a cached older ThugTV file and showing plain
 * rows, so a new filename forces it to download the current code.
 *
 * v1.0.7 (2026-12-16): site moved embed.thugtv.st -> embed.thugtv.cc and
 * api.thugtv.online origin went down (521); the stream API now answers on
 * the embed host itself (embed.thugtv.cc/api/stream/...). New base first,
 * old bases kept as fallback, referer updated to .cc.
 *
 * v1.0.8 (2026-12-24): site added a rotating path segment to its API
 * base (…/api/v-dsbetnwz/stream/…); the plain …/api/stream/… now 403s
 * "Please reload the page". Segment bases first (embed + thugtv.st,
 * both verified live), plain bases kept as fallback. Prime resolvePath
 * is relative to the segment base and verified ready there too.
 *
 * v1.0.9 (2026-12-24): self-healing segment derivation. The segment is
 * hardcoded in one of the embed page's JS chunks (…/api + "/v-…"), so
 * when every known base fails (next rotation: plain + stale-segment
 * bases 403 "Please reload the page"), the current segment is derived
 * live from the embed page's chunks and the stream list retried on
 * embed + thugtv.st segment bases. Fast path unchanged when the known
 * segment works. Also explicit Accept-Language/Accept headers (phone
 * OkHttp sends neither implicitly).
 *
 * v1.0.4 (2026-12-10): the formatter was in the WRONG FIELD — the app
 * displays the `size` field as the row body (Vivarium/MultiMovies/MovieBox
 * all put their formatted body in `size`), not `title`, so rows showed
 * only name + quality number. Body moved to `size`; `title` is now "ThugTV".
 */
"use strict";

var API_BASES = [
    "https://embed.thugtv.cc/api/v-dsbetnwz",
    "https://thugtv.st/api/v-dsbetnwz",
    "https://embed.thugtv.cc/api",
    "https://api.thugtv.online/api",
    "https://thugtv.st/api"
];
var DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
var HTTP_TIMEOUT_MS = 10000;
var RESOLVE_TIMEOUT_MS = 6000;

// WebOS-safe sleep: setTimeout when present, spin-wait fallback (webOS 22
// drops setTimeout in some runtimes — same pattern as AnimeDekho).
function sleep(ms) {
    return new Promise(function (resolve) {
        if (typeof setTimeout === "function") {
            setTimeout(resolve, ms);
        } else {
            var end = Date.now() + ms;
            while (Date.now() < end) { /* spin */ }
            resolve();
        }
    });
}

function timeoutSignal(ms) {
    try {
        if (typeof AbortController !== "undefined") {
            var c = new AbortController();
            if (typeof setTimeout === "function") {
                setTimeout(function () { try { c.abort(); } catch (e) {} }, ms);
            }
            return c.signal;
        }
    } catch (e) {}
    return undefined;
}

function isBlank(s) {
    return s == null || String(s).trim() === "";
}

function toIntOrNull(s) {
    if (s == null) return null;
    var t = String(s).trim();
    if (!/^[+-]?\d+$/.test(t)) return null;
    var n = parseInt(t, 10);
    return isNaN(n) ? null : n;
}

// Origin + path of a URL (no query): two signed URLs for the same file
// share a path. The API lists one entry per audio track, and entries that
// point at the main file are tracks muxed INSIDE it (ffprobe: BB S1E1 has
// EN+HI in one file) — same path means same file, not a duplicate to drop.
// Separate rows are only for entries whose path differs from the main file.
function urlPath(u) {
    try {
        var x = new URL(String(u));
        return x.protocol + "//" + x.host + x.pathname;
    } catch (e) {
        return String(u).split("?")[0];
    }
}

// "720p" -> 720, "Auto"/null -> 0 (unknown).
function qualityFromLabel(label) {
    if (label == null) return 0;
    var m = /(\d{3,4})\s*p/i.exec(String(label));
    return m ? parseInt(m[1], 10) : 0;
}

// __STREAM_LABEL_FORMATTER__ v4: heading is the provider name (in `name`),
// body is the essential info. Lines: 📂 Season N • 🎞️ Episode N (TV only) |
// 💎 Quality | 🔊 Audio | 🗄️ Server | 💬 Subtitles. Only lines with data
// are shown (no title/year: this provider never fetches TMDB metadata).
// Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatTitle(o) {
    try {
        o = o || {};
        var lines = [];
        if (o.season != null && o.episode != null)
            lines.push("📂 Season " + o.season + " • 🎞️ Episode " + o.episode);
        var q = o.quality != null ? String(o.quality).trim() : "";
        if (q && q.toLowerCase() !== "unknown") lines.push("💎 " + q);
        var audio = o.audio != null ? String(o.audio).trim() : "";
        if (audio && audio.toLowerCase() !== "unknown") lines.push("🔊 " + audio);
        var server = o.server != null ? String(o.server).trim() : "";
        if (server) lines.push("🗄️ " + server);
        var subs = o.subtitles;
        var langs = [];
        if (Array.isArray(subs)) {
            for (var i = 0; i < subs.length; i++) {
                var s = subs[i];
                var lg = s != null ? String(s.label || s.lang || "").trim() : "";
                if (lg && langs.indexOf(lg) === -1) langs.push(lg);
            }
        }
        if (langs.length) {
            var shown = langs.slice(0, 3).join(", ");
            if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
            lines.push("💬 " + shown);
        }
        return lines.join("\n");
    } catch (e) { return ""; }
}

function streamHeaders(referer) {
    return { "Referer": referer, "User-Agent": DESKTOP_UA };
}

function httpGetJson(url, referer) {
    return fetch(url, {
        method: "GET",
        headers: { "Referer": referer, "User-Agent": DESKTOP_UA, "Accept": "application/json", "Accept-Language": "en-US,en;q=0.9" },
        redirect: "follow",
        signal: timeoutSignal(HTTP_TIMEOUT_MS)
    }).then(function (res) {
        return res.text();
    }).then(function (text) {
        try {
            return JSON.parse(text);
        } catch (e) {
            return null;
        }
    }).catch(function (e) {
        return null;
    });
}

// The site's stream list for one title. Tries each API base in order.
// Returns { data, base } — the base that answered, so Prime resolves reuse it.
function fetchSources(tmdbId, mediaType, season, episode, referer, bases) {
    var path = mediaType === "tv"
        ? "/stream/tv/" + tmdbId + "/" + season + "/" + episode
        : "/stream/movie/" + tmdbId;
    var chain = Promise.resolve(null);
    (bases || API_BASES).forEach(function (base) {
        chain = chain.then(function (prev) {
            if (prev != null) return prev;
            return httpGetJson(base + path, referer).then(function (data) {
                if (data == null) return null;
                return { data: data, base: base };
            });
        });
    });
    return chain;
}


// Self-healing: the rotating API segment lives hardcoded in one of the
// embed page's JS chunks (bases ending /api get "/v-…" appended). Fetch
// the embed page, scan its chunks in small parallel batches, return the
// current segment or null. Only runs when every known base failed, so
// the fast path pays nothing. Bounded: max 30 chunks, 6s per fetch.
function httpGetText(url, referer) {
    return fetch(url, {
        method: "GET",
        headers: { "Referer": referer, "User-Agent": DESKTOP_UA, "Accept-Language": "en-US,en;q=0.9" },
        redirect: "follow",
        signal: timeoutSignal(6000)
    }).then(function (res) { return res.text(); }).catch(function () { return null; });
}

function segmentFromChunk(text) {
    if (!text) return null;
    var m = /concat\("(v-[a-z0-9]+)"\)/.exec(text) ||
            /\/api\/(v-[a-z0-9]+)\//.exec(text);
    return m ? m[1] : null;
}

function deriveSegment(referer) {
    return httpGetText(referer, referer).then(function (html) {
        if (!html) return null;
        var srcs = [];
        var re = /<script[^>]+src=["']([^"']+\.js)["']/g;
        var m;
        while ((m = re.exec(html)) !== null && srcs.length < 30) {
            var u = m[1];
            if (u.indexOf("http") !== 0) u = "https://embed.thugtv.cc" + (u.charAt(0) === "/" ? u : "/" + u);
            if (srcs.indexOf(u) === -1) srcs.push(u);
        }
        var chain = Promise.resolve(null);
        for (var i = 0; i < srcs.length; i += 6) {
            (function (batch) {
                chain = chain.then(function (found) {
                    if (found) return found;
                    return Promise.all(batch.map(function (u) {
                        return httpGetText(u, referer).then(segmentFromChunk);
                    })).then(function (segs) {
                        for (var j = 0; j < segs.length; j++) if (segs[j]) return segs[j];
                        return null;
                    });
                });
            })(srcs.slice(i, i + 6));
        }
        return chain;
    }).catch(function () { return null; });
}

// Prime ships only a resolvePath; one extra GET returns the real URL.
// Uses the same API base that served the list (a second base would double
// the wait when the title simply has no Prime stream). Short timeout:
// an unknown title hangs this endpoint instead of answering.
function resolvePrime(base, resolvePath, referer) {
    return fetch(base + resolvePath, {
        method: "GET",
        headers: { "Referer": referer, "User-Agent": DESKTOP_UA, "Accept": "application/json", "Accept-Language": "en-US,en;q=0.9" },
        redirect: "follow",
        signal: timeoutSignal(RESOLVE_TIMEOUT_MS)
    }).then(function (res) {
        return res.text();
    }).then(function (text) {
        try {
            var data = JSON.parse(text);
            if (data == null) return null;
            var src = data.source || null;
            if (src == null || isBlank(src.url)) return null;
            if (data.status != null && String(data.status) !== "ready") return null;
            return src;
        } catch (e) {
            return null;
        }
    }).catch(function (e) {
        return null;
    });
}

function subtitlesOf(src) {
    var out = [];
    var subs = src.subtitles || [];
    for (var i = 0; i < subs.length; i++) {
        var s = subs[i];
        if (s != null && !isBlank(s.url)) {
            out.push({
                lang: s.lang || "en",
                label: s.label || s.lang || "English",
                url: String(s.url)
            });
        }
    }
    return out;
}

// Citadel: one stream per quality variant of the main file, plus one 720p
// stream per extra audio language whose playlist is a DIFFERENT file.
// Same-file audio entries are tracks muxed inside the main file (the API
// lists one entry per track, all pointing at the same playlist) — their
// languages label the main row (🔊 English / Hindi) instead of being
// dropped, so the user sees every track the file carries and can switch
// audio in the player. Prime has no audio list from the API and one muxed
// audio per title, so it stays a single row.
function citadelStreams(src, referer, season, episode) {
    var out = [];
    var subs = subtitlesOf(src);
    var variants = src.qualityVariants || [];
    var mainUrl = src.url || null;
    var mainQuality = qualityFromLabel(src.quality) || 720;
    var audios = src.audioStreams || [];
    // Languages carried by the main file: every audio entry whose path
    // matches the main file is a muxed track inside it.
    var mainAudioLabels = [];
    var mainPath = isBlank(mainUrl) ? null : urlPath(mainUrl);
    for (var ai = 0; ai < audios.length; ai++) {
        var ae = audios[ai];
        if (ae == null || isBlank(ae.url)) continue;
        if (mainPath != null && urlPath(ae.url) !== mainPath) continue;
        var al = String(ae.label || ae.lang || "").trim();
        if (al && mainAudioLabels.indexOf(al) === -1) mainAudioLabels.push(al);
    }
    var mainAudio = mainAudioLabels.join(" / ");
    if (!isBlank(mainUrl)) {
        if (variants.length > 0) {
            for (var i = 0; i < variants.length; i++) {
                var v = variants[i];
                if (v == null || isBlank(v.url)) continue;
                var q = qualityFromLabel(v.label) || mainQuality;
                out.push({
                    name: "ThugTV",
                    title: "ThugTV", size: formatTitle({ season: season, episode: episode, quality: q + "p", audio: mainAudio, server: "Citadel", subtitles: subs }),
                    url: String(v.url),
                    quality: q,
                    headers: streamHeaders(referer),
                    type: "hls",
                    subtitles: subs
                });
            }
        } else {
            out.push({
                name: "ThugTV",
                title: "ThugTV", size: formatTitle({ season: season, episode: episode, quality: mainQuality + "p", audio: mainAudio, server: "Citadel", subtitles: subs }),
                url: String(mainUrl),
                quality: mainQuality,
                headers: streamHeaders(referer),
                type: "hls",
                subtitles: subs
            });
        }
    }
    // Extra audio languages in their OWN files (path differs from the main
    // file). Same-path entries are already labeled on the main row above.
    var seenPaths = {};
    if (mainPath != null) seenPaths[mainPath] = true;
    for (var j = 0; j < audios.length; j++) {
        var a = audios[j];
        if (a == null || isBlank(a.url)) continue;
        var label = a.label || a.lang || "Audio";
        var ap = urlPath(a.url);
        if (seenPaths[ap]) continue;
        seenPaths[ap] = true;
        out.push({
            name: "ThugTV",
            title: "ThugTV", size: formatTitle({ season: season, episode: episode, quality: "720p", audio: label, server: "Citadel", subtitles: subs }),
            url: String(a.url),
            quality: 720,
            headers: streamHeaders(referer),
            type: "hls",
            subtitles: subs
        });
    }
    return out;
}

function primeStream(src, referer, season, episode) {
    if (src == null || isBlank(src.url)) return null;
    var url = String(src.url);
    if (url.indexOf("data:") === 0) {
        // Sometimes Prime returns the master playlist inline as a base64
        // data: URI. The app cannot play a data: URI, so decode it and
        // emit the best variant playlist (a normal https URL) instead.
        var best = bestDataVariant(url);
        if (best == null) return null;
        return {
            name: "ThugTV",
            title: "ThugTV", size: formatTitle({ season: season, episode: episode, quality: best.quality + "p", server: "Prime" }),
            url: best.url,
            quality: best.quality,
            headers: streamHeaders(referer),
            type: "hls"
        };
    }
    var pq = qualityFromLabel(src.quality);
    return {
        name: "ThugTV",
        title: "ThugTV", size: formatTitle({ season: season, episode: episode, quality: pq > 0 ? pq + "p" : "", server: "Prime" }),
        url: url,
        quality: pq,
        headers: streamHeaders(referer),
        type: "hls"
    };
}

// Minimal base64 -> string (no atob dependency — webOS-safe).
function base64DecodeToString(b64) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var clean = String(b64).replace(/[^A-Za-z0-9+/=]/g, "");
    var out = [];
    var i = 0;
    while (i < clean.length) {
        var e1 = chars.indexOf(clean.charAt(i++));
        var e2 = chars.indexOf(clean.charAt(i++));
        var e3 = chars.indexOf(clean.charAt(i++));
        var e4 = chars.indexOf(clean.charAt(i++));
        if (e1 < 0 || e2 < 0) break;
        var n = (e1 << 18) | (e2 << 12) | ((e3 < 0 ? 0 : e3) << 6) | (e4 < 0 ? 0 : e4);
        out.push(String.fromCharCode((n >> 16) & 255));
        if (e3 >= 0) out.push(String.fromCharCode((n >> 8) & 255));
        if (e4 >= 0) out.push(String.fromCharCode(n & 255));
    }
    return out.join("");
}

// Decode a data: playlist and pick the best variant at or under 1080p
// (the site's own cap). Returns { url, quality } or null.
function bestDataVariant(dataUrl) {
    try {
        var comma = dataUrl.indexOf(",");
        if (comma === -1) return null;
        var text = base64DecodeToString(dataUrl.substring(comma + 1));
        if (text == null || text.indexOf("#EXTM3U") !== 0) return null;
        var lines = text.split("\n");
        var best = null;
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (line.indexOf("#EXT-X-STREAM-INF:") !== 0) continue;
            var rm = /RESOLUTION=(\d+)x(\d+)/.exec(line);
            if (rm == null) continue;
            var h = parseInt(rm[2], 10);
            var u = (lines[i + 1] || "").trim();
            if (u === "" || u.indexOf("http") !== 0) continue;
            if (h > 1080) continue;
            if (best == null || h > best.quality) best = { url: u, quality: h };
        }
        if (best != null) return best;
        // No variant at or under 1080p: take the smallest available.
        var smallest = null;
        for (var j = 0; j < lines.length; j++) {
            var l2 = lines[j];
            if (l2.indexOf("#EXT-X-STREAM-INF:") !== 0) continue;
            var rm2 = /RESOLUTION=(\d+)x(\d+)/.exec(l2);
            if (rm2 == null) continue;
            var h2 = parseInt(rm2[2], 10);
            var u2 = (lines[j + 1] || "").trim();
            if (u2 === "" || u2.indexOf("http") !== 0) continue;
            if (smallest == null || h2 < smallest.quality) smallest = { url: u2, quality: h2 };
        }
        return smallest;
    } catch (e) {
        return null;
    }
}

// Quality rank (v1.0.6, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function thugtvQualityRank(q) {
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
function thugtvStickTier(r) {
  var q = thugtvQualityRank(r && r.quality);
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
function thugtvStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function thugtvSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = thugtvStickTier(a.r) - thugtvStickTier(b.r);
    if (d !== 0) return d;
    d = thugtvStickSize(a.r) - thugtvStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (thugtvStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function thugtvPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = thugtvQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

async function getStreams(tmdbId, mediaType, season, episode) {
    try {
        var s = toIntOrNull(season);
        var e = toIntOrNull(episode);
        if (mediaType === "tv") {
            if (s == null) s = 1;
            if (e == null) e = 1;
        }
        var referer = mediaType === "tv"
            ? "https://embed.thugtv.cc/tv/" + tmdbId + "/" + s + "/" + e
            : "https://embed.thugtv.cc/movie/" + tmdbId;

        var res = await fetchSources(tmdbId, mediaType, s, e, referer);
        var data = res != null ? res.data : null;
        var apiBase = res != null ? res.base : API_BASES[0];
        // The API sometimes answers while still gathering: one quick refetch.
        if (data != null && data.pending === true) {
            var hasDirect = false;
            var list = data.sources || [];
            for (var k = 0; k < list.length; k++) {
                if (list[k] != null && list[k].type === "hls") { hasDirect = true; break; }
            }
            if (!hasDirect) {
                await sleep(1500);
                var res2 = await fetchSources(tmdbId, mediaType, s, e, referer);
                if (res2 != null) { data = res2.data; apiBase = res2.base; }
            }
        }
        if (data == null || !Array.isArray(data.sources) || data.sources.length === 0) {
            // Every known base failed (or answered without sources): the
            // segment may have rotated. Derive it live and retry once.
            var seg = await deriveSegment(referer);
            if (seg && API_BASES[0].indexOf("/" + seg) === -1) {
                var res3 = await fetchSources(tmdbId, mediaType, s, e, referer, [
                    "https://embed.thugtv.cc/api/" + seg,
                    "https://thugtv.st/api/" + seg
                ]);
                if (res3 != null) { data = res3.data; apiBase = res3.base; }
            }
        }
        if (data == null) return [];
        var sources = data.sources || [];
        var out = [];
        var primePaths = [];
        for (var i = 0; i < sources.length; i++) {
            var src = sources[i];
            if (src == null || src.type !== "hls") continue; // embeds ignored
            var id = String(src.id || "");
            if (id === "server-direct-castle" || id === "server-direct-castle-tv") {
                var cs = citadelStreams(src, referer, s, e);
                for (var c = 0; c < cs.length; c++) out.push(cs[c]);
            } else if (id === "server-direct-prime" || id === "server-direct-prime-tv") {
                if (!isBlank(src.url)) {
                    var ps = primeStream(src, referer, s, e);
                    if (ps != null) out.push(ps);
                } else if (!isBlank(src.resolvePath)) {
                    primePaths.push(String(src.resolvePath));
                }
            }
            // server-direct-moviebox / Velvet / everything else: excluded.
        }
        for (var p = 0; p < primePaths.length; p++) {
            var resolved = await resolvePrime(apiBase, primePaths[p], referer);
            var ps2 = primeStream(resolved, referer, s, e);
            if (ps2 != null) out.push(ps2);
        }
        return thugtvPrefixQuality(thugtvSortByQuality(out));
    } catch (err) {
        try { console.error("ThugTV: " + err); } catch (e) {}
        return [];
    }
}

module.exports = { getStreams: getStreams };
try { global.getStreams = getStreams; } catch (e) {}
