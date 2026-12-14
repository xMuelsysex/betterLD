(() => {
  "use strict";

  const pageDocument = globalThis.document;
  const root = globalThis.BETTERLD_OPTIONS_ROOT || pageDocument;
  const isEmbedded = root !== pageDocument;
  const document = isEmbedded
    ? new Proxy(pageDocument, {
      get(target, property) {
        if (property === "querySelector" || property === "querySelectorAll") {
          return root[property].bind(root);
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
    })
    : pageDocument;
  const config = globalThis.BETTERLD_CONFIG;
  const settingsApi = globalThis.BETTERLD_SETTINGS;
  const libraryStore = globalThis.BETTERLD_LIBRARY_STORE;
  const stickerStore = globalThis.BETTERLD_STICKER_STORE;
  const ruleGroupKeys = (config?.topicRuleGroups || []).map((group) => group.key);
  const api = globalThis.browser || globalThis.chrome;
  const firefoxApi = Boolean(globalThis.browser);
  const normalizeSettings = settingsApi?.normalizeSettings;
  const modes = config?.wallpaperModes;
  const catalog = config?.wallpaperCatalog || [];
  if (!isEmbedded && new URLSearchParams(location.search).get("embedded") === "1") {
    document.documentElement.dataset.betterldEmbedded = "true";
  }

  if (!config || !settingsApi || typeof normalizeSettings !== "function" || !api || !modes) {
    throw new Error("betterLD settings could not initialize: extension API is unavailable");
  }
  if (!libraryStore?.read || !config.libraryStorageKey) {
    throw new Error("betterLD settings could not initialize: library store is unavailable");
  }
  if (!stickerStore?.readBackup || !config.stickerLibrary?.dbName) {
    throw new Error("betterLD settings could not initialize: sticker store is unavailable");
  }

  // 网页内设置与扩展页都通过后台读取，保持扩展表情库为唯一数据源。
  async function readStickerLibrary(message) {
    const result = await sendRuntimeMessage(message);
    if (!result?.ok) throw new Error(result?.error || "表情库读取失败");
    return result;
  }

  const settingsRailList = document.querySelector("#settings-rail-list");
  const settingsSubnav = document.querySelector("#settings-subnav");
  const settingsBreadcrumb = document.querySelector("#settings-breadcrumb");
  const settingsSectionHeading = document.querySelector("#settings-section-heading");
  const settingsSearchInput = document.querySelector("#settings-search-input");
  const settingsSearchResults = document.querySelector("#settings-search-results");
  const settingsScroll = document.querySelector("#settings-scroll");
  const settingsClose = document.querySelector("#settings-close");
  const settingsPageBody = document.querySelector("#settings-page-body");
  const settingsWindow = document.querySelector(".settings-window");
  const wallpaperSources = document.querySelector("#wallpaper-sources");
  const wallpaperRandomPanel = document.querySelector("#wallpaper-random-panel");
  const wallpaperRandomPreview = document.querySelector("#wallpaper-random-preview");
  const wallpaperBuiltInPanel = document.querySelector("#wallpaper-built-in-panel");
  const wallpaperCatalog = document.querySelector("#wallpaper-catalog");
  const wallpaperUrlPanel = document.querySelector("#wallpaper-url-panel");
  const wallpaperLocalPanel = document.querySelector("#wallpaper-local-panel");
  const wallpaperFile = document.querySelector("#wallpaper-file");
  const chooseWallpaperFile = document.querySelector("#choose-wallpaper-file");
  const wallpaperLocalPreview = document.querySelector("#wallpaper-local-preview");
  const wallpaperLocalImage = document.querySelector("#wallpaper-local-image");
  const wallpaperLocalName = document.querySelector("#wallpaper-local-name");
  const removeLocalWallpaper = document.querySelector("#remove-local-wallpaper");
  const wallpaperStatus = document.querySelector("#wallpaper-status");
  const reset = document.querySelector("#reset");
  const status = document.querySelector("#settings-status");

  let wallpaper = null;
  let externalSearchPermissionButton;
  let externalSearchPermissionStatus;
  let externalSearchPermissionBusy = false;
  let topicExportOrigins = [];
  let topicExportGrantBusy = false;
  let stickerOrigins = [];
  let stickerOriginGrantBusy = false;
  const canRequestExternalSearchPermission = !isEmbedded && typeof api.permissions?.request === "function";
  const canRequestWebdavPermission = !isEmbedded && typeof api.permissions?.request === "function";
  const canRequestTopicExportPermission = !isEmbedded && typeof api.permissions?.request === "function";
  const canRequestStickerPermission = !isEmbedded && typeof api.permissions?.request === "function";
  let isActionPopup = false;
  if (!isEmbedded && typeof api.tabs?.getCurrent === "function") {
    const currentTab = firefoxApi
      ? api.tabs.getCurrent()
      : new Promise((resolve) => api.tabs.getCurrent((tab) => resolve(tab)));
    Promise.resolve(currentTab).then((tab) => { isActionPopup = !tab; }).catch(() => {});
  }

  const sourceOptions = [
    { mode: modes.none, label: "内置渐变", description: "不使用图片" },
    { mode: modes.random, label: "网站随机图片", description: "每天固定一张" },
    { mode: modes.builtin, label: "内置图片", description: "预置壁纸" },
    { mode: modes.url, label: "远程图片", description: "输入 HTTPS 图片地址" },
    { mode: modes.local, label: "本地图片", description: "仅保存在本机" }
  ];

  const state = {
    settings: normalizeSettings(config.settingsDefaults),
    selectedWallpaperId: "",
    localWallpaper: null,
    removeLocalWallpaper: false,
    localWallpaperDirty: false,
    formSnapshot: null,
    settingsRevision: 0,
    wallpaperProbeTimer: 0,
    wallpaperProbeId: 0,
    syncBusy: false,
    syncMetadata: { updatedAt: 0, origin: "" },
    language: "zh-CN"
  };

  let toastTimer = 0;

  function setStatusMessage(element, message, statusType = "") {
    element.textContent = message;
    element.hidden = !message;
    if (statusType) {
      element.dataset.status = statusType;
    } else {
      delete element.dataset.status;
    }
    if (element === status) {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = 0;
      }
      if (message) {
        toastTimer = window.setTimeout(() => {
          toastTimer = 0;
          status.hidden = true;
        }, 2600);
      }
    }
  }

  function storageGet(keys) {
    if (firefoxApi) {
      return api.storage.local.get(keys);
    }

    return new Promise((resolve, reject) => {
      api.storage.local.get(keys, (value) => {
        const error = api.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(value);
      });
    });
  }

  function syncBytesInUse(keys = null) {
    if (!api.storage?.sync?.getBytesInUse) {
      return Promise.resolve(0);
    }
    if (firefoxApi) {
      return api.storage.sync.getBytesInUse(keys);
    }
    return new Promise((resolve, reject) => {
      api.storage.sync.getBytesInUse(keys, (bytes) => {
        const error = api.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(Number(bytes) || 0);
      });
    });
  }

  function syncGet(keys = null) {
    if (!api.storage?.sync?.get) {
      return Promise.resolve({});
    }
    if (firefoxApi) {
      return api.storage.sync.get(keys);
    }
    return new Promise((resolve, reject) => {
      api.storage.sync.get(keys, (value) => {
        const error = api.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(value || {});
      });
    });
  }

  async function ensureSyncCapacity(settings) {
    if (!settings.syncEnabled) {
      return;
    }
    const packed = settingsApi.packSyncItems(settings, { updatedAt: Date.now(), origin: syncOrigin });
    let otherBytes = 0;
    if (api.storage?.sync?.getBytesInUse) {
      const [totalBytes, stored] = await Promise.all([syncBytesInUse(null), syncGet(null)]);
      const ownKeys = Object.keys(stored).filter((key) => settingsApi.isSyncStorageKey(key));
      const ownBytes = ownKeys.length ? await syncBytesInUse(ownKeys) : 0;
      otherBytes = Math.max(0, totalBytes - ownBytes);
    }
    if (otherBytes + packed.totalBytes > config.syncQuotaBytes) {
      throw new Error(`同步配置超出浏览器配额（${config.syncQuotaBytes} bytes）`);
    }
  }

  function catalogItem(id, mode) {
    return catalog.find((item) => item.id === id && (!mode || item.mode === mode)) || null;
  }

  function randomWallpaper() {
    return catalog.find((item) => item.mode === modes.random) || null;
  }

  function firstBuiltInWallpaper() {
    return catalog.find((item) => item.mode === modes.builtin) || null;
  }

  function localDateKey() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }

  function randomPreviewUrl() {
    const random = randomWallpaper();
    const date = localDateKey();
    if (state.settings.wallpaperMode === modes.random
      && state.settings.wallpaperRandomDate === date
      && state.settings.wallpaperRandomUrl) {
      return state.settings.wallpaperRandomUrl;
    }
    const pattern = String(config.wallpaperRandomSeedPattern || "").replace("{date}", encodeURIComponent(date));
    return storedWallpaperUrl(pattern) || random?.thumbnail || random?.url || "";
  }

  function normalizeWallpaper(value) {
    const input = String(value || "").trim();
    if (!input) {
      throw new Error("请填写 HTTPS 图片地址");
    }

    let url;
    try {
      url = new URL(input);
    } catch {
      throw new Error("请输入有效的图片地址");
    }
    if (url.protocol !== "https:") {
      throw new Error("背景图片必须使用 HTTPS 地址");
    }
    return url.href;
  }

  function storedWallpaperUrl(value) {
    const input = String(value || "").trim();
    if (!input) {
      return "";
    }

    try {
      return new URL(input).protocol === "https:" ? new URL(input).href : "";
    } catch {
      return "";
    }
  }

  function selectedMode() {
    return wallpaperSources.querySelector('input[name="wallpaperMode"]:checked')?.value || modes.none;
  }

  function updateSourceStates() {
    const mode = selectedMode();
    wallpaperSources.querySelectorAll(".wallpaper-source").forEach((label) => {
      const input = label.querySelector("input");
      const selected = input?.value === mode;
      label.classList.toggle("is-selected", selected);
      if (input) {
        input.checked = selected;
        input.setAttribute("aria-checked", String(selected));
      }
    });
  }

  function updateCatalogStates() {
    wallpaperCatalog.querySelectorAll("[data-wallpaper-id]").forEach((option) => {
      const selected = option.dataset.wallpaperId === state.selectedWallpaperId;
      option.classList.toggle("is-selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  }

  function updateLocalPreview() {
    const localWallpaper = state.localWallpaper;
    const hasImage = Boolean(localWallpaper?.dataUrl);
    wallpaperLocalPreview.hidden = !hasImage;
    removeLocalWallpaper.hidden = !hasImage;
    if (!hasImage) {
      wallpaperLocalImage.removeAttribute("src");
      wallpaperLocalName.textContent = "";
      wallpaperLocalName.removeAttribute("title");
      return;
    }
    wallpaperLocalImage.src = localWallpaper.dataUrl;
    wallpaperLocalName.textContent = localWallpaper.name || "本地图片";
    wallpaperLocalName.title = localWallpaper.name || "本地图片";
  }

  function updatePanels() {
    const mode = selectedMode();
    wallpaperRandomPanel.hidden = mode !== modes.random;
    wallpaperBuiltInPanel.hidden = mode !== modes.builtin;
    wallpaperUrlPanel.hidden = mode !== modes.url;
    wallpaperLocalPanel.hidden = mode !== modes.local;
    wallpaper.disabled = mode !== modes.url;
    updateSourceStates();
    updateCatalogStates();
    updateLocalPreview();
  }

  function setWallpaperMode(mode) {
    const input = wallpaperSources.querySelector(`input[name="wallpaperMode"][value="${mode}"]`);
    if (!input) {
      return;
    }
    input.checked = true;
    if (mode === modes.random) {
      state.selectedWallpaperId = randomWallpaper()?.id || "";
    } else if (mode === modes.builtin && !catalogItem(state.selectedWallpaperId, modes.builtin)) {
      state.selectedWallpaperId = firstBuiltInWallpaper()?.id || "";
    }
    updatePanels();
    if (mode === modes.url) {
      scheduleRemoteProbe();
    } else {
      state.wallpaperProbeId += 1;
      if (state.wallpaperProbeTimer) {
        clearTimeout(state.wallpaperProbeTimer);
        state.wallpaperProbeTimer = 0;
      }
    }
  }

  function createSourceOption(option) {
    const label = document.createElement("label");
    label.className = "wallpaper-source";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "wallpaperMode";
    input.value = option.mode;
    input.setAttribute("aria-label", option.label);
    input.addEventListener("change", () => setWallpaperMode(option.mode));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        setWallpaperMode(option.mode);
      }
    });

    const content = document.createElement("span");
    content.className = "wallpaper-source__content";
    const title = document.createElement("strong");
    title.textContent = option.label;
    const description = document.createElement("small");
    description.textContent = option.description;
    content.append(title, description);
    label.append(input, content);
    return label;
  }

  function createWallpaperOption(item, imageUrl) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "wallpaper-option";
    option.dataset.wallpaperId = item.id;
    option.setAttribute("aria-label", item.name);
    option.addEventListener("click", () => {
      state.selectedWallpaperId = item.id;
      setWallpaperMode(item.mode);
      commitSettings();
    });

    const image = document.createElement("img");
    image.src = imageUrl || item.thumbnail || item.url;
    image.alt = item.name;
    image.loading = "lazy";
    const label = document.createElement("span");
    label.textContent = item.name;
    option.append(image, label);
    return option;
  }

  function renderWallpaperCatalog() {
    const random = randomWallpaper();
    if (random) {
      wallpaperRandomPreview.replaceChildren(createWallpaperOption(random, randomPreviewUrl()));
    }
    wallpaperCatalog.replaceChildren(...catalog
      .filter((item) => item.mode === modes.builtin)
      .map((item) => createWallpaperOption(item)));
  }

  function populate(value, draft = {}) {
    const settings = normalizeSettings(value);
    state.settings = settings;
    renderSettings({ ...settings, ...draft });
    state.formSnapshot = {
      ...collectForm(),
      ...Object.fromEntries(Object.keys(draft).map((key) => [key, settings[key]]))
    };
  }

  function renderSettings(settings) {
    state.language = settings.language;
    aboutStorage.textContent = settings.syncEnabled
      ? "存储：本地与浏览器同步。"
      : "存储：仅本机。";
    state.selectedWallpaperId = settings.wallpaperId;
    writeAdvancedSettings(settings);
    applyLanguage(settings.language);
    const mode = settings.wallpaperMode === modes.builtin && !catalogItem(settings.wallpaperId, modes.builtin)
      ? modes.none
      : settings.wallpaperMode;
    renderWallpaperCatalog();
    setWallpaperMode(mode);
  }

  function collectForm() {
    const mode = selectedMode();
    const ruleValues = readRuleEditors();
    const advanced = readAdvancedSettings();
    let wallpaperUrl = "";
    let legacyWallpaper = "";
    let wallpaperId = "";

    if (mode === modes.url) {
      wallpaperUrl = wallpaper.value;
      legacyWallpaper = wallpaperUrl;
    } else if (mode === modes.random) {
      const random = randomWallpaper();
      wallpaperId = random?.id || "";
      legacyWallpaper = random?.url || "";
    } else if (mode === modes.builtin) {
      const item = catalogItem(state.selectedWallpaperId, modes.builtin);
      wallpaperId = item?.id || "";
      legacyWallpaper = item?.url || "";
    }

    const keepRandomResult = mode === modes.random && state.settings.wallpaperMode === modes.random;
    return {
      ...advanced,
      ...ruleValues,
      searchHistory: state.settings.searchHistory,
      wallpaper: legacyWallpaper,
      wallpaperMode: mode,
      wallpaperId,
      wallpaperUrl,
      wallpaperLocalId: mode === modes.local ? state.localWallpaper?.id || "" : "",
      wallpaperRandomDate: keepRandomResult ? state.settings.wallpaperRandomDate : "",
      wallpaperRandomUrl: keepRandomResult ? state.settings.wallpaperRandomUrl : ""
    };
  }

  function readForm() {
    const value = collectForm();
    validateRuleValues(Object.fromEntries(ruleGroupKeys.map((key) => [key, value[key]])));
    if (!settingsApi.webdavUrlAllowed(value.webdavUrl)) throw new Error("WebDAV 地址无效：只接受 https:// 地址，http:// 仅允许本机地址");
    if (!settingsApi.webdavUrlAllowed(value.libraryWebdavUrl)) throw new Error("收藏备份 WebDAV 地址无效：只接受 https:// 地址，http:// 仅允许本机地址");
    if (value.wallpaperMode === modes.random && !randomWallpaper()) throw new Error("网站随机图片配置不可用");
    if (value.wallpaperMode === modes.builtin && !catalogItem(value.wallpaperId, modes.builtin)) throw new Error("请选择一张内置图片");
    if (value.wallpaperMode === modes.url) value.wallpaper = value.wallpaperUrl = normalizeWallpaper(value.wallpaperUrl);
    if (value.wallpaperMode === modes.local && !state.localWallpaper?.dataUrl) throw new Error("请先选择本地图片");
    return normalizeSettings(value);
  }

  // 草稿从无校验的控件快照计算；半成品输入不阻断其他页面的已生效投影。
  function applySavedSettings(value) {
    const draft = state.formSnapshot ? settingsPatch(state.formSnapshot, collectForm()) : {};
    populate(value, draft);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("本地图片读取失败"));
      image.src = url;
    });
  }

  function probeRemoteWallpaper() {
    const probeId = ++state.wallpaperProbeId;
    if (selectedMode() !== modes.url) {
      return;
    }

    const input = wallpaper.value.trim();
    if (!input) {
      setStatusMessage(wallpaperStatus, "");
      return;
    }

    let url;
    try {
      url = normalizeWallpaper(input);
    } catch (error) {
      setStatusMessage(wallpaperStatus, error instanceof Error ? error.message : "请输入有效的图片地址", "error");
      return;
    }

    setStatusMessage(wallpaperStatus, "正在检查图片…");
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (probeId !== state.wallpaperProbeId) {
        return;
      }
      setStatusMessage(wallpaperStatus, "图片已就绪", "success");
    };
    image.onerror = () => {
      if (probeId !== state.wallpaperProbeId) {
        return;
      }
      setStatusMessage(wallpaperStatus, "图片加载失败，改用渐变背景。", "error");
    };
    image.src = url;
  }

  function scheduleRemoteProbe() {
    state.wallpaperProbeId += 1;
    if (state.wallpaperProbeTimer) {
      clearTimeout(state.wallpaperProbeTimer);
    }
    state.wallpaperProbeTimer = window.setTimeout(() => {
      state.wallpaperProbeTimer = 0;
      probeRemoteWallpaper();
    }, 240);
  }

  async function prepareLocalWallpaper(file) {
    if (!file.type.startsWith("image/")) {
      throw new Error("请选择图片文件");
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await loadImage(objectUrl);
      const limits = config.wallpaperUpload;
      const scale = Math.min(1, limits.maxWidth / image.naturalWidth, limits.maxHeight / image.naturalHeight);
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("本地图片处理不可用");
      }
      context.drawImage(image, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", limits.quality);
      const payload = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const bytes = Math.ceil(payload.length * 0.75);
      if (bytes > limits.maxBytes) {
        throw new Error("图片压缩后仍然过大，请选择较小的图片");
      }
      return {
        id: `local-${Date.now()}`,
        name: file.name,
        type: "image/jpeg",
        dataUrl,
        width,
        height,
        size: bytes
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function isStoredLocalWallpaper(value) {
    return Boolean(value && typeof value === "object" && typeof value.dataUrl === "string" && value.dataUrl.startsWith("data:image/"));
  }

  const syncOrigin = globalThis.crypto?.randomUUID?.() || `options-${Date.now()}`;

  const syncMetadata = settingsApi.syncMetadata;

  async function settingsCommand(message) {
    const response = await sendRuntimeMessage(message);
    if (response?.conflictKeys?.length) {
      throw new Error(`等待期间其他页面修改了「${response.conflictKeys.map(settingLabel).join("、")}」，请核对后重试`);
    }
    if (!response?.ok) throw new Error(response?.error || "设置保存失败");
    return response;
  }

  async function reconcileSyncSettings(settings, localMetadata = { updatedAt: 0, origin: "" }) {
    if (!settings.syncEnabled || state.syncBusy) return settings;
    state.syncBusy = true;
    try {
      const inspect = await settingsCommand({ type: "settings-sync", preference: "inspect", choose: !localMetadata.updatedAt });
      const preference = inspect.needsChoice
        ? globalThis.confirm("检测到已有同步配置。确定使用同步配置，取消则使用本机配置？") ? "remote" : "local"
        : "auto";
      const result = await settingsCommand({ type: "settings-sync", preference });
      state.syncMetadata = result.metadata;
      setStatusMessage(maintenanceStatus, "同步设置已更新。", "success");
      return result.settings;
    } catch (error) {
      setStatusMessage(maintenanceStatus, `同步失败，本地设置已保留：${error.message}`, "error");
      return settings;
    } finally {
      state.syncBusy = false;
    }
  }

  function settingsPatch(before, after) {
    return Object.fromEntries(Object.entries(after).filter(([key, value]) =>
      settingsApi.stableStringify(before[key]) !== settingsApi.stableStringify(value)));
  }

  function validateShortcutConflicts(settings) {
    const seen = new Map();
    Object.entries(settings.shortcuts || {}).forEach(([action, value]) => {
      const parts = String(value || "").trim().toLocaleLowerCase().split("+").map((item) => item.trim()).filter(Boolean);
      if (!parts.length) {
        return;
      }
      const key = parts.pop();
      const signature = [...new Set(parts.sort()), key].join("+");
      const previous = seen.get(signature);
      if (previous) {
        throw new Error(`快捷键冲突：${previous} 与 ${action} 使用 ${value}`);
      }
      seen.set(signature, action);
    });
  }

  // 密码只由扩展页表单的实际改动或恢复默认写入；页内设置和设置文件导入保留后台已存值。
  // backup 由 WebDAV 备份传入：只提交其预先固定的差异，由后台条件提交并发起请求；差异为空也必须发送。
  async function save(value, { replace = false, writeWebdavPassword = !isEmbedded && !replace, backup } = {}) {
    const previousSettings = state.settings;
    const validation = settingsApi.validateSettings(value);
    if (!validation.valid) {
      throw new Error(validation.errors.join("；"));
    }
    value = validation.settings;
    validateShortcutConflicts(value);
    const patch = replace ? { ...value } : { ...(backup?.patch || settingsPatch(previousSettings, value)) };
    if (!writeWebdavPassword) delete patch.webdavPassword;
    const wallpaper = state.localWallpaperDirty ? state.localWallpaper : undefined;
    const removeWallpaper = state.localWallpaperDirty && state.removeLocalWallpaper;
    const changed = Object.keys(patch).length > 0 || wallpaper !== undefined || removeWallpaper;
    if (!changed && !backup) return;
    if (changed) await ensureSyncCapacity(value);
    let syncPreference = replace && value.syncEnabled ? "local" : undefined;
    if (value.syncEnabled && !previousSettings.syncEnabled && !replace) {
      const inspect = await settingsCommand({ type: "settings-sync", preference: "inspect", choose: true });
      syncPreference = inspect.needsChoice
        ? globalThis.confirm("检测到已有同步配置。确定使用同步配置，取消则使用本机配置？") ? "remote" : "local"
        : "auto";
    }
    const revision = state.settingsRevision;
    const command = backup
      ? { type: "webdav", method: backup.method, urlKey: backup.urlKey, url: backup.url, baseline: backup.baseline, body: backup.body }
      : { type: "settings-patch" };
    const result = await settingsCommand({ ...command, patch, wallpaper, removeWallpaper, syncPreference });
    if (state.localWallpaper === wallpaper || (removeWallpaper && !state.localWallpaper)) {
      state.localWallpaperDirty = false;
      state.removeLocalWallpaper = false;
    }
    if (revision === state.settingsRevision) applySavedSettings(result.settings);
    state.syncMetadata = result.metadata;
    if (result.syncError) setStatusMessage(maintenanceStatus, `同步失败，本地设置已保存：${result.syncError}`, "error");
    if (!changed) return result;
    setStatusMessage(status, "✓ 已保存并生效", "success");
    if (wallpaperStatus.dataset.status !== "error") {
      setStatusMessage(wallpaperStatus, value.wallpaperMode === modes.none ? "✓ 已应用渐变背景" : "✓ 已应用", "success");
    }
    return result;
  }

  const userPageAppearanceLabels = { material: "Material 3", original: "原版" };
  const userPageAppearanceEnglishLabels = { material: "Material 3", original: "Original" };

  const enumLabels = {
    ...Object.fromEntries(config.userPageAppearances.map(({ key }) => [key, userPageAppearanceLabels])),
    language: { "zh-CN": "简体中文", "en-US": "English" },
    themeMode: { auto: "跟随 LinuxDo", system: "跟随系统", light: "浅色", dark: "深色", scheduled: "按时间切换" },
    fontMode: { default: "系统默认", recommended: "推荐字体", custom: "自定义字体" },
    fontScope: { own: "仅 betterLD 内容", managed: "受管页面正文" },
    shadowMode: { default: "默认阴影", none: "关闭阴影", custom: "自定义阴影" },
    topicListAppearance: { material: "美化后", original: "美化前（原站样式）" },
    replyTreeNameMode: { both: "昵称和用户名", nickname: "仅昵称", username: "仅用户名" },
    topicSortMode: { activity: "最新回复", created: "发布时间" },
    topicTimeZone: { "Asia/Shanghai": "中国时间", UTC: "协调世界时（UTC）" },
    topicTimeHourCycle: { h23: "24 小时制", h12: "12 小时制" },
    topicTitleFontSize: { responsive: "响应式", small: "小", base: "标准", large: "大" },
    topicAuthorFontSize: { small: "小", base: "标准", large: "大" },
    topicMetaFontSize: { small: "小", base: "标准", large: "大" },
    topicNavigationAlignment: { left: "左对齐", center: "居中" },
    headerVisualMode: { native: "默认毛玻璃", transparent: "透明", frosted: "毛玻璃", solid: "不透明" },
    sidebarPosition: { original: "保留原位", right: "移动到右侧" },
    actionRailPosition: { left: "左侧", right: "右侧", bottom: "底部" },
    actionRailVisibility: { always: "始终显示", auto: "滚动时半隐藏", hidden: "默认隐藏" },
    topicCardOpenMode: { currentTab: "当前标签页", newTab: "新标签页", background: "后台标签页", drawer: "原帖预览" },
    navigationOpenMode: {
      currentTab: "当前标签页",
      newTab: "新标签页",
      background: "后台标签页",
      currentTabIfHomepage: "仅首页当前页",
      currentTabIfNotHomepage: "非首页当前页"
    },
    searchOpenMode: {
      currentTab: "当前标签页",
      newTab: "新标签页",
      background: "后台标签页",
      currentTabIfHomepage: "仅首页当前页",
      currentTabIfNotHomepage: "非首页当前页"
    },
    notificationOpenMode: { page: "当前页面", newTab: "新标签页" },
    topicFilterMode: { hide: "隐藏命中项", dim: "淡化命中项", highlight: "高亮命中项", include: "只显示命中项" },
    topicFilterMatchMode: { contains: "包含关键词", whole: "完整词匹配", regex: "正则表达式" },
    externalSearchEngine: { off: "关闭", bing: "Bing", duckduckgo: "DuckDuckGo" },
    searchResultsPaginationMode: { scroll: "滚动加载", pagination: "按钮加载" },
    searchPageWallpaperMode: { inherit: "继承全局", builtin: "内置图片", url: "远程图片" },
    touchOptimization: { auto: "自动", on: "开启", off: "关闭" }
  };

  const englishEnumLabels = {
    ...Object.fromEntries(config.userPageAppearances.map(({ key }) => [key, userPageAppearanceEnglishLabels])),
    language: { "zh-CN": "Chinese (Simplified)", "en-US": "English" },
    wallpaperRemoteCacheDays: { "0": "Browser cache only", "1": "1 day", "7": "7 days", "30": "30 days" },
    themeMode: { auto: "Follow LinuxDo", system: "Follow system", light: "Light", dark: "Dark", scheduled: "Scheduled" },
    fontMode: { default: "System default", recommended: "Recommended stack", custom: "Custom font" },
    fontScope: { own: "betterLD content only", managed: "Managed pages" },
    shadowMode: { default: "Default shadow", none: "No shadow", custom: "Custom shadow" },
    topicListAppearance: { material: "Beautified", original: "Original site style" },
    replyTreeNameMode: { both: "Nickname and username", nickname: "Nickname only", username: "Username only" },
    topicSortMode: { activity: "Latest reply", created: "Publish time" },
    topicTimeZone: { "Asia/Shanghai": "China time (Asia/Shanghai)", UTC: "Coordinated Universal Time (UTC)" },
    topicTimeHourCycle: { h23: "24-hour", h12: "12-hour" },
    topicTitleFontSize: { responsive: "Responsive", small: "Small", base: "Base", large: "Large" },
    topicAuthorFontSize: { small: "Small", base: "Base", large: "Large" },
    topicMetaFontSize: { small: "Small", base: "Base", large: "Large" },
    topicNavigationAlignment: { left: "Left", center: "Center" },
    headerVisualMode: { native: "Default frosted glass", transparent: "Transparent", frosted: "Frosted", solid: "Solid" },
    sidebarPosition: { original: "Original", right: "Right" },
    actionRailPosition: { left: "Left", right: "Right", bottom: "Bottom" },
    actionRailVisibility: { always: "Always", auto: "Partly hidden while scrolling", hidden: "Hidden by default" },
    topicCardOpenMode: { currentTab: "Current tab", newTab: "New tab", background: "Background tab", drawer: "Topic preview" },
    navigationOpenMode: {
      currentTab: "Current tab",
      newTab: "New tab",
      background: "Background tab",
      currentTabIfHomepage: "Current tab on home",
      currentTabIfNotHomepage: "Current tab off home"
    },
    searchOpenMode: {
      currentTab: "Current tab",
      newTab: "New tab",
      background: "Background tab",
      currentTabIfHomepage: "Current tab on home",
      currentTabIfNotHomepage: "Current tab off home"
    },
    notificationOpenMode: { page: "Current page", newTab: "New tab" },
    topicFilterMode: { hide: "Hide matches", dim: "Dim matches", highlight: "Highlight matches", include: "Show matches only" },
    topicFilterMatchMode: { contains: "Contains keyword", whole: "Whole word", regex: "Regular expression" },
    externalSearchEngine: { off: "Off", bing: "Bing", duckduckgo: "DuckDuckGo" },
    searchResultsPaginationMode: { scroll: "Infinite scroll", pagination: "Load more button" },
    searchPageWallpaperMode: { inherit: "Inherit global", builtin: "Built-in image", url: "Remote image" },
    touchOptimization: { auto: "Automatic", on: "On", off: "Off" }
  };

  const englishFieldLabels = {
    ...Object.fromEntries(config.userPageAppearances.map(({ key, englishLabel }) => [key, `${englishLabel} appearance`])),
    showTopicActivityTime: "Show activity and publish times",
    topicTimeZone: "List time zone",
    topicTimeHourCycle: "Time format",
    externalSearchEngine: "External search supplement",
    readingPanelBackgroundOpacity: "Reading panel background opacity",
    language: "Settings language", themeMode: "Theme mode", themeScheduleStart: "Dark mode starts", themeScheduleEnd: "Dark mode ends", themeColor: "Manual theme color", wallpaperThemeColor: "Extract theme color from wallpaper", darkModeBaseColor: "Dark base color", useGradientThemeColorBackground: "Use theme-color gradient", liquidSegmentIndicatorEnabled: "Option switch animation", frostedGlassEnabled: "Enable frosted glass", sidebarCoverBlurEnabled: "Sidebar cover blur", userCardCoverMaskEnabled: "User card cover overlay", userCardCoverMaskOpacity: "User card cover transparency", surfaceBlurPx: "Surface blur", shadowMode: "Shadow mode", shadowHeight: "Shadow height", fontMode: "Font preference", fontScope: "Font scope", fontFamily: "Custom font family", removeChinesePunctuationIndent: "Remove Chinese punctuation indent", customCssEnabled: "Enable custom CSS", customCss: "Custom CSS", wallpaperUrl: "Image URL", maskOpacity: "Page overlay", blurPx: "Background blur", cardOpacity: "Card opacity", wallpaperRemoteCacheDays: "Remote wallpaper cache", applyToUnmanagedPages: "Apply shell visuals to unmanaged pages",
    topicListAppearance: "Topic list appearance", topicNavigationAlignment: "Topic navigation alignment", topicNavigationSticky: "Sticky topic navigation", showTopicNavigationCounts: "Show navigation counts", headerVisible: "Show Header", headerVisualMode: "Header visual", autoHideHeader: "Auto-hide Header", sidebarPosition: "Sidebar position", autoHideSidebar: "Auto-hide Sidebar", showSettingsTrigger: "Show settings entry", showThemeToggle: "Show theme toggle", actionRailEnabled: "Enable action rail", actionRailPosition: "Action rail position", actionRailVisibility: "Action rail visibility", actionRailGlow: "Action rail glow", showBackToTopButton: "Show back-to-top", showRefreshButton: "Show refresh", separateNavigationActions: "Separate navigation actions",
    topicFilterEnabled: "Enable topic filter",topicFilterMode: "Filter match behavior", topicFilterMatchMode: "Filter match mode", topicFilterMaxAgeDays: "Hide stale topics (days)", topicFilterHideLv1: "Hide Lv1 topics", topicFilterHideLv2: "Hide Lv2 topics", topicFilterHideLv3: "Hide Lv3 topics", topicFilterBinEnabled: "Keep filtered topics bin", webdavUrl: "WebDAV URL", webdavUsername: "WebDAV username", webdavPassword: "WebDAV password", libraryWebdavUrl: "Library backup WebDAV URL", searchHistoryEnabled: "Save search history", searchRecommendationEnabled: "Enable search recommendations", searchFocusDimming: "Search focus dimming", searchFocusBlur: "Search focus blur", searchResultsPaginationMode: "Search result loading", searchPageWallpaperMode: "Search page wallpaper", searchPageWallpaperId: "Search built-in wallpaper ID", searchPageWallpaperUrl: "Search remote wallpaper URL",
    topicCardOpenMode: "Topic card open mode", navigationOpenMode: "Navigation link open mode", searchOpenMode: "Search link open mode", notificationOpenMode: "Notification link open mode", drawerCloseOnOverlay: "Close preview on overlay click", drawerCloseOnEscape: "Close preview with Esc", touchOptimization: "Touch optimization", enableHorizontalNavigationScroll: "Allow horizontal navigation scroll", showHomeButtonInTouchMode: "Show home button in touch mode", shortcutsEnabled: "Enable shortcuts", syncEnabled: "Enable browser sync", userMarksEnabled: "Enable user marks", replyTreeNameMode: "Reply author name"
  };

  const staticTranslations = {
    "分两行显示最近活跃时间与发布时间。": "Show last activity and publish time on separate lines.",
    "默认中国时间，自动适配所选时区的夏令时。": "Defaults to China time; adjusts for local daylight saving time.",
    "12 小时制会显示上午／下午。": "12-hour time includes AM/PM.",
    "活动与消息": "Activity and messages",
    "各活动页可单独选择样式，消息样式适用于全部消息分类。": "Choose each activity page’s style; message style covers all message categories.",
    "单独调整此页列表与二级导航；保留顶栏、壁纸和原站操作。": "Style this page’s list and secondary navigation; keep the header, wallpaper and native actions.",
    "仅调整树状回复、楼主／本人筛选和阅读控制板的背景。0% 透明，100% 实色。": "Reply tree, author-filtered reply and reading control backgrounds only. 0% transparent, 100% solid.",
    "原站「相关结果」关闭且站内无主题结果时，补充 LinuxDo 帖子。需授权引擎访问，搜索词会发送给所选引擎。": "Add LinuxDo topics when Related results is off and site search has no topic results. Requires engine access; queries are sent to that engine.",
    "选择引擎后允许浏览器授权；权限失效时可重新申请。": "Choose an engine and allow access; request permission again if needed.",
    "点击下方按钮打开扩展设置，再选择引擎并允许授权。": "Open extension settings below, choose an engine and allow access.",
    "WebDAV 密码仅在扩展设置页填写，网页内不显示。": "Enter the WebDAV password on the extension settings page; it is not shown on web pages.",
    "重新申请访问权限": "Request access again",
    "打开扩展授权页": "Open extension permission settings",
    "离线 HTML 导出授权": "Offline HTML export permission",
    "离线导出需访问图片、媒体、附件与头像所在域名，将资源内嵌到 HTML。仅申请下列域名权限。": "Embed images, media, attachments and avatars into offline HTML. Requires access only to the domains listed below.",
    "暂无待授权域名。导出时缺少权限的域名会列在这里。": "No domains are waiting for permission. Domains missing during an export appear here.",
    "授权所选域名": "Grant selected domains",
    "刷新域名列表": "Refresh domain list",
    "首页视觉设置": "Home visual settings",
    "调整 LinuxDo 首页卡片、导航和页面外观，修改立即生效。": "Adjust LinuxDo cards, navigation and appearance. Changes apply immediately.",
    "搜索设置": "Search settings",
    "搜索外观、卡片、快捷键…": "Search appearance, cards, shortcuts…",
    "按名称或关键词筛选设置，不会改变当前输入。": "Filter settings by name or keyword without changing current input.",
    "清空搜索": "Clear search",
    "没有匹配的设置。": "No matching settings.",
    "背景图片": "Background image",
    "层次效果": "Layering",
    "页面遮罩": "Page overlay",
    "背景模糊": "Background blur",
    "卡片透明度": "Card opacity",
    "外观": "Appearance",
    "主题卡片": "Topic cards",
    "树状回复": "Reply tree",
    "主题回复树中作者昵称与用户名的显示方式。": "Choose which author names to show in topic replies.",
    "页面导航": "Page navigation",
    "筛选": "Filter",
    "搜索": "Search",
    "交互": "Interaction",
    "高级": "Advanced",
    "备份与同步": "Backup and sync",
    "关于": "About",
    "外观 Appearance": "Appearance",
    "主题卡片 Card": "Topic cards",
    "页面导航 Navigation": "Page navigation",
    "筛选 Filter": "Filter",
    "搜索 Search": "Search",
    "交互 Interaction": "Interaction",
    "高级 Advanced": "Advanced",
    "备份 同步 Maintenance": "Backup and sync",
    "关于 About": "About",
    "恢复默认": "Restore defaults",
    "保存设置": "Save settings",
    "导出设置": "Export settings",
    "导入设置": "Import settings",
    "导出筛选规则": "Export filter rules",
    "导入筛选规则": "Import filter rules",
    "收藏库文件": "Library file",
    "导出收藏库": "Export library",
    "导入收藏库": "Import library",
    "WebDAV 收藏备份": "WebDAV library backup",
    "上传收藏库": "Upload library",
    "下载并追加收藏": "Download and append favorites",
    "清空搜索历史": "Clear search history",
    "检查更新": "Check for updates",
    "点击后查询 GitHub 最新版本，仅提示，不自动更新。": "Click to check GitHub for a newer version. No automatic updates.",
    "立即同步": "Sync now",
    "支持 Chrome / Firefox 桌面端，仅处理功能所需的主题与设置数据。": "Chrome / Firefox desktop. Processes only data needed for its features.",
    "项目主页": "Project home",
    "问题反馈": "Report an issue",
    "设置": "Settings",
    "常规": "General",
    "主题": "Theme",
    "表面与毛玻璃": "Surface and frosted glass",
    "字体与文本": "Font and text",
    "页面行为": "Page behavior",
    "页面": "Pages",
    "组件": "Components",
    "主题导航": "Topic navigation",
    "顶栏与侧栏": "Header and Sidebar",
    "浮动操作": "Floating actions",
    "打开方式与预览": "Open mode and preview",
    "壁纸": "Wallpaper",
    "页面效果": "Page effects",
    "自定义 CSS": "Custom CSS",
    "快捷键": "Shortcuts",
    "按键": "Keys",
    "同步与缓存": "Sync and cache",
    "导入与导出": "Import and export",
    "恢复默认设置": "Restore default settings",
    "背景来源": "Background source",
    "远程图片": "Remote image",
    "本地图片": "Local image",
    "选择图片": "Choose image",
    "移除本地图片": "Remove local image",
    "同步": "Sync",
    "设置文件": "Settings file",
    "筛选规则文件": "Filter rule file",
    "搜索历史": "Search history",
    "标题规则": "Title rules",
    "作者规则": "Author rules",
    "分类规则": "Category rules",
    "暂无标题规则": "No title rules",
    "暂无作者规则": "No author rules",
    "暂无分类规则": "No category rules",
    "暂无规则": "No rules",
    "添加规则": "Add rule",
    "删除": "Delete",
    "关键词": "Keyword",
    "备注（可选）": "Note (optional)",
    "近处": "Near",
    "中段": "Middle",
    "远处": "Far",
    "阴影曲线": "Shadow curve",
    "断点列数": "Breakpoint columns",
    "卡片操作菜单": "Card action menu",
    "导航项": "Navigation items",
    "操作栏项目": "Action rail items",
    "本地图片压缩后保存在本机，不上传到 LinuxDo。": "Local images are compressed and stored on this device, not uploaded to LinuxDo.",
    "设置文件不含本地壁纸图片、WebDAV 密码或页面内容。": "Settings files exclude local wallpaper images, WebDAV passwords and page content.",
    "将立即覆盖全部设置，包括壁纸与列表外观。": "Immediately overwrite all settings, including wallpaper and list appearance.",
    "本地壁纸和搜索历史不会同步。": "Local wallpapers and search history are never synced.",
    "仅支持允许的选择器与样式属性。": "Only supported selectors and style properties are allowed.",
    "只接受 HTTPS 图片地址。": "Only HTTPS image URLs are accepted.",
    "调整阴影从近到远的透明度。": "Adjust shadow opacity from near to far.",
    "选择菜单项并调整顺序。": "Choose menu items and reorder them.",
    "选择导航项并调整顺序。": "Choose navigation items and reorder them.",
    "选择操作项并调整顺序。": "Choose action items and reorder them.",
    "留空表示不绑定按键。": "Leave blank to bind no shortcut.",
    "标题、作者与分类规则统一使用上面的命中行为。": "Title, author, and category rules all use the match behavior above.",
    "选择每日随机、内置、远程或本地图片。": "Choose daily random, built-in, remote or local images.",
    "每天自动更换一张。": "A new image each day.",
    "内置渐变": "Built-in gradient",
    "不使用图片": "No image",
    "网站随机图片": "Daily random image",
    "每天固定一张": "One image per day",
    "内置图片": "Built-in image",
    "预置壁纸": "Preset wallpapers",
    "输入 HTTPS 图片地址": "Enter an HTTPS image URL",
    "仅保存在本机": "Stored on this device only",
    "最新": "Latest",
    "新主题": "New",
    "未读": "Unread",
    "热门": "Hot",
    "热门排行": "Top",
    "我发布的": "Posted",
    "已读": "Read",
    "书签": "Bookmarks",
    "分类": "Categories",
    "刷新": "Refresh",
    "当前标签页打开": "Open in current tab",
    "新标签页打开": "Open in new tab",
    "后台标签页打开": "Open in background tab",
    "打开原帖预览": "Open topic preview",
    "复制主题链接": "Copy topic link",
    "复制纯净链接": "Copy clean link",
    "复制主题 ID": "Copy topic ID",
    "打开分类": "Open category",
    "打开作者主页": "Open author profile",
    "屏蔽作者": "Ignore author",
    "刷新主题列表": "Refresh topic list",
    "打开设置": "Open settings",
    "切换列表控制栏": "Toggle list controls",
    "已保存的用户标记": "Saved user marks",
    "仅保存在本机。标签显示在作者名旁，备注仅在用户卡片与此处可见。": "Stored locally only. Tags show next to author names; notes show in user cards and here.",
    "暂无用户标记；在原站用户卡片里添加": "No user marks yet; add them from native user cards.",
    "没有匹配的用户标记": "No matching user marks",
    "保存": "Save",
    "筛选规则": "Filter rules",
    "各组共用匹配方式与处理操作，白名单始终保留。": "All groups share the match mode and action; whitelist always keeps matches.",
    "标签规则": "Tag rules",
    "白名单规则": "Whitelist rules",
    "暂无标签规则": "No tag rules",
    "暂无白名单规则": "No whitelist rules",
    "WebDAV 规则备份": "WebDAV rule backup",
    "备份各组筛选规则，密码仅保存在本机。": "Back up filter rule groups; password stays on this device.",
    "上传规则": "Upload rules",
    "下载并追加规则": "Download and append rules",
    "导出规则": "Export rules",
    "导入规则": "Import rules",
    "表情库文件": "Sticker library file",
    "导出表情库": "Export stickers",
    "导入表情库": "Import stickers",
    "图片域名授权": "Image domain permissions",
    "用户标记": "User marks",
    "表情包": "Stickers",
    "网络": "Network"
  };

  function applyLanguage(language) {
    const english = language === "en-US";
    if (!isEmbedded) {
      pageDocument.documentElement.lang = english ? "en-US" : "zh-CN";
      pageDocument.title = english ? "betterLD settings" : "betterLD 设置";
    }
    const translatableSelector = isEmbedded ? "*:not(script):not(style)" : "body *:not(script):not(style)";
    document.querySelectorAll(translatableSelector).forEach((element) => {
      if (element.children.length > 0) {
        return;
      }
      const source = element.dataset.betterldZh || element.textContent.trim();
      if (!source) {
        return;
      }
      element.dataset.betterldZh = source;
      if (staticTranslations[source]) {
        element.textContent = english ? staticTranslations[source] : source;
      }
    });
    document.querySelectorAll(".settings-field[data-settings-key]").forEach((field) => {
      const key = field.dataset.settingsKey;
      const label = field.querySelector(".settings-field__title");
      const source = field.dataset.betterldSettingLabel || label?.textContent.trim();
      if (!source) {
        return;
      }
      field.dataset.betterldSettingLabel = source;
      const text = english ? (englishFieldLabels[key] || source) : source;
      if (label) {
        label.textContent = text;
      }
      const input = field.querySelector("[data-setting-key]");
      input?.setAttribute("aria-label", text);
      field.querySelectorAll("select option").forEach((option) => {
        option.textContent = english
          ? (englishEnumLabels[key]?.[option.value] || option.value)
          : (enumLabels[key]?.[option.value] || option.value);
      });
      const group = field.querySelector(".settings-segmented");
      if (group) {
        group.setAttribute("aria-label", text);
        group.querySelectorAll(".settings-segmented__item").forEach((button) => {
          const value = button.dataset.segmentValue;
          const chinese = button.dataset.betterldZh || enumLabels[key]?.[value] || button.textContent;
          button.dataset.betterldZh = chinese;
          button.textContent = english ? (englishEnumLabels[key]?.[value] || value) : chinese;
        });
      }
    });
    if (aboutStorage) {
      aboutStorage.textContent = state.settings.syncEnabled
        ? (english ? "Storage: local and browser sync." : "存储：本地与浏览器同步。")
        : (english ? "Storage: this device only." : "存储：仅本机。");
    }
  }

  function enumOptions(key) {
    return (config.settingsEnums[key] || []).map((value) => ({
      value: String(value),
      label: enumLabels[key]?.[value] || String(value)
    }));
  }

  const fieldDefinitions = [
    { key: "language", type: "select", label: "设置页语言", help: "仅影响 betterLD 的设置与提示。" },
    { key: "themeMode", type: "select", label: "主题模式", help: "可跟随 LinuxDo、系统或指定时间切换。" },
    { key: "themeScheduleStart", type: "time", label: "深色主题开始", help: "定时切换为深色主题。", dependsOn: ["themeMode", "scheduled"] },
    { key: "themeScheduleEnd", type: "time", label: "深色主题结束", help: "定时退出深色主题，支持跨午夜。", dependsOn: ["themeMode", "scheduled"] },
    { key: "themeColor", type: "color", label: "手动主题色", help: "关闭壁纸取色或无法取色时使用。" },
    { key: "wallpaperThemeColor", type: "toggle", label: "从壁纸提取主题色", help: "根据壁纸调整网站与 betterLD 的主题色。" },
    { key: "darkModeBaseColor", type: "color", label: "深色基色", help: "调整 betterLD 的深色背景颜色。" },
    { key: "useGradientThemeColorBackground", type: "toggle", label: "使用主题色渐变背景", help: "仅影响 betterLD 背景。" },
    { key: "liquidSegmentIndicatorEnabled", type: "toggle", label: "选项切换动效", help: "切换设置选项时显示滑动动效；跟随系统的减少动效偏好。" },
    { key: "frostedGlassEnabled", type: "toggle", label: "毛玻璃效果", help: "为卡片、菜单和面板添加背景模糊。" },
    { key: "sidebarCoverBlurEnabled", type: "toggle", label: "侧栏背景模糊", help: "开启为半透明模糊背景，关闭为实色背景。" },
    { key: "surfaceBlurPx", type: "range", label: "表面模糊", unit: "px", help: "调整卡片、用户卡、菜单、导航和顶栏的模糊强度，需开启毛玻璃效果。" },
    { key: "readingPanelBackgroundOpacity", type: "range", label: "阅读面板背景强度", unit: "%", help: "仅调整树状回复、楼主／本人筛选和阅读控制板的背景。0% 透明，100% 实色。" },
    { key: "userCardCoverMaskEnabled", type: "toggle", label: "用户卡片封面遮罩", help: "遮暗用户卡片封面，让文字更清晰。" },
    { key: "userCardCoverMaskOpacity", type: "range", label: "用户卡片封面遮罩强度", unit: "%", help: "0% 透明，100% 遮盖封面；过低可能影响文字辨识。", dependsOn: ["userCardCoverMaskEnabled", true] },
    { key: "shadowMode", type: "select", label: "阴影模式", help: "自定义阴影仅影响 betterLD 卡片。" },
    { key: "shadowHeight", type: "range", label: "阴影高度", unit: "", help: "调整阴影的整体高度。" },
    { key: "fontMode", type: "select", label: "字体偏好", help: "使用本机字体。" },
    { key: "fontScope", type: "select", label: "字体作用范围", help: "默认仅影响 betterLD 内容。" },
    { key: "fontFamily", type: "text", label: "自定义字体", help: "填写本机已安装的字体名称。", wide: true, dependsOn: ["fontMode", "custom"] },
    { key: "removeChinesePunctuationIndent", type: "toggle", label: "移除中文标点缩进", help: "仅影响 betterLD 文本。" },
    { key: "customCssEnabled", type: "toggle", label: "启用自定义 CSS", help: "仅支持允许的选择器与样式属性。" },
    { key: "customCss", type: "textarea", label: "自定义 CSS", help: "选择器须包含 .betterld- 类或 [data-betterld-] 属性。", wide: true, dependsOn: ["customCssEnabled", true] },
    { key: "wallpaperUrl", type: "url", label: "图片地址", help: "只接受 HTTPS 图片地址。", wide: true },
    { key: "maskOpacity", type: "range", label: "页面遮罩", unit: "%", help: "范围 0–80%。" },
    { key: "blurPx", type: "range", label: "背景模糊", unit: "px", help: "范围 0–32px。" },
    { key: "cardOpacity", type: "range", label: "卡片透明度", unit: "%", help: "范围 55%–95%。" },
    { key: "wallpaperRemoteCacheDays", type: "select", label: "远程壁纸缓存时长", options: [{ value: "0", label: "仅使用浏览器缓存" }, { value: "1", label: "1 天" }, { value: "7", label: "7 天" }, { value: "30", label: "30 天" }], help: "仅缓存图片地址与可用状态，不保存图片文件。" },

    ...config.userPageAppearances.map(({ key, label }) => ({ key, type: "select", label: `${label}外观`, help: "单独调整此页列表与二级导航；保留顶栏、壁纸和原站操作。" })),
    { key: "topicListAppearance", type: "select", label: "列表样式", help: "统一调整首页、搜索和帖底推荐，保留顶栏与壁纸。" },
    { key: "showTopicAvatar", type: "toggle", label: "显示作者头像", help: "在主题列表中显示作者头像。" },
    { key: "showTopicAuthor", type: "toggle", label: "显示作者", help: "显示主题发帖人。" },
    { key: "showTopicCategory", type: "toggle", label: "显示分类", help: "在主题列表中显示所属分类。" },
    { key: "showTopicExcerpt", type: "toggle", label: "显示搜索摘要", help: "显示搜索结果中的内容摘要。" },
    { key: "showTopicTags", type: "toggle", label: "显示主题标签", help: "在主题列表和搜索结果中显示标签。" },
    { key: "showTopicMeta", type: "toggle", label: "显示主题统计", help: "显示回复数、点赞数、浏览数与活动时间。" },
    { key: "showTopicActivityTime", type: "toggle", label: "显示活跃与发布时间", help: "分两行显示最近活跃时间与发布时间。", dependsOn: ["showTopicMeta", true] },
    { key: "topicTimeZone", type: "dropdown", label: "列表时区", help: "默认中国时间，自动适配所选时区的夏令时。" },
    { key: "topicTimeHourCycle", type: "select", label: "时间制式", help: "12 小时制会显示上午／下午。" },
    { key: "showTopicReplies", type: "toggle", label: "显示回复数", help: "在列表和搜索结果中显示回复数。", dependsOn: ["showTopicMeta", true] },
    { key: "showTopicLikes", type: "toggle", label: "显示点赞数", help: "在主题列表中显示点赞数。", dependsOn: ["showTopicMeta", true] },
    { key: "showTopicViews", type: "toggle", label: "显示浏览数", help: "在主题列表中显示浏览数。", dependsOn: ["showTopicMeta", true] },
    { key: "showTopicUnreadState", type: "toggle", label: "显示未读状态", help: "显示原站的未读提示。" },
    { key: "showTopicPinnedState", type: "toggle", label: "显示置顶状态", help: "显示置顶提示，排序保持原样。" },
    { key: "showTopicWatchedState", type: "toggle", label: "显示已看标记", help: "依据原站阅读记录标记已看主题。" },
    { key: "replyTreeNameMode", type: "select", label: "回复作者名称", help: "仅影响树状回复，默认同时显示昵称和用户名。" },
    { key: "userMarksEnabled", type: "toggle", label: "启用用户标记", help: "在作者名旁显示私人标签，可在用户卡片中编辑标签与备注。" },
    { key: "mediaBlockAutoplay", type: "toggle", label: "阻止视频自动播放", help: "视频改为手动播放；部分外部播放器不支持。" },
    { key: "staticAvatarsEnabled", type: "toggle", label: "使用静态头像", help: "动态头像改为静态图，无静态图时保留原图。" },
    { key: "topicSortMode", type: "select", label: "主题排序", help: "切换后重新加载主题列表。" },
    { key: "topicTitleFontSize", type: "select", label: "标题字号", help: "调整主题列表与搜索结果的标题大小。" },
    { key: "topicAuthorFontSize", type: "select", label: "作者字号", help: "调整主题列表与搜索结果的作者名称大小。" },
    { key: "topicMetaFontSize", type: "select", label: "统计字号", help: "调整主题列表与搜索结果的统计文字大小。" },

    { key: "topicNavigationAlignment", type: "select", label: "主题导航对齐", help: "调整导航项的对齐方式。" },
    { key: "topicNavigationSticky", type: "toggle", label: "固定主题导航", help: "滚动时将主题导航固定在顶部。" },
    { key: "showTopicNavigationCounts", type: "toggle", label: "显示导航数量", help: "显示新主题、未读等入口的数量。" },
    { key: "headerVisible", type: "toggle", label: "显示顶栏", help: "控制页面顶部导航栏的显示。" },
    { key: "headerVisualMode", type: "select", label: "顶栏样式", help: "默认与毛玻璃使用渐变模糊，也可选择透明或实色。" },
    { key: "autoHideHeader", type: "toggle", label: "自动隐藏顶栏", help: "键盘焦点进入顶栏时显示；移动端默认保留顶栏。" },
    { key: "sidebarPosition", type: "select", label: "侧栏位置", help: "窄屏保留原站抽屉式侧栏。" },
    { key: "autoHideSidebar", type: "toggle", label: "自动隐藏侧栏", help: "仅宽屏生效，可通过悬停或键盘唤出。" },
    { key: "showSettingsTrigger", type: "toggle", label: "显示设置入口", help: "在页面上显示 betterLD 设置入口。" },
    { key: "showThemeToggle", type: "toggle", label: "显示主题切换入口", help: "显示明暗主题切换按钮。" },
    { key: "siteLogoVisible", type: "toggle", label: "显示站点 Logo", help: "控制顶栏中的站点标志。" },
    { key: "siteLogoOutline", type: "toggle", label: "Logo 描边", help: "使用主题色添加 1px 描边。" },
    { key: "siteLogoGlow", type: "toggle", label: "Logo 发光", help: "使用主题色发光，可与描边同时开启。" },
    { key: "actionRailEnabled", type: "toggle", label: "启用浮动操作栏", help: "集中显示常用操作。" },
    { key: "actionRailPosition", type: "select", label: "操作栏位置", help: "选择操作栏在页面中的位置。", dependsOn: ["actionRailEnabled", true] },
    { key: "actionRailVisibility", type: "select", label: "操作栏显隐", help: "可始终显示、滚动时半隐藏或默认隐藏。", dependsOn: ["actionRailEnabled", true] },
    { key: "actionRailGlow", type: "toggle", label: "操作栏发光", help: "为浮动操作栏添加发光效果。", dependsOn: ["actionRailEnabled", true] },
    { key: "showBackToTopButton", type: "toggle", label: "显示返回顶部", help: "显示一键回到页顶的按钮。" },
    { key: "showRefreshButton", type: "toggle", label: "显示刷新按钮", help: "载入新主题与新回复，不刷新整个页面。" },
    { key: "separateNavigationActions", type: "toggle", label: "分离导航操作", help: "将返回顶部与刷新拆为两个按钮。" },

    { key: "topicFilterEnabled", type: "toggle", label: "启用主题过滤", help: "筛选主题列表与搜索结果。" },
    { key: "topicFilterMode", type: "select", label: "匹配后的操作", help: "选择匹配规则后的显示方式；白名单始终保留。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterMatchMode", type: "select", label: "关键词匹配方式", help: "整词匹配可减少短词误匹配；正则表达式须有效。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterMaxAgeDays", type: "range", label: "隐藏旧主题", unit: " 天", help: "隐藏超过指定天数没有新回复的主题，0 表示关闭。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterHideLv1", type: "toggle", label: "隐藏 Lv1 主题", help: "按分类等级筛选，无等级分类保留。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterHideLv2", type: "toggle", label: "隐藏 Lv2 主题", help: "按主题所属分类的等级筛选。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterHideLv3", type: "toggle", label: "隐藏 Lv3 主题", help: "按主题所属分类的等级筛选。", dependsOn: ["topicFilterEnabled", true] },
    { key: "topicFilterBinEnabled", type: "toggle", label: "显示已过滤主题", help: "在右下角查看并还原本页已过滤主题；关闭后仅隐藏。", dependsOn: ["topicFilterEnabled", true] },

    { key: "externalSearchEngine", type: "select", label: "外部搜索补充", help: "原站「相关结果」关闭且站内无主题结果时，补充 LinuxDo 帖子。需授权引擎访问，搜索词会发送给所选引擎。" },
    { key: "searchHistoryEnabled", type: "toggle", label: "保存搜索历史", help: "仅在本机保存已提交的搜索词。" },
    { key: "searchHistoryPanelEnabled", type: "toggle", label: "搜索历史面板", help: "点击搜索框时显示历史，点选回填，页面有搜索表单时直接搜索。可删除或清空，需开启「保存搜索历史」。", dependsOn: ["searchHistoryEnabled", true] },
    { key: "searchRecommendationEnabled", type: "toggle", label: "启用搜索推荐", help: "提示最近一次搜索词，空输入时按回车可再次搜索。需开启「保存搜索历史」。", dependsOn: ["searchHistoryEnabled", true] },
    { key: "searchFocusDimming", type: "toggle", label: "搜索时显示遮罩", help: "搜索框聚焦时遮暗 betterLD 背景。" },
    { key: "searchFocusBlur", type: "toggle", label: "搜索时模糊背景", help: "独立调整搜索背景模糊，可能影响性能。" },
    { key: "searchResultsPaginationMode", type: "select", label: "搜索结果加载方式", help: "选择滚动自动加载，或点击「加载更多结果」。" },
    { key: "searchPageWallpaperMode", type: "select", label: "搜索页壁纸", help: "默认继承全局壁纸。" },
    { key: "searchPageWallpaperId", type: "text", label: "搜索页内置壁纸 ID", help: "仅在搜索页壁纸选择内置图片时生效。", dependsOn: ["searchPageWallpaperMode", "builtin"] },
    { key: "searchPageWallpaperUrl", type: "url", label: "搜索页图片地址", help: "只接受 HTTPS 地址。", wide: true, dependsOn: ["searchPageWallpaperMode", "url"] },

    { key: "topicCardOpenMode", type: "select", label: "主题打开方式", help: "选择点击主题后的打开方式。" },
    { key: "navigationOpenMode", type: "select", label: "导航链接打开方式", help: "仍可用 Ctrl、Cmd、Shift 等修饰键打开链接。" },
    { key: "searchOpenMode", type: "select", label: "搜索链接打开方式", help: "仅影响 betterLD 管理的搜索链接。" },
    { key: "notificationOpenMode", type: "select", label: "通知链接打开方式", help: "选择点击通知后的打开方式。" },
    { key: "drawerCloseOnOverlay", type: "toggle", label: "点击遮罩关闭预览", help: "关闭后焦点回到打开预览的位置。" },
    { key: "drawerCloseOnEscape", type: "toggle", label: "按 Esc 关闭预览", help: "使用 Esc 键关闭原帖预览。" },
    { key: "touchOptimization", type: "select", label: "触屏优化", help: "将触控区域扩大至至少 44 × 44px。" },
    { key: "enableHorizontalNavigationScroll", type: "toggle", label: "允许导航横向滚动", help: "只作用于主题导航。" },
    { key: "showHomeButtonInTouchMode", type: "toggle", label: "触屏显示首页按钮", help: "触屏模式下显示返回首页入口。" },
    { key: "shortcutsEnabled", type: "toggle", label: "启用快捷键", help: "输入文字时停用快捷键。" },
    { key: "syncEnabled", type: "toggle", label: "启用浏览器同步", help: "本地壁纸和搜索历史不会同步。" },
    { key: "webdavUrl", type: "url", label: "WebDAV 地址", help: "填写规则备份文件的完整 HTTPS 地址；本机可用 HTTP。", wide: true },
    { key: "webdavUsername", type: "text", label: "WebDAV 用户名", help: "无需认证时可留空。" },
    { key: "webdavPassword", type: "password", label: "WebDAV 密码", help: "仅保存在本机，不同步、不导出。", extensionPageOnly: true },
    { key: "libraryWebdavUrl", type: "url", label: "收藏备份 WebDAV 地址", help: "填写收藏备份文件的完整 HTTPS 地址，本机可用 HTTP。与规则备份共用账号，地址须不同，避免覆盖。", wide: true },
    { key: "stickerMaxItemMiB", type: "range", label: "单张表情上限", unit: " MiB", help: "限制单张图片大小，超限无法保存；调低保留已有表情。" },
    { key: "stickerMaxTotalMiB", type: "range", label: "整库容量上限", unit: " MiB", help: "限制全部图片的总大小；调低保留已有表情，空间不足时无法新增。" }
  ];

  const labelMap = {
    latest: "最新", new: "新主题", unread: "未读", hot: "热门", top: "热门排行", posted: "我发布的", read: "已读", bookmarks: "书签", categories: "分类",
    settings: "设置", theme: "主题", refresh: "刷新",
    openCurrentTab: "当前标签页打开", openNewTab: "新标签页打开", openBackground: "后台标签页打开", openDrawer: "打开原帖预览",
    copyTopicUrl: "复制主题链接", copyCleanUrl: "复制纯净链接", copyTopicId: "复制主题 ID", openCategory: "打开分类", openAuthor: "打开作者主页", ignoreAuthor: "屏蔽作者"
  };

  const controlMap = new Map();
  const maintenanceStatus = document.querySelector("#maintenance-status");
  const updateStatus = document.querySelector("#update-status");
  const clearSearchHistory = document.querySelector("#clear-search-history");
  const syncNow = document.querySelector("#sync-now");
  const aboutStorage = document.querySelector("#about-storage");
  const settingsImportFile = document.querySelector("#settings-import-file");
  const rulesImportFile = document.querySelector("#rules-import-file");
  const libraryImportFile = document.querySelector("#library-import-file");
  const stickerImportFile = document.querySelector("#sticker-import-file");
  const stickerLibrarySummary = document.querySelector("#sticker-library-summary");
  const stickerLibraryStatus = document.querySelector("#sticker-library-status");
  const stickerLibraryDetails = document.querySelector("#sticker-library-details");
  const stickerLibraryFailures = document.querySelector("#sticker-library-failures");
  const stickerOriginList = document.querySelector("#sticker-origin-list");
  const stickerOriginEmpty = document.querySelector("#sticker-origin-empty");
  const stickerOriginGrant = document.querySelector("#sticker-origin-grant");
  const stickerOriginRefresh = document.querySelector("#sticker-origin-refresh");
  const stickerOriginStatus = document.querySelector("#sticker-origin-status");
  const topicExportOriginList = document.querySelector("#topic-export-origin-list");
  const topicExportOriginEmpty = document.querySelector("#topic-export-origin-empty");
  const topicExportGrantButton = document.querySelector("#topic-export-grant");
  const topicExportRefreshButton = document.querySelector("#topic-export-refresh");
  const topicExportOriginStatus = document.querySelector("#topic-export-origin-status");

  function fieldOptions(definition) {
    if (definition.options) {
      return definition.options;
    }
    return enumOptions(definition.key);
  }

  function displayRangeValue(definition, value) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return "";
    }
    if (definition.unit === "%") {
      return `${Math.round(number * 100)}%`;
    }
    return `${number}${definition.unit || ""}`;
  }

  function createControl(definition) {
    if (definition.type === "toggle") {
      const wrapper = document.createElement("span");
      wrapper.className = "settings-switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "settings-switch__input";
      const track = document.createElement("span");
      track.className = "settings-switch__track";
      track.setAttribute("aria-hidden", "true");
      wrapper.append(input, track);
      return { input, control: wrapper };
    }

    if (definition.type === "dropdown") {
      const input = document.createElement("select");
      input.className = "settings-select";
      fieldOptions(definition).forEach(({ value, label }) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        input.append(option);
      });
      return { input, control: input };
    }

    if (definition.type === "select") {
      const group = document.createElement("div");
      group.className = "settings-segmented";
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-label", definition.label);
      const input = document.createElement("input");
      input.type = "hidden";
      fieldOptions(definition).forEach((option) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "settings-segmented__item";
        button.dataset.segmentValue = String(option.value);
        button.setAttribute("role", "radio");
        button.textContent = option.label;
        button.addEventListener("click", () => {
          if (input.value === button.dataset.segmentValue) {
            return;
          }
          input.value = button.dataset.segmentValue;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        group.append(button);
      });
      group.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
          return;
        }
        const buttons = [...group.querySelectorAll(".settings-segmented__item")];
        const index = buttons.indexOf(document.activeElement);
        if (index < 0) {
          return;
        }
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : buttons.length - 1;
        const next = buttons[(index + step) % buttons.length];
        next.focus();
        next.click();
      });
      group.prepend(input);
      // 液态指示器：滑动到当前选中项；关闭设置项时由 CSS 隐藏并回到静态选中态
      const indicator = document.createElement("span");
      indicator.className = "settings-segmented__indicator";
      indicator.setAttribute("aria-hidden", "true");
      group.prepend(indicator);
      return { input, control: group };
    }

    if (definition.type === "range") {
      const wrapper = document.createElement("span");
      wrapper.className = "settings-slider";
      const input = document.createElement("input");
      input.type = "range";
      const output = document.createElement("output");
      output.dataset.settingOutput = definition.key;
      input.addEventListener("input", () => {
        output.textContent = displayRangeValue(definition, input.value);
      });
      wrapper.append(input, output);
      return { input, control: wrapper };
    }

    const control = document.createElement(definition.type === "textarea" ? "textarea" : "input");
    if (definition.type === "color") {
      control.type = "color";
      control.className = "settings-color-input";
    } else if (definition.type === "time") {
      control.type = "time";
      control.className = "settings-text-input";
    } else if (definition.type === "url") {
      control.type = "url";
      control.inputMode = "url";
      control.className = "settings-text-input";
    } else if (definition.type === "textarea") {
      control.className = "settings-textarea";
    } else if (definition.type === "password") {
      control.type = "password";
      control.autocomplete = "off";
      control.className = "settings-text-input";
    } else {
      control.type = "text";
      control.autocomplete = "off";
      control.className = "settings-text-input";
    }
    return { input: control, control };
  }

  function createSettingsField(definition) {
    const field = document.createElement("div");
    field.className = "settings-field";
    field.dataset.settingsItem = "true";
    field.dataset.settingsKey = definition.key;
    if (definition.wide) {
      field.classList.add("settings-field--stacked");
    }
    if (definition.dependsOn) {
      field.dataset.dependsOn = definition.dependsOn[0];
      field.dataset.dependsValue = String(definition.dependsOn[1]);
    }

    const row = document.createElement("div");
    row.className = "settings-field__row";
    const left = document.createElement("div");
    left.className = "settings-field__left";
    const title = document.createElement("span");
    title.className = "settings-field__title";
    title.textContent = definition.label;
    left.append(title);
    if (definition.help) {
      const help = document.createElement("p");
      help.className = "settings-field__desc";
      help.textContent = definition.help;
      left.append(help);
    }

    const right = document.createElement("div");
    right.className = "settings-field__right";
    const { input, control } = createControl(definition);
    input.id = `setting-${definition.key.replace(/[^a-z0-9-]/gi, "-")}`;
    input.dataset.settingKey = definition.key;
    input.name = definition.key;
    input.setAttribute("aria-label", definition.label);
    right.append(control);
    row.append(left, right);
    field.append(row);
    controlMap.set(definition.key, input);
    if (definition.key === "externalSearchEngine") {
      const note = document.createElement("p");
      note.className = "settings-inline-note";
      note.textContent = canRequestExternalSearchPermission
        ? "选择引擎后允许浏览器授权；权限失效时可重新申请。"
        : "点击下方按钮打开扩展设置，再选择引擎并允许授权。";
      const actions = document.createElement("div");
      actions.className = "settings-actions";
      externalSearchPermissionButton = document.createElement("button");
      externalSearchPermissionButton.type = "button";
      externalSearchPermissionButton.className = "settings-button settings-button--tonal";
      externalSearchPermissionButton.textContent = canRequestExternalSearchPermission ? "重新申请访问权限" : "打开扩展授权页";
      externalSearchPermissionButton.addEventListener("click", () => {
        if (canRequestExternalSearchPermission) {
          requestExternalSearchPermission(state.settings.externalSearchEngine);
        } else {
          openExternalSearchSettings();
        }
      });
      actions.append(externalSearchPermissionButton);
      externalSearchPermissionStatus = document.createElement("p");
      externalSearchPermissionStatus.className = "settings-inline-status";
      externalSearchPermissionStatus.setAttribute("role", "status");
      externalSearchPermissionStatus.setAttribute("aria-live", "polite");
      field.append(note, actions, externalSearchPermissionStatus);
    }
    if (isEmbedded && definition.key === "webdavUsername") {
      const note = document.createElement("p");
      note.className = "settings-inline-note";
      note.textContent = "WebDAV 密码仅在扩展设置页填写，网页内不显示。";
      field.append(note);
    }
    return field;
  }

  function keysBySubcategory() {
    const map = new Map();
    (config.settingsCategories || []).forEach((category) => {
      category.subcategories.forEach((subcategory) => {
        map.set(subcategory.id, subcategory.keys || []);
      });
    });
    return map;
  }

  // 用户标记管理：读、写都走同一份核心校验，写入统一交给后台串行队列。
  let userMarksStore = { version: 1, marks: {} };
  let userMarksError = "";
  let userMarksQuery = "";

  function userMarksApi() {
    return globalThis.BETTERLD_USER_MARKS;
  }

  async function readUserMarksStore() {
    if (!globalThis.BETTERLD_USER_MARKS) return;
    const stored = await api.storage.local.get(userMarksApi().storageKey);
    try {
      userMarksStore = userMarksApi().normalize(stored[userMarksApi().storageKey]);
      userMarksError = "";
    } catch (error) {
      userMarksStore = { version: 1, marks: {} };
      userMarksError = error.message;
      console.error("[betterLD] user marks storage invalid", error);
    }
    renderUserMarksList();
  }

  function renderUserMarksManager() {
    const container = document.querySelector("[data-user-marks-manager]");
    if (!container || container.dataset.ready === "true") return;
    container.dataset.ready = "true";
    if (!globalThis.BETTERLD_USER_MARKS) {
      container.textContent = "用户标记模块未加载，请重新打开扩展设置页。";
      return;
    }
    const search = document.createElement("input");
    search.type = "search";
    search.className = "settings-text-input";
    search.placeholder = "搜索用户名、标签或备注";
    search.setAttribute("aria-label", "搜索用户标记");
    search.addEventListener("input", () => {
      userMarksQuery = search.value;
      renderUserMarksList();
    });
    const list = document.createElement("div");
    list.className = "settings-stack-editor__list";
    list.dataset.userMarksList = "true";
    container.append(search, list);
  }

  function renderUserMarksList() {
    renderUserMarksManager();
    const list = document.querySelector("[data-user-marks-list]");
    if (!list) return;
    if (userMarksError) {
      const error = document.createElement("small");
      error.className = "settings-stack-editor__empty";
      error.textContent = `用户标记存储异常：${userMarksError}`;
      list.replaceChildren(error);
      return;
    }
    const query = userMarksQuery.trim().toLowerCase();
    const marks = userMarksApi().list(userMarksStore).filter((mark) => !query
      || mark.username.toLowerCase().includes(query)
      || mark.tag.toLowerCase().includes(query)
      || mark.note.toLowerCase().includes(query));
    if (!marks.length) {
      const empty = document.createElement("small");
      empty.className = "settings-stack-editor__empty";
      empty.textContent = query ? "没有匹配的用户标记" : "暂无用户标记；在原站用户卡片里添加";
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...marks.map(createUserMarkRow));
    if (state.language === "en-US") applyLanguage("en-US");
  }

  function createUserMarkRow(mark) {
    const row = document.createElement("div");
    row.className = "settings-stack-row";
    const label = document.createElement("a");
    label.className = "settings-stack-row__label";
    label.textContent = mark.username;
    label.href = `/u/${encodeURIComponent(mark.username)}`;
    label.target = "_blank";
    label.rel = "noopener";
    const tag = document.createElement("input");
    tag.type = "text";
    tag.className = "settings-text-input";
    tag.maxLength = userMarksApi().tagMaxLength;
    tag.value = mark.tag;
    tag.placeholder = "短标签";
    tag.setAttribute("aria-label", `${mark.username} 的私人标签`);
    const note = document.createElement("input");
    note.type = "text";
    note.className = "settings-text-input";
    note.maxLength = userMarksApi().noteMaxLength;
    note.value = mark.note;
    note.placeholder = "备注";
    note.setAttribute("aria-label", `${mark.username} 的私人备注`);
    const save = document.createElement("button");
    save.type = "button";
    save.className = "settings-button settings-button--tonal";
    save.textContent = "保存";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "settings-button settings-button--text";
    remove.textContent = "删除";
    const status = document.createElement("small");
    status.className = "settings-inline-status";
    status.setAttribute("role", "status");
    save.addEventListener("click", () => writeUserMark({ mark: { userId: mark.userId, username: mark.username, tag: tag.value, note: note.value } }, status));
    remove.addEventListener("click", () => writeUserMark({ remove: true, userId: mark.userId }, status));
    row.append(label, tag, note, save, remove, status);
    return row;
  }

  async function writeUserMark(message, status) {
    status.textContent = "";
    try {
      const response = await sendRuntimeMessage({ type: "user-marks-write", ...message });
      if (!response?.ok) {
        throw new Error(response?.error || "用户标记写入失败");
      }
      userMarksStore = userMarksApi().normalize(response.marks);
      renderUserMarksList();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function renderFieldDefinitions() {
    // 页内设置位于宿主页面可读的 Shadow DOM，仅扩展页字段在此不创建控件。
    const definitionByKey = new Map(fieldDefinitions
      .filter((definition) => !isEmbedded || !definition.extensionPageOnly)
      .map((definition) => [definition.key, definition]));
    const keys = keysBySubcategory();
    document.querySelectorAll("[data-fields]").forEach((container) => {
      (keys.get(container.dataset.fields) || []).forEach((key) => {
        const definition = definitionByKey.get(key);
        if (definition) {
          container.append(createSettingsField(definition));
        }
      });
    });
    document.querySelectorAll("[data-field]").forEach((container) => {
      const definition = definitionByKey.get(container.dataset.field);
      if (definition) {
        container.append(createSettingsField(definition));
      }
    });
    wallpaper = controlMap.get("wallpaperUrl") || null;
  }

  function addRangeLimits() {
    fieldDefinitions.filter((definition) => definition.type === "range").forEach((definition) => {
      const input = controlMap.get(definition.key);
      const limits = config.settingsLimits[definition.key];
      if (!limits) {
        return;
      }
      input.min = String(limits.min);
      input.max = String(limits.max);
      input.step = String(limits.step);
    });
  }

  function orderedEntry(settings, key, id, index) {
    const list = Array.isArray(settings[key]) ? settings[key] : [];
    const entry = list.find((item) => item.id === id || item.key === id);
    return entry || { visible: true, order: index };
  }

  function renderOrderedEditor(containerSelector, key, items) {
    const container = document.querySelector(containerSelector);
    if (!container) {
      return;
    }
    const list = document.createElement("div");
    list.className = "settings-stack-editor";
    list.dataset.orderedKey = key;
    items.forEach((id, index) => {
      const row = document.createElement("div");
      row.className = "settings-stack-row";
      row.dataset.orderedId = id;
      const label = document.createElement("span");
      label.className = "settings-stack-row__label";
      label.textContent = labelMap[id] || id;
      const order = document.createElement("input");
      order.type = "number";
      order.min = "0";
      order.step = "1";
      order.dataset.orderedOrder = "true";
      order.setAttribute("aria-label", `${label.textContent}排序`);
      const visible = document.createElement("input");
      visible.type = "checkbox";
      visible.dataset.orderedVisible = "true";
      visible.setAttribute("aria-label", `显示${label.textContent}`);
      row.append(label, order, visible);
      list.append(row);
    });
    container.replaceChildren(list);
  }

  function renderRuleEditor(container, kind, title, emptyLabel, help) {
    const section = document.createElement("section");
    section.className = "settings-stack-editor";
    section.dataset.ruleEditor = kind;
    const heading = document.createElement("p");
    heading.className = "settings-stack-editor__title";
    heading.textContent = title;
    const list = document.createElement("div");
    list.className = "settings-stack-editor__list";
    list.dataset.ruleList = kind;
    const empty = document.createElement("small");
    empty.className = "settings-stack-editor__empty";
    empty.textContent = emptyLabel;
    list.append(empty);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "settings-button settings-button--tonal";
    add.dataset.addRule = kind;
    add.textContent = "添加规则";
    add.addEventListener("click", () => {
      list.querySelector(".settings-stack-editor__empty")?.remove();
      list.append(createRuleRow(kind));
      list.lastElementChild?.querySelector("input")?.focus();
    });
    section.append(heading);
    if (help) {
      const note = document.createElement("small");
      note.className = "settings-stack-editor__help";
      note.textContent = help;
      section.append(note);
    }
    section.append(list, add);
    container.append(section);
  }

  function createRuleRow(kind, rule = {}) {
    const row = document.createElement("div");
    row.className = "settings-stack-row";
    row.dataset.ruleRow = kind;
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "settings-text-input";
    keyword.placeholder = "关键词";
    keyword.value = rule.keyword || "";
    keyword.dataset.ruleKeyword = "true";
    keyword.setAttribute("aria-label", "关键词");
    const remark = document.createElement("input");
    remark.type = "text";
    remark.className = "settings-text-input";
    remark.placeholder = "备注（可选）";
    remark.value = rule.remark || "";
    remark.dataset.ruleRemark = "true";
    remark.setAttribute("aria-label", "规则备注");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "settings-button settings-button--tonal";
    remove.textContent = "删除";
    remove.addEventListener("click", () => {
      row.remove();
      commitSettings();
    });
    row.append(keyword, remark, remove);
    return row;
  }

  function writeRuleEditors(settings) {
    ruleGroupKeys.forEach((kind) => {
      const list = document.querySelector(`[data-rule-list="${kind}"]`);
      if (!list) {
        return;
      }
      const rules = Array.isArray(settings[kind]) ? settings[kind] : [];
      const displayed = [...list.querySelectorAll(`[data-rule-row="${kind}"]`)].map((row) => ({
        keyword: row.querySelector("[data-rule-keyword]").value,
        remark: row.querySelector("[data-rule-remark]").value
      }));
      if (settingsApi.stableStringify(displayed) === settingsApi.stableStringify(rules.map((rule) => ({ keyword: rule.keyword, remark: rule.remark || "" })))
        && list.childElementCount) return;
      list.replaceChildren(...(rules.length ? rules.map((rule) => createRuleRow(kind, rule)) : [Object.assign(document.createElement("small"), { className: "settings-stack-editor__empty", textContent: "暂无规则" })]));
    });
  }

  function readRuleEditors() {
    const result = {};
    ruleGroupKeys.forEach((kind) => {
      result[kind] = [...document.querySelectorAll(`[data-rule-row="${kind}"]`)].map((row) => ({
        keyword: row.querySelector("[data-rule-keyword]")?.value || "",
        remark: row.querySelector("[data-rule-remark]")?.value || ""
      }));
    });
    return result;
  }

  function validateRuleValues(values) {
    Object.entries(values).forEach(([key, rules]) => {
      rules.forEach((rule, index) => {
        if (!String(rule.keyword || "").trim()) {
          throw new Error(`${key}[${index}] 的关键词不能为空`);
        }
      });
    });
  }

  function createEditorField(title, control, help = "") {
    const field = document.createElement("div");
    field.className = "settings-field";
    const row = document.createElement("div");
    row.className = "settings-field__row";
    const left = document.createElement("div");
    left.className = "settings-field__left";
    const label = document.createElement("span");
    label.className = "settings-field__title";
    label.textContent = title;
    left.append(label);
    if (help) {
      const desc = document.createElement("p");
      desc.className = "settings-field__desc";
      desc.textContent = help;
      left.append(desc);
    }
    const right = document.createElement("div");
    right.className = "settings-field__right";
    right.append(control);
    row.append(left, right);
    field.append(row);
    return field;
  }

  function renderShortcutEditor() {
    const container = document.querySelector("[data-shortcut-editor]");
    if (!container) {
      return;
    }
    const list = document.createElement("div");
    list.className = "settings-stack-editor";
    [
      ["refreshTopics", "刷新主题列表"],
      ["openSettings", "打开设置"],
      ["toggleListControls", "切换列表控制栏"]
    ].forEach(([key, label]) => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "settings-text-input";
      input.maxLength = config.settingsLimits.shortcut.maxLength;
      input.placeholder = "例如 R 或 Ctrl+Shift+R";
      input.dataset.shortcutKey = key;
      input.setAttribute("aria-label", label);
      list.append(createEditorField(label, input));
    });
    container.replaceChildren(list);
  }

  function renderShadowCurveEditor() {
    const container = document.querySelector("[data-shadow-curve-editor]");
    if (!container) {
      return;
    }
    const list = document.createElement("div");
    list.className = "settings-stack-editor";
    [[0, "近处"], [0.5, "中段"], [1, "远处"]].forEach(([position, label]) => {
      const wrapper = document.createElement("span");
      wrapper.className = "settings-slider";
      const input = document.createElement("input");
      input.type = "range";
      input.min = String(config.settingsLimits.shadowCurveOpacity.min);
      input.max = String(config.settingsLimits.shadowCurveOpacity.max);
      input.step = String(config.settingsLimits.shadowCurveOpacity.step);
      input.dataset.shadowCurveOpacity = String(position);
      input.setAttribute("aria-label", `${label}阴影透明度`);
      const output = document.createElement("output");
      output.dataset.shadowCurveOutput = String(position);
      wrapper.append(input, output);
      input.addEventListener("input", () => {
        output.textContent = `${Math.round(Number(input.value) * 100)}%`;
      });
      const field = createEditorField(label, wrapper);
      field.dataset.shadowCurveItem = String(position);
      list.append(field);
    });
    container.replaceChildren(list);
  }

  function renderStructuredEditors() {
    renderShadowCurveEditor();
    renderOrderedEditor("[data-topic-navigation-editor]", "topicNavigationConfig", config.topicNavigationItems);
    renderOrderedEditor("[data-action-rail-editor]", "actionRailItemsConfig", config.actionRailItems);
    renderOrderedEditor("[data-card-menu-editor]", "topicCardContextMenuConfig", config.topicCardContextMenuActions);

    const rules = document.querySelector("[data-rule-editors]");
    if (rules) {
      (config.topicRuleGroups || []).forEach((group) => {
        renderRuleEditor(rules, group.key, group.title, group.empty, group.help);
      });
    }
    renderShortcutEditor();
    readUserMarksStore().catch((error) => console.error("[betterLD] user marks read failed", error));
  }

  function writeOrderedEditor(settings, key) {
    const configured = new Map((Array.isArray(settings[key]) ? settings[key] : []).map((item) => [item.id || item.key, item]));
    document.querySelectorAll(`[data-ordered-key="${key}"] [data-ordered-id]`).forEach((row, index) => {
      const entry = configured.get(row.dataset.orderedId) || { visible: true, order: index };
      row.querySelector("[data-ordered-order]").value = String(entry.order);
      row.querySelector("[data-ordered-visible]").checked = entry.visible !== false;
    });
  }

  function syncSegmentIndicator(group) {
    const indicator = group.querySelector(".settings-segmented__indicator");
    const active = group.querySelector(".settings-segmented__item.is-active");
    if (!indicator || !active) {
      return;
    }
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  }

  const segmentObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver((entries) => entries.forEach((entry) => syncSegmentIndicator(entry.target)))
    : null;

  function syncSegmentIndicators() {
    document.querySelectorAll(".settings-segmented").forEach((group) => {
      segmentObserver?.observe(group);
      syncSegmentIndicator(group);
    });
  }

  function writeAdvancedSettings(settings) {
    fieldDefinitions.forEach((definition) => {
      const input = controlMap.get(definition.key);
      if (!input) {
        return;
      }
      if (definition.type === "toggle") {
        input.checked = settings[definition.key] === true;
      } else {
        const value = String(settings[definition.key] ?? "");
        if (input.value !== value) input.value = value;
        if (definition.type === "range") {
          const output = document.querySelector(`[data-setting-output="${definition.key}"]`);
          if (output) {
            output.textContent = displayRangeValue(definition, input.value);
          }
        }
      }
    });
    (settings.shadowCurve || []).forEach((point) => {
      const input = document.querySelector(`[data-shadow-curve-opacity="${point.position}"]`);
      const output = document.querySelector(`[data-shadow-curve-output="${point.position}"]`);
      if (input) {
        if (input.value !== String(point.opacity)) input.value = String(point.opacity);
      }
      if (output) {
        output.textContent = `${Math.round(Number(point.opacity) * 100)}%`;
      }
    });
    ["topicNavigationConfig", "actionRailItemsConfig", "topicCardContextMenuConfig"].forEach((key) => writeOrderedEditor(settings, key));
    writeRuleEditors(settings);
    Object.entries(settings.shortcuts || {}).forEach(([key, value]) => {
      const input = document.querySelector(`[data-shortcut-key="${key}"]`);
      if (input) {
        if (input.value !== value) input.value = value;
      }
    });
    document.querySelectorAll(".settings-segmented").forEach((group) => {
      const input = group.querySelector("input[data-setting-key]");
      if (!input) {
        return;
      }
      group.querySelectorAll(".settings-segmented__item").forEach((button) => {
        const active = button.dataset.segmentValue === input.value;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-checked", String(active));
        button.tabIndex = active ? 0 : -1;
      });
    });
    if (settingsWindow) {
      settingsWindow.dataset.betterldLiquid = String(settings.liquidSegmentIndicatorEnabled === true);
    }
    syncSegmentIndicators();
    updateDependencies();
    syncExternalSearchControl(settings.externalSearchEngine);
  }

  function readOrderedEditor(key, idField) {
    return [...document.querySelectorAll(`[data-ordered-key="${key}"] [data-ordered-id]`)].map((row) => ({
      [idField]: row.dataset.orderedId,
      visible: row.querySelector("[data-ordered-visible]")?.checked !== false,
      order: Number(row.querySelector("[data-ordered-order]")?.value || 0)
    }));
  }

  function readAdvancedSettings() {
    const values = {};
    fieldDefinitions.forEach((definition) => {
      const input = controlMap.get(definition.key);
      if (!input) {
        return;
      }
      if (definition.type === "toggle") {
        values[definition.key] = input.checked;
      } else if (definition.type === "range") {
        values[definition.key] = Number(input.value);
      } else {
        values[definition.key] = input.value;
      }
    });
    values.shadowCurve = [...document.querySelectorAll("[data-shadow-curve-opacity]")].map((input) => ({
      position: Number(input.dataset.shadowCurveOpacity),
      opacity: Number(input.value)
    }));
    values.topicNavigationConfig = readOrderedEditor("topicNavigationConfig", "id");
    values.actionRailItemsConfig = readOrderedEditor("actionRailItemsConfig", "key");
    values.topicCardContextMenuConfig = readOrderedEditor("topicCardContextMenuConfig", "key");
    Object.assign(values, readRuleEditors());
    values.shortcuts = {
      refreshTopics: document.querySelector("[data-shortcut-key=refreshTopics]")?.value ?? state.settings.shortcuts.refreshTopics,
      openSettings: document.querySelector("[data-shortcut-key=openSettings]")?.value ?? state.settings.shortcuts.openSettings,
      toggleListControls: document.querySelector("[data-shortcut-key=toggleListControls]")?.value ?? state.settings.shortcuts.toggleListControls
    };
    return values;
  }

  function updateDependencies() {
    document.querySelectorAll("[data-depends-on]").forEach((item) => {
      const input = controlMap.get(item.dataset.dependsOn);
      if (!input) {
        return;
      }
      const current = input.type === "checkbox" ? input.checked : input.value;
      item.hidden = String(current) !== item.dataset.dependsValue;
    });
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    return blob.size;
  }

  function downloadJson(filename, value) {
    return downloadBlob(filename, new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  }

  function currentRules() {
    const values = readRuleEditors();
    return {
      schema: "betterld.rules",
      settingsVersion: state.settings.settingsVersion,
      exportedAt: new Date().toISOString(),
      ...values
    };
  }

  async function importSettingsFile(file) {
    const parsed = JSON.parse(await file.text());
    const result = settingsApi.normalizeImportedSettings(parsed, state.settings);
    if (result.errors.length) {
      throw new Error(result.errors.join("；"));
    }
    await save(result.settings, { replace: true });
    populate(state.settings);
    const notes = [];
    if (result.unknownKeys.length) {
      notes.push(`忽略 ${result.unknownKeys.length} 个未知字段`);
    }
    if (result.warnings.length) {
      notes.push(result.warnings.join("；"));
    }
    setStatusMessage(maintenanceStatus, `设置已导入，${Object.keys(result.settings).length} 个字段生效。${notes.length ? ` ${notes.join("；")}` : ""}`, "success");
  }

  async function appendRules(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("规则内容必须是 JSON 对象");
    }
    if (!ruleGroupKeys.some((key) => Array.isArray(parsed[key]))) {
      throw new Error("规则内容没有可识别的规则数组");
    }
    const merged = Object.fromEntries(ruleGroupKeys.map((key) => [key, [
      ...(Array.isArray(state.settings[key]) ? state.settings[key] : []),
      ...(Array.isArray(parsed[key]) ? parsed[key] : [])
    ]]));
    validateRuleValues(merged);
    const next = normalizeSettings({ ...state.settings, ...merged });
    writeRuleEditors(next);
    await save(next);
    return ruleGroupKeys
      .map((key) => `${key} ${(state.settings[key] || []).length}`)
      .join("、");
  }

  async function importRulesFile(file) {
    const counts = await appendRules(JSON.parse(await file.text()));
    setStatusMessage(maintenanceStatus, `筛选规则已追加并去重保存（${counts}）。`, "success");
  }

  function sendRuntimeMessage(message) {
    const sendMessage = api.runtime?.sendMessage;
    if (typeof sendMessage !== "function") {
      return Promise.reject(new Error("后台消息 API 不可用，请在扩展设置页或工具栏弹窗中重试"));
    }
    return new Promise((resolve, reject) => {
      const onResponse = (response) => {
        const error = api.runtime?.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(response);
      };
      try {
        const result = sendMessage.call(api.runtime, message, onResponse);
        if (result?.then) {
          result.then(resolve).catch(reject);
        }
      } catch (error) {
        reject(error);
      }
    });
  }

  function syncExternalSearchControl(engine) {
    const input = controlMap.get("externalSearchEngine");
    input.value = engine;
    input.parentElement.querySelectorAll(".settings-segmented__item").forEach((button) => {
      const active = button.dataset.segmentValue === engine;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
      button.disabled = externalSearchPermissionBusy;
    });
    externalSearchPermissionButton.hidden = canRequestExternalSearchPermission && engine === "off";
    externalSearchPermissionButton.disabled = externalSearchPermissionBusy;
    syncSegmentIndicators();
  }

  function topicExportOrigin(value) {
    const origin = String(value);
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin) {
      throw new Error(`离线导出授权域名无效：${origin}`);
    }
    return origin;
  }

  async function loadTopicExportOrigins() {
    const key = config.topicExport.offlinePermissionStorageKey;
    const stored = await storageGet(key);
    const value = stored[key];
    if (value !== undefined && !Array.isArray(value)) {
      throw new Error("离线导出授权域名存储格式异常");
    }
    // 存储值同样按精确 https origin 校验，避免被改写的存储绕过请求范围。
    topicExportOrigins = (value || []).map(topicExportOrigin);
    renderTopicExportOrigins();
  }

  function renderTopicExportOrigins() {
    topicExportOriginList.replaceChildren(...topicExportOrigins.map((origin) => {
      const item = document.createElement("li");
      item.className = "settings-origin-list__item";
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.value = origin;
      checkbox.dataset.topicExportOrigin = origin;
      const text = document.createElement("span");
      text.textContent = origin;
      label.append(checkbox, text);
      item.append(label);
      return item;
    }));
    topicExportOriginEmpty.hidden = topicExportOrigins.length > 0;
    // 网页内设置不能弹权限窗口，此时按钮用于打开完整扩展设置页，列表为空也可点。
    topicExportGrantButton.disabled = topicExportGrantBusy
      || (canRequestTopicExportPermission && !topicExportOrigins.length);
  }

  async function openTopicExportSettings() {
    try {
      const response = await sendRuntimeMessage({ type: "open-settings-at", hash: "topicExportOffline" });
      if (!response?.ok) throw new Error(response?.error || "扩展授权页未能打开");
      setStatusMessage(topicExportOriginStatus, "已打开扩展授权页：高级 → 导入与导出。", "success");
    } catch (error) {
      setStatusMessage(topicExportOriginStatus, `打开授权页失败：${error.message}`, "error");
      console.error("[betterLD] topic export settings page failed", error);
    }
  }

  async function grantTopicExportOrigins() {
    if (topicExportGrantBusy) return;
    const requested = [...topicExportOriginList.querySelectorAll("input[data-topic-export-origin]")]
      .filter((input) => input.checked)
      .map((input) => topicExportOrigin(input.value));
    if (!requested.length) {
      setStatusMessage(topicExportOriginStatus, "请先勾选需要授权的域名。", "error");
      return;
    }
    topicExportGrantBusy = true;
    renderTopicExportOrigins();
    try {
      // 必须在点击的同步调用链里申请精确 origins，不申请全部网站权限。
      const granted = await api.permissions.request({ origins: requested.map((origin) => `${origin}/*`) });
      if (!granted) throw new Error("浏览器没有授予所选域名的访问权限");
      await settingsCommand({ type: "pending-origins-prune", kind: "offline" });
      await loadTopicExportOrigins();
      setStatusMessage(topicExportOriginStatus, "授权成功，请返回主题页点击「继续本次导出」。", "success");
    } catch (error) {
      setStatusMessage(topicExportOriginStatus, `授权失败：${error.message}`, "error");
      console.error("[betterLD] topic export permission request failed", error);
    } finally {
      topicExportGrantBusy = false;
      renderTopicExportOrigins();
    }
  }

  async function openExternalSearchSettings() {
    if (externalSearchPermissionBusy) return;
    externalSearchPermissionBusy = true;
    syncExternalSearchControl(state.settings.externalSearchEngine);
    try {
      const response = await sendRuntimeMessage({ type: "open-settings-at", hash: "externalSearchEngine" });
      if (!response?.ok) throw new Error(response?.error || "扩展授权页未能打开");
      setStatusMessage(externalSearchPermissionStatus, "已打开「页面 → 搜索 → 外部搜索补充」，请选择引擎并允许授权。", "success");
    } catch (error) {
      setStatusMessage(externalSearchPermissionStatus, `打开授权页失败：${error.message}。可点击浏览器工具栏的 betterLD 图标，进入「页面 → 搜索」。`, "error");
    } finally {
      externalSearchPermissionBusy = false;
      syncExternalSearchControl(state.settings.externalSearchEngine);
    }
  }

  async function requestExternalSearchPermission(engine) {
    if (externalSearchPermissionBusy) return;
    const entry = config.externalSearch.engines[engine];
    externalSearchPermissionBusy = true;
    // 授权完成前控件保留生效值，其他设置的即时保存不会提前启用外部搜索。
    syncExternalSearchControl(state.settings.externalSearchEngine);
    setStatusMessage(externalSearchPermissionStatus, `等待 ${entry.label} 访问授权…`);
    try {
      // 必须在用户选择或按钮点击的同步调用链中申请权限。
      const granted = await api.permissions.request({ origins: [`${new URL(entry.url).origin}/*`] });
      if (!granted) throw new Error("所选搜索引擎的访问权限未获授权");
      syncExternalSearchControl(engine);
      await save(readForm());
      setStatusMessage(externalSearchPermissionStatus, `已授权并启用 ${entry.label} 搜索。`, "success");
    } catch (error) {
      setStatusMessage(externalSearchPermissionStatus, `外部搜索未启用：${error.message}`, "error");
      console.error("[betterLD] external search permission failed", error);
    } finally {
      externalSearchPermissionBusy = false;
      syncExternalSearchControl(state.settings.externalSearchEngine);
    }
  }

  // 嵌入设置没有 permissions API：打开扩展设置页并定位到规则备份地址。
  async function openRuleWebdavSettings(action) {
    try {
      const response = await sendRuntimeMessage({ type: "open-settings-at", hash: "webdavUrl" });
      if (!response?.ok) throw new Error(response?.error || "扩展设置页未能打开");
      setStatusMessage(maintenanceStatus, `已打开「高级 → 同步与缓存 → WebDAV 地址」。请在该页${action}并允许授权。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `打开扩展设置页失败：${error instanceof Error ? error.message : "未知错误"}。可点击浏览器工具栏的 betterLD 图标，进入「高级 → 同步与缓存」。`, "error");
    }
  }

  // WebDAV 权限：必须在点击的同步调用链里直接调用 request，避免 await 丢失 Firefox 用户手势。
  function requestWebdavPermission(url) {
    if (!api.permissions?.request) {
      return Promise.reject(new Error("当前环境不支持权限申请，请在扩展设置页或工具栏弹窗中使用 WebDAV"));
    }
    const origin = `${new URL(url).origin}/*`;
    return api.permissions.request({ origins: [origin] }).then((granted) => {
      if (!granted) {
        throw new Error("未授予该地址的访问权限");
      }
    });
  }

  // 规则与收藏备份共用：授权前固定表单相对已存设置的差异、目标与保护字段基线，等待期间其他页面的修改不被旧表单回写。
  function prepareWebdavBackup(urlKey, missingMessage) {
    const values = readForm();
    if (!values[urlKey]) {
      throw new Error(missingMessage);
    }
    const conflict = settingsApi.webdavBackupConflict(values.webdavUrl, values.libraryWebdavUrl);
    if (conflict) {
      throw new Error(conflict);
    }
    const settings = state.settings;
    const patch = settingsPatch(settings, values);
    const baseline = Object.fromEntries(settingsApi.webdavBackupGuardKeys(patch, urlKey).map((key) => [key, settings[key]]));
    return { values, urlKey, url: values[urlKey], baseline, patch };
  }

  function settingLabel(key) {
    return fieldDefinitions.find((definition) => definition.key === key)?.label
      || (config.topicRuleGroups || []).find((group) => group.key === key)?.title
      || key;
  }

  // 后台在设置队列内核对最新有效设置后提交固定差异并发起请求；设置已提交而请求失败时报告请求错误。
  async function runWebdavBackup(backup, method, body) {
    const result = await save(backup.values, { backup: { ...backup, method, body } });
    if (!result.webdav?.ok) {
      throw new Error(result.webdav?.error || "WebDAV 请求失败");
    }
    return result.webdav;
  }

  async function webdavUpload() {
    if (!canRequestWebdavPermission) {
      await openRuleWebdavSettings("上传规则");
      return;
    }
    let backup;
    try {
      backup = prepareWebdavBackup("webdavUrl", "请先填写 WebDAV 地址");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `WebDAV 上传失败：${error.message}`, "error");
      return;
    }
    try {
      const permission = requestWebdavPermission(backup.url);
      await permission;
      await runWebdavBackup(backup, "PUT", JSON.stringify(currentRules(), null, 2));
      setStatusMessage(maintenanceStatus, `规则已上传到 ${new URL(backup.url).host}。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `WebDAV 上传失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    }
  }

  async function webdavDownload() {
    if (!canRequestWebdavPermission) {
      await openRuleWebdavSettings("下载规则");
      return;
    }
    let backup;
    try {
      backup = prepareWebdavBackup("webdavUrl", "请先填写 WebDAV 地址");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `WebDAV 下载失败：${error.message}`, "error");
      return;
    }
    try {
      const permission = requestWebdavPermission(backup.url);
      await permission;
      if (!globalThis.confirm("下载并追加规则，自动跳过重复项。继续？")) {
        return;
      }
      const response = await runWebdavBackup(backup, "GET");
      const counts = await appendRules(JSON.parse(response.text || "{}"));
      setStatusMessage(maintenanceStatus, `已从 WebDAV 追加规则（${counts}）。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `WebDAV 下载失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    }
  }

  function timestampSuffix() {
    return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "-");
  }

  async function readLibraryForBackup() {
    const stored = await storageGet([config.libraryStorageKey]);
    return libraryStore.read(stored[config.libraryStorageKey]);
  }

  async function exportLibrary() {
    try {
      const library = await readLibraryForBackup();
      const size = downloadJson(`betterld-library-${timestampSuffix()}.json`, libraryStore.exportPayload(library));
      setStatusMessage(maintenanceStatus, `收藏库已导出（${size} 字节：稍后再看 ${library.later.length} 条，收藏 ${library.favorites.length} 条，分组 ${library.folders.length} 个）。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库导出失败，未生成文件。 ${error instanceof Error ? error.message : "读取失败"}`, "error");
    }
  }

  function librarySummaryText(summary) {
    const parts = [
      `新增稍后再看 ${summary.added.later} 条、收藏 ${summary.added.favorites} 条`,
      `重复跳过 ${summary.duplicates.later + summary.duplicates.favorites} 条`,
      `新建分组 ${summary.foldersAdded} 个`
    ];
    if (summary.folderConflicts.length) {
      parts.push(`分组冲突 ${summary.folderConflicts.map((conflict) => `本地「${conflict.localName}」保留，导入的「${conflict.name}」另建新分组`).join("；")}`);
    }
    return parts.join("；");
  }

  // 导入先按后台当前数据预览摘要，确认后再由同一队列追加去重。
  async function importLibraryPayload(payload) {
    const preview = await sendRuntimeMessage({ type: "library-import", payload, dryRun: true });
    if (!preview?.ok) {
      throw new Error(preview?.error || "收藏库导入校验失败");
    }
    const previewText = librarySummaryText(preview.summary);
    if (!globalThis.confirm(`${previewText}。\n\n追加到当前收藏库？`)) {
      setStatusMessage(maintenanceStatus, `已取消导入。预览：${previewText}。`, "error");
      return;
    }
    const result = await sendRuntimeMessage({ type: "library-import", payload, dryRun: false });
    if (!result?.ok) {
      throw new Error(result?.error || "收藏库导入失败");
    }
    setStatusMessage(maintenanceStatus, `收藏库已导入：${librarySummaryText(result.summary)}。`, "success");
  }

  async function importLibraryFile(file) {
    const parsed = JSON.parse(await file.text());
    await importLibraryPayload(parsed);
  }

  // ---- 表情库文件与图片域名授权 ----

  async function refreshStickerSummary() {
    try {
      const data = await readStickerLibrary({ type: "sticker-list" });
      const capacity = stickerStore.limits(state.settings);
      stickerLibrarySummary.textContent = `当前 ${data.items.length} 张，已用 ${stickerStore.formatBytes(data.totalBytes)} / ${stickerStore.formatBytes(capacity.totalBytes)}。`;
    } catch (error) {
      stickerLibrarySummary.textContent = `表情库读取失败：${error.message}`;
    }
  }

  // 导出逐个写入 base64 分片，不把整库拼成一个巨型字符串；文件名按图片类型补全，导入端据此识别格式。
  async function exportStickers() {
    try {
      const data = await readStickerLibrary({ type: "sticker-list" });
      const folderNames = new Map(data.folders.map((folder) => [folder.id, folder.name]));
      const head = JSON.stringify({
        schema: config.stickerLibrary.schema,
        schemaVersion: config.stickerLibrary.schemaVersion,
        exportedAt: new Date().toISOString(),
        folders: data.folders.map((folder) => ({ id: folder.id, name: folder.name }))
      });
      const parts = [head.slice(0, -1), ',"stickers":['];
      let first = true;
      for (const item of data.items) {
        const record = await readStickerLibrary({ type: "sticker-blob", id: item.id });
        const entry = {
          name: item.name,
          folder: folderNames.get(item.folderId) || "",
          type: item.type,
          fileName: `${item.name}.${stickerStore.extensionForMime(item.type)}`,
          data: record.dataUrl.slice(record.dataUrl.indexOf(",") + 1)
        };
        parts.push(`${first ? "" : ","}${JSON.stringify(entry)}`);
        first = false;
      }
      parts.push("]}");
      const size = downloadBlob(`betterld-stickers-${timestampSuffix()}.json`, new Blob(parts, { type: "application/json" }));
      setStatusMessage(stickerLibraryStatus, `表情库已导出（${data.items.length} 张，${stickerStore.formatBytes(size)}）。`, "success");
      await refreshStickerSummary();
    } catch (error) {
      setStatusMessage(stickerLibraryStatus, `表情库导出失败，未生成文件。${error instanceof Error ? error.message : "读取失败"}`, "error");
    }
  }

  // 导入逐条走后台队列：与面板共用同一写入路径，容量与去重规则一致，也不会与后台写入抢同一份存储。
  async function importStickersFile(file) {
    try {
      const parsed = stickerStore.readBackup(JSON.parse(await file.text()));
      const preview = `待导入 ${parsed.stickers.length} 张，备份分组 ${parsed.folders.length} 个${parsed.failed.length ? `，备份中 ${parsed.failed.length} 条记录无法识别` : ""}`;
      if (!globalThis.confirm(`${preview}。\n\n追加导入，跳过重复图片并保留已有名称与分组。继续？`)) {
        setStatusMessage(stickerLibraryStatus, `已取消导入。${preview}。`, "error");
        return;
      }
      const failed = [...parsed.failed];
      const folderIds = new Map();
      const ensureFolder = async (name) => {
        if (!folderIds.has(name)) {
          const ensured = await sendRuntimeMessage({ type: "sticker-folder-ensure", name });
          if (!ensured?.ok) {
            throw new Error(ensured?.error || "分组创建失败");
          }
          folderIds.set(name, ensured.folder.id);
        }
        return folderIds.get(name);
      };
      for (const folder of parsed.folders) {
        try {
          await ensureFolder(folder.name);
        } catch (error) {
          failed.push({ name: `分组 ${folder.name}`, reason: error.message });
        }
      }
      let added = 0;
      let duplicates = 0;
      for (const [index, item] of parsed.stickers.entries()) {
        setStatusMessage(stickerLibraryStatus, `正在导入 ${index + 1}/${parsed.stickers.length}…`);
        try {
          const folderId = item.folder ? await ensureFolder(item.folder) : null;
          const result = await sendRuntimeMessage({ type: "sticker-save", name: item.name, mime: item.type, folderId, base64: item.data });
          if (!result?.ok) {
            throw new Error(result?.error || "保存失败");
          }
          if (result.status === "duplicate") {
            duplicates += 1;
          } else {
            added += 1;
          }
        } catch (error) {
          failed.push({ name: item.name, reason: error.message });
        }
      }
      const detail = failed.length
        ? `；失败 ${failed.length} 条（见下方逐项原因）`
        : "";
      renderStickerFailures(failed);
      setStatusMessage(stickerLibraryStatus, `表情库已导入：新增 ${added} 张，重复跳过 ${duplicates} 张${detail}`, failed.length ? "error" : "success");
      await refreshStickerSummary();
    } catch (error) {
      setStatusMessage(stickerLibraryStatus, `表情库导入失败：${error instanceof Error ? error.message : "读取失败"}`, "error");
    }
  }

  // 失败详情完整列出并保持可展开：不截断，用户能看到每一条为什么没导入。
  function renderStickerFailures(failed) {
    if (!failed.length) {
      stickerLibraryDetails.hidden = true;
      stickerLibraryFailures.replaceChildren();
      return;
    }
    stickerLibraryFailures.replaceChildren(...failed.map((entry) => {
      const item = document.createElement("li");
      item.className = "settings-origin-list__item";
      item.textContent = `${entry.name}：${entry.reason}`;
      return item;
    }));
    stickerLibraryDetails.hidden = false;
  }

  function stickerOrigin(value) {
    const origin = String(value);
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin) {
      throw new Error(`表情库授权域名无效：${origin}`);
    }
    return origin;
  }

  async function loadStickerOrigins() {
    const key = config.stickerLibrary.pendingOriginsStorageKey;
    const stored = await storageGet(key);
    const value = stored[key];
    if (value !== undefined && !Array.isArray(value)) {
      throw new Error("表情库待授权域名存储格式异常");
    }
    const origins = [...new Set([...config.stickerLibrary.defaultOrigins, ...(value || [])].map(stickerOrigin))];
    const missing = [];
    for (const origin of origins) {
      if (!canRequestStickerPermission || !await api.permissions.contains({ origins: [`${origin}/*`] })) {
        missing.push(origin);
      }
    }
    stickerOrigins = missing;
    renderStickerOrigins();
    if (canRequestStickerPermission) {
      setStatusMessage(stickerOriginStatus, missing.length
        ? "点击「授权所选域名」并允许访问，即可保存图片。"
        : "所需图片域名均已授权。", missing.length ? "" : "success");
    }
  }

  function renderStickerOrigins() {
    stickerOriginList.replaceChildren(...stickerOrigins.map((origin) => {
      const item = document.createElement("li");
      item.className = "settings-origin-list__item";
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.value = origin;
      checkbox.dataset.stickerOrigin = origin;
      const text = document.createElement("span");
      text.textContent = origin;
      label.append(checkbox, text);
      item.append(label);
      return item;
    }));
    stickerOriginEmpty.hidden = stickerOrigins.length > 0;
    // 网页内设置不能弹权限窗口，此时按钮用于打开完整扩展设置页，列表为空也可点。
    stickerOriginGrant.disabled = stickerOriginGrantBusy || (canRequestStickerPermission && !stickerOrigins.length);
  }

  async function openStickerSettings() {
    try {
      const response = await sendRuntimeMessage({ type: "open-settings-at", hash: "stickerOrigins" });
      if (!response?.ok) throw new Error(response?.error || "扩展授权页未能打开");
      setStatusMessage(stickerOriginStatus, "已打开扩展授权页：高级 → 表情包 → 图片域名授权。", "success");
    } catch (error) {
      setStatusMessage(stickerOriginStatus, `打开授权页失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    }
  }

  async function grantStickerOrigins() {
    if (stickerOriginGrantBusy) return;
    const requested = [...stickerOriginList.querySelectorAll("input[data-sticker-origin]")]
      .filter((input) => input.checked)
      .map((input) => stickerOrigin(input.value));
    if (!requested.length) {
      setStatusMessage(stickerOriginStatus, "请先勾选需要授权的域名。", "error");
      return;
    }
    stickerOriginGrantBusy = true;
    renderStickerOrigins();
    try {
      // 必须在点击的同步调用链里申请精确 origins，不申请全部网站权限。
      const granted = await api.permissions.request({ origins: requested.map((origin) => `${origin}/*`) });
      if (!granted) throw new Error("浏览器没有授予所选域名的访问权限");
      await settingsCommand({ type: "pending-origins-prune", kind: "sticker" });
      await loadStickerOrigins();
      setStatusMessage(stickerOriginStatus, "授权成功，请返回帖子页重新右键保存。", "success");
    } catch (error) {
      setStatusMessage(stickerOriginStatus, `授权失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    } finally {
      stickerOriginGrantBusy = false;
      renderStickerOrigins();
    }
  }

  // 嵌入设置没有 permissions API：按外部搜索的方式开扩展设置页并定位到收藏备份地址。
  async function openLibraryWebdavSettings(action) {
    try {
      const response = await sendRuntimeMessage({ type: "open-settings-at", hash: "libraryWebdavUrl" });
      if (!response?.ok) throw new Error(response?.error || "扩展设置页未能打开");
      setStatusMessage(maintenanceStatus, `已打开「高级 → 同步与缓存 → 收藏备份 WebDAV 地址」。请在该页${action}并允许授权。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `打开扩展设置页失败：${error instanceof Error ? error.message : "未知错误"}。可点击浏览器工具栏的 betterLD 图标，进入「高级 → 同步与缓存」。`, "error");
    }
  }

  async function libraryWebdavUpload() {
    if (!canRequestWebdavPermission) {
      await openLibraryWebdavSettings("上传收藏库");
      return;
    }
    let backup;
    try {
      backup = prepareWebdavBackup("libraryWebdavUrl", "请先填写收藏备份 WebDAV 地址");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库上传失败：${error.message}`, "error");
      return;
    }
    try {
      const permission = requestWebdavPermission(backup.url);
      await permission;
      if (!globalThis.confirm("上传将覆盖远端收藏备份。继续？")) {
        return;
      }
      const library = await readLibraryForBackup();
      const body = JSON.stringify(libraryStore.exportPayload(library), null, 2);
      await runWebdavBackup(backup, "PUT", body);
      const bytes = new TextEncoder().encode(body).length;
      setStatusMessage(maintenanceStatus, `收藏库已覆盖上传到 ${new URL(backup.url).host}（${bytes} 字节）。`, "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库上传失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    }
  }

  async function libraryWebdavDownload() {
    if (!canRequestWebdavPermission) {
      await openLibraryWebdavSettings("下载收藏库");
      return;
    }
    let backup;
    try {
      backup = prepareWebdavBackup("libraryWebdavUrl", "请先填写收藏备份 WebDAV 地址");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库下载失败：${error.message}`, "error");
      return;
    }
    try {
      const permission = requestWebdavPermission(backup.url);
      await permission;
      const response = await runWebdavBackup(backup, "GET");
      const text = String(response.text ?? "");
      if (!text.trim()) {
        throw new Error("收藏备份文件内容为空，未导入任何数据");
      }
      await importLibraryPayload(JSON.parse(text));
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库下载失败：${error instanceof Error ? error.message : "未知错误"}`, "error");
    }
  }

  // 只比数字段：v0.1.0 与 0.1.0 等价，缺的段按 0 处理
  function compareVersions(left, right) {
    const parts = (value) => String(value).split(".").map((item) => Number.parseInt(item, 10) || 0);
    const leftParts = parts(left);
    const rightParts = parts(right);
    const length = Math.max(leftParts.length, rightParts.length);
    for (let index = 0; index < length; index += 1) {
      const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
      if (difference) {
        return difference;
      }
    }
    return 0;
  }

  // 只在主人点击时请求一次 GitHub Releases，不做自动轮询、不自动更新
  async function checkForUpdates() {
    setStatusMessage(updateStatus, "正在检查更新…");
    try {
      const response = await sendRuntimeMessage({ type: "check-update" });
      if (!response?.ok) {
        throw new Error(response?.error || "版本接口请求失败");
      }
      const current = String(api.runtime?.getManifest?.().version || "").replace(/^v/i, "");
      const latest = String(response.latestTag || "").replace(/^v/i, "");
      setStatusMessage(
        updateStatus,
        compareVersions(latest, current) > 0 ? `发现新版本 ${latest}（当前 ${current}）` : `已是最新版本 ${current}`,
        "success"
      );
    } catch (error) {
      setStatusMessage(updateStatus, `检查更新失败：${error instanceof Error ? error.message : "无法访问版本接口"}`, "error");
    }
  }

  function initializeDnsGuide() {
    const guide = config.browserDnsGuides[/Firefox\//.test(navigator.userAgent) ? "firefox" : "chrome"];
    const address = document.querySelector("#dns-settings-address");
    const dnsStatus = document.querySelector("#dns-settings-status");
    const open = document.querySelector("#open-dns-settings");
    address.value = guide.url;
    document.querySelector("#dns-settings-path").textContent = `${guide.label}：${guide.path}`;
    document.querySelector("#dns-settings-hint").textContent = guide.hint;
    open.hidden = !guide.canOpen;
    open.addEventListener("click", async () => {
      open.disabled = true;
      try {
        const response = await sendRuntimeMessage({ type: "open-dns-settings" });
        if (!response?.ok) throw new Error(response?.error || "浏览器设置未能打开");
        setStatusMessage(dnsStatus, `已打开 ${guide.label} 设置，请找到「使用安全 DNS」。`, "success");
      } catch (error) {
        setStatusMessage(dnsStatus, `打开失败：${error.message}。可复制设置地址到浏览器地址栏。`, "error");
      } finally {
        open.disabled = false;
      }
    });
    document.querySelector("#copy-dns-settings").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(guide.url);
        setStatusMessage(dnsStatus, "地址已复制，粘贴到浏览器地址栏后按回车。", "success");
      } catch (error) {
        address.focus();
        address.select();
        setStatusMessage(dnsStatus, `复制失败：${error.message}。地址已选中，可按 Ctrl/Cmd+C 复制。`, "error");
      }
    });
  }

  function iconMask(svg) {
    return `url('data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round">${svg}</svg>')`;
  }

  const railIcons = {
    settings: iconMask('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
    pages: iconMask('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M9 9v12"/>'),
    components: iconMask('<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>'),
    appearance: iconMask('<path d="M12 3a9 9 0 1 0 0 18c1.7 0 2.5-1.2 2.5-2.4 0-1.1-.8-2.1-2-2.1h-1.2a2 2 0 0 1 0-4H15a4 4 0 0 0 4-4c0-3.4-3.1-5.5-7-5.5Z"/><circle cx="8.5" cy="10.5" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/>'),
    keyboard: iconMask('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8"/>'),
    advanced: iconMask('<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>'),
    about: iconMask('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 8h.01"/>')
  };

  const navigationState = { category: "", subcategory: "" };

  function applyIcon(element, icon) {
    const value = railIcons[icon] || railIcons.settings;
    element.style.maskImage = value;
    element.style.webkitMaskImage = value;
  }

  function renderRail() {
    settingsRailList.replaceChildren(...config.settingsCategories.map((category) => {
      const item = document.createElement("li");
      item.className = "settings-rail__group";
      if (category.sectionStart) {
        item.classList.add("is-section-start");
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "settings-rail__item";
      button.dataset.category = category.id;
      button.title = category.title;
      button.addEventListener("click", () => showCategory(category.id));
      const icon = document.createElement("span");
      icon.className = "settings-rail__icon";
      icon.setAttribute("aria-hidden", "true");
      applyIcon(icon, category.icon);
      const label = document.createElement("span");
      label.className = "settings-rail__label";
      label.textContent = category.title;
      button.append(icon, label);
      item.append(button);
      return item;
    }));
  }

  function renderBreadcrumb(category, subcategory) {
    const parts = [];
    const root = document.createElement("span");
    root.textContent = "设置";
    parts.push(root);
    [category.title, subcategory.title].forEach((title) => {
      const separator = document.createElement("span");
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "›";
      const strong = document.createElement("strong");
      strong.textContent = title;
      parts.push(separator, strong);
    });
    settingsBreadcrumb.replaceChildren(...parts);
  }

  function renderSectionHeading(category, subcategory) {
    const icon = document.createElement("span");
    icon.className = "settings-section-heading__icon";
    icon.setAttribute("aria-hidden", "true");
    applyIcon(icon, category.icon);
    const content = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = subcategory.title;
    content.append(title);
    if (subcategory.description) {
      const description = document.createElement("p");
      description.textContent = subcategory.description;
      content.append(description);
    }
    settingsSectionHeading.replaceChildren(icon, content);
  }

  function showCategory(categoryId, subcategoryId = "") {
    const category = config.settingsCategories.find((item) => item.id === categoryId) || config.settingsCategories[0];
    const subcategory = category.subcategories.find((item) => item.id === subcategoryId) || category.subcategories[0];
    navigationState.category = category.id;
    navigationState.subcategory = subcategory.id;

    settingsRailList.querySelectorAll(".settings-rail__item").forEach((button) => {
      const active = button.dataset.category === category.id;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });

    settingsSubnav.replaceChildren(...category.subcategories.map((item) => {
      const active = item.id === subcategory.id;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `settings-subnav__item${active ? " is-active" : ""}`;
      button.setAttribute("aria-current", active ? "page" : "false");
      button.textContent = item.title;
      button.addEventListener("click", () => showCategory(category.id, item.id));
      return button;
    }));

    renderBreadcrumb(category, subcategory);
    renderSectionHeading(category, subcategory);
    settingsPageBody.querySelectorAll("[data-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.panel !== category.id || panel.dataset.subpanel !== subcategory.id;
    });
    settingsScroll.scrollTop = 0;
    updateDependencies();
    syncSegmentIndicators();
  }

  function searchEntries() {
    const headings = settingsPageBody.querySelectorAll(".settings-field__title, .settings-group-card > .settings-group-card__title");
    return [...headings].map((heading) => {
      const group = heading.matches(".settings-group-card__title");
      const target = heading.closest(group ? ".settings-group-card" : ".settings-field");
      const panel = target.closest("[data-panel]");
      const category = config.settingsCategories.find((item) => item.id === panel.dataset.panel);
      const subcategory = category?.subcategories.find((item) => item.id === panel.dataset.subpanel);
      return {
        target,
        panel,
        title: heading.textContent.trim(),
        description: target.querySelector(group ? ":scope > .settings-group-card__desc" : ".settings-field__desc")?.textContent || "",
        location: [category?.title, subcategory?.title].filter(Boolean).join(" › ")
      };
    });
  }

  function closeSearchResults() {
    settingsSearchResults.replaceChildren();
    settingsSearchResults.hidden = true;
    settingsSearchInput.setAttribute("aria-expanded", "false");
  }

  let searchHighlightTimer;

  function revealSearchEntry({ panel, target }) {
    closeSearchResults();
    showCategory(panel.dataset.panel, panel.dataset.subpanel);
    clearTimeout(searchHighlightTimer);
    settingsPageBody.querySelector(".is-search-target")?.classList.remove("is-search-target");
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: target.matches(".settings-group-card") ? "start" : "center" });
    target.classList.add("is-search-target");
    searchHighlightTimer = window.setTimeout(() => target.classList.remove("is-search-target"), config.settingsSearchHighlightMs);
  }

  function renderSearchResults() {
    const query = settingsSearchInput.value.trim().toLocaleLowerCase();
    if (!query) {
      closeSearchResults();
      return;
    }
    const matches = searchEntries()
      .map((entry) => ({ ...entry, titleMatch: entry.title.toLocaleLowerCase().includes(query) }))
      .filter((entry) => entry.titleMatch || `${entry.description} ${entry.location}`.toLocaleLowerCase().includes(query))
      .sort((left, right) => Number(right.titleMatch) - Number(left.titleMatch))
      .slice(0, config.settingsSearchResultLimit);
    if (matches.length) {
      settingsSearchResults.replaceChildren(...matches.map((entry) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "settings-search-results__item";
        button.setAttribute("role", "option");
        const title = document.createElement("strong");
        title.textContent = entry.title;
        const location = document.createElement("span");
        location.textContent = entry.location;
        button.append(title, location);
        button.addEventListener("click", () => revealSearchEntry(entry));
        return button;
      }));
    } else {
      const empty = document.createElement("p");
      empty.className = "settings-search-results__empty";
      empty.textContent = "没有匹配的设置。";
      settingsSearchResults.replaceChildren(empty);
    }
    settingsSearchResults.hidden = false;
    settingsSearchInput.setAttribute("aria-expanded", "true");
  }

  let commitTimer = 0;

  function scheduleCommit() {
    if (commitTimer) {
      clearTimeout(commitTimer);
    }
    commitTimer = window.setTimeout(() => {
      commitTimer = 0;
      commitSettings();
    }, config.settingsCommitDelayMs);
  }

  async function commitSettings() {
    if (commitTimer) {
      clearTimeout(commitTimer);
      commitTimer = 0;
    }
    try {
      await save(readForm());
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : "";
      setStatusMessage(status, `设置未生效。${detail}`, "error");
      console.error("[betterLD] settings commit failed", error);
    }
  }

  // 工具栏弹窗调起系统文件对话框时会因失焦被销毁，自动转到完整设置标签页再选择文件。
  async function triggerFilePicker(input, hash, statusElement) {
    if (isActionPopup) {
      try {
        const response = await sendRuntimeMessage({ type: "open-settings-at", hash });
        if (!response?.ok) throw new Error(response?.error || "扩展设置页未能打开");
        window.close();
      } catch (error) {
        setStatusMessage(statusElement, `请在完整扩展设置页中选择文件：${error instanceof Error ? error.message : "未知错误"}`, "error");
      }
      return;
    }
    input.click();
  }

  const settingsHashField = {
    "#externalSearchEngine": "externalSearchEngine",
    "#webdavUrl": "webdavUrl",
    "#libraryWebdavUrl": "libraryWebdavUrl"
  }[location.hash];
  renderFieldDefinitions();
  addRangeLimits();
  renderStructuredEditors();
  initializeDnsGuide();
  renderRail();
  showCategory(config.settingsCategories[0].id);
  if (!isEmbedded && settingsHashField) {
    const target = controlMap.get(settingsHashField)?.closest(".settings-field");
    const panel = target?.closest("[data-panel]");
    if (panel && target) {
      revealSearchEntry({ panel, target });
    }
  }
  if (!isEmbedded && location.hash === "#wallpaperLocal") {
    showCategory("appearance", "wallpaper");
  }
  if (!isEmbedded && location.hash === "#dataImport") {
    showCategory("advanced", "data");
  }
  if (!isEmbedded && location.hash === "#stickerImport") {
    showCategory("advanced", "sticker");
  }
  topicExportGrantButton.textContent = canRequestTopicExportPermission ? "授权所选域名" : "打开扩展授权页";
  topicExportGrantButton.addEventListener("click", () => {
    if (canRequestTopicExportPermission) grantTopicExportOrigins();
    else openTopicExportSettings();
  });
  topicExportRefreshButton.addEventListener("click", () => {
    loadTopicExportOrigins().catch((error) => {
      setStatusMessage(topicExportOriginStatus, `域名列表读取失败：${error.message}`, "error");
    });
  });
  loadTopicExportOrigins().catch((error) => {
    setStatusMessage(topicExportOriginStatus, `域名列表读取失败：${error.message}`, "error");
    console.error("[betterLD] topic export origins load failed", error);
  });
  if (!isEmbedded && location.hash === "#topicExportOffline") {
    showCategory("advanced", "data");
    topicExportOriginList.closest(".settings-group-card").scrollIntoView({ block: "start" });
  }

  stickerOriginGrant.textContent = canRequestStickerPermission ? "授权所选域名" : "打开扩展授权页";
  stickerOriginGrant.addEventListener("click", () => {
    if (canRequestStickerPermission) grantStickerOrigins();
    else openStickerSettings();
  });
  stickerOriginRefresh.addEventListener("click", () => {
    loadStickerOrigins().catch((error) => {
      setStatusMessage(stickerOriginStatus, `域名列表读取失败：${error.message}`, "error");
    });
  });
  loadStickerOrigins().catch((error) => {
    setStatusMessage(stickerOriginStatus, `域名列表读取失败：${error.message}`, "error");
    console.error("[betterLD] sticker origins load failed", error);
  });
  document.querySelector("#export-stickers").addEventListener("click", () => exportStickers());
  document.querySelector("#import-stickers").addEventListener("click", () => triggerFilePicker(stickerImportFile, "stickerImport", stickerLibraryStatus));
  stickerImportFile.addEventListener("change", () => {
    const file = stickerImportFile.files[0];
    stickerImportFile.value = "";
    if (file) {
      importStickersFile(file);
    }
  });
  refreshStickerSummary();
  if (!isEmbedded && location.hash === "#stickerOrigins") {
    showCategory("advanced", "sticker");
    stickerOriginList.closest(".settings-group-card").scrollIntoView({ block: "start" });
  }

  settingsPageBody.addEventListener("change", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches("input, textarea, select")) {
      return;
    }
    // 独立授权列表与用户标记管理器各自落盘，不触发全量设置保存。
    if (event.target.closest("#topic-export-origin-list, #sticker-origin-list, [data-user-marks-manager]")) {
      return;
    }
    if (event.target.type === "file") {
      // 文件控件在异步准备完成后由自己的处理器提交，否则会提交准备前的旧状态
      return;
    }
    updateDependencies();
    if (event.target.name === "externalSearchEngine") {
      const engine = event.target.value;
      if (engine === "off") {
        setStatusMessage(externalSearchPermissionStatus, "");
        commitSettings();
        return;
      }
      if (!canRequestExternalSearchPermission) {
        openExternalSearchSettings();
        return;
      }
      requestExternalSearchPermission(engine);
      return;
    }
    commitSettings();
  });

  settingsPageBody.addEventListener("input", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches('input[type="range"]')) {
      return;
    }
    scheduleCommit();
  });

  settingsSearchInput.addEventListener("input", renderSearchResults);
  settingsSearchInput.addEventListener("focus", renderSearchResults);
  settingsSearchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      settingsSearchInput.value = "";
      closeSearchResults();
      return;
    }
    if (event.key === "Enter") {
      if (settingsSearchResults.hidden) renderSearchResults();
      else settingsSearchResults.querySelector(".settings-search-results__item")?.click();
    }
  });

  document.addEventListener("click", (event) => {
    const insideSearch = event.composedPath().some((node) => node instanceof HTMLElement && (node.id === "settings-search" || node.id === "settings-search-results"));
    if (!insideSearch) {
      closeSearchResults();
    }
  });

  settingsClose.addEventListener("click", () => {
    if (isEmbedded) {
      settingsClose.dispatchEvent(new CustomEvent("betterld-settings-close", { bubbles: true, composed: true }));
      return;
    }
    window.close();
  });

  window.addEventListener("resize", syncSegmentIndicators, { passive: true });
  document.querySelector("#check-update").addEventListener("click", checkForUpdates);

  document.querySelector("#export-settings").addEventListener("click", () => {
    const exported = Object.fromEntries(Object.entries(state.settings).filter(([key]) => key !== "webdavPassword"));
    const size = downloadJson(`betterld-settings-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "-")}.json`, {
      schema: "betterld.settings",
      settingsVersion: state.settings.settingsVersion,
      exportedAt: new Date().toISOString(),
      ...exported
    });
    setStatusMessage(maintenanceStatus, `设置已导出（${size} 字节，${Object.keys(exported).length} 个字段，不含 WebDAV 密码）。`, "success");
  });
  document.querySelector("#import-settings").addEventListener("click", () => triggerFilePicker(settingsImportFile, "dataImport", maintenanceStatus));
  settingsImportFile.addEventListener("change", async () => {
    const file = settingsImportFile.files?.[0];
    settingsImportFile.value = "";
    if (!file) {
      return;
    }
    if (!globalThis.confirm("导入将覆盖全部设置。继续？")) {
      return;
    }
    try {
      await importSettingsFile(file);
    } catch (error) {
      setStatusMessage(maintenanceStatus, `设置导入失败，当前设置未改变。 ${error instanceof Error ? error.message : "文件格式无效"}`, "error");
    }
  });
  document.querySelector("#export-rules").addEventListener("click", () => {
    const size = downloadJson(`betterld-rules-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "-")}.json`, currentRules());
    setStatusMessage(maintenanceStatus, `筛选规则已导出（${size} 字节）。`, "success");
  });
  document.querySelector("#import-rules").addEventListener("click", () => triggerFilePicker(rulesImportFile, "dataImport", maintenanceStatus));
  rulesImportFile.addEventListener("change", async () => {
    const file = rulesImportFile.files?.[0];
    rulesImportFile.value = "";
    if (!file) {
      return;
    }
    if (!globalThis.confirm("导入并追加规则，自动跳过重复项。继续？")) {
      return;
    }
    try {
      await importRulesFile(file);
    } catch (error) {
      setStatusMessage(maintenanceStatus, `规则导入失败，当前规则未改变。 ${error instanceof Error ? error.message : "文件格式无效"}`, "error");
    }
  });
  document.querySelector("#webdav-upload").addEventListener("click", webdavUpload);
  document.querySelector("#webdav-download").addEventListener("click", webdavDownload);
  document.querySelector("#library-webdav-limit").textContent = `${config.webdavMaxBodyLength} 字节（${config.webdavMaxBodyLength / 1024 / 1024}MB）`;
  document.querySelector("#library-webdav-upload").addEventListener("click", libraryWebdavUpload);
  document.querySelector("#library-webdav-download").addEventListener("click", libraryWebdavDownload);
  document.querySelector("#export-library").addEventListener("click", exportLibrary);
  document.querySelector("#import-library").addEventListener("click", () => triggerFilePicker(libraryImportFile, "dataImport", maintenanceStatus));
  libraryImportFile.addEventListener("change", async () => {
    const file = libraryImportFile.files?.[0];
    libraryImportFile.value = "";
    if (!file) {
      return;
    }
    try {
      await importLibraryFile(file);
    } catch (error) {
      setStatusMessage(maintenanceStatus, `收藏库导入失败，当前收藏未改变。 ${error instanceof Error ? error.message : "文件格式无效"}`, "error");
    }
  });
  document.querySelector("#about-version").textContent = `版本 ${api.runtime?.getManifest?.().version || "未知"} · Manifest V3`;

  wallpaperSources.replaceChildren(...sourceOptions.map(createSourceOption));
  renderWallpaperCatalog();
  wallpaper.addEventListener("input", scheduleRemoteProbe);
  wallpaper.addEventListener("change", scheduleRemoteProbe);
  chooseWallpaperFile.addEventListener("click", () => triggerFilePicker(wallpaperFile, "wallpaperLocal", wallpaperStatus));
  wallpaperFile.addEventListener("change", async () => {
    const file = wallpaperFile.files?.[0];
    if (!file) {
      return;
    }
    setStatusMessage(wallpaperStatus, "正在处理图片…");
    try {
      state.localWallpaper = await prepareLocalWallpaper(file);
      state.localWallpaperDirty = true;
      state.removeLocalWallpaper = false;
      setWallpaperMode(modes.local);
      await commitSettings();
    } catch (error) {
      setStatusMessage(wallpaperStatus, error instanceof Error ? error.message : "本地图片处理失败", "error");
      console.error("[betterLD] local wallpaper failed", error);
    } finally {
      wallpaperFile.value = "";
    }
  });

  removeLocalWallpaper.addEventListener("click", () => {
    state.localWallpaper = null;
    state.localWallpaperDirty = true;
    state.removeLocalWallpaper = true;
    if (selectedMode() === modes.local) {
      setWallpaperMode(modes.none);
    } else {
      updateLocalPreview();
    }
    commitSettings();
  });

  clearSearchHistory.addEventListener("click", async () => {
    if (!globalThis.confirm("删除全部搜索历史？")) {
      return;
    }
    try {
      await save(normalizeSettings({ ...state.settings, searchHistory: [] }));
      setStatusMessage(maintenanceStatus, "搜索历史已清空。", "success");
    } catch (error) {
      setStatusMessage(maintenanceStatus, `搜索历史清空失败：${error instanceof Error ? error.message : "操作失败"}`, "error");
    }
  });

  syncNow.addEventListener("click", async () => {
    if (!state.settings.syncEnabled) {
      setStatusMessage(maintenanceStatus, "请先启用浏览器同步。", "error");
      return;
    }
    try {
      const stored = await storageGet([config.storageKey, config.syncMetadataKey]);
      const settings = normalizeSettings(stored[config.storageKey]);
      if (settingsApi.stableStringify(settings) !== settingsApi.stableStringify(state.settings)) {
        populate(settings);
      }
      await reconcileSyncSettings(settings, stored[config.syncMetadataKey]);
    } catch (error) {
      setStatusMessage(maintenanceStatus, `同步失败，本地设置保持不变：${error instanceof Error ? error.message : "同步服务不可用"}`, "error");
    }
  });

  reset.addEventListener("click", async () => {
    if (!globalThis.confirm("恢复默认将覆盖全部设置。继续？")) {
      return;
    }
    state.removeLocalWallpaper = false;
    setStatusMessage(wallpaperStatus, "");
    try {
      await save(normalizeSettings(config.settingsDefaults), { replace: true, writeWebdavPassword: true });
      populate(state.settings);
      setStatusMessage(status, "✓ 已恢复默认设置。", "success");
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : "";
      setStatusMessage(status, `默认设置保存失败。${detail}`, "error");
      console.error("[betterLD] default settings save failed", error);
    }
  });

  api.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName === "local" && changes[userMarksApi().storageKey]) {
      readUserMarksStore().catch((error) => console.error("[betterLD] user marks reload failed", error));
    }
    if (areaName === "local" && changes[config.stickerLibrary.pendingOriginsStorageKey]) {
      loadStickerOrigins().catch((error) => setStatusMessage(stickerOriginStatus, error.message, "error"));
    }
    if (areaName === "local" && changes[config.topicExport.offlinePermissionStorageKey]) {
      loadTopicExportOrigins().catch((error) => setStatusMessage(topicExportOriginStatus, error.message, "error"));
    }
    if (areaName !== "local") return;
    if (changes[config.wallpaperLocalStorageKey] && !state.localWallpaperDirty) {
      const value = changes[config.wallpaperLocalStorageKey].newValue;
      state.localWallpaper = isStoredLocalWallpaper(value) ? value : null;
      updateLocalPreview();
    }
    if (changes[config.syncMetadataKey]) state.syncMetadata = syncMetadata(changes[config.syncMetadataKey].newValue);
    if (changes[config.storageKey]) {
      state.settingsRevision += 1;
      applySavedSettings(changes[config.storageKey].newValue);
    }
  });

  storageGet([config.storageKey, config.wallpaperLocalStorageKey, config.syncMetadataKey])
    .then(async (stored) => {
      state.localWallpaper = isStoredLocalWallpaper(stored[config.wallpaperLocalStorageKey])
        ? stored[config.wallpaperLocalStorageKey]
        : null;
      state.syncMetadata = syncMetadata(stored[config.syncMetadataKey]);
      populate(stored[config.storageKey]);
      if (!isEmbedded && settingsHashField) {
        const control = controlMap.get(settingsHashField);
        const segment = control.parentElement.querySelector('.settings-segmented__item[aria-checked="true"]');
        (segment || control).focus();
      }
      if (state.settings.syncEnabled) {
        applySavedSettings(await reconcileSyncSettings(state.settings, stored[config.syncMetadataKey]));
      }
    })
    .catch((error) => {
      state.localWallpaper = null;
      populate(config.settingsDefaults);
      setStatusMessage(status, "设置读取失败，已使用默认值。", "error");
      console.error("[betterLD] settings load failed", error);
    });
})();
