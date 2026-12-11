(() => {
  "use strict";

  function createTopicRequests({ api, config, sendMessage, headers }) {
    const documentKey = crypto.randomUUID();
    const entries = new Map();
    const responses = new Map();
    const controllers = new Set();
    let active = null;
    let syncing = false;
    let dirty = false;
    let wakeTimer = 0;
    let cooldownUntil = 0;
    let waitingUntil = 0;
    let suspended = false;
    let bfcacheSuspended = false;

    function rejectEntry(entry, error) {
      entry?.onReject?.(error);
      entry?.reject(error);
    }

    function arm(at) {
      clearTimeout(wakeTimer);
      if (at) wakeTimer = setTimeout(drain, Math.max(0, at - Date.now()));
    }

    async function command(operation, extra = {}) {
      const result = await sendMessage({ type: "topic-schedule", documentKey, operation, ...extra });
      if (!result?.ok) throw new Error(result?.error || "主题请求调度失败");
      cooldownUntil = result.until;
      waitingUntil = result.waitUntil;
      return result;
    }

    async function execute(grant) {
      const entry = entries.get(grant.id);
      entries.delete(grant.id);
      active = grant;
      let renewal;
      try {
        if (suspended || !entry || !entry.isNeeded() || !entry.canStart() || entry.readyAt() > Date.now() || grant.until <= Date.now()) {
          if (entry?.isNeeded()) entries.set(grant.id, entry);
          else rejectEntry(entry, new DOMException("Topic request is no longer needed", "AbortError"));
          return;
        }
        await command("start", { token: grant.token });
        if (suspended) {
          if (entry.isNeeded()) entries.set(grant.id, entry);
          else rejectEntry(entry, new DOMException("Topic request is no longer needed", "AbortError"));
          return;
        }
        renewal = setInterval(() => {
          if (suspended) { clearInterval(renewal); return; }
          command("renew", { token: grant.token }).catch((error) => {
            clearInterval(renewal);
            for (const controller of controllers) controller.abort(error);
            console.error("[betterLD] topic request lease renewal failed", error);
          });
        }, config.topicRequestLeaseMs / 2);
        entry.resolve(await entry.task());
      } catch (error) {
        if (suspended && bfcacheSuspended && error?.name === "AbortError" && entry?.isNeeded()) {
          entries.set(grant.id, entry);
        } else {
          rejectEntry(entry, error);
        }
      } finally {
        clearInterval(renewal);
        try {
          if (!suspended) await command("release", { token: grant.token });
        } catch (error) {
          console.error("[betterLD] topic request release failed", error);
        }
        active = null;
        drain();
      }
    }

    async function drain() {
      dirty = true;
      if (syncing || suspended || active) return;
      syncing = true;
      try {
        while (dirty && !active && !suspended) {
          dirty = false;
          for (const [id, entry] of entries) {
            if (entry.isNeeded()) continue;
            entries.delete(id);
            rejectEntry(entry, new DOMException("Topic request is no longer needed", "AbortError"));
          }
          const result = await command("sync", { entries: [...entries].map(([id, entry]) => ({
            id, priority: entry.priority(), canStart: entry.canStart(), readyAt: entry.readyAt()
          })) });
          if (result.grant) {
            // 此调用在首个 await 前设置 active；同文档仍只有一个取数与投影任务。
            void execute(result.grant);
          } else arm(result.wakeAt);
        }
      } catch (error) {
        for (const entry of entries.values()) rejectEntry(entry, error);
        entries.clear();
        console.error("[betterLD] topic request scheduling failed", error);
      } finally {
        syncing = false;
      }
    }

    function schedule(task, isNeeded, priority = () => config.topicRequestPriority.body, canStart = () => true, readyAt = () => 0, onReject = null) {
      return new Promise((resolve, reject) => {
        entries.set(crypto.randomUUID(), { task, isNeeded, priority, canStart, readyAt, onReject, resolve, reject });
        drain();
      });
    }

    async function report(result) {
      if (!active) throw new Error("主题请求缺少活动许可");
      return command("result", { token: active.token, receivedAt: Date.now(), ...result });
    }

    async function fetchJson(url, label = "主题", signal) {
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      controllers.add(controller);
      const timer = setTimeout(() => controller.abort(new DOMException(`${label}请求超时，请重试`, "TimeoutError")), config.topicRequestTimeoutMs);
      try {
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store", headers, signal: controller.signal });
        const challenge = response.headers.get("cf-mitigated") === "challenge";
        if (challenge || response.status === 429) {
          const result = await report({ rateLimited: true, retryAfter: response.headers.get("Retry-After") });
          throw Object.assign(new Error(`${label}请求被站点${challenge ? "质询拦截" : "限流"}，已进入冷却`), { rateLimited: true, cooldownUntil: result.until });
        }
        if (!response.ok) throw new Error(`${label}请求失败（${response.status}）`);
        const data = await response.json();
        await report({ success: true });
        return data;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        controllers.delete(controller);
      }
    }

    function share(url, onStart = () => {}) {
      let request = responses.get(url);
      if (request?.fetchPromise) {
        onStart(request.startedAt);
        return request.fetchPromise;
      }
      if (!request) {
        request = { consumers: [], settled: false };
        responses.set(url, request);
      }
      request.startedAt = Date.now();
      request.fetchPromise = (async () => {
        onStart(request.startedAt);
        for (const consumer of request.consumers) if (consumer.isNeeded()) consumer.onStart(request.startedAt);
        return fetchJson(url);
      })().then((data) => {
        request.settled = true;
        request.resolve?.(data);
        return data;
      }, (error) => {
        if (bfcacheSuspended && error?.name === "AbortError") {
          request.fetchPromise = null;
          throw error;
        }
        request.settled = true;
        request.reject?.(error);
        throw error;
      }).finally(() => {
        if (responses.get(url) === request && request.settled) responses.delete(url);
      });
      return request.fetchPromise;
    }

    function request(url, isNeeded = () => true, onStart = () => {}, priority = config.topicRequestPriority.body) {
      const consumer = { isNeeded, onStart, priority };
      const existing = responses.get(url);
      if (existing && !existing.settled) {
        existing.consumers.push(consumer);
        if (existing.startedAt && isNeeded()) onStart(existing.startedAt);
        drain();
        return existing.promise || existing.fetchPromise;
      }
      const pending = { consumers: [consumer], settled: false, fetchPromise: null };
      pending.promise = new Promise((resolve, reject) => Object.assign(pending, { resolve, reject }));
      responses.set(url, pending);
      const failPending = (error) => {
        if (pending.settled) return;
        pending.settled = true;
        if (responses.get(url) === pending) responses.delete(url);
        pending.reject(error);
      };
      schedule(() => share(url), () => !pending.settled && pending.consumers.some((entry) => entry.isNeeded()),
        () => Math.min(...pending.consumers.filter((entry) => entry.isNeeded()).map((entry) => entry.priority)),
        undefined, undefined, failPending).catch(failPending);
      return pending.promise;
    }

    api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== "topic-schedule-wake" || message.documentKey !== documentKey) return;
      sendResponse({ ok: true });
      if (message.wakeAt > Date.now()) arm(message.wakeAt);
      else drain();
    });
    api.storage.onChanged.addListener((changes, area) => {
      const change = changes[config.topicRequestCooldownStorageKey];
      if (area === "local" && change) {
        cooldownUntil = typeof change.newValue === "number" ? change.newValue : change.newValue?.until || 0;
      }
    });
    window.addEventListener("pagehide", (event) => {
      suspended = true;
      bfcacheSuspended = event?.persisted === true;
      clearTimeout(wakeTimer);
      for (const controller of controllers) controller.abort(new DOMException("Page is leaving", "AbortError"));
      command("detach").catch((error) => console.debug("[betterLD] topic request unload", error.message));
    });
    window.addEventListener("pageshow", () => { suspended = false; bfcacheSuspended = false; drain(); });
    document.addEventListener("visibilitychange", drain);
    return Object.freeze({ schedule, drain, fetchJson, share, request, report,
      waitUntil: () => Math.max(waitingUntil, cooldownUntil), cooldownUntil: () => cooldownUntil });
  }

  globalThis.BETTERLD_TOPIC_REQUESTS = { createTopicRequests };
})();
