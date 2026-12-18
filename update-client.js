(() => {
  "use strict";
  const REPOSITORY = "tengiskhaloyan4-dev/GTIphoneXTools";
  const RELEASE_API = "https://api.github.com/repos/" + REPOSITORY + "/releases/latest";
  const CHECK_INTERVAL_MS = 15 * 60 * 1000;
  let dismissedVersion = "";
  let checkInProgress = false;

  function currentBuildNumber() {
    return Number(document.documentElement.dataset.gtiBuild || 0);
  }
  function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function setProgress(percent, label) {
    const bar = document.getElementById("gti-update-progress-bar");
    const value = document.getElementById("gti-update-progress-value");
    const status = document.getElementById("gti-update-progress-label");
    if (bar) bar.style.width = Math.max(0, Math.min(100, percent)) + "%";
    if (value) value.textContent = Math.round(Math.max(0, Math.min(100, percent))) + "%";
    if (status && label) status.textContent = label;
  }

  function createModal(manifest) {
    document.getElementById("gti-update-overlay")?.remove();
    const overlay = el("div");
    overlay.id = "gti-update-overlay";
    Object.assign(overlay.style, {
      position: "fixed", inset: "0", zIndex: "99999", display: "flex",
      alignItems: "center", justifyContent: "center", padding: "18px",
      background: "rgba(0,3,12,.84)", backdropFilter: "blur(14px)"
    });
    const card = el("section");
    Object.assign(card.style, {
      width: "100%", maxWidth: "430px", maxHeight: "88vh", overflowY: "auto",
      padding: "22px", borderRadius: "22px", color: "#f4fbff",
      background: "linear-gradient(145deg,#102b4d,#050c18 75%,#020611)",
      border: "1px solid #159dff", boxShadow: "0 0 32px rgba(0,145,255,.28)"
    });
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    const heading = el("div", "GTIphoneXTools • Центр обновлений");
    heading.style.cssText = "font-size:12px;color:#7bdcff;font-weight:800;margin-bottom:12px";
    const title = el("h2", "Доступно обновление");
    title.style.cssText = "font-size:22px;margin:0 0 8px";
    const version = el("p", "Версия " + (manifest.version || manifest.tag || "новая"));
    version.style.cssText = "font-size:14px;color:#a8dfff;margin:0 0 14px";
    const notes = el("pre", manifest.releaseNotes || "Описание изменений пока не добавлено.");
    notes.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;color:#e6f4ff;background:#06172b;border:1px solid #1769a8;border-radius:13px;padding:12px;max-height:180px;overflow:auto";
    const progressLabel = el("div", "Ожидание загрузки IPA");
    progressLabel.id = "gti-update-progress-label";
    progressLabel.style.cssText = "font-size:11px;color:#a9cce8;margin:15px 0 6px";
    const progressRow = el("div");
    progressRow.style.cssText = "display:flex;align-items:center;gap:10px";
    const track = el("div");
    track.style.cssText = "height:9px;flex:1;background:#142b43;border-radius:99px;overflow:hidden";
    const bar = el("div");
    bar.id = "gti-update-progress-bar";
    bar.style.cssText = "height:100%;width:0;background:linear-gradient(90deg,#087cff,#00d9ff);border-radius:99px;transition:width .15s";
    track.appendChild(bar);
    const value = el("strong", "0%");
    value.id = "gti-update-progress-value";
    value.style.cssText = "font-size:13px;color:#6ee7ff;min-width:38px;text-align:right";
    progressRow.append(track, value);
    const actions = el("div");
    actions.style.cssText = "display:grid;gap:9px;margin-top:17px";
    const primary = el("button", "Скачать IPA");
    primary.type = "button";
    primary.style.cssText = "padding:14px;border:0;border-radius:13px;background:linear-gradient(135deg,#087cff,#00baff);color:white;font-weight:850";
    primary.addEventListener("click", () => downloadAndShare(manifest));
    const shell = el("button", "Открыть IPA в BariStore через a-Shell");
    shell.type = "button";
    shell.style.cssText = "padding:13px;border:1px solid #269ce9;border-radius:13px;background:#071a30;color:#d9f3ff;font-weight:750";
    shell.addEventListener("click", () => {
      if (manifest.ipaUrl) window.location.href = "ashell://baristore%20open%20ipa%20" + encodeURIComponent(manifest.ipaUrl);
    });
    const pickerLabel = el("label", "Или выбрать уже скачанный IPA-файл");
    pickerLabel.style.cssText = "font-size:12px;color:#a9d8f4;margin-top:5px";
    const picker = el("input");
    picker.type = "file";
    picker.accept = ".ipa,application/octet-stream";
    picker.style.cssText = "width:100%;padding:10px;border:1px dashed #269ce9;border-radius:12px;background:#06172b;color:#e6f4ff";
    const selected = el("p", "Файл ещё не выбран.");
    selected.style.cssText = "font-size:11px;color:#b8d5ea;overflow-wrap:anywhere";
    const share = el("button", "Передать выбранный IPA");
    share.type = "button";
    share.disabled = true;
    share.style.cssText = "padding:12px;border:1px solid #269ce9;border-radius:13px;background:#071a30;color:#d9f3ff;font-weight:750;opacity:.5";
    let selectedFile = null;
    picker.addEventListener("change", async () => {
      selectedFile = picker.files && picker.files[0] || null;
      const valid = selectedFile && selectedFile.name.toLowerCase().endsWith(".ipa") && selectedFile.size > 0;
      share.disabled = true;
      share.style.opacity = ".5";
      if (!valid) {
        selected.textContent = "Выберите корректный файл с расширением .ipa.";
        return;
      }
      selected.textContent = "Проверяем контрольную сумму файла...";
      try {
        const actual = await sha256Hex(selectedFile);
        if (!manifest.ipaSha256 || actual.toLowerCase() !== String(manifest.ipaSha256).toLowerCase()) {
          selected.textContent = "Файл не совпадает с опубликованной IPA. Не устанавливайте его.";
          selectedFile = null;
          return;
        }
        selected.textContent = "Контрольная сумма совпадает. Выбран: " + selectedFile.name + " • " + (selectedFile.size / 1024 / 1024).toFixed(1) + " МБ. Подпись проверит установщик.";
        share.disabled = false;
        share.style.opacity = "1";
      } catch (error) {
        selected.textContent = "Не удалось проверить файл: " + (error.message || error);
        selectedFile = null;
      }
    });
    share.addEventListener("click", async () => {
      if (!selectedFile) return;
      try {
        if (navigator.canShare && navigator.canShare({ files: [selectedFile] }) && navigator.share) {
          await navigator.share({ files: [selectedFile], title: "GTIphoneXTools IPA" });
          selected.textContent = "Открылось системное меню передачи файла. Выберите доступное приложение или сохраните IPA в «Файлы».";
        } else {
          selected.textContent = "Передача файла из этого iOS WebView не поддерживается. Откройте BariStore и импортируйте IPA из приложения «Файлы».";
        }
      } catch (error) {
        if (error && error.name !== "AbortError") selected.textContent = "Не удалось передать файл: " + (error.message || error);
      }
    });
    const footer = el("p", manifest.mandatory
      ? "Это обязательное обновление. После установки откройте GTIphoneXTools заново."
      : "Можно закрыть это окно и установить обновление позже.");
    footer.style.cssText = "font-size:11px;line-height:1.45;color:#8fb4d2;margin:14px 0 0";
    actions.append(primary, shell, pickerLabel, picker, selected, share);
    card.append(heading, title, version, notes, progressLabel, progressRow, actions, footer);
    if (!manifest.mandatory) {
      const close = el("button", "Позже");
      close.type = "button";
      close.style.cssText = "width:100%;margin-top:12px;padding:12px;border:1px solid #31516d;border-radius:12px;background:transparent;color:#d8eaff";
      close.addEventListener("click", () => {
        dismissedVersion = String(manifest.version || manifest.tag || "");
        overlay.remove();
      });
      card.appendChild(close);
    }
    overlay.appendChild(card);
    document.body.appendChild(overlay);
  }

  async function sha256Hex(fileOrBlob) {
    if (!window.crypto || !window.crypto.subtle) throw new Error("Проверка SHA-256 недоступна в этом WebView.");
    const digest = await window.crypto.subtle.digest("SHA-256", await fileOrBlob.arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function downloadAndShare(manifest) {
    if (!manifest.ipaUrl) return;
    setProgress(0, "Подключение к GitHub...");
    try {
      const response = await fetch(manifest.ipaUrl, { cache: "no-store" });
      if (!response.ok || !response.body) throw new Error("Сервер не разрешил потоковую загрузку.");
      const total = Number(response.headers.get("content-length") || 0);
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        chunks.push(part.value);
        received += part.value.length;
        if (total > 0) setProgress(received / total * 100, "Загрузка IPA...");
        else setProgress(Math.min(95, 5 + received / (1024 * 1024) * 4), "Загрузка IPA...");
      }
      const blob = new Blob(chunks, { type: "application/octet-stream" });
      const actualHash = await sha256Hex(blob);
      if (!manifest.ipaSha256 || actualHash.toLowerCase() !== String(manifest.ipaSha256).toLowerCase()) {
        const mismatch = new Error("Контрольная сумма IPA не совпадает с манифестом.");
        mismatch.code = "GTI_IPA_HASH_MISMATCH";
        throw mismatch;
      }
      const file = new File([blob], "GTIphoneXTools.ipa", { type: "application/octet-stream" });
      setProgress(100, "Загрузка и проверка завершены. Передайте IPA в установщик.");
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: "GTIphoneXTools IPA" });
      } else {
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = "GTIphoneXTools.ipa";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      }
    } catch (error) {
      if (error && error.code === "GTI_IPA_HASH_MISMATCH") {
        setProgress(0, error.message);
        return;
      }
      setProgress(0, "Прямая загрузка недоступна. Открываем ссылку GitHub...");
      const link = document.createElement("a");
      link.href = manifest.ipaUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.click();
      const label = document.getElementById("gti-update-progress-label");
      if (label) label.textContent = "Если файл не скачался автоматически, сохраните IPA в «Файлы» и импортируйте её в BariStore.";
      console.warn("GTIphoneXTools IPA download fallback:", error);
    }
  }

  async function checkForUpdates() {
    if (checkInProgress || !navigator.onLine) return;
    checkInProgress = true;
    try {
      const releaseResponse = await fetch(RELEASE_API, {
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" }
      });
      if (releaseResponse.status === 404) return;
      if (!releaseResponse.ok) throw new Error("GitHub returned " + releaseResponse.status);
      const release = await releaseResponse.json();
      const asset = (release.assets || []).find(item => item.name === "update-manifest.json");
      if (!asset || !asset.browser_download_url) return;
      const manifestResponse = await fetch(asset.browser_download_url, { cache: "no-store" });
      if (!manifestResponse.ok) throw new Error("Manifest returned " + manifestResponse.status);
      const manifest = await manifestResponse.json();
      const remoteBuild = Number(manifest.buildNumber || 0);
      if (!remoteBuild || remoteBuild <= currentBuildNumber()) return;
      const version = String(manifest.version || manifest.tag || remoteBuild);
      if (dismissedVersion === version) return;
      createModal(manifest);
    } catch (error) {
      console.warn("GTIphoneXTools update check failed:", error);
    } finally {
      checkInProgress = false;
    }
  }

  function start() {
    checkForUpdates();
    window.setInterval(checkForUpdates, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkForUpdates();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
