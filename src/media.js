(() => {
  "use strict";

  // 原帖、树状回复、Boost 与插件预览共用按 document 建立的同一个观察器：
  // 媒体只按真实 DOM 处理，不依赖树状回复的 cooked 挂载事件（那只覆盖插件自己渲染的树）。
  const config = globalThis.BETTERLD_CONFIG;
  if (!config?.media) {
    throw new Error("betterLD media configuration is unavailable");
  }
  const media = config.media;
  const animatedAvatarPattern = new RegExp(media.animatedAvatarPattern, "i");
  const avatarSelector = 'img[src*="/user_avatar/"], img[src*="/letter_avatar/"]';
  const userAvatarPathPattern = /^\/user_avatar\/[^/]+\/([^/]+)\/(\d+)\//;
  const letterAvatarPathPattern = /^\/letter_avatar\/([^/]+)\/(\d+)\//;
  const proxyAvatarPathPattern = /^\/letter_avatar_proxy\/v4\/letter\/[^/]+\/[^/]+\/(\d+)\./;
  const mediaSelector = "video, iframe";
  const observedSelector = "video, iframe, img";
  const lazySelector = ".lazy-video, .lazy-iframe";
  const authorHostSelector = ".topic-avatar, .post-avatar";
  const quotedSelector = ".cooked, .discourse-boosts, blockquote, .quote";
  // avatarIdentity 读取的身份来源属性：原站复用节点换人时可能只改宿主不改图片地址，变化后重新登记其下头像。
  const avatarIdentityAttributes = ["data-user-card", "data-username", "data-user-id"];
  // 宿主身份与头像地址分属两人：原站复用节点换人的中间态，两边一致前不登记、不写回。
  const conflictedIdentity = Object.freeze({ conflict: true });

  // 用户手势只授权它实际点到的播放器或懒加载宿主，不做全局一次性放行。
  const manualNodes = new WeakSet();
  let manualHosts = [];
  let addedNodes = new Set();
  let changedNodes = new Set();
  // 被改过属性的节点（节点移除后就地清理，避免 Map 随长时间驻留增长）。
  const changes = new Map();
  // 只就地说明边界的节点：原站头像动图没有静态资源、开关启用前已加载的跨域嵌入。
  const notes = new Map();
  const identities = new Map();
  const resolved = new Map();
  const requested = new Map();
  let observer = null;
  let scanTimer = 0;
  let resolveAvatars = null;
  let resolving = false;
  let resolveAgain = false;
  let avatarRevision = 0;
  let flags = { autoplay: false, avatars: false };

  function prune() {
    for (const node of changes.keys()) {
      if (!node.isConnected) changes.delete(node);
    }
    for (const node of notes.keys()) {
      if (!node.isConnected) notes.delete(node);
    }
    for (const node of identities.keys()) {
      if (!node.isConnected) identities.delete(node);
    }
    if (manualHosts.length) {
      const now = Date.now();
      manualHosts = manualHosts.filter((entry) => now - entry.at < media.manualActivationWindowMs && entry.host.isConnected);
    }
  }

  function manuallyStarted(node) {
    if (manualNodes.has(node)) {
      return true;
    }
    if (!manualHosts.length) return false;
    const now = Date.now();
    return manualHosts.some((entry) => now - entry.at < media.manualActivationWindowMs
      && (entry.host === node.parentElement || entry.host.contains(node)));
  }

  function markManual(event) {
    if (!event.isTrusted || !(event.target instanceof Element)) {
      return;
    }
    const lazy = event.target.closest(lazySelector);
    if (lazy?.parentElement) {
      manualHosts.push({ host: lazy.parentElement, at: Date.now() });
    }
    const node = event.target.closest(mediaSelector);
    if (node) {
      manualNodes.add(node);
    }
  }

  function newlyMounted(node, added) {
    if (!added?.size) return false;
    if (added.size === 1) return added.values().next().value.contains(node);
    // 批次只保存元素，包含当前播放器的新增根必在它当前的祖先链上。
    for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
      if (added.has(ancestor)) return true;
    }
    return false;
  }

  // 只去掉已取证的嵌入平台上的 autoplay 参数；未知播放器保持原样，不猜参数名。
  function withoutAutoplayParam(frame) {
    const raw = frame.getAttribute("src");
    if (!raw) {
      return null;
    }
    let url;
    try {
      url = new URL(raw, location.href);
    } catch (error) {
      console.warn("[betterLD] 嵌入播放器地址无法解析", raw, error);
      return null;
    }
    if (!media.embedAutoplayHosts.includes(url.hostname) || !url.searchParams.has(media.embedAutoplayParam)) {
      return null;
    }
    if (!/^(?:1|true)$/i.test(url.searchParams.get(media.embedAutoplayParam))) {
      return null;
    }
    url.searchParams.delete(media.embedAutoplayParam);
    return url.href;
  }

  function noteBoundary(node, kind, title) {
    const note = notes.get(node);
    const currentTitle = node.getAttribute("title");
    const src = node.getAttribute("src") || "";
    if (!note) {
      notes.set(node, { kind, title: currentTitle, src, applied: title });
    } else {
      // 原站在说明期间改写过提示时，以改写后的值作为撤销目标。
      if (currentTitle !== note.applied) note.title = currentTitle;
      note.src = src;
      note.applied = title;
    }
    if (node.title !== title) {
      node.title = title;
    }
  }

  // 只撤销扩展仍持有的提示：原站已改写 title 时保留原站当前值。
  function releaseNote(node, note) {
    notes.delete(node);
    if (!node.isConnected || node.getAttribute("title") !== note.applied) {
      return;
    }
    if (note.title === null) {
      node.removeAttribute("title");
    } else {
      node.setAttribute("title", note.title);
    }
  }

  function clearNote(node) {
    const note = notes.get(node);
    if (note) releaseNote(node, note);
  }

  function applyAutoplay(candidates, added) {
    candidates.filter((node) => node.matches("video")).forEach((video) => {
      const autoplay = video.getAttribute("autoplay");
      // 懒加载占位符与用户手势创建出来的播放器属于手动启动，不拦截。
      if (autoplay === null || video.closest(lazySelector) || manuallyStarted(video)) {
        return;
      }
      if (!changes.has(video)) {
        changes.set(video, { kind: "autoplay", autoplay, src: null, srcset: null, applied: null });
      }
      // 脚本可能在挂载后把 autoplay 加回来：属性变化时再去一次，手动许可过的播放不暂停。
      video.removeAttribute("autoplay");
      video.dataset.betterldAutoplayBlocked = "true";
      if (!video.paused && !video.ended) {
        video.pause();
      }
    });
    candidates.filter((node) => node.matches("iframe[src]")).forEach((frame) => {
      if (changes.has(frame) || notes.has(frame) || frame.closest(lazySelector) || manuallyStarted(frame)) {
        return;
      }
      const next = withoutAutoplayParam(frame);
      if (!next) {
        return;
      }
      // 只在节点初次挂载时改一次地址；开关启用前就已加载的嵌入改地址会重建正在播放的播放器。
      // 尚未被 debounce 扫描消费的待处理新增节点同样算初次挂载。
      if (!newlyMounted(frame, added) && !newlyMounted(frame, addedNodes)) {
        noteBoundary(frame, "embed", media.embedBoundaryTitle);
        return;
      }
      changes.set(frame, { kind: "autoplay", autoplay: null, src: null, srcset: null, applied: null });
      frame.setAttribute("src", next);
    });
  }

  function animatedAvatar(image) {
    return animatedAvatarPattern.test(image.getAttribute("src") || "")
      || animatedAvatarPattern.test(image.getAttribute("srcset") || "");
  }

  function parseAvatarPath(src) {
    if (!src) {
      return null;
    }
    let pathname;
    try {
      pathname = new URL(src, location.href).pathname;
    } catch (error) {
      console.warn("[betterLD] 头像地址无法解析", src, error);
      return null;
    }
    const user = pathname.match(userAvatarPathPattern);
    if (user) {
      return { username: decodeURIComponent(user[1]), size: Number(user[2]) };
    }
    const letter = pathname.match(letterAvatarPathPattern);
    if (letter) {
      return { username: decodeURIComponent(letter[1]), size: Number(letter[2]) };
    }
    const proxy = pathname.match(proxyAvatarPathPattern);
    return proxy ? { username: "", size: Number(proxy[1]) } : null;
  }

  function avatarSize(image, parsed) {
    if (parsed?.size) {
      return parsed.size;
    }
    const width = Number.parseInt(image.getAttribute("width") || "", 10);
    return Number.isInteger(width) && width > 0 ? width : 0;
  }

  // 身份顺序：最近的 user-card / 引用用户名，其次头像地址里的用户名，最后才是帖子直属作者宿主。
  // 引用与 Boost 里的头像不套用所属 article 的 user-id，否则会把别人替成楼主。
  function avatarIdentity(image) {
    const named = (image.closest("[data-user-card]")?.getAttribute("data-user-card")
      || image.closest("[data-username]")?.getAttribute("data-username")
      || "").trim();
    const parsed = parseAvatarPath(image.getAttribute("src") || "");
    if (named) {
      if (parsed?.username && parsed.username.toLowerCase() !== named.toLowerCase()) {
        return conflictedIdentity;
      }
      return { username: named, size: avatarSize(image, parsed) };
    }
    if (parsed?.username) {
      return { username: parsed.username, size: avatarSize(image, parsed) };
    }
    const article = image.closest("article[data-user-id]");
    const userId = Number(article?.dataset.userId);
    if (Number.isSafeInteger(userId) && userId > 0 && image.closest(authorHostSelector) && !image.closest(quotedSelector)) {
      return { userId, size: avatarSize(image, parsed) };
    }
    return null;
  }

  function noteUnmapped(image, reason = "") {
    const title = reason ? `${media.avatarUnmappedTitle}（${reason}）` : media.avatarUnmappedTitle;
    noteBoundary(image, "avatar", title);
    // 说明按地址与身份去重：只换宿主身份时也要重新识别。
    notes.get(image).identity = avatarKey(image);
  }

  // 原站会复用同一图片节点换人：登记时记下身份与原站 src/srcset，异步结果写回前逐项核对。
  // 返回 null 表示无法识别，返回 conflictedIdentity 表示宿主与地址暂不一致。
  function avatarSnapshot(image) {
    const identity = avatarIdentity(image);
    if (identity?.conflict) {
      return identity;
    }
    if (!identity?.size) {
      return null;
    }
    const key = identity.username ? `u:${identity.username}` : `id:${identity.userId}`;
    return {
      key,
      username: identity.username || "",
      userId: identity.userId || 0,
      size: identity.size,
      cacheKey: `${key}|${identity.size}`,
      src: image.getAttribute("src") || "",
      srcset: image.getAttribute("srcset")
    };
  }

  function avatarKey(image) {
    const identity = avatarSnapshot(image);
    return identity?.conflict ? "conflict" : identity?.cacheKey || "";
  }

  function sameAvatarSnapshot(image, identity) {
    if (!image.isConnected) {
      return false;
    }
    const current = avatarSnapshot(image);
    return current?.cacheKey === identity.cacheKey && current.src === identity.src && current.srcset === identity.srcset;
  }

  // 只登记当前仍是动图的节点；命中缓存直接写回，否则等待批量解析。
  function registerAvatar(image) {
    if (!animatedAvatar(image)) {
      return;
    }
    const identity = avatarSnapshot(image);
    if (identity?.conflict) {
      // 等身份属性或地址变化后重新登记；换人前的说明不留在当前节点上。
      clearNote(image);
      return;
    }
    if (!identity) {
      noteUnmapped(image);
      return;
    }
    if (resolved.has(identity.cacheKey)) {
      writeStaticAvatar(image, resolved.get(identity.cacheKey));
      return;
    }
    identities.set(image, identity);
  }

  function writeStaticAvatar(image, url) {
    const current = image.getAttribute("src") || "";
    if (!url || url === current) {
      noteUnmapped(image);
      return;
    }
    changes.set(image, { kind: "avatar", autoplay: null, src: current, srcset: image.getAttribute("srcset"), applied: url });
    if (image.hasAttribute("srcset")) {
      image.removeAttribute("srcset");
    }
    image.setAttribute("src", url);
    clearNote(image);
  }

  async function resolvePending() {
    if (!flags.avatars || !resolveAvatars) return;
    if (resolving) {
      resolveAgain = true;
      return;
    }
    resolveAgain = false;
    const pairs = new Map();
    const now = Date.now();
    // 身份来源可能在不改图片地址时换人（如作者宿主复用），发请求前按当前节点重新登记。
    for (const [image, identity] of [...identities]) {
      if (sameAvatarSnapshot(image, identity)) continue;
      identities.delete(image);
      if (image.isConnected) registerAvatar(image);
    }
    for (const [image, identity] of [...identities]) {
      if (resolved.has(identity.cacheKey)) {
        identities.delete(image);
        writeStaticAvatar(image, resolved.get(identity.cacheKey));
        continue;
      }
      const lastRequested = requested.get(identity.cacheKey);
      if (lastRequested && now - lastRequested < media.missingRetryMs) {
        continue;
      }
      requested.set(identity.cacheKey, now);
      pairs.set(identity.cacheKey, { key: identity.key, username: identity.username, userId: identity.userId, size: identity.size });
    }
    if (!pairs.size) {
      return;
    }
    resolving = true;
    const revision = avatarRevision;
    let payload = null;
    let failure = "";
    try {
      payload = await resolveAvatars([...pairs.values()]);
    } catch (error) {
      failure = error.message;
      console.error("[betterLD] 静态头像数据读取失败", error);
    }
    resolving = false;
    // 开关关闭或身份来源失效后，旧批次只释放在途状态。
    if (flags.avatars && revision === avatarRevision) {
      // 缺失仍按 requested/missingRetryMs 限速；这里只结算本批身份。
      for (const cacheKey of pairs.keys()) {
        const url = payload?.urls?.[cacheKey];
        if (url) resolved.set(cacheKey, url);
      }
      for (const [image, identity] of [...identities]) {
        if (!pairs.has(identity.cacheKey)) continue;
        // 在途期间节点被复用或移除：旧身份的结果和失败说明都不落到当前节点，改按当前状态重新登记。
        if (!sameAvatarSnapshot(image, identity)) {
          identities.delete(image);
          if (image.isConnected) {
            registerAvatar(image);
            resolveAgain = true;
          }
          continue;
        }
        if (!resolved.has(identity.cacheKey)) {
          noteUnmapped(image, failure);
          continue;
        }
        identities.delete(image);
        writeStaticAvatar(image, resolved.get(identity.cacheKey));
      }
    }
    // 在途扫描留下的候选由同一解析器续处理，失败批次也能推进新身份。
    if (resolveAgain) resolvePending();
  }

  function applyAvatars(candidates) {
    if (!resolveAvatars) {
      return;
    }
    candidates.filter((node) => node.matches(avatarSelector)).forEach((image) => {
      const current = image.getAttribute("src") || "";
      const record = changes.get(image);
      if (record) {
        // 本模块写入的静态地址仍生效时不重复处理。
        if (record.applied === current) {
          return;
        }
        // 原站改写了地址（含复用节点换人）：扩展不再持有这些属性，按新地址重新登记。
        changes.delete(image);
      }
      const note = notes.get(image);
      if (note?.src === current && note.identity === avatarKey(image)) {
        // 已就地说明过且原站没有换地址或身份，不重复识别。
        return;
      }
      const pending = identities.get(image);
      if (pending && sameAvatarSnapshot(image, pending)) {
        return;
      }
      identities.delete(image);
      registerAvatar(image);
    });
    resolvePending();
  }

  function scan(added = new Set(), roots = [document]) {
    prune();
    const candidates = new Set();
    for (const root of roots) {
      if (!root.isConnected) continue;
      if (root instanceof Element && root.matches(observedSelector)) candidates.add(root);
      for (const node of root.querySelectorAll(observedSelector)) candidates.add(node);
    }
    const nodes = [...candidates];
    if (flags.autoplay) {
      applyAutoplay(nodes, added);
    }
    if (flags.avatars) {
      applyAvatars(nodes);
    }
  }

  function scheduleScan() {
    if (scanTimer) {
      return;
    }
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      const added = addedNodes;
      const changed = changedNodes;
      addedNodes = new Set();
      changedNodes = new Set();
      scan(added, new Set([...added, ...changed]));
    }, media.observerDebounceMs);
  }

  function startObserver() {
    if (observer) {
      return;
    }
    observer = new MutationObserver((records) => {
      let touched = false;
      for (const record of records) {
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node instanceof Element && (node.matches(observedSelector) || node.querySelector(observedSelector))) {
              addedNodes.add(node);
              touched = true;
            }
          }
        } else if (!touched) {
          const target = record.target instanceof Element ? record.target : record.target.parentElement;
          touched = Boolean(target?.matches(observedSelector));
        }
        if (record.target instanceof Element && record.target.matches(observedSelector)) {
          changedNodes.add(record.target);
          touched = true;
        } else if (flags.avatars && record.type === "attributes" && avatarIdentityAttributes.includes(record.attributeName)
          // 页面同步会以原值重写身份属性，值未变时不重扫。
          && record.oldValue !== record.target.getAttribute(record.attributeName)) {
          for (const image of record.target.querySelectorAll(avatarSelector)) {
            changedNodes.add(image);
            touched = true;
          }
        }
      }
      // 只对媒体相关变化排一次扫描；插件自己写入的节点靠幂等标记收敛。
      if (touched) {
        scheduleScan();
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["src", "srcset", "autoplay", ...avatarIdentityAttributes]
    });
    document.addEventListener("pointerdown", markManual, true);
    document.addEventListener("keydown", markManual, true);
  }

  function restoreChanges(kind = "") {
    for (const [node, record] of [...changes]) {
      if (kind && record.kind !== kind) {
        continue;
      }
      changes.delete(node);
      if (!node.isConnected) {
        continue;
      }
      if (record.kind === "avatar") {
        restoreAvatar(node, record);
        continue;
      }
      if (record.autoplay !== null) {
        node.setAttribute("autoplay", record.autoplay);
      }
      if (record.src !== null) {
        node.setAttribute("src", record.src);
      }
      if (record.srcset !== null) {
        node.setAttribute("srcset", record.srcset);
      }
      // 改过地址的嵌入不写回原 src：带着 autoplay 参数重新加载会立刻开播，只有此后新挂载的嵌入回到默认行为。
      delete node.dataset.betterldAutoplayBlocked;
    }
    for (const [node, note] of [...notes]) {
      if (kind && note.kind !== kind) {
        continue;
      }
      releaseNote(node, note);
    }
  }

  // 只撤销扩展仍持有的属性：原站已改写 src（含复用节点换人）时不写回旧地址，
  // srcset 也只在仍被本模块移除时恢复，避免旧用户的候选图压过原站新地址。
  function restoreAvatar(image, record) {
    if (image.getAttribute("src") !== record.applied) {
      return;
    }
    image.setAttribute("src", record.src);
    if (record.srcset !== null && !image.hasAttribute("srcset")) {
      image.setAttribute("srcset", record.srcset);
    }
  }

  function teardown() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    document.removeEventListener("pointerdown", markManual, true);
    document.removeEventListener("keydown", markManual, true);
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = 0;
    }
    restoreChanges();
    addedNodes = new Set();
    changedNodes = new Set();
    manualHosts = [];
    identities.clear();
    resolved.clear();
    requested.clear();
    resolveAgain = false;
  }

  function sync(nextFlags) {
    const next = { autoplay: nextFlags?.autoplay === true, avatars: nextFlags?.avatars === true };
    if (flags.avatars && !next.avatars) {
      avatarRevision += 1;
      restoreChanges("avatar");
      identities.clear();
      resolved.clear();
      requested.clear();
    }
    if (flags.autoplay && !next.autoplay) {
      restoreChanges("autoplay");
    }
    flags = next;
    if (!flags.autoplay && !flags.avatars) {
      if (observer || changes.size || notes.size) {
        teardown();
      }
      return;
    }
    startObserver();
    scan();
  }

  // 原站用户卡片等新身份来源出现后重算一次，不必等下一次自然刷新。
  function invalidate() {
    avatarRevision += 1;
    resolved.clear();
    requested.clear();
    for (const [node, note] of [...notes]) {
      if (note.kind === "avatar") {
        clearNote(node);
      }
    }
    scan();
  }

  globalThis.BETTERLD_MEDIA = Object.freeze({
    setAvatarResolver(resolver) {
      resolveAvatars = typeof resolver === "function" ? resolver : null;
    },
    sync,
    invalidate
  });
})();
