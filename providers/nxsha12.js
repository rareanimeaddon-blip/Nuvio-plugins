/*
 * NxSha — Nuvio plugin (scraper) — v1.0.9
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
 * public player JS, chunk 08ca-ky60y99i.js, module 41159). The Nuvio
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
 * via Promise.allSettled.
 *
 * v1.0.11 (2026-12-25 evening): v8 key rotated again within the
 * same envelope (new WASM blob e7a9a8efae86d2c1.wasm, same
 * derivation/AAD/format; shipped key returned 0 on Matrix/PHM).
 * Key re-derived from the site's public player module and
 * verified byte-identical vs the module itself. Fire Stick
 * ordering/audio labels preserved, nothing else changed.
 *
 * v1.0.9 (2026-12-24 evening): v8 key rotated again within the
 * same envelope (new WASM blob ccc5ee73d4bc04ac.wasm, same
 * derivation/AAD/format; shipped key returned 0 on Matrix/PHM).
 * Key re-derived from the site's public player module and
 * verified byte-identical vs the module itself. Nothing else
 * changed.
 *
 * v1.0.8 (2026-12-22 evening): v8 key rotated again within the
 * same envelope (new WASM blob 11f891ac63f00469.wasm, same
 * derivation/AAD/format; shipped key no longer decrypted
 * /api/sources, 0 on Matrix/PHM in the 20:00 healthcheck).
 * Key re-derived from the site's public player module and
 * verified byte-identical vs the module itself. Nothing else
 * changed.
 *
 * v1.0.6 (2026-12-22): site rotated the AEAD envelope v7 -> v8
 * hours after v1.0.5 shipped (new key/AAD in its WASM blob, same
 * XChaCha20-Poly1305 format). Key/AAD re-derived from the public
 * player module and verified byte-identical vs the module itself;
 * request and response envelopes both v8. Nothing else changed.
 *
 * v1.0.5 (2026-12-21): site replaced the CryptoJS AES envelope with
 * libsodium XChaCha20-Poly1305 AEAD ("v7." payloads, module 41159,
 * key in a small WASM blob in public player JS). Pure-JS AEAD
 * implemented in-file (guest has no WASM/libsodium); request and
 * response envelopes both v7. Servers/formatter/gate unchanged;
 * mahalala now returns mpd rows (mapped type "dash").
 *
 * v1.0.4 (2026-12-19): AES passphrase rotated by the site (same
 * 64-hex format, same envelope shape, module 41159 in chunk
 * 08ca-ky60y99i.js). Old key decrypted /api/sources responses to
 * garbage on all 4 servers (ok->0 in the 20:00 healthcheck); new
 * key re-read from the site's public player JS and verified live
 * (Matrix/PHM/BB sources + subtitles decrypt, shape unchanged).
 * Nothing else changed; v1.0.3 hang protection kept.
 *
 * v1.0.3 (2026-12-16 healthcheck): do not wait for every server.
 * The site's per-server endpoints intermittently HANG >60s
 * (mahalala, icemango and /api/subtitles all observed) while others
 * answer in <1s; Promise.allSettled alone waited for the hung job,
 * so the whole provider timed out with 0 rows despite good sources
 * in hand. Now return as soon as 3 of the 4 servers have answered
 * (or mahalala + one other), snapshotting the rest and subtitles
 * only if already in; and in any case by a 15s wall-clock
 * deadline, returning whatever has answered by then. The deadline
 * clock is a repeated HEAD fetch to TMDB's API host (timing only,
 * response ignored) — a real fetch yields the guest loop so server
 * callbacks can run, and it stays fast while nxsha's own host is
 * the thing hanging (its embed page hung too, proven same night). (A timer-free
 * microtask-spin deadline was tried first and REJECTED: the
 * self-perpetuating Promise.resolve chain starves fetch callbacks,
 * so every job "timed out" — proven in tvsim.)
 *
 * v1.0.1 (2026-12-11): quality-rank sort (highest first, same helper as
 * the ZXCStream pilot) + v4 formatter (title "NxSha", body in `size`:
 * season/episode, quality, audio, server, subtitles — no title/year,
 * this provider never fetches TMDB metadata). Also adds the canonical
 * v5 fetch-retry prelude + chain-retry postlude v2, which v1.0.0
 * shipped without. API calls, servers, headers, dedupe unchanged.
 */
"use strict";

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

var API_BASE = "https://web.nxsha.app";
var DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
// Reliable own servers only, best coverage first.
var SERVERS = ["mahalala", "nitro", "awsind", "icemango"];
var SERVER_LABEL = {
    mahalala: "Mahalala",
    nitro: "Nitro",
    awsind: "Awsind",
    icemango: "Icemango"
};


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

// v8 envelope (2026-12-22; v7 on 2026-12-21): site replaced CryptoJS AES with libsodium
// XChaCha20-Poly1305 AEAD. Format "v7." + base64url(nonce24 ||
// ciphertext||tag16), AAD "nxsha-route-token:v8", key derived by the
// site's own player from a small WASM blob in chunk module 41159
// (public client JS, same class as the old static AES passphrase).
// Guest has no WASM/libsodium, so AEAD is pure JS below (ChaCha core
// + BigInt Poly1305; verified vs Node chacha20-poly1305 + RFC 8439
// Poly1305 vector, and live /api/sources + /api/subtitles decrypt).
var NX_KEY = new Uint8Array([51,60,164,200,240,46,8,53,55,52,244,120,143,192,23,31,188,192,126,117,0,227,232,230,48,192,148,161,132,239,161,160]);
var NX_AAD = null; // built lazily from string
function nxUtf8Encode(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 63)); }
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
            var c2 = str.charCodeAt(++i);
            var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
            out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
}
function nxUtf8Decode(bytes) {
    var out = "", i = 0;
    while (i < bytes.length) {
        var b = bytes[i++];
        if (b < 0x80) out += String.fromCharCode(b);
        else if ((b & 0xe0) === 0xc0) out += String.fromCharCode(((b & 31) << 6) | (bytes[i++] & 63));
        else if ((b & 0xf0) === 0xe0) out += String.fromCharCode(((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
        else {
            var cp = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
            cp -= 0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
        }
    }
    return out;
}
var NX_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function nxB64UrlEncode(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
        var a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += NX_B64[a >> 2] + NX_B64[((a & 3) << 4) | (b >> 4)];
        if (i + 1 < bytes.length) out += NX_B64[((b & 15) << 2) | (c >> 6)];
        if (i + 2 < bytes.length) out += NX_B64[c & 63];
    }
    return out;
}
function nxB64UrlDecode(str) {
    var rev = {};
    for (var i = 0; i < 64; i++) rev[NX_B64[i]] = i;
    var out = [], acc = 0, bits = 0;
    for (var j = 0; j < str.length; j++) {
        var v = rev[str[j]];
        if (v === undefined) continue;
        acc = (acc << 6) | v; bits += 6;
        if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
    }
    return new Uint8Array(out);
}
function nxAad() {
    if (!NX_AAD) NX_AAD = nxUtf8Encode("nxsha-route-token:v8");
    return NX_AAD;
}
// Pure-JS XChaCha20-Poly1305 AEAD (encrypt+decrypt).
function nxRotl(v,c){return ((v<<c)|(v>>>(32-c)))>>>0;}
function nxQr(x,a,b,c,d){
  x[a]=(x[a]+x[b])>>>0; x[d]=nxRotl(x[d]^x[a],16);
  x[c]=(x[c]+x[d])>>>0; x[b]=nxRotl(x[b]^x[c],12);
  x[a]=(x[a]+x[b])>>>0; x[d]=nxRotl(x[d]^x[a],8);
  x[c]=(x[c]+x[d])>>>0; x[b]=nxRotl(x[b]^x[c],7);
}
function nxLoad32(b,o){return (b[o]|(b[o+1]<<8)|(b[o+2]<<16)|(b[o+3]<<24))>>>0;}
function nxStore32(b,o,v){b[o]=v&255;b[o+1]=(v>>>8)&255;b[o+2]=(v>>>16)&255;b[o+3]=(v>>>24)&255;}
var NX_CONST=[0x61707865,0x3320646e,0x79622d32,0x6b206574];
function nxHchacha(key,nonce16){
  var x=NX_CONST.concat([nxLoad32(key,0),nxLoad32(key,4),nxLoad32(key,8),nxLoad32(key,12),nxLoad32(key,16),nxLoad32(key,20),nxLoad32(key,24),nxLoad32(key,28),nxLoad32(nonce16,0),nxLoad32(nonce16,4),nxLoad32(nonce16,8),nxLoad32(nonce16,12)]);
  for(var i=0;i<10;i++){nxQr(x,0,4,8,12);nxQr(x,1,5,9,13);nxQr(x,2,6,10,14);nxQr(x,3,7,11,15);nxQr(x,0,5,10,15);nxQr(x,1,6,11,12);nxQr(x,2,7,8,13);nxQr(x,3,4,9,14);}
  var out=new Uint8Array(32);
  [0,1,2,3,12,13,14,15].forEach(function(idx,i){nxStore32(out,i*4,x[idx]);});
  return out;
}
function nxChachaBlock(key,nonce12,counter){
  var x=NX_CONST.concat([nxLoad32(key,0),nxLoad32(key,4),nxLoad32(key,8),nxLoad32(key,12),nxLoad32(key,16),nxLoad32(key,20),nxLoad32(key,24),nxLoad32(key,28),counter>>>0,nxLoad32(nonce12,0),nxLoad32(nonce12,4),nxLoad32(nonce12,8)]);
  var w=x.slice();
  for(var i=0;i<10;i++){nxQr(w,0,4,8,12);nxQr(w,1,5,9,13);nxQr(w,2,6,10,14);nxQr(w,3,7,11,15);nxQr(w,0,5,10,15);nxQr(w,1,6,11,12);nxQr(w,2,7,8,13);nxQr(w,3,4,9,14);}
  var out=new Uint8Array(64);
  for(var j=0;j<16;j++)nxStore32(out,j*4,(w[j]+x[j])>>>0);
  return out;
}
function nxChachaXor(key,nonce12,counter,data){
  var out=new Uint8Array(data.length);
  for(var off=0;off<data.length;off+=64){
    var blk=nxChachaBlock(key,nonce12,counter++);
    for(var i=0;i<64&&off+i<data.length;i++)out[off+i]=data[off+i]^blk[i];
  }
  return out;
}
// Poly1305 via BigInt (guest supports BigInt; CineJoy precedent)
function nxPoly1305(msg,key32){
  function le(bytes){var n=0n;for(var i=bytes.length-1;i>=0;i--)n=(n<<8n)|BigInt(bytes[i]);return n;}
  var r=le(key32.subarray(0,16))&0x0ffffffc0ffffffc0ffffffc0fffffffn;
  var s=le(key32.subarray(16,32));
  var p=(1n<<130n)-5n, acc=0n;
  for(var off=0;off<msg.length;off+=16){
    var len=Math.min(16,msg.length-off);
    var n=le(msg.subarray(off,off+len))+(1n<<BigInt(8*len));
    acc=((acc+n)*r)%p;
  }
  var tag=(acc+s)&((1n<<128n)-1n);
  var out=new Uint8Array(16);
  for(var i=0;i<16;i++){out[i]=Number(tag&255n);tag>>=8n;}
  return out;
}
function nxPad16(n){return n%16===0?0:16-(n%16);}
function nxAeadEncrypt(key,nonce24,plain,aad){
  var sub=nxHchacha(key,nonce24.subarray(0,16));
  var nonce12=new Uint8Array(12); nonce12.set(nonce24.subarray(16,24),4);
  var otk=nxChachaBlock(sub,nonce12,0).subarray(0,32);
  var cipher=nxChachaXor(sub,nonce12,1,plain);
  var macData=new Uint8Array(aad.length+nxPad16(aad.length)+cipher.length+nxPad16(cipher.length)+16);
  var o=0; macData.set(aad,o); o+=aad.length+nxPad16(aad.length);
  macData.set(cipher,o); o+=cipher.length+nxPad16(cipher.length);
  nxStore32(macData,o,aad.length); nxStore32(macData,o+4,0); nxStore32(macData,o+8,cipher.length); nxStore32(macData,o+12,0);
  var tag=nxPoly1305(macData,otk);
  var out=new Uint8Array(cipher.length+16); out.set(cipher); out.set(tag,cipher.length);
  return out;
}
function nxAeadDecrypt(key,nonce24,cipherTag,aad){
  if(cipherTag.length<16)return null;
  var cipher=cipherTag.subarray(0,cipherTag.length-16), tag=cipherTag.subarray(cipherTag.length-16);
  var sub=nxHchacha(key,nonce24.subarray(0,16));
  var nonce12=new Uint8Array(12); nonce12.set(nonce24.subarray(16,24),4);
  var otk=nxChachaBlock(sub,nonce12,0).subarray(0,32);
  var macData=new Uint8Array(aad.length+nxPad16(aad.length)+cipher.length+nxPad16(cipher.length)+16);
  var o=0; macData.set(aad,o); o+=aad.length+nxPad16(aad.length);
  macData.set(cipher,o); o+=cipher.length+nxPad16(cipher.length);
  nxStore32(macData,o,aad.length); nxStore32(macData,o+4,0); nxStore32(macData,o+8,cipher.length); nxStore32(macData,o+12,0);
  var calc=nxPoly1305(macData,otk);
  var diff=0; for(var i=0;i<16;i++)diff|=calc[i]^tag[i];
  if(diff!==0)return null;
  return nxChachaXor(sub,nonce12,1,cipher);
}

function encPayload(obj) {
    var d = {};
    for (var k in obj) { if (Object.prototype.hasOwnProperty.call(obj, k)) d[k] = obj[k]; }
    d._req_ts = Date.now();
    d._req_salt = Math.random().toString(36).substring(2, 12);
    var nonce = new Uint8Array(24);
    for (var i = 0; i < 24; i++) nonce[i] = Math.floor(Math.random() * 256);
    var ct = nxAeadEncrypt(NX_KEY, nonce, nxUtf8Encode(JSON.stringify(d)), nxAad());
    var j = new Uint8Array(24 + ct.length);
    j.set(nonce); j.set(ct, 24);
    return "v8." + nxB64UrlEncode(j);
}

function decHash(hash) {
    try {
        var parts = String(hash).split(".");
        if (parts.length !== 2 || parts[0] !== "v8" || !parts[1]) return null;
        var i = nxB64UrlDecode(parts[1]);
        if (i.length < 24 + 17) return null;
        var pt = nxAeadDecrypt(NX_KEY, i.subarray(0, 24), i.subarray(24), nxAad());
        if (!pt) return null;
        var out = JSON.parse(nxUtf8Decode(pt));
        if (!out || typeof out !== "object" || Array.isArray(out)) return null;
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
        headers: { "User-Agent": DESKTOP_UA, "Accept": "application/json", "Accept-Language": "en-US,en;q=0.9", "Referer": API_BASE + "/" },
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

// __STREAM_LABEL_FORMATTER__ v4: heading is the provider name (in `name`
// and `title`), body is the essential info in `size` (the field the app
// displays). Lines: 📂 Season N • 🎞️ Episode N (TV only) | 💎 Quality |
// 🔊 Audio | 🗄️ Server | 💬 Subtitles. Only lines with data are shown
// (no title/year/runtime/file size: this provider never fetches TMDB
// metadata and the source records carry none). Pure string work, no
// timers, no TextEncoder, no fetch. Never throws.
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

// Quality rank (v1.0.2, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order. Row quality here is
// numeric (1080, 720, ..., 0 = unknown); String() normalizes it.
function nxshaQualityRank(q) {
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
function nxshaStickTier(r) {
  var q = nxshaQualityRank(r && r.quality);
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
function nxshaStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function nxshaSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = nxshaStickTier(a.r) - nxshaStickTier(b.r);
    if (d !== 0) return d;
    d = nxshaStickSize(a.r) - nxshaStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (nxshaStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function nxshaPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = nxshaQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function mapSources(server, sources, referer, subtitles, season, episode) {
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
        var stream = {
            name: "NxSha",
            title: "NxSha",
            size: formatTitle({ season: season, episode: episode, quality: q > 0 ? q + "p" : "", audio: lang, server: label, subtitles: subtitles }),
            url: url,
            quality: q,
            headers: { "Referer": referer, "User-Agent": DESKTOP_UA },
            type: src.type === "mp4" ? "mp4" : (src.type === "mpd" ? "dash" : "hls")
        };
        if (subtitles.length > 0) stream.subtitles = subtitles;
        out.push(stream);
    }
    return out;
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
            ? API_BASE + "/embed/tv/" + tmdbId + "/" + s + "/" + e
            : API_BASE + "/embed/movie/" + tmdbId;

        // All servers + subtitles in parallel, but do NOT wait for
        // every job: a hung endpoint must not block the rest (see
        // v1.0.3 note). Return once 3 of 4 servers have answered;
        // the 4th server and subtitles are snapshotted only if
        // already in by then. Subtitles never block.
        var boxes = SERVERS.map(function () { return { done: false, value: [] }; });
        var subBox = { done: false, value: [] };
        var serversDone = 0;
        var waiters = [];
        function poke() {
            var w = waiters; waiters = [];
            for (var k = 0; k < w.length; k++) w[k]();
        }
        SERVERS.forEach(function (server, idx) {
            fetchServerSources(server, tmdbId, mediaType, s, e).then(function (v) {
                boxes[idx].done = true;
                boxes[idx].value = Array.isArray(v) ? v : [];
                serversDone++;
                poke();
            }, function () {
                boxes[idx].done = true;
                serversDone++;
                poke();
            });
        });
        fetchSubtitles(tmdbId, mediaType, s, e).then(function (v) {
            subBox.done = true;
            subBox.value = Array.isArray(v) ? v : [];
        }, function () { subBox.done = true; });
        // Wait for enough servers, bounded by a 15s deadline whose
        // clock is a HEAD fetch to TMDB (see v1.0.3 note).
        var waitStart = Date.now();
        var tick = null;
        function getTick() {
            if (!tick) {
                var tickStart = Date.now();
                var settle = function () {
                    tick = null;
                    // Never let a fast-failing tick spin the loop.
                    var spent = Date.now() - tickStart;
                    if (spent < 400) {
                        var spinUntil = Date.now() + (400 - spent);
                        while (Date.now() < spinUntil) {}
                    }
                };
                tick = fetch("https://api.themoviedb.org/3/movie/603",
                             { method: "HEAD", headers: { "User-Agent": DESKTOP_UA } })
                    .then(settle, settle);
            }
            return tick;
        }
        while (serversDone < SERVERS.length &&
               !(serversDone >= 3 || (boxes[0].done && serversDone >= 2)) &&
               Date.now() - waitStart < 15000) {
            await Promise.race([
                new Promise(function (resolve) { waiters.push(resolve); }),
                getTick()
            ]);
        }
        var subtitles = subBox.done ? subBox.value : [];

        var out = [];
        var seenPaths = {};
        for (var i = 0; i < SERVERS.length; i++) {
            if (!boxes[i].done) continue;
            var streams = mapSources(SERVERS[i], boxes[i].value, referer, subtitles, mediaType === "tv" ? s : null, mediaType === "tv" ? e : null);
            for (var j = 0; j < streams.length; j++) {
                var p = urlPath(streams[j].url);
                if (seenPaths[p]) continue;
                seenPaths[p] = true;
                out.push(streams[j]);
            }
        }
        return nxshaPrefixQuality(nxshaSortByQuality(out));
    } catch (err) {
        try { console.error("NxSha: " + err); } catch (e) {}
        return [];
    }
}

module.exports = { getStreams: getStreams };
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
