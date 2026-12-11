/*
 * NxSha — Nuvio plugin (scraper) — v1.0.0
 *
 * Source: web.nxsha.app — own first-party API, TMDB-keyed, no login,
 * no API key, no bot gate (verified live 2026-12-11, plain fetch from
 * this VM; full probe log in ~/workspace/scratch-nxsha/README.md).
 *
 *   GET https://web.nxsha.app/api/sources?q=<AES-encrypted JSON>
 *     -> { _hash: "<AES-encrypted JSON>" } -> decode -> { sources: [...] }
 *   GET https://web.nxsha.app/api/subtitles?q=<AES-encrypted JSON>
 *     -> { _hash: ... } -> { subtitles: [...] } (OpenSubtitles .srt)
 *
 * The envelope: CryptoJS AES passphrase (static string in the site's
 * public player JS, chunk 197496yk8t8dn.js, module 41159). The Nuvio
 * guest provides require('crypto-js') — same as the published ShowBox
 * provider. Payload is { ...obj, _req_ts, _req_salt }, base64 URL-safe.
 * Minimal payload works: { ex_lang, provider, tmdbId, type, season?,
 * episode? } — no imdb_id needed (probe-min.mjs).
 *
 * ONLY the site's own scraper servers are used (user rule: no vidfamily,
 * no embeds):
 *
 *   mahalala — direct signed .mp4 (macdn.hakunaymatata.com). Segment
 *     proven: Range 0-1023 -> 206 video/mp4 ftypisom.
 *   nitro — HLS (wts.itsnitrox.tech). NEEDS Referer:
 *     https://web.nxsha.app/embed/movie/<tmdbId> (or /embed/tv/...),
 *     else 403. Playlist verified live (200, valid #EXTM3U, Hindi audio).
 *   awsind — HLS (hetka452fer.com). Playlist verified live (200).
 *   icemango — HLS (icemango.itsnitrox.tech). Playlist verified live (200).
 *
 * DELIBERATELY EXCLUDED:
 *   castle — Catflix worker (ZCDN backend); duplicates the user's
 *     existing CineCat ZCDN streams. NOT the user's CastleTV.
 *   vixolity — flaky (502 from this VM); name only, NOT Vixsrc.
 *   ophim — 404 (stale links). zoko — 403 from this VM, unverified.
 *   showbox-online — needs a user FebBox cookie the app cannot supply.
 *   All em-* embed fallbacks — vidfamily: em-2 VidEmt = vidnest.fun,
 *     em-3 VidFk = vidfast.pro, plus videasy, moviesapi.to, 111movies.net.
 *
 * Coverage (verified live 2026-12-11): Matrix mahalala 22 (incl. Hindi
 * dub 480p/1080p), Project Hail Mary mahalala 29, Dangal mahalala 1 +
 * nitro 4 (1080P Hindi) + awsind 1 (Hindi) + icemango 1, Breaking Bad
 * S1E1 mahalala 27. Friends S1E1: mahalala 0, but nitro 4 + icemango 1.
 * Unknown TMDB ids return no streams (never throws).
 *
 * Stream URLs are signed with short expiry (Expires ~3 days) — resolved
 * fresh on every call, never cached.
 *
 * RISK: the AES key is static in public client JS; if the site rotates
 * it, this provider breaks until the key is re-read from the player
 * chunk (same class of risk as the KissKH token).
 *
 * NO setTimeout / timers anywhere in this file (Watched v1.0.3 lesson:
 * the Nuvio guest has no setTimeout — a deadline timer froze the whole
 * provider and returned 0 streams). All server calls run in parallel
 * via Promise.allSettled; a slow server cannot block the others' results.
 */
"use strict";

var API_BASE = "https://web.nxsha.app";
var AES_KEY = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";
var DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
// Reliable own servers only, best coverage first.
var SERVERS = ["mahalala", "nitro", "awsind", "icemango"];
var SERVER_LABEL = {
    mahalala: "Mahalala",
    nitro: "Nitro",
    awsind: "Awsind",
    icemango: "Icemango"
};

var CryptoJS = null;
try { CryptoJS = require("crypto-js"); } catch (e) { CryptoJS = null; }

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
// share a path. De-duplicate by path, not by full string.
function urlPath(u) {
    try {
        var x = new URL(String(u));
        return x.protocol + "//" + x.host + x.pathname;
    } catch (e) {
        return String(u).split("?")[0];
    }
}

// "Hindi dub : 1080p - [NX]" -> 1080; "Auto"/null -> 0 (unknown).
function qualityFromLabel(label) {
    if (label == null) return 0;
    var m = /(\d{3,4})\s*p/i.exec(String(label));
    return m ? parseInt(m[1], 10) : 0;
}

// Audio-track label from the source record. The quality string carries
// it, e.g. "Hindi dub : 1080p - [NX]" -> "Hindi dub",
// "Original Audio : 360p - [NX]" -> "Original Audio". Parse it
// generically so EVERY audio track is named in the stream title (the
// app shows the title, so a track with no label is unpickable). A
// bare language word ("Hindi", "Tamil", "Telugu") is used as-is.
// Nitro uses a pipe format, "hguider | 1080P | Hindi": drop the
// server tag ("hguider") and the resolution (already the quality)
// and keep the language ("Hindi"). Server-name labels ("hguider",
// "Icemango") carry no audio info.
function languageOf(src) {
    var q = src != null && src.quality != null ? String(src.quality) : "";
    var m = /^(.+?)\s*:\s*\d{3,4}\s*p/i.exec(q);
    if (m) return m[1].trim();
    if (q.indexOf("|") !== -1) {
        var parts = q.split("|");
        var keep = [];
        for (var i = 0; i < parts.length; i++) {
            var p = String(parts[i]).trim();
            if (p === "") continue;
            var low = p.toLowerCase();
            if (/^\d{3,4}\s*p$/i.test(p)) continue; // resolution, not audio
            if (low === "hguider" || low === "icemango") continue; // server tag
            keep.push(p);
        }
        if (keep.length > 0) return keep.join(" ");
        return "";
    }
    if (q !== "") {
        var low2 = q.toLowerCase().trim();
        if (low2 === "hguider" || low2 === "icemango") return "";
        if (!/^\d/.test(q)) return q.trim();
    }
    var l = src != null ? (src.lang || src.language || src.audio || "") : "";
    if (l !== "") return String(l);
    return "";
}

// AES envelope, exactly as the site's own player does it.
function encPayload(obj) {
    var d = {};
    for (var k in obj) { if (Object.prototype.hasOwnProperty.call(obj, k)) d[k] = obj[k]; }
    d._req_ts = Date.now();
    d._req_salt = Math.random().toString(36).substring(2, 12);
    return CryptoJS.AES.encrypt(JSON.stringify(d), AES_KEY).toString()
        .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function decHash(hash) {
    try {
        var b = String(hash).replace(/-/g, "+").replace(/_/g, "/");
        while (b.length % 4 !== 0) b += "=";
        var plain = CryptoJS.AES.decrypt(b, AES_KEY).toString(CryptoJS.enc.Utf8);
        var out = JSON.parse(plain);
        delete out._req_ts;
        delete out._req_salt;
        return out;
    } catch (e) {
        return null;
    }
}

function apiGet(path, payload) {
    var url = API_BASE + path + "?q=" + encodeURIComponent(encPayload(payload));
    return fetch(url, {
        method: "GET",
        headers: { "User-Agent": DESKTOP_UA, "Accept": "application/json" },
        redirect: "follow"
    }).then(function (res) {
        return res.text();
    }).then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { return null; }
        if (data == null) return null;
        if (typeof data._hash === "string") return decHash(data._hash);
        return data;
    }).catch(function (e) {
        return null;
    });
}

function fetchServerSources(server, tmdbId, mediaType, season, episode) {
    var payload = {
        ex_lang: false,
        provider: server,
        tmdbId: String(tmdbId),
        type: mediaType
    };
    if (mediaType === "tv") {
        payload.season = season;
        payload.episode = episode;
    }
    return apiGet("/api/sources", payload).then(function (data) {
        if (data == null || !Array.isArray(data.sources)) return [];
        return data.sources;
    });
}

function fetchSubtitles(tmdbId, mediaType, season, episode) {
    var payload = { tmdbId: String(tmdbId), type: mediaType };
    if (mediaType === "tv") {
        payload.season = season;
        payload.episode = episode;
    }
    return apiGet("/api/subtitles", payload).then(function (data) {
        if (data == null) return [];
        var list = Array.isArray(data) ? data : data.subtitles;
        if (!Array.isArray(list)) return [];
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var s = list[i];
            if (s == null) continue;
            var url = s.url || s.file || s.uri || "";
            if (isBlank(url)) continue;
            var u = String(url);
            if (u.indexOf("http") !== 0) continue;
            var lang = s.lang || s.language || s.code || "en";
            out.push({
                lang: String(lang),
                label: s.label || s.name || String(lang),
                url: u
            });
        }
        return out;
    });
}

function mapSources(server, sources, referer, subtitles) {
    var out = [];
    var label = SERVER_LABEL[server] || server;
    for (var i = 0; i < sources.length; i++) {
        var src = sources[i];
        if (src == null || isBlank(src.url)) continue;
        var url = String(src.url);
        if (url.indexOf("http") !== 0) continue;
        if (src.isEmbed === true) continue; // never an embed fallback
        var q = qualityFromLabel(src.quality) || toIntOrNull(src.height) || 0;
        var lang = languageOf(src);
        var title = "NxSha " + label + (lang !== "" ? " " + lang : "") + (q > 0 ? " " + q + "p" : "");
        var stream = {
            name: "NxSha " + label,
            title: title,
            url: url,
            quality: q,
            headers: { "Referer": referer, "User-Agent": DESKTOP_UA },
            type: src.type === "mp4" ? "mp4" : "hls"
        };
        if (subtitles.length > 0) stream.subtitles = subtitles;
        out.push(stream);
    }
    return out;
}

async function getStreams(tmdbId, mediaType, season, episode) {
    try {
        if (CryptoJS == null) return [];
        var s = toIntOrNull(season);
        var e = toIntOrNull(episode);
        if (mediaType === "tv") {
            if (s == null) s = 1;
            if (e == null) e = 1;
        }
        var referer = mediaType === "tv"
            ? API_BASE + "/embed/tv/" + tmdbId + "/" + s + "/" + e
            : API_BASE + "/embed/movie/" + tmdbId;

        // All servers + subtitles in parallel; one failure loses nothing.
        var jobs = SERVERS.map(function (server) {
            return fetchServerSources(server, tmdbId, mediaType, s, e);
        });
        jobs.push(fetchSubtitles(tmdbId, mediaType, s, e));
        var results = await Promise.allSettled(jobs);
        var subtitles = [];
        var last = results[results.length - 1];
        if (last.status === "fulfilled" && Array.isArray(last.value)) subtitles = last.value;

        var out = [];
        var seenPaths = {};
        for (var i = 0; i < SERVERS.length; i++) {
            var r = results[i];
            if (r.status !== "fulfilled" || !Array.isArray(r.value)) continue;
            var streams = mapSources(SERVERS[i], r.value, referer, subtitles);
            for (var j = 0; j < streams.length; j++) {
                var p = urlPath(streams[j].url);
                if (seenPaths[p]) continue;
                seenPaths[p] = true;
                out.push(streams[j]);
            }
        }
        return out;
    } catch (err) {
        try { console.error("NxSha: " + err); } catch (e) {}
        return [];
    }
}

module.exports = { getStreams: getStreams };
try { global.getStreams = getStreams; } catch (e) {}
