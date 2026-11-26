(() => {
  "use strict";

  // 后台唯一持有准入与冷却；页面只登记闭包的可执行描述。
  function createTopicScheduler(api, config) {
    let queue = Promise.resolve();
    let state;
    const ready = api.storage.local.get(config.topicRequestCooldownStorageKey).then((stored) => {
      const value = stored[config.topicRequestCooldownStorageKey];
      state = value && typeof value === "object" ? value : { until: Number(value) || 0, failures: 0 };
      state.starts ??= [];
      state.documents ??= {};
      state.active ??= null;
    });
    const save = () => api.storage.local.set({ [config.topicRequestCooldownStorageKey]: state });
    const ownerKey = (sender, documentKey) => `${sender.tab.id}:${sender.frameId}:${documentKey}`;
    const waitUntil = () => Math.max(state.until, state.starts.length >= config.topicRequestMaxPerWindow
      ? state.starts[0] + config.topicRequestWindowMs : 0,
    state.starts.length ? state.starts[state.starts.length - 1] + config.topicRequestMinIntervalMs : 0);

    function prune(now) {
      state.starts = state.starts.filter((at) => now - at < config.topicRequestWindowMs);
      if (state.active?.until <= now) state.active = null;
      for (const [key, doc] of Object.entries(state.documents)) {
        if (doc.expires <= now) delete state.documents[key];
      }
    }

    async function notify(except, wakeAt = 0) {
      await Promise.all(Object.entries(state.documents).filter(([key]) => key !== except).map(async ([key, doc]) => {
        try {
          await api.tabs.sendMessage(doc.tabId, { type: "topic-schedule-wake", documentKey: doc.documentKey, wakeAt }, { frameId: doc.frameId });
        } catch (error) {
          delete state.documents[key];
          console.debug("[betterLD] topic request document closed", key, error.message);
        }
      }));
    }

    async function handle(message, sender) {
      await ready;
      const now = Date.now();
      prune(now);
      const key = ownerKey(sender, message.documentKey);
      const { operation } = message;
      if (operation === "detach") {
        delete state.documents[key];
        if (state.active?.key === key) state.active = null;
      } else if (operation === "sync") {
        if (message.entries.length) {
          const previous = state.documents[key];
          state.documents[key] = { tabId: sender.tab.id, frameId: sender.frameId, documentKey: message.documentKey,
            expires: now + config.topicRequestLeaseMs,
            entries: message.entries.map((entry) => ({ ...entry, order: previous?.entries.find((item) => item.id === entry.id)?.order ?? now })) };
        } else delete state.documents[key];
      } else if (operation === "result" || operation === "release" || operation === "start" || operation === "renew") {
        const active = state.active;
        if (!active || active.key !== key || active.token !== message.token) throw new Error("主题请求许可已过期");
        if (operation === "start") {
          if (active.started) throw new Error("主题请求许可已经启动");
          active.started = true;
          active.until = now + config.topicRequestLeaseMs;
          state.starts.push(now);
        } else if (operation === "renew") {
          active.until = now + config.topicRequestLeaseMs;
        } else if (operation === "result") {
          if (message.rateLimited) {
            state.failures += 1;
            const seconds = Number(message.retryAfter);
            const retryAt = seconds > 0 ? message.receivedAt + seconds * 1000 : Date.parse(message.retryAfter);
            state.until = Math.max(state.until, message.receivedAt + config.topicRequestCooldownMs * state.failures, Number.isFinite(retryAt) ? retryAt : 0);
          } else if (message.success) state.failures = 0;
        } else state.active = null;
      } else throw new Error("主题请求调度操作无效");

      let grant = null;
      let winner = null;
      if (operation === "sync" && !state.active && waitUntil() <= now) {
        const candidates = Object.entries(state.documents).flatMap(([owner, doc]) => doc.entries
          .filter((entry) => entry.canStart && entry.readyAt <= now).map((entry) => ({ ...entry, key: owner })));
        candidates.sort((a, b) => a.priority - b.priority || a.order - b.order);
        const next = candidates[0];
        winner = next?.key;
        if (next?.key === key) {
          grant = { token: crypto.randomUUID(), id: next.id, until: now + config.topicRequestLeaseMs };
          state.active = { ...grant, key, started: false };
          state.documents[key].entries = state.documents[key].entries.filter((entry) => entry.id !== next.id);
        }
      }
      await save();
      if (!state.active && (operation === "release" || operation === "detach" || (winner && winner !== key))) {
        await notify(key, waitUntil());
        await save();
      }
      const future = Object.values(state.documents).flatMap((doc) => [doc.expires, ...doc.entries.filter((entry) => entry.canStart && entry.readyAt > now).map((entry) => entry.readyAt)]);
      const deadlines = [waitUntil(), state.active?.until, ...future].filter((at) => at > now);
      return { ok: true, grant, until: state.until, waitUntil: waitUntil(), wakeAt: deadlines.length ? Math.min(...deadlines) : 0 };
    }

    const serialize = (task) => {
      const request = queue.then(task);
      queue = request.then(() => undefined, () => undefined);
      return request;
    };
    const handleMessage = (message, sender) => serialize(() => handle(message, sender));
    handleMessage.removeTab = (tabId) => serialize(async () => {
      await ready;
      for (const [key, doc] of Object.entries(state.documents)) {
        if (doc.tabId === tabId) delete state.documents[key];
      }
      if (state.active?.key.startsWith(`${tabId}:`)) state.active = null;
      await save();
      await notify(undefined, waitUntil());
      await save();
    });
    return handleMessage;
  }

  globalThis.BETTERLD_TOPIC_SCHEDULER = { createTopicScheduler };
})();
