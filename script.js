const APP_VERSION = "v0.4.0";
const STORAGE_KEY = "my-flower-world-helper";

const form = document.querySelector("#flower-form");
const groupsContainer = document.querySelector("#flower-groups");
const emptyState = document.querySelector("#empty-state");
const template = document.querySelector("#flower-item-template");
const groupTemplate = document.querySelector("#group-template");
const ocrItemTemplate = document.querySelector("#ocr-item-template");
const notifyPermissionButton = document.querySelector("#notify-permission");
const clearHarvestedButton = document.querySelector("#clear-harvested");
const installAppButton = document.querySelector("#install-app");
const appStatus = document.querySelector("#app-status");
const appVersion = document.querySelector("#app-version");
const presetSelect = document.querySelector("#preset");
const zoneInput = document.querySelector("#zone");
const nameInput = document.querySelector("#name");
const durationInput = document.querySelector("#durationMinutes");
const remindBeforeInput = document.querySelector("#remindBeforeMinutes");
const exportDataButton = document.querySelector("#export-data");
const importTriggerButton = document.querySelector("#import-trigger");
const importFileInput = document.querySelector("#import-file");
const ocrImageInput = document.querySelector("#ocr-image");
const ocrPreview = document.querySelector("#ocr-preview");
const ocrRunButton = document.querySelector("#ocr-run");
const ocrImportAllButton = document.querySelector("#ocr-import-all");
const ocrStatus = document.querySelector("#ocr-status");
const ocrResults = document.querySelector("#ocr-results");
const ocrEmpty = document.querySelector("#ocr-empty");
const ocrDefaultZoneInput = document.querySelector("#ocr-default-zone");

const state = {
  flowers: loadFlowers(),
  ocrDrafts: [],
};

let deferredInstallPrompt = null;
let previewUrl = "";
let ocrEngine = null;
const presets = {
  sunflower: { name: "向日葵", durationMinutes: 180, remindBeforeMinutes: 10 },
  rose: { name: "玫瑰", durationMinutes: 240, remindBeforeMinutes: 15 },
  tulip: { name: "郁金香", durationMinutes: 120, remindBeforeMinutes: 10 },
  lily: { name: "百合", durationMinutes: 360, remindBeforeMinutes: 20 },
  jasmine: { name: "茉莉", durationMinutes: 90, remindBeforeMinutes: 5 },
};
const knownFlowerNames = [
  ...new Set([
    ...Object.values(presets).map((preset) => preset.name),
    "康乃馨",
    "薰衣草",
    "牡丹",
    "雏菊",
    "樱花",
    "荷花",
    "兰花",
    "牵牛花",
  ]),
];

setDefaultTime();
renderVersion();
render();
renderOcrDrafts();
scheduleTick();
setupPwa();

form.addEventListener("submit", (event) => {
  event.preventDefault();

  const formData = new FormData(form);
  const item = {
    id: crypto.randomUUID(),
    zone: normalizeZone(String(formData.get("zone")).trim()),
    name: String(formData.get("name")).trim(),
    plantedAt: String(formData.get("plantedAt")),
    durationMinutes: Number(formData.get("durationMinutes")),
    remindBeforeMinutes: Number(formData.get("remindBeforeMinutes")),
    harvested: false,
    reminderSent: false,
    readySent: false,
  };

  if (!item.name || !item.plantedAt || Number.isNaN(item.durationMinutes)) {
    return;
  }

  state.flowers.unshift(item);
  persist();
  render();
  form.reset();
  setDefaultTime();
});

notifyPermissionButton.addEventListener("click", async () => {
  if (!("Notification" in window)) {
    alert("当前浏览器不支持桌面通知。");
    return;
  }

  const permission = await Notification.requestPermission();
  if (permission === "granted") {
    alert("通知已开启。页面保持打开时，会在到点前后提醒你。");
  }
});

clearHarvestedButton.addEventListener("click", () => {
  state.flowers = state.flowers.filter((flower) => !flower.harvested);
  persist();
  render();
});

exportDataButton.addEventListener("click", () => {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    flowers: state.flowers,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `flower-world-backup-${formatFileTime(new Date())}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

importTriggerButton.addEventListener("click", () => {
  importFileInput.click();
});

importFileInput.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const imported = Array.isArray(parsed) ? parsed : parsed.flowers;
    if (!Array.isArray(imported)) {
      throw new Error("invalid");
    }

    state.flowers = imported.map(normalizeFlowerRecord).filter(isValidFlowerRecord);
    persist();
    render();
    alert(`已导入 ${state.flowers.length} 条记录。`);
  } catch {
    alert("导入失败，请确认选择的是本工具导出的 JSON 文件。");
  } finally {
    importFileInput.value = "";
  }
});

installAppButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) {
    appStatus.textContent = "当前环境没有可用的安装提示，通常需要通过本地服务器打开。";
    return;
  }

  deferredInstallPrompt.prompt();
  const result = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  installAppButton.hidden = true;
  appStatus.textContent =
    result.outcome === "accepted" ? "已提交安装请求。" : "安装已取消，你可以稍后再试。";
});

presetSelect.addEventListener("change", () => {
  const preset = presets[presetSelect.value];
  if (!preset) {
    return;
  }

  nameInput.value = preset.name;
  durationInput.value = String(preset.durationMinutes);
  remindBeforeInput.value = String(preset.remindBeforeMinutes);
  if (!zoneInput.value.trim()) {
    zoneInput.value = "默认花圃";
  }
});

ocrImageInput.addEventListener("change", () => {
  const file = ocrImageInput.files?.[0];
  if (!file) {
    clearPreview();
    return;
  }

  clearPreview();
  previewUrl = URL.createObjectURL(file);
  ocrPreview.src = previewUrl;
  ocrPreview.hidden = false;
  ocrStatus.textContent = "截图已载入，点击“开始 OCR”进行识别。";
});

ocrRunButton.addEventListener("click", async () => {
  const file = ocrImageInput.files?.[0];
  if (!file) {
    ocrStatus.textContent = "请先上传截图。";
    return;
  }

  ocrRunButton.disabled = true;
  ocrStatus.textContent = "正在识别截图文本…";

  try {
    const engine = await loadOcrEngine();
    const result = await engine.recognize(file);
    const lines = extractMeaningfulLines(result.data.text);
    state.ocrDrafts = parseOcrDrafts(lines, ocrDefaultZoneInput.value.trim());
    renderOcrDrafts();
    ocrStatus.textContent =
      state.ocrDrafts.length > 0
        ? `识别完成，共找到 ${state.ocrDrafts.length} 条候选记录。`
        : "识别完成，但没有稳定解析出花朵和倒计时。你可以换一张更清晰的截图。";
  } catch (error) {
    ocrStatus.textContent = `OCR 失败：${getReadableOcrError(error)}`;
  } finally {
    ocrRunButton.disabled = false;
  }
});

ocrImportAllButton.addEventListener("click", () => {
  syncOcrDraftsFromDom();
  const validDrafts = state.ocrDrafts.filter(
    (draft) => draft.name && Number.isFinite(draft.remainingMinutes) && draft.remainingMinutes > 0,
  );

  if (validDrafts.length === 0) {
    ocrStatus.textContent = "没有可导入的识别结果。";
    return;
  }

  const now = new Date();
  const created = validDrafts.map((draft) => createFlowerFromOcrDraft(draft, now));
  state.flowers.unshift(...created);
  persist();
  render();
  ocrStatus.textContent = `已导入 ${created.length} 条识别结果。`;
});

function setDefaultTime() {
  const plantedAtInput = document.querySelector("#plantedAt");
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  plantedAtInput.value = now.toISOString().slice(0, 16);
}

function loadFlowers() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeFlowerRecord).filter(isValidFlowerRecord) : [];
  } catch {
    return [];
  }
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.flowers));
}

function getMatureTime(flower) {
  return new Date(new Date(flower.plantedAt).getTime() + flower.durationMinutes * 60_000);
}

function render() {
  groupsContainer.innerHTML = "";
  emptyState.hidden = state.flowers.length > 0;
  const groups = groupFlowers(state.flowers);

  groups.forEach(([zone, flowers]) => {
    const groupNode = groupTemplate.content.firstElementChild.cloneNode(true);
    const list = groupNode.querySelector(".flower-list");
    const activeCount = flowers.filter((flower) => !flower.harvested).length;

    groupNode.querySelector(".group-title").textContent = zone;
    groupNode.querySelector(".group-meta").textContent =
      `共 ${flowers.length} 朵，待处理 ${activeCount} 朵`;

    flowers.forEach((flower) => {
      const node = template.content.firstElementChild.cloneNode(true);
      const matureTime = getMatureTime(flower);
      const msLeft = matureTime.getTime() - Date.now();

      const statusBadge = node.querySelector(".status-badge");
      const countdown = node.querySelector(".countdown");

      node.querySelector(".flower-name").textContent = flower.name;
      node.querySelector(".flower-meta").textContent =
        `种植于 ${formatTime(flower.plantedAt)} · 生长 ${flower.durationMinutes} 分钟`;
      node.querySelector(".mature-time").textContent = `成熟时间：${formatTime(matureTime)}`;

      if (flower.harvested) {
        statusBadge.textContent = "已收取";
        statusBadge.classList.add("status-done");
        countdown.textContent = "这朵花已处理完成。";
      } else if (msLeft <= 0) {
        statusBadge.textContent = "可收取";
        statusBadge.classList.add("status-ready");
        countdown.textContent = `已成熟 ${formatDuration(Math.abs(msLeft))}`;
      } else if (msLeft <= flower.remindBeforeMinutes * 60_000) {
        statusBadge.textContent = "即将成熟";
        statusBadge.classList.add("status-soon");
        countdown.textContent = `剩余 ${formatDuration(msLeft)}`;
      } else {
        statusBadge.textContent = "生长中";
        countdown.textContent = `剩余 ${formatDuration(msLeft)}`;
      }

      node.querySelector(".harvest-button").addEventListener("click", () => {
        flower.harvested = true;
        persist();
        render();
      });

      node.querySelector(".delete-button").addEventListener("click", () => {
        state.flowers = state.flowers.filter((item) => item.id !== flower.id);
        persist();
        render();
      });

      list.appendChild(node);
    });

    groupsContainer.appendChild(groupNode);
  });
}

function renderOcrDrafts() {
  ocrResults.innerHTML = "";
  ocrEmpty.hidden = state.ocrDrafts.length > 0;

  state.ocrDrafts.forEach((draft, index) => {
    const node = ocrItemTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.index = String(index);
    node.querySelector(".ocr-item-title").textContent = `候选 ${index + 1}`;
    node.querySelector(".ocr-confidence").textContent = `${draft.confidence}%`;
    node.querySelector(".ocr-name").value = draft.name;
    node.querySelector(".ocr-zone").value = draft.zone;
    node.querySelector(".ocr-remaining").value = String(draft.remainingMinutes || "");
    node.querySelector(".ocr-remind-before").value = String(draft.remindBeforeMinutes);
    node.querySelector(".ocr-raw").textContent = `原始文本：${draft.raw}`;
    ocrResults.appendChild(node);
  });
}

function renderVersion() {
  appVersion.textContent = `版本 ${APP_VERSION}`;
  document.title = `花园世界成熟提醒助手 ${APP_VERSION}`;
}

function scheduleTick() {
  setInterval(() => {
    maybeNotify();
    render();
  }, 1000);
}

function setupPwa() {
  if (!("serviceWorker" in navigator)) {
    appStatus.textContent = "当前浏览器不支持离线缓存。";
    return;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installAppButton.hidden = false;
    appStatus.textContent = "可以安装到桌面或主屏幕。";
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installAppButton.hidden = true;
    appStatus.textContent = "应用已安装，可从桌面或主屏幕打开。";
  });

  navigator.serviceWorker
    .register("./service-worker.js")
    .then(() => {
      appStatus.textContent = window.isSecureContext
        ? "离线缓存已启用。"
        : "已打开页面；如需安装和完整离线能力，请通过本地服务器访问。";
    })
    .catch(() => {
      appStatus.textContent = "离线缓存注册失败。";
    });
}

async function loadOcrEngine() {
  if (ocrEngine) {
    return ocrEngine;
  }

  ocrStatus.textContent = "正在加载 OCR 引擎…";
  const Tesseract = await loadTesseractGlobal();
  ocrStatus.textContent = "正在加载中文识别模型…";
  ocrEngine = await Tesseract.createWorker("chi_sim+eng");
  return ocrEngine;
}

async function loadTesseractGlobal() {
  if (window.Tesseract) {
    return window.Tesseract;
  }

  const sources = [
    "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js",
    "https://unpkg.com/tesseract.js@5/dist/tesseract.min.js",
  ];

  let lastError = null;
  for (const src of sources) {
    try {
      await loadRemoteScript(src);
      if (window.Tesseract) {
        return window.Tesseract;
      }
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("无法加载 OCR 库脚本");
}

function loadRemoteScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-ocr-src="${src}"]`);
    if (existing) {
      if (window.Tesseract) {
        resolve();
        return;
      }

      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`脚本加载失败：${src}`)), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.ocrSrc = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`脚本加载失败：${src}`));
    document.head.appendChild(script);
  });
}

function maybeNotify() {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  state.flowers.forEach((flower) => {
    if (flower.harvested) {
      return;
    }

    const matureTime = getMatureTime(flower);
    const msLeft = matureTime.getTime() - Date.now();
    const remindMs = flower.remindBeforeMinutes * 60_000;

    if (msLeft <= remindMs && msLeft > 0 && !flower.reminderSent) {
      new Notification(`花朵即将成熟：${flower.name}`, {
        body: `还有 ${formatDuration(msLeft)}，准备手动收取。`,
      });
      flower.reminderSent = true;
      persist();
    }

    if (msLeft <= 0 && !flower.readySent) {
      new Notification(`花朵已经成熟：${flower.name}`, {
        body: "现在可以回到游戏里手动收取。",
      });
      flower.readySent = true;
      persist();
      beep();
    }
  });
}

function normalizeFlowerRecord(flower) {
  return {
    id: flower.id || crypto.randomUUID(),
    zone: normalizeZone(flower.zone),
    name: String(flower.name || "").trim(),
    plantedAt: flower.plantedAt,
    durationMinutes: Number(flower.durationMinutes),
    remindBeforeMinutes: Number.isFinite(Number(flower.remindBeforeMinutes))
      ? Number(flower.remindBeforeMinutes)
      : 10,
    source: flower.source === "ocr" ? "ocr" : "manual",
    capturedAt: flower.capturedAt || null,
    originalRemainingMinutes: Number.isFinite(Number(flower.originalRemainingMinutes))
      ? Number(flower.originalRemainingMinutes)
      : null,
    harvested: Boolean(flower.harvested),
    reminderSent: Boolean(flower.reminderSent),
    readySent: Boolean(flower.readySent),
  };
}

function isValidFlowerRecord(flower) {
  return (
    flower.name &&
    flower.plantedAt &&
    Number.isFinite(flower.durationMinutes) &&
    flower.durationMinutes > 0 &&
    Number.isFinite(flower.remindBeforeMinutes) &&
    flower.remindBeforeMinutes >= 0
  );
}

function normalizeZone(zone) {
  return zone || "默认花圃";
}

function groupFlowers(flowers) {
  const groups = new Map();

  flowers.forEach((flower) => {
    const zone = normalizeZone(flower.zone);
    if (!groups.has(zone)) {
      groups.set(zone, []);
    }
    groups.get(zone).push(flower);
  });

  return [...groups.entries()];
}

function formatTime(value) {
  const date = new Date(value);
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function extractMeaningfulLines(text) {
  return text
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 2);
}

function parseOcrDrafts(lines, defaultZone) {
  const drafts = [];

  lines.forEach((line, index) => {
    const timeInfo = parseRemainingTime(line);
    if (!timeInfo) {
      return;
    }

    const context = [lines[index - 1], lines[index], lines[index + 1]].filter(Boolean).join(" ");
    const name = detectFlowerName(context) || detectFlowerName(lines[index - 1] || "") || "未识别花朵";
    const zone = detectZone(context) || normalizeZone(defaultZone);
    const remindBeforeMinutes = Math.min(15, Math.max(5, Math.floor(timeInfo.totalMinutes / 10) || 5));

    drafts.push({
      id: crypto.randomUUID(),
      name,
      zone,
      remainingMinutes: timeInfo.totalMinutes,
      remindBeforeMinutes,
      confidence: estimateConfidence(name, zone, timeInfo.totalMinutes),
      raw: context,
    });
  });

  return dedupeOcrDrafts(drafts);
}

function parseRemainingTime(line) {
  const compact = line.replace(/\s+/g, "");
  const namedMatch = compact.match(
    /(?:(\d+)\s*天)?(?:(\d+)\s*(?:小时|时))?(?:(\d+)\s*(?:分钟|分))?(?:(\d+)\s*秒)?/,
  );
  if (namedMatch) {
    const days = Number(namedMatch[1] || 0);
    const hours = Number(namedMatch[2] || 0);
    const minutes = Number(namedMatch[3] || 0);
    const seconds = Number(namedMatch[4] || 0);
    const totalMinutes = days * 1440 + hours * 60 + minutes + (seconds > 0 ? 1 : 0);
    if (totalMinutes > 0 && /天|小时|时|分钟|分|秒/.test(compact)) {
      return { totalMinutes };
    }
  }

  const colonMatch = compact.match(/\b(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\b/);
  if (colonMatch) {
    const hours = Number(colonMatch[1]);
    const minutes = Number(colonMatch[2]);
    const seconds = Number(colonMatch[3] || 0);
    const totalMinutes = hours * 60 + minutes + (seconds > 0 ? 1 : 0);
    if (totalMinutes > 0) {
      return { totalMinutes };
    }
  }

  return null;
}

function detectFlowerName(text) {
  const known = knownFlowerNames.find((name) => text.includes(name));
  if (known) {
    return known;
  }

  const match = text.match(/([\u4e00-\u9fa5]{2,6}花|[\u4e00-\u9fa5]{2,6}葵|[\u4e00-\u9fa5]{2,6}兰|[\u4e00-\u9fa5]{2,6}瑰)/);
  return match ? match[1] : "";
}

function detectZone(text) {
  const match = text.match(/(\d+号地块|地块\d+|[东南西北中][侧区]花盆|[\u4e00-\u9fa5\d]+花盆|[\u4e00-\u9fa5\d]+地块)/);
  return match ? normalizeZone(match[1]) : "";
}

function estimateConfidence(name, zone, remainingMinutes) {
  let score = 45;
  if (name && name !== "未识别花朵") {
    score += 25;
  }
  if (zone && zone !== "默认花圃") {
    score += 10;
  }
  if (remainingMinutes > 0) {
    score += 20;
  }
  return Math.min(95, score);
}

function dedupeOcrDrafts(drafts) {
  const seen = new Set();
  return drafts.filter((draft) => {
    const key = `${draft.name}|${draft.zone}|${draft.remainingMinutes}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function syncOcrDraftsFromDom() {
  const items = [...ocrResults.querySelectorAll(".ocr-item")];
  state.ocrDrafts = items.map((item) => {
    const index = Number(item.dataset.index);
    const existing = state.ocrDrafts[index];
    return {
      ...existing,
      name: item.querySelector(".ocr-name").value.trim(),
      zone: normalizeZone(item.querySelector(".ocr-zone").value.trim()),
      remainingMinutes: Number(item.querySelector(".ocr-remaining").value),
      remindBeforeMinutes: Number(item.querySelector(".ocr-remind-before").value),
    };
  });
}

function createFlowerFromOcrDraft(draft, now) {
  return normalizeFlowerRecord({
    id: crypto.randomUUID(),
    zone: normalizeZone(draft.zone),
    name: draft.name,
    plantedAt: now.toISOString(),
    durationMinutes: draft.remainingMinutes,
    remindBeforeMinutes: draft.remindBeforeMinutes,
    source: "ocr",
    capturedAt: now.toISOString(),
    originalRemainingMinutes: draft.remainingMinutes,
    harvested: false,
    reminderSent: false,
    readySent: false,
  });
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}小时${minutes}分钟`;
  }

  if (minutes > 0) {
    return `${minutes}分钟${seconds}秒`;
  }

  return `${seconds}秒`;
}

function formatFileTime(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}${month}${day}-${hours}${minutes}`;
}

function clearPreview() {
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = "";
  }
  ocrPreview.hidden = true;
  ocrPreview.removeAttribute("src");
}

function getReadableOcrError(error) {
  if (!error) {
    return "未知错误，请检查网络后重试。";
  }

  const message = String(error.message || error);
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return "无法下载 OCR 库或语言模型，请确认浏览器能访问 jsdelivr 或 unpkg。";
  }
  if (/script/i.test(message)) {
    return "OCR 脚本加载失败，请确认网络代理或浏览器拦截设置。";
  }
  if (/worker/i.test(message)) {
    return "OCR Worker 启动失败，请刷新页面后重试。";
  }
  return message;
}

function beep() {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = "triangle";
  oscillator.frequency.value = 880;
  gain.gain.value = 0.03;

  oscillator.connect(gain);
  gain.connect(context.destination);

  oscillator.start();
  oscillator.stop(context.currentTime + 0.2);
}
