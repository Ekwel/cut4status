import { FFmpeg } from "../vendor/ffmpeg/index.js";

const CORE_JS = new URL("../vendor/core/ffmpeg-core.js", import.meta.url).href;
const CORE_WASM = new URL("../vendor/core/ffmpeg-core.wasm", import.meta.url).href;
const SHARE_CACHE = "cut4status-share";
// Marge pour le mode WhatsApp : ffmpeg ne coupe que sur une image clé,
// un morceau peut donc dépasser la durée demandée d'environ une seconde.
const WA_MARGIN = 1;

const $ = (id) => document.getElementById(id);
const el = {
  fileInput: $("file-input"),
  videoInfo: $("video-info"),
  preview: $("preview"),
  videoName: $("video-name"),
  videoMeta: $("video-meta"),
  stepMode: $("step-mode"),
  modeWhatsapp: $("mode-whatsapp"),
  modeCustom: $("mode-custom"),
  customMin: $("custom-min"),
  customSec: $("custom-sec"),
  estimate: $("estimate"),
  cutBtn: $("cut-btn"),
  stepProgress: $("step-progress"),
  progressBar: $("progress-bar"),
  statusText: $("status-text"),
  stepResult: $("step-result"),
  resultSummary: $("result-summary"),
  resultWarning: $("result-warning"),
  shareAllBtn: $("share-all-btn"),
  pieces: $("pieces"),
  stepKeep: $("step-keep"),
  keepYes: $("keep-yes"),
  keepNo: $("keep-no"),
  keepStatus: $("keep-status"),
  restartBtn: $("restart-btn"),
  toast: $("toast"),
};

const state = {
  file: null,
  fileUrl: null,
  duration: 0, // secondes, 0 si inconnue
  pieces: [], // { name, file, url, duration }
  busy: false,
};

/* ---------- Utilitaires ---------- */

function formatTime(sec) {
  if (!isFinite(sec) || sec <= 0) return "?";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? `${h}:` : "") + `${mm}:${String(r).padStart(2, "0")}`;
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;
}

let toastTimer;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("show"), 3200);
}

function setProgress(ratio, text) {
  if (ratio == null) {
    el.progressBar.classList.add("indeterminate");
    el.progressBar.style.width = "";
  } else {
    el.progressBar.classList.remove("indeterminate");
    el.progressBar.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
  }
  if (text) el.statusText.textContent = text;
  el.statusText.classList.remove("error");
}

function setError(text) {
  el.progressBar.classList.remove("indeterminate");
  el.progressBar.style.width = "0%";
  el.statusText.textContent = text;
  el.statusText.classList.add("error");
}

function baseName(name) {
  return (name.replace(/\.[^.]+$/, "") || "video").replace(/[^\w\-]+/g, "_").slice(0, 40);
}

function outputFormat(file) {
  const isWebm = /\.webm$/i.test(file.name) || file.type === "video/webm";
  return isWebm ? { ext: "webm", mime: "video/webm" } : { ext: "mp4", mime: "video/mp4" };
}

/* ---------- Paramètres de découpe ---------- */

function getMode() {
  return document.querySelector('input[name="mode"]:checked').value;
}

function getSegmentSeconds() {
  if (getMode() === "whatsapp") {
    const limit = Number(document.querySelector('input[name="wa-limit"]:checked').value);
    return { target: limit - WA_MARGIN, limit };
  }
  const min = Math.max(0, parseInt(el.customMin.value, 10) || 0);
  const sec = Math.max(0, parseInt(el.customSec.value, 10) || 0);
  const total = min * 60 + sec;
  return { target: total, limit: null };
}

function updateEstimate() {
  const { target, limit } = getSegmentSeconds();
  el.modeWhatsapp.hidden = getMode() !== "whatsapp";
  el.modeCustom.hidden = getMode() !== "custom";

  if (target < 1) {
    el.estimate.textContent = "La durée doit faire au moins 1 seconde.";
    el.cutBtn.disabled = true;
    return;
  }
  el.cutBtn.disabled = state.busy || !state.file;
  const shown = limit ?? target;
  if (state.duration > 0) {
    const n = Math.max(1, Math.ceil(state.duration / target));
    el.estimate.innerHTML = `Environ <strong>${n} morceau${n > 1 ? "x" : ""}</strong> de ${formatTime(shown)} max.`;
  } else {
    el.estimate.textContent = `Morceaux de ${formatTime(shown)} max.`;
  }
}

/* ---------- Choix de la vidéo ---------- */

function loadVideoFile(file) {
  if (!file) return;
  if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|3gp|webm|mkv)$/i.test(file.name)) {
    toast("Ce fichier n'est pas une vidéo.");
    return;
  }
  clearPieces();
  if (state.fileUrl) URL.revokeObjectURL(state.fileUrl);
  state.file = file;
  state.fileUrl = URL.createObjectURL(file);
  state.duration = 0;

  el.preview.src = state.fileUrl;
  el.videoName.textContent = file.name;
  el.videoMeta.textContent = formatSize(file.size);
  el.videoInfo.hidden = false;
  el.stepMode.hidden = false;
  el.stepProgress.hidden = true;
  el.stepResult.hidden = true;
  el.stepKeep.hidden = true;
  el.restartBtn.hidden = true;
  updateEstimate();

  // Commence à charger ffmpeg tout de suite pour gagner du temps.
  getFFmpeg().catch(() => {});
}

el.preview.addEventListener("loadedmetadata", () => {
  const d = el.preview.duration;
  state.duration = isFinite(d) ? d : 0;
  el.videoMeta.textContent = `${formatTime(state.duration)} · ${formatSize(state.file.size)}`;
  updateEstimate();
});

el.fileInput.addEventListener("change", () => {
  loadVideoFile(el.fileInput.files[0]);
  el.fileInput.value = "";
});

document.querySelectorAll('input[name="mode"], input[name="wa-limit"]').forEach((r) =>
  r.addEventListener("change", updateEstimate)
);
[el.customMin, el.customSec].forEach((i) => i.addEventListener("input", updateEstimate));

/* ---------- ffmpeg.wasm ---------- */

let ffmpegPromise = null;
let logListener = null;

function getFFmpeg(onProgress) {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const ffmpeg = new FFmpeg();
      ffmpeg.on("log", ({ message }) => logListener?.(message));
      // On télécharge le moteur (≈ 32 Mo) nous-mêmes pour afficher la progression.
      const wasmBlobUrl = await fetchWithProgress(CORE_WASM, (r) => onProgressRef.fn?.(r));
      try {
        await ffmpeg.load({ coreURL: CORE_JS, wasmURL: wasmBlobUrl });
      } finally {
        URL.revokeObjectURL(wasmBlobUrl);
      }
      return ffmpeg;
    })();
    ffmpegPromise.catch(() => { ffmpegPromise = null; });
  }
  onProgressRef.fn = onProgress;
  return ffmpegPromise;
}
const onProgressRef = { fn: null };

async function fetchWithProgress(url, onRatio) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Téléchargement impossible (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 32_232_419;
  if (!res.body) {
    const blob = await res.blob();
    return URL.createObjectURL(new Blob([blob], { type: "application/wasm" }));
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onRatio(received / total);
  }
  return URL.createObjectURL(new Blob(chunks, { type: "application/wasm" }));
}

async function safe(promise) {
  try { return await promise; } catch { return undefined; }
}

/* ---------- Découpage ---------- */

async function cut() {
  if (state.busy || !state.file) return;
  const { target, limit } = getSegmentSeconds();
  if (target < 1) return;

  state.busy = true;
  clearPieces();
  el.cutBtn.disabled = true;
  el.fileInput.disabled = true;
  el.stepProgress.hidden = false;
  el.stepResult.hidden = true;
  el.stepKeep.hidden = true;
  el.restartBtn.hidden = true;
  el.stepProgress.scrollIntoView({ behavior: "smooth", block: "start" });

  const wakeLock = await safe(navigator.wakeLock?.request("screen"));
  const file = state.file;
  const fmt = outputFormat(file);
  const logs = [];

  try {
    setProgress(null, "Chargement du moteur vidéo (une seule fois)…");
    const ffmpeg = await getFFmpeg((r) =>
      setProgress(r, `Chargement du moteur vidéo… ${Math.round(r * 100)} %`)
    );
    onProgressRef.fn = null;

    setProgress(0, "Découpage en cours…");
    await safe(ffmpeg.createDir("/in"));
    await safe(ffmpeg.createDir("/out"));

    // WORKERFS lit la vidéo directement depuis le téléphone, sans la copier en mémoire.
    let inputPath;
    const mounted = await safe(ffmpeg.mount("WORKERFS", { files: [file] }, "/in"));
    if (mounted) {
      inputPath = `/in/${file.name}`;
    } else {
      inputPath = `/in/input.${fmt.ext}`;
      await ffmpeg.writeFile(inputPath, new Uint8Array(await file.arrayBuffer()));
    }

    logListener = (msg) => {
      logs.push(msg);
      if (logs.length > 60) logs.shift();
      const m = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(msg);
      if (m && state.duration > 0) {
        const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
        setProgress(t / state.duration, `Découpage en cours… ${Math.min(100, Math.round((t / state.duration) * 100))} %`);
      }
    };

    const args = [
      "-i", inputPath,
      "-map", "0:v:0", "-map", "0:a:0?",
      "-c", "copy",
      "-f", "segment",
      "-segment_time", String(target),
      "-reset_timestamps", "1",
      "-avoid_negative_ts", "make_zero",
      "-segment_list", "/out/list.csv",
      "-segment_list_type", "csv",
    ];
    if (fmt.ext === "mp4") args.push("-segment_format_options", "movflags=+faststart");
    args.push(`/out/part%03d.${fmt.ext}`);

    const code = await ffmpeg.exec(args);
    logListener = null;
    if (code !== 0) throw new Error(lastUsefulLog(logs) || `ffmpeg a échoué (code ${code})`);

    setProgress(1, "Préparation des morceaux…");
    const csv = new TextDecoder().decode(await ffmpeg.readFile("/out/list.csv"));
    const rows = csv.trim().split(/\r?\n/).map((l) => l.split(",")).filter((r) => r.length >= 3);
    const prefix = baseName(file.name);

    for (let i = 0; i < rows.length; i++) {
      const [name, start, end] = rows[i];
      const data = await ffmpeg.readFile(`/out/${name}`);
      await safe(ffmpeg.deleteFile(`/out/${name}`));
      const pieceName = `${prefix}_partie${String(i + 1).padStart(2, "0")}.${fmt.ext}`;
      const pieceFile = new File([data], pieceName, { type: fmt.mime });
      state.pieces.push({
        name: pieceName,
        file: pieceFile,
        url: URL.createObjectURL(pieceFile),
        duration: Number(end) - Number(start),
      });
    }
    await safe(ffmpeg.deleteFile("/out/list.csv"));
    if (mounted) await safe(ffmpeg.unmount("/in"));
    else await safe(ffmpeg.deleteFile(inputPath));

    if (!state.pieces.length) throw new Error("Aucun morceau n'a été créé.");
    el.stepProgress.hidden = true;
    showResults(limit);
  } catch (err) {
    console.error(err);
    logListener = null;
    // Le moteur peut rester dans un état instable après une erreur : on le recharge la prochaine fois.
    const ff = await safe(ffmpegPromise);
    ff?.terminate();
    ffmpegPromise = null;
    setError(`Erreur : ${err?.message || err}. Essaie avec une autre vidéo ou recharge la page.`);
  } finally {
    state.busy = false;
    el.fileInput.disabled = false;
    updateEstimate();
    await safe(wakeLock?.release());
  }
}

function lastUsefulLog(logs) {
  for (let i = logs.length - 1; i >= 0; i--) {
    if (/error|invalid|could not|failed|no such/i.test(logs[i])) return logs[i].trim();
  }
  return "";
}

el.cutBtn.addEventListener("click", cut);

/* ---------- Résultats ---------- */

function showResults(limit) {
  const n = state.pieces.length;
  const total = state.pieces.reduce((s, p) => s + p.file.size, 0);
  el.resultSummary.textContent = `${n} morceau${n > 1 ? "x" : ""} · ${formatSize(total)} au total`;

  const over = limit ? state.pieces.filter((p) => p.duration > limit + 0.05) : [];
  el.resultWarning.hidden = !over.length;
  if (over.length) {
    el.resultWarning.textContent =
      `${over.length} morceau${over.length > 1 ? "x dépassent" : " dépasse"} ${limit} s de peu : WhatsApp proposera de le raccourcir.`;
  }

  el.pieces.replaceChildren(
    ...state.pieces.map((p, i) => {
      const li = document.createElement("li");
      li.className = "piece";

      const video = document.createElement("video");
      video.src = `${p.url}#t=0.1`;
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      // Touche la miniature pour lire / mettre en pause (avec le son).
      video.addEventListener("click", () => {
        video.muted = false;
        if (video.paused) video.play(); else video.pause();
      });

      const info = document.createElement("div");
      const title = document.createElement("p");
      title.className = "piece-title";
      title.textContent = `Partie ${i + 1}`;
      const meta = document.createElement("p");
      meta.className = "piece-meta" + (limit && p.duration > limit + 0.05 ? " over" : "");
      meta.textContent = `${formatTime(p.duration)} · ${formatSize(p.file.size)}`;

      const actions = document.createElement("div");
      actions.className = "piece-actions";
      const shareBtn = document.createElement("button");
      shareBtn.className = "btn btn-primary btn-small";
      shareBtn.textContent = "Partager";
      shareBtn.addEventListener("click", () => shareFiles([p.file]));
      actions.append(shareBtn);

      info.append(title, meta, actions);
      li.append(video, info);
      return li;
    })
  );

  el.shareAllBtn.hidden = n < 2;
  el.stepResult.hidden = false;
  el.stepKeep.hidden = false;
  el.keepStatus.hidden = true;
  el.keepYes.disabled = false;
  el.keepNo.disabled = false;
  el.stepResult.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function shareFiles(files) {
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
    } catch (err) {
      if (err?.name !== "AbortError") toast("Le partage a échoué.");
    }
    return;
  }
  if (files.length > 1 && navigator.canShare?.({ files: [files[0]] })) {
    toast("Trop de morceaux d'un coup : partage-les un par un.");
    return;
  }
  toast("Partage non disponible ici : les morceaux vont être téléchargés.");
  await downloadFiles(files);
}

el.shareAllBtn.addEventListener("click", () => shareFiles(state.pieces.map((p) => p.file)));

/* ---------- Conserver ou non ---------- */

function downloadFiles(files) {
  return files.reduce(
    (chain, file) =>
      chain.then(
        () =>
          new Promise((resolve) => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(file);
            a.download = file.name;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => { URL.revokeObjectURL(a.href); resolve(); }, 600);
          })
      ),
    Promise.resolve()
  );
}

el.keepYes.addEventListener("click", async () => {
  el.keepYes.disabled = true;
  el.keepNo.disabled = true;
  el.keepStatus.hidden = false;
  el.keepStatus.textContent = "Enregistrement…";
  await downloadFiles(state.pieces.map((p) => p.file));
  const n = state.pieces.length;
  el.keepStatus.textContent =
    `${n} morceau${n > 1 ? "x enregistrés" : " enregistré"} dans Téléchargements. ` +
    "Si Chrome demande l'autorisation de télécharger plusieurs fichiers, accepte.";
  el.restartBtn.hidden = false;
});

el.keepNo.addEventListener("click", () => {
  clearPieces();
  el.stepResult.hidden = true;
  el.stepKeep.hidden = true;
  el.restartBtn.hidden = false;
  toast("Morceaux supprimés.");
});

function clearPieces() {
  state.pieces.forEach((p) => URL.revokeObjectURL(p.url));
  state.pieces = [];
  el.pieces.replaceChildren();
}

el.restartBtn.addEventListener("click", () => {
  clearPieces();
  if (state.fileUrl) URL.revokeObjectURL(state.fileUrl);
  Object.assign(state, { file: null, fileUrl: null, duration: 0 });
  el.preview.removeAttribute("src");
  el.preview.load();
  el.videoInfo.hidden = true;
  el.stepMode.hidden = true;
  el.stepProgress.hidden = true;
  el.stepResult.hidden = true;
  el.stepKeep.hidden = true;
  el.restartBtn.hidden = true;
  window.scrollTo({ top: 0, behavior: "smooth" });
});

window.addEventListener("beforeunload", (e) => {
  if (state.busy) e.preventDefault();
});

/* ---------- Vidéo reçue via « Partager » d'Android ---------- */

async function loadSharedVideo() {
  const params = new URLSearchParams(location.search);
  if (!params.has("shared")) return;
  history.replaceState(null, "", location.pathname);
  const cache = await safe(caches.open(SHARE_CACHE));
  const res = await safe(cache?.match("shared-video"));
  if (!res) {
    if (params.get("shared") === "error") toast("Aucune vidéo reçue.");
    return;
  }
  const blob = await res.blob();
  const name = decodeURIComponent(res.headers.get("x-file-name") || "video.mp4");
  await cache.delete("shared-video");
  loadVideoFile(new File([blob], name, { type: blob.type || "video/mp4" }));
}

/* ---------- Service worker (mode hors ligne + installation) ---------- */

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
}

updateEstimate();
loadSharedVideo();
