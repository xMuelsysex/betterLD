(() => {
  "use strict";

  // 仅后台实例持有队列；所有页面只提交实际改动，完整对象与同步版本在此共同落盘。
  function createSettingsStore(api, config, settingsApi) {
    let queue = Promise.resolve();
    const keys = [config.storageKey, config.syncMetadataKey];
    const equal = (a, b) => settingsApi.stableStringify(a) === settingsApi.stableStringify(b);
    const serialize = (task) => {
      const request = queue.then(task);
      queue = request.then(() => undefined, () => undefined);
      return request;
    };
    const read = async () => {
      const stored = await api.storage.local.get(keys);
      return { settings: settingsApi.normalizeSettings(stored[config.storageKey]), metadata: settingsApi.syncMetadata(stored[config.syncMetadataKey]) };
    };
    const write = (settings, metadata, extra = {}) => api.storage.local.set({
      ...extra, [config.storageKey]: settings, [config.syncMetadataKey]: metadata
    });

    const readSync = async () => {
      const stored = await api.storage.sync.get(null);
      return {
        raw: stored,
        settings: settingsApi.unpackSyncItems(stored),
        metadata: settingsApi.syncMetadata(stored[config.syncMetadataKey])
      };
    };

    const writeSync = async (settings, metadata, existingRaw = {}) => {
      const packed = settingsApi.packSyncItems(settings, metadata);
      if (packed.totalBytes > config.syncQuotaBytes) {
        throw new Error(`同步配置超出浏览器配额（${config.syncQuotaBytes} bytes）`);
      }
      await api.storage.sync.set(packed.items);
      const obsolete = Object.keys(existingRaw).filter((key) =>
        key.startsWith(config.syncChunkPrefix) && !Object.hasOwn(packed.items, key));
      if (obsolete.length) {
        await api.storage.sync.remove(obsolete);
      }
    };

    async function reconcile(preference = "auto", choose = false) {
      const local = await read();
      if (!local.settings.syncEnabled && preference !== "inspect") return { ok: true, ...local };
      const remote = await readSync();
      const remoteSettings = remote.settings;
      const remoteMetadata = remote.metadata;
      if (preference === "inspect") return { ok: true, ...local, needsChoice: Boolean(remoteSettings && (choose || !local.metadata.updatedAt)) };
      const active = settingsApi.selectActiveSettings(local.settings, remoteSettings, local.metadata, remoteMetadata);
      if (preference === "remote" || (preference === "auto" && active.area === "sync")) {
        const settings = settingsApi.mergeSyncSettings(local.settings, remoteSettings);
        const metadata = remoteMetadata.updatedAt ? remoteMetadata : { updatedAt: Date.now(), origin: "sync" };
        if (!equal(settings, local.settings) || !equal(metadata, local.metadata)) await write(settings, metadata);
        return { ok: true, settings, metadata };
      }
      const metadata = preference === "local" || !local.metadata.updatedAt
        ? { updatedAt: Math.max(Date.now(), local.metadata.updatedAt + 1, remoteMetadata.updatedAt + 1), origin: "background" }
        : local.metadata;
      if (!equal(metadata, local.metadata)) await write(local.settings, metadata);
      const projection = settingsApi.toSyncSettings(local.settings);
      if (!equal(projection, remoteSettings) || !equal(metadata, remoteMetadata)) {
        await writeSync(local.settings, metadata, remote.raw);
      }
      return { ok: true, settings: local.settings, metadata };
    }

    // 保护字段在最新值中只能仍为页面基线或已等于本次差异，否则其他页面已改动，旧差异不能回写。
    const guardConflicts = (latest, delta, { urlKey, baseline }) => settingsApi.webdavBackupGuardKeys(delta, urlKey)
      .filter((key) => !equal(latest[key], baseline[key]) && !(Object.hasOwn(delta, key) && equal(latest[key], delta[key])));

    async function patch(message) {
      let local = await read();
      const delta = { ...message.patch };
      if (message.history) {
        const history = local.settings.searchHistory;
        const { action, term } = message.history;
        delta.searchHistory = action === "clear" ? [] : action === "remove"
          ? history.filter((item) => item.toLocaleLowerCase() !== term.toLocaleLowerCase())
          : [term, ...history.filter((item) => item.toLocaleLowerCase() !== term.toLocaleLowerCase())].slice(0, config.settingsLimits.searchHistory.maxItems);
      }
      let syncError;
      let remoteMetadata = { updatedAt: 0 };
      const proposed = settingsApi.normalizeSettings({ ...local.settings, ...delta });
      const changesShared = Boolean(message.authorRule) || !equal(settingsApi.toSyncSettings(local.settings), settingsApi.toSyncSettings(proposed));
      // 条件提交需对照含同步合并的最新有效设置，即使本次差异为空。
      if (local.settings.syncEnabled && proposed.syncEnabled && (changesShared || message.guard)) {
        try {
          const remote = await readSync();
          remoteMetadata = remote.metadata;
          const active = settingsApi.selectActiveSettings(local.settings, remote.settings, local.metadata, remoteMetadata);
          local = { ...local, settings: active.settings, metadata: active.area === "sync" ? remoteMetadata : local.metadata };
        } catch (error) {
          syncError = error.message;
        }
      }
      if (message.guard) {
        const conflictKeys = guardConflicts(local.settings, delta, message.guard);
        if (conflictKeys.length) return { ok: false, error: "等待期间设置已被其他页面修改，请核对后重试", conflictKeys };
      }
      let authorRuleAdded;
      if (message.authorRule) {
        const result = settingsApi.addRule(local.settings.topicAuthorRules, message.authorRule);
        delta.topicAuthorRules = result.rules;
        authorRuleAdded = result.added;
      }
      const validation = settingsApi.validateSettings({ ...local.settings, ...delta });
      if (!validation.valid) throw new Error(validation.errors.join("；"));
      const settings = validation.settings;
      if (message.guard) {
        const conflict = settingsApi.webdavBackupConflict(settings.webdavUrl, settings.libraryWebdavUrl);
        if (conflict) throw new Error(conflict);
      }
      const sharedChanged = !equal(settingsApi.toSyncSettings(local.settings), settingsApi.toSyncSettings(settings));
      // 来源选择由设置页在写入前确认；启用与对账在同一后台任务内完成。
      const enabling = !local.settings.syncEnabled && settings.syncEnabled;
      const metadata = sharedChanged && !enabling
        ? { updatedAt: Math.max(Date.now(), local.metadata.updatedAt + 1, remoteMetadata.updatedAt + 1), origin: "background" }
        : local.metadata;
      const extra = {};
      if (message.wallpaper) extra[config.wallpaperLocalStorageKey] = message.wallpaper;
      await write(settings, metadata, extra);
      if (message.removeWallpaper) await api.storage.local.remove(config.wallpaperLocalStorageKey);
      const outcome = message.authorRule ? { authorRuleAdded } : {};
      if (syncError) return { ok: true, settings, metadata, syncError, ...outcome };
      if (settings.syncEnabled && (message.syncPreference || (!enabling && sharedChanged))) {
        try {
          return { ...await reconcile(message.syncPreference), ...outcome };
        } catch (error) {
          return { ok: true, settings, metadata, syncError: error.message, ...outcome };
        }
      }
      return { ok: true, settings, metadata, ...outcome };
    }

    return Object.freeze({
      // dispatch 在提交所在的队列任务内按已提交设置复核并发起请求，只返回进行中的请求，网络等待不占用队列。
      patch: (message, dispatch) => serialize(async () => {
        const result = await patch(message);
        return dispatch && result.ok ? { ...result, dispatched: await dispatch(result.settings) } : result;
      }),
      sync: (preference, choose) => serialize(() => reconcile(preference, choose))
    });
  }

  globalThis.BETTERLD_SETTINGS_STORE = { createSettingsStore };
})();
