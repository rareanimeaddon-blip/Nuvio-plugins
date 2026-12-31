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




// Pure-JS crypto block for Nuvio providers (TV-compat).
// The NuvioTVSmart (webOS) QuickJS guest has NO WebCrypto and no
// TextEncoder/TextDecoder. Everything here is dependency-free ES5-ish JS.
// Contents: UTF-8 codec shims (install only if missing), AES (128/192/256)
// block encrypt+decrypt with key expansion, CBC decrypt (PKCS#7), SHA-256,
// AES-GCM decrypt (12-byte IV, 128-bit tag, no AAD).

// ---------- UTF-8 shims ----------
if (typeof TextEncoder === "undefined") {
  globalThis.TextEncoder = function TextEncoder() {};
  globalThis.TextEncoder.prototype.encode = function (str) {
    str = String(str == null ? "" : str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var cp = str.codePointAt(i);
      if (cp > 0xffff) i++;
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return new Uint8Array(out);
  };
}
if (typeof TextDecoder === "undefined") {
  globalThis.TextDecoder = function TextDecoder() {};
  globalThis.TextDecoder.prototype.decode = function (bytes) {
    if (!bytes) return "";
    var out = "", i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i++; }
      else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) { out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2; }
      else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) { out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3; }
      else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); i += 4;
      } else i++;
    }
    return out;
  };
}

const BASE_URL = "https://cinejoy.pk";
const API_BASE = ["https://api.wing.st", "https://api.shegu.st"];
const TMDB_API = "https://api.themoviedb.org/3";
const HEADERS = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" };

async function fetchTmdbMediaDetails(tmdbId, mediaType) {
  if (!TMDB_API_KEY) return null;
  try {
    const normalizedType = mediaType === "tv" ? "tv" : "movie";
    const response = await fetch(
      `${TMDB_API}/${normalizedType}/${tmdbId}?api_key=${encodeURIComponent(TMDB_API_KEY)}&append_to_response=external_ids`,
      { headers: { "Accept": "application/json", "User-Agent": HEADERS["User-Agent"], "Accept-Language": HEADERS["Accept-Language"] } }
    );
    if (response.status === 404) return { notFound: true };
    if (!response.ok) return null;
    const payload = await response.json();
    const title = normalizedType === "tv"
      ? payload?.name || payload?.original_name
      : payload?.title || payload?.original_title;
    const releaseDate = normalizedType === "tv" ? payload?.first_air_date : payload?.release_date;
    return {
      title: title || "",
      year: releaseDate ? String(releaseDate).slice(0, 4) : "",
      imdbId: payload?.external_ids?.imdb_id || ""
    };
  } catch {
    return null;
  }
}

function decodeBase64ToBytes(encodedValue) {
  let normalized = String(encodedValue || "").replace(/-/g, "+").replace(/_/g, "/");
  while (normalized.length % 4) normalized += "=";
  const binaryString = atob(normalized);
  const byteArray = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) byteArray[i] = binaryString.charCodeAt(i);
  return byteArray;
}

function convertBytesToBigInt(byteArray) {
  let accumulator = 0n;
  for (const byte of byteArray) accumulator = (accumulator << 8n) | BigInt(byte);
  return accumulator;
}

function convertBigIntToBytes(bigIntValue) {
  const byteArray = new Uint8Array(16);
  for (let i = 15; i >= 0; i--) {
    byteArray[i] = Number(bigIntValue & 255n);
    bigIntValue >>= 8n;
  }
  return byteArray;
}

const AES_SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
]);

function rotateWord(word) { return [word[1], word[2], word[3], word[0]]; }
function substituteWord(word) { return word.map(byte => AES_SBOX[byte]); }

function expandAesKeySchedule(rawKey) {
  const keyWords = rawKey.length / 4;
  const numRounds = keyWords + 6;
  const roundWords = new Array(4 * (numRounds + 1));
  for (let i = 0; i < keyWords; i++) {
    roundWords[i] = [rawKey[i * 4], rawKey[i * 4 + 1], rawKey[i * 4 + 2], rawKey[i * 4 + 3]];
  }
  let rconValue = 1;
  for (let i = keyWords; i < roundWords.length; i++) {
    let temp = roundWords[i - 1].slice();
    if (i % keyWords === 0) {
      temp = substituteWord(rotateWord(temp));
      temp[0] ^= rconValue;
      rconValue = ((rconValue << 1) ^ (rconValue & 0x80 ? 0x11b : 0)) & 0xff;
    } else if (keyWords > 6 && i % keyWords === 4) {
      temp = substituteWord(temp);
    }
    const prevWord = roundWords[i - keyWords];
    roundWords[i] = [prevWord[0] ^ temp[0], prevWord[1] ^ temp[1], prevWord[2] ^ temp[2], prevWord[3] ^ temp[3]];
  }
  return { roundWords, numRounds };
}

function xorRoundKey(state, roundWords, roundIndex) {
  for (let col = 0; col < 4; col++) {
    const word = roundWords[roundIndex * 4 + col];
    const offset = col * 4;
    state[offset] ^= word[0];
    state[offset + 1] ^= word[1];
    state[offset + 2] ^= word[2];
    state[offset + 3] ^= word[3];
  }
}

function mixSingleColumn(state, offset) {
  const b0 = state[offset], b1 = state[offset + 1], b2 = state[offset + 2], b3 = state[offset + 3];
  const xtime = x => ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;
  state[offset] = xtime(b0) ^ (xtime(b1) ^ b1) ^ b2 ^ b3;
  state[offset + 1] = b0 ^ xtime(b1) ^ (xtime(b2) ^ b2) ^ b3;
  state[offset + 2] = b0 ^ b1 ^ xtime(b2) ^ (xtime(b3) ^ b3);
  state[offset + 3] = (xtime(b0) ^ b0) ^ b1 ^ b2 ^ xtime(b3);
}

function subBytesShiftRows(state) {
  for (let i = 0; i < 16; i++) state[i] = AES_SBOX[state[i]];
  state.set(Uint8Array.from([
    state[0], state[5], state[10], state[15],
    state[4], state[9], state[14], state[3],
    state[8], state[13], state[2], state[7],
    state[12], state[1], state[6], state[11]
  ]));
}

function aesEncryptBlock(plainBlock, keySchedule) {
  const state = Uint8Array.from(plainBlock);
  const { roundWords, numRounds } = keySchedule;
  xorRoundKey(state, roundWords, 0);
  for (let round = 1; round < numRounds; round++) {
    subBytesShiftRows(state);
    for (let i = 0; i < 16; i += 4) mixSingleColumn(state, i);
    xorRoundKey(state, roundWords, round);
  }
  subBytesShiftRows(state);
  xorRoundKey(state, roundWords, numRounds);
  return state;
}

function ghashFieldMultiply(x, y) {
  let product = 0n;
  let shifted = x;
  for (let bit = 127; bit >= 0; bit--) {
    if ((y >> BigInt(bit)) & 1n) product ^= shifted;
    shifted = (shifted & 1n) ? (shifted >> 1n) ^ 0xe1000000000000000000000000000000n : shifted >> 1n;
  }
  return product;
}

function ghashProcessBlocks(accumulatedHash, hashSubkey, dataBlock) {
  const blockBuffer = new Uint8Array(16);
  for (let i = 0; i < dataBlock.length; i += 16) {
    blockBuffer.fill(0);
    blockBuffer.set(dataBlock.subarray(i, i + 16));
    accumulatedHash = ghashFieldMultiply(accumulatedHash ^ convertBytesToBigInt(blockBuffer), hashSubkey);
  }
  return accumulatedHash;
}

function incrementCounter(counterBlock) {
  const incremented = Uint8Array.from(counterBlock);
  for (let i = 15; i >= 12; i--) {
    incremented[i] = (incremented[i] + 1) & 0xff;
    if (incremented[i]) break;
  }
  return incremented;
}

function timingSafeByteEqual(bufferA, bufferB) {
  let mismatch = 0;
  for (let i = 0; i < bufferA.length; i++) mismatch |= bufferA[i] ^ bufferB[i];
  return mismatch === 0;
}

function aesGcmDecrypt(ciphertext, encryptionKey, initVector, additionalAuthData) {
  if (initVector.length !== 12 || ciphertext.length < 16) throw new Error("Invalid AES-GCM input");
  const keySchedule = expandAesKeySchedule(encryptionKey);
  const hashSubkey = convertBytesToBigInt(aesEncryptBlock(new Uint8Array(16), keySchedule));
  const counterJ0 = new Uint8Array(16);
  counterJ0.set(initVector);
  counterJ0[15] = 1;
  const ciphertextBody = ciphertext.subarray(0, -16);
  const authTag = ciphertext.subarray(-16);
  let ghashAccumulator = 0n;
  ghashAccumulator = ghashProcessBlocks(ghashAccumulator, hashSubkey, additionalAuthData);
  ghashAccumulator = ghashProcessBlocks(ghashAccumulator, hashSubkey, ciphertextBody);
  const lengthBlock = new Uint8Array(16);
  const aadBitLength = BigInt(additionalAuthData.length) * 8n;
  const dataBitLength = BigInt(ciphertextBody.length) * 8n;
  lengthBlock.set(convertBigIntToBytes((aadBitLength << 64n) | dataBitLength));
  ghashAccumulator = ghashFieldMultiply(ghashAccumulator ^ convertBytesToBigInt(lengthBlock), hashSubkey);
  const ghashResult = convertBigIntToBytes(ghashAccumulator);
  const encryptedCounter = aesEncryptBlock(counterJ0, keySchedule);
  const expectedAuthTag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) expectedAuthTag[i] = encryptedCounter[i] ^ ghashResult[i];
  if (!timingSafeByteEqual(authTag, expectedAuthTag)) throw new Error("aes-gcm: invalid tag");
  const plaintextOut = new Uint8Array(ciphertextBody.length);
  let counter = incrementCounter(counterJ0);
  for (let offset = 0; offset < ciphertextBody.length; offset += 16) {
    const keystream = aesEncryptBlock(counter, keySchedule);
    const chunkLength = Math.min(16, ciphertextBody.length - offset);
    for (let i = 0; i < chunkLength; i++) plaintextOut[offset + i] = ciphertextBody[offset + i] ^ keystream[i];
    counter = incrementCounter(counter);
  }
  return plaintextOut;
}

function decryptSealedResponse(encryptedData, sealedSession) {
  const initVector = encryptedData.slice(0, 12);
  const ciphertext = encryptedData.slice(12);
  const plaintext = aesGcmDecrypt(ciphertext, sealedSession.responseKey, initVector, sealedSession.aad);
  return new TextDecoder("utf-8").decode(plaintext);
}

async function createEncryptedSession(streamRequestParams) {
  const { isTv, tmdbId, server, season, episode, title, year, imdbId } = streamRequestParams;
  let sheguApiUrl = `https://api.shegu.xyz/?type=${isTv ? "series" : "movie"}&tmdb=${tmdbId}&server=${server}`;
  if (isTv) sheguApiUrl += `&season=${season}&episode=${episode}`;
  if (title) sheguApiUrl += `&title=${encodeURIComponent(title)}`;
  if (year) sheguApiUrl += `&year=${year}`;
  if (imdbId) sheguApiUrl += `&imdb=${imdbId}`;
  // www host: apex enc-dec.app seals were timing out (504 at
  // ~60s) from the sandbox while www answered in 11.3s
  // (2027-01-01); same API, different Cloudflare route.
  const proxyUrl = `https://www.enc-dec.app/api/enc-cinejoy?url=${encodeURIComponent(sheguApiUrl)}`;
  const response = await fetch(proxyUrl, {
    headers: { "User-Agent": HEADERS["User-Agent"], "Accept-Language": HEADERS["Accept-Language"], "Accept": "application/json" }
  });
  if (!response.ok) throw new Error(`enc-dec API HTTP ${response.status}`);
  const responseJson = await response.json();
  if (responseJson.status !== 200 || !responseJson.result) {
    throw new Error(responseJson.error || "Failed to seal via enc-dec API");
  }
  return {
    body: decodeBase64ToBytes(responseJson.result.data),
    responseKey: decodeBase64ToBytes(responseJson.result.state.responseKey),
    aad: decodeBase64ToBytes(responseJson.result.state.aad)
  };
}


// Audio labels (v1.1.8, 2026-12-22): parse every
// #EXT-X-MEDIA:TYPE=AUDIO rendition from the master already fetched
// in resolveStreamItems (no extra fetch). Label = NAME when
// meaningful, else the LANGUAGE display name; 5.1/7.1 from
// CHANNELS. Muxed masters yield [] — never invent a language.
var CJ_AUDIO_LANGS = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function extractHlsAudioTracks(masterPlaylistText) {
  var out = [], seen = {};
  var lines = String(masterPlaylistText || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") !== 0) continue;
    if (!/TYPE=AUDIO(,|$)/.test(line)) continue;
    var nameM = /NAME="([^"]+)"/i.exec(line);
    var langM = /LANGUAGE="([^"]+)"/i.exec(line);
    var name = nameM ? nameM[1].trim() : "";
    var code = langM ? (langM[1].toLowerCase().split(/[^a-z]+/)[0] || "") : "";
    var label = "";
    if (name && !/^(audio|default|track\s*\d*|und|unknown)$/i.test(name)) label = name;
    else if (CJ_AUDIO_LANGS[code]) label = CJ_AUDIO_LANGS[code];
    else if (name) label = name;
    if (!label) continue;
    var chM = /CHANNELS="(\d+)"/i.exec(line);
    if (chM && chM[1] === "6" && label.indexOf("5.1") === -1) label += " 5.1";
    else if (chM && chM[1] === "8" && label.indexOf("7.1") === -1) label += " 7.1";
    var key = label.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(label);
  }
  return out;
}

function extractHlsVariants(masterPlaylistText, masterPlaylistUrl) {
  const variants = [];
  const lines = masterPlaylistText.split("\n");
  let pendingStreamInfo = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const resolutionMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      pendingStreamInfo = { height: resolutionMatch ? Number(resolutionMatch[2]) : 0 };
    } else if (line && !line.startsWith("#") && pendingStreamInfo) {
      variants.push({
        ...pendingStreamInfo,
        url: line.startsWith("http") ? line : new URL(line, masterPlaylistUrl).toString()
      });
      pendingStreamInfo = null;
    }
  }
  return variants;
}

function normalizeQualityLabel(rawValue) {
  const normalized = String(rawValue || "").toLowerCase();
  if (normalized.includes("2160") || normalized.includes("4k")) return "4K";
  if (normalized.includes("1080") || normalized.includes("fhd")) return "1080p";
  return "Auto";
}

function isHighValueQuality(rawValue) {
  return normalizeQualityLabel(rawValue) !== "Auto";
}

function normalizeSubtitleTracks(rawTracks) {
  if (!Array.isArray(rawTracks)) return [];
  // The app's SubtitleDto REQUIRES `lang` (not `language`) and reads
  // `label` (not `name`); without `lang` the whole subtitle is dropped,
  // so CineJoy's own captions never showed in the player.
  return rawTracks.map((track, idx) => {
    var url = typeof track?.url === "string" ? track.url.trim() : "";
    var lang = String(track?.language || track?.id || "en").toLowerCase();
    return { id: "cinejoy-" + lang + "-" + idx, url: url, lang: lang, label: String(track?.language || track?.id || "Subtitle") };
  }).filter(track => track.url);
}

function deduplicateAndCleanStreams(streamList) {
  const seenUrls = new Set();
  const deduplicated = [];
  for (const stream of streamList) {
    if (seenUrls.has(stream.url)) continue;
    seenUrls.add(stream.url);
    const cleaned = { ...stream };
    if (!cleaned.subtitles.length) delete cleaned.subtitles;
    deduplicated.push(cleaned);
  }
  return deduplicated;
}

async function resolveStreamItems(rawItems, streamRequestHeaders, mediaTitle, seasonNum, episodeNum, budgetMs) {
  const resolutionTasks = (Array.isArray(rawItems) ? rawItems : [])
    .filter(item => item && typeof item === "object")
    .map(async item => {
      const subtitleTracks = normalizeSubtitleTracks(item.captions);
      const serverLabel = (item && typeof item._server === "string" && item._server) ? item._server : "Nebula";
      const resolvedStreams = [];

      if (item.type === "hls" && item.playlist) {
        try {
          const playlistResponse = await fetch(item.playlist, { headers: streamRequestHeaders });
          if (playlistResponse.ok) {
            const masterText = await playlistResponse.text();
            const variants = extractHlsVariants(masterText, item.playlist);
            // Separate-audio master playlists (#EXT-X-MEDIA:TYPE=AUDIO, e.g.
            // the Secret server on lightspeed.st) carry video-only variants:
            // the audio lives in its own rendition (audio-en/playlist.m3u8).
            // Playing a variant URL directly gives picture with NO sound.
            // Return the MASTER playlist instead so the player resolves the
            // audio group (default English) and plays audio + video together.
            if (/#EXT-X-MEDIA\s*:\s*TYPE=AUDIO/i.test(masterText)) {
              var bestHeight = 0;
              for (const v of variants) if (v.height > bestHeight) bestHeight = v.height;
              const qualityBadge = bestHeight >= 2160 ? "4K" : bestHeight === 1080 ? "1080p" : bestHeight === 720 ? "720p" : undefined;
              var cjAudio = extractHlsAudioTracks(masterText);
              var lbl = formatStreamSize({ source: "CineJoy", title: mediaTitle, quality: qualityBadge, season: seasonNum, episode: episodeNum, subtitles: subtitleTracks, server: serverLabel, url: item.playlist, audio: cjAudio.length ? cjAudio : undefined });
              resolvedStreams.push({
                name: "CineJoy",
                title: "CineJoy",
                size: lbl,
                url: item.playlist,
                quality: qualityBadge,
                headers: streamRequestHeaders,
                behaviorHints: { proxyHeaders: { request: streamRequestHeaders } },
                subtitles: subtitleTracks,
                _releaseTitle: (mediaTitle || "") + " " + (qualityBadge || "")
              });
            } else {
              for (const variant of variants) {
                if (variant.height !== 2160 && variant.height !== 1080 && variant.height !== 720) continue; // 720p kept for Fire Stick
                const qualityBadge = variant.height === 2160 ? "4K" : variant.height === 720 ? "720p" : "1080p";
                var lbl = formatStreamSize({ source: "CineJoy", title: mediaTitle, quality: qualityBadge, season: seasonNum, episode: episodeNum, subtitles: subtitleTracks, server: serverLabel, url: variant.url });
                resolvedStreams.push({
                  name: "CineJoy",
                  title: "CineJoy",
                  size: lbl,
                  url: variant.url,
                  quality: qualityBadge,
                  headers: streamRequestHeaders,
                  behaviorHints: { proxyHeaders: { request: streamRequestHeaders } },
                  subtitles: subtitleTracks,
                  _releaseTitle: (mediaTitle || "") + " " + (qualityBadge || "")
                });
              }
            }
          }
        } catch { }
      } else if (item.type === "file" && item.qualities && typeof item.qualities === "object") {
        for (const qualityKey of Object.keys(item.qualities)) {
          const qualityUrl = item.qualities[qualityKey]?.url;
          if (!qualityUrl || !String(qualityUrl).startsWith("http") || !isHighValueQuality(qualityKey)) continue;
          const qualityBadge = normalizeQualityLabel(qualityKey);
          var lbl = formatStreamSize({ source: "CineJoy", title: mediaTitle, quality: qualityBadge, season: seasonNum, episode: episodeNum, subtitles: subtitleTracks, server: serverLabel, url: qualityUrl });
          resolvedStreams.push({
            name: "CineJoy",
            title: "CineJoy",
            size: lbl,
            url: qualityUrl,
            quality: qualityBadge,
            headers: streamRequestHeaders,
            behaviorHints: { proxyHeaders: { request: streamRequestHeaders } },
            subtitles: subtitleTracks,
            _releaseTitle: (mediaTitle || "") + " " + (qualityBadge || "")
          });
        }
      }

      return resolvedStreams;
    });

  // v1.1.9: a hung master fetch must not hold the answered rows.
  var cjBudget = (typeof budgetMs === 'number' && budgetMs > 0) ? budgetMs : 10000;
  const settledResults = await cjCollect(resolutionTasks, resolutionTasks.length, 0, cjBudget, 1, Math.min(7000, Math.max(2000, cjBudget - 2000)));
  return deduplicateAndCleanStreams(
    settledResults.flatMap(result => Array.isArray(result) ? result : [])
  );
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

// Quality rank (v1.1.6, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function cinejoyQualityRank(q) {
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
function cinejoyStickTier(r) {
  var q = cinejoyQualityRank(r && r.quality);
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
function cinejoyStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function cinejoySortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = cinejoyStickTier(a.r) - cinejoyStickTier(b.r);
    if (d !== 0) return d;
    d = cinejoyStickSize(a.r) - cinejoyStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (cinejoyStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function cinejoyPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = cinejoyQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

// v1.1.9 (cinejoy18, 2026-12-24): user zero on latest. Exact-step
// trace: site + Nebula/Light via api.wing.st fine, but enc-dec
// sealing now hangs per-server (Sirius >45s twice, Nebula once
// 38s) and api.shegu.st is dead (530, CF tunnel error 1033).
// Old flow waited 12s session grace, then per-session endpoint
// collects (8s grace each, dead shegu included), unbounded master
// fetches and unbounded subtitle attach — sandbox 24-34s, phone
// 60s kill under concurrency. Fix: tighter session collect
// (2 in/9s, 1 in/11s, 15s cap so chain-retry can re-run),
// endpoint POSTs parallel across sessions, wing first with shegu
// only as fast-fail fallback, master + subtitle deadlines,
// Accept-Language on every hop, token-file pre-warm.
// v1.1.8 (cinejoy17, 2026-12-22): TYPE=AUDIO labels on the
// separate-audio master branch (label-only, no extra fetch).
// v1.1.7 (cinejoy16, 2026-12-19 evening healthcheck): do not wait for
// every parallel job. One enc-dec session hop hung 62s (status 0)
// while the other two answered in ~4s, and Promise.all held the whole
// provider past the 60s phone kill — phone-timeout twice in a row,
// harness Matrix 78s. Collect job results with a deadline whose clock
// is a HEAD fetch to TMDB (no timers in the TV guest; same pattern as
// NxSha v1.0.3): proceed once enough jobs are in past the grace
// window, or at the hard deadline with whatever answered.
async function cjCollect(jobs, enoughCount, graceMs, deadlineMs, minCount, minMs) {
  var boxes = jobs.map(function () { return { done: false, value: null }; });
  var doneCount = 0;
  var waiters = [];
  function poke() {
    var w = waiters; waiters = [];
    for (var k = 0; k < w.length; k++) w[k]();
  }
  jobs.forEach(function (job, idx) {
    Promise.resolve(job).then(function (v) {
      boxes[idx].done = true; boxes[idx].value = v; doneCount++; poke();
    }, function () {
      boxes[idx].done = true; doneCount++; poke();
    });
  });
  var waitStart = Date.now();
  var tick = null;
  function getTick() {
    if (!tick) {
      var tickStart = Date.now();
      var settle = function () {
        tick = null;
        var spent = Date.now() - tickStart;
        if (spent < 800) {
          var spinUntil = Date.now() + (800 - spent);
          while (Date.now() < spinUntil) {}
        }
      };
      tick = fetch("https://api.themoviedb.org/3/movie/603",
                   { method: "HEAD", headers: HEADERS }).then(settle, settle);
    }
    return tick;
  }
  while (doneCount < jobs.length) {
    var elapsed = Date.now() - waitStart;
    if (elapsed >= deadlineMs) break;
    if (doneCount >= enoughCount && elapsed >= graceMs) break;
    if (minCount && doneCount >= minCount && elapsed >= (minMs || 0)) break;
    await Promise.race([
      new Promise(function (resolve) { waiters.push(resolve); }),
      getTick()
    ]);
  }
  return boxes.filter(function (b) { return b.done; })
              .map(function (b) { return b.value; });
}

// v1.1.12 (cinejoy21, 2027-01-01): user zero again. Exact-step
// trace: wing POST (2.2s), playlist (2.1s) and decrypt are fine;
// the enc-dec seal itself now takes 30-40s (PHM Nebula 40.3s,
// Matrix Nebula 30.2s, Light 504 at 60.3s, wing-inner 502 at
// 31.9s; enc-vidlink also 27.9s, so enc-dec is globally slow,
// vs 5-6s on 2026-12-17). The v1.1.11 session cap (20s, 1-in at
// 17s) therefore abandoned every seal before it answered, and
// the chain-retry gate (elapsed <20s) never re-ran: guaranteed
// zero whenever the seal exceeds ~17s. Fix: spend the phone's
// 60s budget on ONE long attempt — sequential seal->POST->
// decrypt lanes (parallel seals cross-contaminate, see below),
// hard cap 50s elapsed, master resolve capped to
// 57.5s elapsed, subtitle attach skipped past 28s. Typical case
// is far faster: wing POST and playlist measured 2.2s/2.1s, so
// a 45s seal still rows at ~49s. A fast double-fail
// still returns early so the chain postlude can re-run.
async function cjCollectSuccess(jobs, isSuccess, t0, deadlineElapsedMs, graceAfterFirstMs, lateAfterMs) {
  var boxes = jobs.map(function () { return { done: false, value: null }; });
  var doneCount = 0, successCount = 0, firstSuccessAt = 0;
  var waiters = [];
  function poke() {
    var w = waiters; waiters = [];
    for (var k = 0; k < w.length; k++) w[k]();
  }
  jobs.forEach(function (job, idx) {
    Promise.resolve(job).then(function (v) {
      boxes[idx].done = true; boxes[idx].value = v; doneCount++;
      if (isSuccess(v)) { successCount++; if (!firstSuccessAt) firstSuccessAt = Date.now(); }
      poke();
    }, function () {
      boxes[idx].done = true; doneCount++; poke();
    });
  });
  var tick = null;
  function getTick() {
    if (!tick) {
      var tickStart = Date.now();
      var settle = function () {
        tick = null;
        var spent = Date.now() - tickStart;
        if (spent < 800) {
          var spinUntil = Date.now() + (800 - spent);
          while (Date.now() < spinUntil) {}
        }
      };
      tick = fetch("https://api.themoviedb.org/3/movie/603",
                   { method: "HEAD", headers: HEADERS }).then(settle, settle);
    }
    return tick;
  }
  while (doneCount < jobs.length) {
    var now = Date.now();
    if (now - t0 >= deadlineElapsedMs) break;
    if (successCount >= jobs.length) break;
    if (successCount >= 1 && now - t0 >= lateAfterMs) break;
    if (successCount >= 1 && firstSuccessAt && now - firstSuccessAt >= graceAfterFirstMs) break;
    await Promise.race([
      new Promise(function (resolve) { waiters.push(resolve); }),
      getTick()
    ]);
  }
  return boxes.filter(function (b) { return b.done; })
              .map(function (b) { return b.value; });
}

async function getStreams(tmdbId, mediaType, season, episode) {
  var cjT0 = Date.now();
  try {
    const normalizedId = String(tmdbId || "").trim();
    const normalizedType = String(mediaType || "").toLowerCase().trim();
    if (!/^\d+$/.test(normalizedId) || (normalizedType !== "movie" && normalizedType !== "tv")) return [];
    if (normalizedType === "tv" && (season == null || episode == null)) return [];
    const seasonNumber = normalizedType === "tv" ? Number(season) : 1;
    const episodeNumber = normalizedType === "tv" ? Number(episode) : 1;
    if (normalizedType === "tv" && (
      !Number.isInteger(seasonNumber) || seasonNumber < 1 ||
      !Number.isInteger(episodeNumber) || episodeNumber < 1
    )) return [];

    try { loadTokenFile(); } catch (e) {}
    const tmdbDetails = await fetchTmdbMediaDetails(normalizedId, normalizedType);
    if (tmdbDetails && tmdbDetails.notFound) return [];
    // Servers the site lists: Nebula (nebula.bright67.online), Light
    // (lightspeed.st) and Sirius (ru.ferb.st). Secret is DEAD
    // (2026-11-20, probe-verified): the API answers {"error":"Server
    // \"Secret\" not found","status":404} for TV and movies alike, so it
    // is no longer tried. Light + Sirius were ADDED 2026-11-25
    // (probe-verified for movie + TV): the API serves both, but the old
    // code only queried Nebula, so they returned no streams. Both hosts
    // gate their playlists on Origin/Referer — the provider already
    // sends those headers, so no extra change was needed. Light's master
    // carries separate audio (#EXT-X-MEDIA:TYPE=AUDIO), handled by the
    // existing master-playlist branch in resolveStreamItems.
    // Episode mapping verified correct 2026-11-20 (Malcolm in the Middle:
    // S1E1 file is the Pilot, frame-checked; S1E2 subtitles match
    // "Red Dress"; episode UUIDs stable across requests).
    // v1.1.11 (cinejoy20, 2026-12-28): Sirius seal via enc-dec hangs
    // >25s consistently (Nebula/Light seal ~6s) and its hung hop
    // contends with the good lanes; under phone concurrency both
    // good seals then missed the 15s session cap -> zero rows.
    // Drop Sirius, give the two working lanes one longer window.
    var streamRequestHeaders = {
      "Origin": BASE_URL,
      "Referer": BASE_URL + "/",
      "User-Agent": HEADERS["User-Agent"],
      "Accept-Language": HEADERS["Accept-Language"]
    };
    // v1.1.12: SEQUENTIAL lane pipelines (seal -> POST -> decrypt).
    // Parallel Nebula+Light seals cross-contaminate: 2027-01-01
    // diag, both lanes' wing responses (PHM Nebula 847b, Light
    // 8588b; BB Nebula) failed aes-gcm invalid tag, while a
    // single-lane Matrix seal+POST decrypted fine (203b, items=1)
    // and the pure-JS AES-GCM passes synthetic vectors at every
    // size. enc-dec state is evidently not safe under concurrent
    // seals from one IP. So: Nebula first; on decrypt-invalid
    // with budget left, one fresh Nebula seal; then Light only
    // if Nebula produced nothing. Decrypt failure no longer
    // falls through to dead api.shegu.st with the same body
    // (that hung the lane to the cap); shegu remains only as
    // HTTP-error fallback.
    var cjDecryptFail = false;
    var runLane = function (name) {
      return createEncryptedSession({
        server: name,
        isTv: normalizedType === "tv",
        tmdbId: normalizedId,
        season: seasonNumber,
        episode: episodeNumber,
        title: tmdbDetails?.title || "",
        year: tmdbDetails?.year || "",
        imdbId: tmdbDetails?.imdbId || ""
      }).then(function (sealedSession) {
        var postRequestOptions = {
          method: "POST",
          body: sealedSession.body,
          headers: {
            "Content-Type": "application/octet-stream",
            "Origin": BASE_URL,
            "Referer": BASE_URL + "/",
            "User-Agent": HEADERS["User-Agent"],
            "Accept-Language": HEADERS["Accept-Language"]
          }
        };
        var tryEndpoint = function (idx) {
          if (idx >= API_BASE.length) return Promise.resolve(null);
          return fetch(API_BASE[idx] + '/g', postRequestOptions).then(function (r) {
            if (!r.ok) return tryEndpoint(idx + 1);
            return r.arrayBuffer().then(function (buf) {
              try {
                var responseJson = JSON.parse(decryptSealedResponse(new Uint8Array(buf), sealedSession));
                var items = responseJson?.data?.stream || [];
                items.forEach(function (it) { if (it && typeof it === "object") it._server = name; });
                return items;
              } catch (e) { cjDecryptFail = true; return null; }
            });
          }).catch(function () { return tryEndpoint(idx + 1); });
        };
        return tryEndpoint(0);
      }).catch(function () { return null; });
    };
    var cjLanePipeline = (async function () {
      var items = await runLane("Nebula");
      if (items && items.length) return items;
      if (cjDecryptFail && Date.now() - cjT0 < 25000) {
        cjDecryptFail = false;
        items = await runLane("Nebula");
        if (items && items.length) return items;
      }
      if (Date.now() - cjT0 < 38000) {
        items = await runLane("Light");
        if (items && items.length) return items;
      }
      return [];
    })();
    // Hard cap 50s elapsed so resolve still fits the 60s phone kill.
    var laneResults = await cjCollectSuccess([cjLanePipeline],
      function (v) { return Array.isArray(v) && v.length > 0; }, cjT0, 50000, 0, 0);
    var allStreamItems = [];
    laneResults.forEach(function (items) {
      if (Array.isArray(items)) allStreamItems = allStreamItems.concat(items);
    });
    if (allStreamItems.length === 0) return [];
    var cjResolveBudget = Math.max(2500, Math.min(10000, 57500 - (Date.now() - cjT0)));
    var cjRows = cinejoySortByQuality(await resolveStreamItems(allStreamItems, streamRequestHeaders, tmdbDetails?.title || "", normalizedType === "tv" ? seasonNumber : undefined, normalizedType === "tv" ? episodeNumber : undefined, cjResolveBudget));
    // v1.1.9: subtitle attach gets a 6s deadline — rows go out
    // without addon subs rather than dying at the 60s phone kill.
    var attachJob = osAttachSubtitles(cjRows, tmdbDetails?.imdbId || "", normalizedType === "tv", seasonNumber, episodeNumber, {
      osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
      subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
      subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
      year: tmdbDetails?.year || 0
    });
    var attached = (Date.now() - cjT0 > 28000) ? [] : await cjCollect([attachJob], 1, 0, 4000);
    var finalRows = (attached.length && Array.isArray(attached[0])) ? attached[0] : cjRows;
    finalRows.forEach(function (r) { try { delete r._rel; delete r._releaseTitle; } catch (e) {} });
    return cinejoyPrefixQuality(finalRows);
  } catch {
    return [];
  }
}

module.exports = { getStreams };
if (typeof global !== 'undefined') global.getStreams = getStreams;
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
