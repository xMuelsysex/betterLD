(() => {
  "use strict";

  const bridgeChannel = document.currentScript?.dataset.betterldChannel || "";
  if (document.currentScript) {
    delete document.currentScript.dataset.betterldChannel;
  }
  if (!bridgeChannel) {
    return;
  }
  if (typeof window.require !== "function") {
    document.currentScript.dataset.betterldUnavailable = "true";
    return;
  }
  const bridgeEvent = (name) => `betterld:${bridgeChannel}:${name}`;

  // 仅在页面上下文调用原站模型：原站的 MessageBus 和分页仍由 Discourse 管理，
  // 列表主题与主题回复都直接读 Discourse 自己已经下载好的模型，避免同一份数据再请求一遍。
  let pending = null;
  let pendingHref = "";
  let replyTopicId = "";
  let replyTopicSnapshot = null;
  let replyPostSnapshots = new Map();
  let floorTimeline = null;
  const replyAuthors = new Map();
  const postFields = ["id", "post_number", "reply_to_post_number", "user_id", "username", "name", "avatar_template", "user_title", "user_signature", "badges_granted", "title_is_group", "primary_group_name", "flair_name", "flair_url", "flair_bg_color", "flair_color", "flair_group_id", "admin", "moderator", "trust_level", "user_cakedate", "created_at", "updated_at", "cooked", "post_url", "can_boost", "can_accept_answer", "accepted_answer", "topic_accepted_answer", "reactions", "reaction_users_count", "current_user_reaction", "actions_summary", "polls", "polls_votes", "link_counts", "post_type", "action_code", "action_code_who", "action_code_path", "reply_count", "hidden", "cooked_hidden", "can_see_hidden_post", "deleted_post_placeholder", "deleted_by", "read", "deleted_at", "user_deleted", "can_edit", "can_delete", "can_recover", "can_permanently_delete", "can_wiki", "wiki", "locked", "bookmarked", "bookmark_id", "bookmark_name", "bookmark_reminder_at", "bookmark_auto_delete_preference", "reviewable_id", "reviewable_score_count", "reviewable_score_pending_count", "can_localize_post", "can_localize_topic", "can_localize_content", "post_localizations_count", "language", "locale", "is_localized", "can_assign", "assigned_to_user", "assigned_to_group", "assignment_status", "assignment_note"];
  const boostFields = ["id", "cooked", "can_delete", "can_flag", "available_flags", "user_flag_status"];
  const boostUserFields = ["id", "username", "name", "avatar_template"];

  // 树内的正文、操作、回复与 Boost 共用原站 identityMap：树已登记而原站尚未载入的楼层在这里创建并 storePost，
  // 之后一律用 findLoadedPost 取同一模型，既不重复 HTTP find，也不让旧载荷新建一份覆盖新模型。
  const treeRegisteredPostIds = new Set();
  const treeRevealedIgnoredIds = new Set();
  let treeRegisteredTopicId = '';

  function postFieldValues(post, presentOnly = false) {
    const values = {};
    for (const key of postFields) {
      if (!presentOnly || key in post) values[key] = post[key];
    }
    return values;
  }

  function treePostAttributes(topic, data) {
    // 桥接投影包含 getter-only 权限值；模型只接收帖子字段，权限由原站自行计算。
    const values = postFieldValues(data, true);
    if ("boosts" in data) values.boosts = data.boosts;
    values.topic_id = topic.id;
    values.topic = topic;
    return values;
  }

  function createTreePost(owner, topic, data) {
    const post = topic.postStream.storePost(owner.lookup("service:store").createRecord("post", treePostAttributes(topic, data)));
    treeRegisteredPostIds.add(String(post.id));
    return post;
  }

  function registerTreePosts(owner, topic, posts) {
    if (treeRegisteredTopicId !== String(topic.id)) {
      treeRegisteredTopicId = String(topic.id);
      treeRegisteredPostIds.clear();
      treeRevealedIgnoredIds.clear();
    }
    for (const data of posts || []) {
      if (!Number.isInteger(data?.id) || !Number.isInteger(data.post_number) || (data.topic_id !== undefined && String(data.topic_id) !== String(topic.id))) throw new Error('楼层身份与当前主题不匹配');
      treeRegisteredPostIds.add(String(data.id));
      if (!topic.postStream.findLoadedPost(data.id)) createTreePost(owner, topic, data);
    }
  }

  // 嵌入的 Boost 正文不是帖子，保持独立模型，不登记进 identityMap。
  // ownsPost 只表示组件自己创建、必须自己销毁的模型：已登记进 identityMap 的楼层由原站管理，释放时不销毁。
  function createEmbeddedTreePost(owner, topic, data) {
    // Ember 销毁时也会回调实例 destroy；临时模型必须在创建时排除 Discourse 的删帖方法。
    const destroy = window.require("@ember/object").default.prototype.destroy;
    const post = owner.factoryFor("model:post").create({ ...treePostAttributes(topic, data), destroy });
    return { post, ownsPost: true };
  }

  // 普通楼层只按 postId 取已登记的原站模型：树注册阶段已经建好，这里缺失就是挂载协议被破坏，明确报错。
  function resolveTreePost(topic, postId) {
    const loaded = topic.postStream.findLoadedPost(postId);
    if (!loaded) throw new Error(`楼层 #${postId} 尚未登记进原站模型`);
    treeRegisteredPostIds.add(String(postId));
    return { post: loaded, ownsPost: false };
  }

  // 权限与忽略列表只来自原站模型：桥一次投影给内容脚本，内容脚本不自己推断登录与发帖权限。
  function replyTreeContext(owner, topic) {
    const currentUser = owner.lookup("service:current-user");
    return {
      currentUserId: currentUser?.id ?? null,
      canCreatePost: Boolean(topic.details?.can_create_post),
      hasAcceptedAnswers: Boolean(topic.accepted_answers?.length),
      ignoredUsernames: [...(currentUser?.ignored_users || [])],
      revealedIgnoredIds: [...treeRevealedIgnoredIds]
    };
  }

  function jumpReply(postNumber, postId, requestId, returnToTree) {
    document.dispatchEvent(new CustomEvent(bridgeEvent("reply-jump"), {
      detail: JSON.stringify({ topicId: replyTopicId, postNumber, postId, requestId, returnToTree })
    }));
  }

  function resetFloorTimeline() {
    if (!floorTimeline) return;
    clearTimeout(floorTimeline.timer);
    floorTimeline.host.classList.remove("betterld-floor-timeline-active");
    floorTimeline.element.remove();
    floorTimeline = null;
  }

  function renderFloorTotal(timeline) {
    const total = `/ ${timeline.totalPosts}`;
    if (timeline.total.textContent !== total) timeline.total.textContent = total;
    const size = Math.max(String(timeline.lastFloor).length, timeline.numberInput.value.length);
    if (timeline.numberInput.size !== size) timeline.numberInput.size = size;
  }

  function floorTimelineTarget(timeline, index) {
    const stream = timeline.topic.postStream;
    if (stream.isMegaTopic) return { index, floor: index };
    const postId = stream.stream[index - 1];
    const post = stream.findLoadedPost(postId);
    return { index, postId, floor: post?.post_number, post };
  }

  function floorTimelineLocation(timeline, floor, postId) {
    const stream = timeline.topic.postStream;
    if (stream.isMegaTopic && postId == null) return { index: floor };
    const post = postId != null ? stream.findLoadedPost(postId) : stream.loadedPosts.find((entry) => entry.post_number === floor);
    // 缓存可含流外上下文，序位始终从当前流读取。
    const index = stream.isMegaTopic ? floor : stream.stream.indexOf(postId ?? post?.id) + 1;
    return { index, post };
  }

  function floorAtTimelinePosition(timeline) {
    // 区间边界归较小序位；按存量流选择身份，不在已删除的楼号间插值。
    return floorTimelineTarget(timeline, Math.max(1, Math.ceil(timeline.input.valueAsNumber * timeline.totalPosts)));
  }

  function floorTimelineDate(timeline, floor, index, post) {
    const stream = timeline.topic.postStream;
    // loadedPosts覆盖原帖分页和树已登记的identityMap模型，翻页后仍读同一楼层身份。
    if (!post && floor != null) post = stream.loadedPosts.find((entry) => entry.post_number === floor);
    let date = post?.created_at ? new Date(post.created_at) : null;
    if (!date) {
      // 原站日期表按当前流的轨道进度编码，不是实际楼号；删楼不应使整段预览消失。
      const daysAgo = stream.closestDaysAgoFor(index);
      if (typeof daysAgo === "number" && Number.isFinite(daysAgo) && daysAgo >= 0) {
        date = new Date();
        date.setDate(date.getDate() - daysAgo);
      }
    }
    const title = date ? (post?.created_at ? "楼层发布时间" : "原站时间轴进度分组日期，非该楼精确发布时间") : "";
    if (timeline.date.title !== title) timeline.date.title = title;
    if (!date) return "";
    return window.require("discourse/components/topic-timeline/container").timelineDate(date);
  }

  function renderFloorTimeline(timeline, floor, position, location = floorTimelineLocation(timeline, floor)) {
    const { index, post } = location;
    if (position === undefined) position = index > 0 && timeline.totalPosts > 1 ? (index - 1) / (timeline.totalPosts - 1) : 0;
    const value = floor ? String(floor) : "";
    if (timeline.input.valueAsNumber !== position) timeline.input.value = String(position);
    // 聚焦编辑或保留非法输入时不重写楼号输入，避免吞掉用户键入的内容。
    if (!timeline.numberEditing && !timeline.numberDirty && !timeline.numberError && timeline.numberInput.value !== value) timeline.numberInput.value = value;
    renderFloorTotal(timeline);
    const progressNumber = index > 0 ? String(index) : "—";
    if (timeline.current.textContent !== progressNumber) timeline.current.textContent = progressNumber;
    const title = index < 1 ? "当前楼层不在此回复流中，点击输入实际楼号跳转"
      : floor ? `实际楼号 #${floor}，点击输入楼号跳转` : `第 ${index} 条回复，实际楼号将在加载后显示`;
    if (timeline.current.title !== title) timeline.current.title = title;
    const label = `${progressNumber} / ${timeline.totalPosts}${floor ? `，实际楼号 #${floor}` : ""}`;
    if (timeline.input.getAttribute("aria-valuetext") !== label) timeline.input.setAttribute("aria-valuetext", label);
    if (index > 0) {
      if (timeline.input.getAttribute("aria-valuenow") !== progressNumber) timeline.input.setAttribute("aria-valuenow", progressNumber);
    } else timeline.input.removeAttribute("aria-valuenow");
    const date = index > 0 ? floorTimelineDate(timeline, floor, index, post) : "";
    if (timeline.date.textContent !== date) timeline.date.textContent = date;
    if (index < 1 && timeline.date.title) timeline.date.title = "";
    if (timeline.date.hidden !== !date) timeline.date.hidden = !date;
    const progress = String(position);
    if (timeline.element.style.getPropertyValue("--betterld-floor-progress") !== progress) timeline.element.style.setProperty("--betterld-floor-progress", progress);
  }

  function armFloorJumpTimeout(timeline, delay) {
    clearTimeout(timeline.timer);
    const { requestId, target } = timeline.pending;
    timeline.timer = setTimeout(() => {
      if (floorTimeline === timeline && timeline.pending?.requestId === requestId) {
        finishFloorJump(timeline, timeline.floor, `${target ? `#${target}` : "所选回复"} 跳转未完成，请重试。`);
      }
    }, delay);
  }

  // 只接受 trim 后的纯 ASCII 数字楼号：非法输入不夹取、不兜底，交回用户重新输入。
  function parseFloorInput(value, lastFloor) {
    const text = value.trim();
    if (!/^[0-9]+$/.test(text)) return null;
    const floor = Number(text);
    return Number.isSafeInteger(floor) && floor >= 1 && floor <= lastFloor ? floor : null;
  }

  function clearFloorNumberError(timeline) {
    if (timeline.numberError && timeline.status.textContent === timeline.numberError) timeline.status.textContent = "";
    timeline.numberError = "";
    timeline.numberInput.removeAttribute("aria-invalid");
  }

  function closeFloorNumberEditor(timeline) {
    timeline.numberInput.hidden = true;
    timeline.current.hidden = false;
    timeline.numberEditing = false;
    timeline.numberDirty = false;
  }

  function streamIncludesPost(ids, postId, index) {
    // 筛选或删楼可能改变序位，每次用当前流核对帖子身份。
    if (Number.isInteger(index) && index >= 0 && index < ids.length && ids[index] === postId) return true;
    return ids.includes(postId);
  }

  function floorJumpInvalidation(timeline) {
    const { pending } = timeline;
    const stream = timeline.topic.postStream;
    if (pending.filter !== stream.filter || JSON.stringify(pending.userFilters) !== JSON.stringify(stream.userFilters)
      || (pending.postId && !streamIncludesPost(stream.stream, pending.postId, pending.index - 1))) {
      return "阅读范围已改变或目标回复已移除，请重新选择。";
    }
    return "";
  }

  function requestFloorJump(timeline, { floor: target, postId, index, returnToTree = false }) {
    if (timeline.pending) return;
    clearFloorNumberError(timeline);
    timeline.editing = false;
    timeline.numberDirty = false;
    timeline.status.textContent = "";
    timeline.preview = null;
    if (postId && !streamIncludesPost(timeline.topic.postStream.stream, postId, index - 1)) {
      finishFloorJump(timeline, timeline.floor, "目标回复已不在当前阅读范围，请重新选择。");
      return;
    }
    if (target === timeline.floor && !postId && !timeline.active && !returnToTree) {
      closeFloorNumberEditor(timeline);
      renderFloorTimeline(timeline, timeline.floor);
      return;
    }
    const requestId = crypto.randomUUID();
    timeline.pending = { requestId, target, postId, index, returnToTree, filter: timeline.topic.postStream.filter, userFilters: [...timeline.topic.postStream.userFilters] };
    timeline.input.disabled = true;
    timeline.numberInput.disabled = true;
    timeline.current.disabled = true;
    timeline.status.textContent = target ? `正在前往 #${target}…` : "正在前往所选回复…";
    armFloorJumpTimeout(timeline, timeline.timeoutMs);
    if (timeline.active || returnToTree) {
      jumpReply(target, postId, requestId, returnToTree);
    } else {
      try {
        const navigation = target
          ? discourseUrl.routeTo(`/t/topic/${timeline.topicId}/${target}`)
          : window.Discourse.__container__.lookup("controller:topic").jumpToPostId(postId);
        Promise.resolve(navigation).catch((error) => {
          if (floorTimeline === timeline && timeline.pending?.requestId === requestId) {
            finishFloorJump(timeline, timeline.floor, `楼层跳转失败：${error.message}`);
          }
        });
      } catch (error) {
        finishFloorJump(timeline, timeline.floor, `楼层跳转失败：${error.message}`);
      }
    }
  }

  function finishFloorJump(timeline, floor, error = "") {
    clearTimeout(timeline.timer);
    timeline.pending = null;
    timeline.preview = null;
    timeline.input.disabled = timeline.totalPosts === 1;
    timeline.numberInput.disabled = false;
    timeline.current.disabled = false;
    timeline.returnToTree.disabled = floor === 0;
    closeFloorNumberEditor(timeline);
    timeline.status.textContent = error;
    renderFloorTimeline(timeline, floor);
  }

  function nativePostNumber(controller) {
    // 原站控制器记录帖子 ID，切换加载窗口时对应楼层可能尚未就绪。
    const id = controller.currentPostId;
    return id == null ? 0 : controller.model.postStream.findLoadedPost(id)?.post_number ?? 0;
  }

  function syncFloorTimeline(topic, floor, active, timeoutMs, canReturnToTree) {
    const host = document.querySelector(".topic-timeline");
    const source = host?.querySelector(".timeline-scrollarea");
    const lastFloor = Number(topic.highest_post_number);
    const totalPosts = topic.postStream.filteredPostsCount;
    if (!source || !Number.isInteger(totalPosts) || totalPosts < 1 || !Number.isInteger(lastFloor) || lastFloor < 1 || !Number.isInteger(floor) || floor < 0 || floor > lastFloor) {
      resetFloorTimeline();
      return;
    }
    if (floorTimeline?.source !== source || floorTimeline?.topicId !== String(topic.id) || !floorTimeline.element.isConnected) {
      resetFloorTimeline();
      const element = document.createElement("div");
      element.className = "betterld-floor-timeline";
      element.dataset.betterldOwned = "true";
      const input = document.createElement("input");
      input.type = "range";
      input.min = "0";
      input.max = "1";
      input.step = "any";
      input.setAttribute("aria-label", "按当前回复进度跳转");
      input.setAttribute("aria-orientation", "vertical");
      input.setAttribute("aria-valuemin", "1");
      const status = document.createElement("p");
      status.className = "betterld-floor-timeline__status";
      status.setAttribute("role", "status");
      const form = document.createElement("form");
      form.className = "betterld-floor-timeline__label";
      const current = document.createElement("button");
      current.type = "button";
      current.className = "betterld-floor-timeline__current";
      current.setAttribute("aria-label", "编辑当前楼号，Enter 跳转，Escape 取消");
      const numberInput = document.createElement("input");
      numberInput.type = "text";
      numberInput.className = "betterld-floor-timeline__number";
      numberInput.setAttribute("inputmode", "numeric");
      numberInput.setAttribute("aria-label", "楼号，Enter 跳转，Escape 取消");
      numberInput.hidden = true;
      const total = document.createElement("span");
      total.className = "betterld-floor-timeline__total";
      const counter = document.createElement("div");
      counter.className = "betterld-floor-timeline__counter";
      counter.append(current, numberInput, total);
      const date = document.createElement("span");
      date.className = "betterld-floor-timeline__date timeline-ago";
      form.append(counter, date);
      const returnToTree = document.createElement("button");
      returnToTree.type = "button";
      returnToTree.className = "betterld-floor-timeline__return";
      returnToTree.textContent = "返回树状回复";
      element.append(input, form, status, returnToTree);
      source.after(element);
      host.classList.add("betterld-floor-timeline-active");
      const timeline = { host, source, element, input, current, date, status, returnToTree, numberInput, total, topicId: String(topic.id), floor, lastFloor, totalPosts, editing: false, numberEditing: false, numberDirty: false, numberError: "", pending: null, preview: null };
      floorTimeline = timeline;
      returnToTree.addEventListener("click", () => requestFloorJump(timeline, { floor: timeline.floor, returnToTree: true }));
      input.addEventListener("input", () => {
        timeline.editing = true;
        const target = floorAtTimelinePosition(timeline);
        timeline.preview = target;
        renderFloorTimeline(timeline, target.floor, input.valueAsNumber, target);
      });
      // 键盘同样沿当前回复流移动，跳过已删除的空楼号。
      input.addEventListener("keydown", (event) => {
        const currentIndex = floorTimelineLocation(timeline, timeline.floor).index;
        const index = {
          ArrowUp: Math.max(1, currentIndex - 1),
          ArrowLeft: Math.max(1, currentIndex - 1),
          ArrowDown: Math.min(timeline.totalPosts, currentIndex + 1),
          ArrowRight: Math.min(timeline.totalPosts, currentIndex + 1),
          PageUp: Math.max(1, currentIndex - 1),
          PageDown: Math.min(timeline.totalPosts, currentIndex + 1),
          Home: 1,
          End: timeline.totalPosts
        }[event.key];
        if (index === undefined) return;
        event.preventDefault();
        if (!currentIndex && !["Home", "End"].includes(event.key)) return;
        const target = floorTimelineTarget(timeline, index);
        requestFloorJump(timeline, target);
      });
      const cancelPreview = () => {
        timeline.editing = false;
        timeline.preview = null;
        if (!timeline.pending) renderFloorTimeline(timeline, timeline.floor);
      };
      input.addEventListener("pointercancel", cancelPreview);
      input.addEventListener("blur", cancelPreview);
      input.addEventListener("change", () => {
        const target = timeline.preview;
        if (!target) return;
        requestFloorJump(timeline, target);
      });
      current.addEventListener("click", () => {
        if (!timeline.numberDirty && !timeline.numberError) numberInput.value = timeline.floor ? String(timeline.floor) : "";
        current.hidden = true;
        numberInput.hidden = false;
        numberInput.focus();
        numberInput.select();
      });
      numberInput.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        clearFloorNumberError(timeline);
        closeFloorNumberEditor(timeline);
        renderFloorTimeline(timeline, timeline.floor);
        current.focus();
      });
      // 聚焦编辑期间同步不重写输入；失焦只结束编辑，不触发跳转。
      numberInput.addEventListener("focus", () => { timeline.numberEditing = true; });
      numberInput.addEventListener("blur", () => { timeline.numberEditing = false; });
      numberInput.addEventListener("input", () => {
        timeline.numberDirty = true;
        renderFloorTotal(timeline);
        clearFloorNumberError(timeline);
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (timeline.pending) return;
        const target = parseFloorInput(numberInput.value, timeline.lastFloor);
        if (target === null) {
          const message = `请输入 1–${timeline.lastFloor} 的整数楼号`;
          timeline.numberError = message;
          timeline.status.textContent = message;
          numberInput.setAttribute("aria-invalid", "true");
          return;
        }
        requestFloorJump(timeline, { floor: target });
      });
    }
    const timeline = floorTimeline;
    timeline.topic = topic;
    timeline.lastFloor = lastFloor;
    timeline.totalPosts = totalPosts;
    if (timeline.input.getAttribute("aria-valuemax") !== String(totalPosts)) timeline.input.setAttribute("aria-valuemax", String(totalPosts));
    timeline.active = active;
    timeline.returnToTree.hidden = !canReturnToTree;
    timeline.returnToTree.disabled = floor === 0 || Boolean(timeline.pending);
    timeline.timeoutMs = timeoutMs;
    if (timeline.element.style.getPropertyValue("--betterld-floor-track-height") !== source.style.height) timeline.element.style.setProperty("--betterld-floor-track-height", source.style.height);
    timeline.floor = floor;
    if (timeline.pending) {
      const { target, postId } = timeline.pending;
      const error = floorJumpInvalidation(timeline);
      if (error) return finishFloorJump(timeline, floor, error);
      if (!active && !timeline.pending.returnToTree && (target === floor || (postId && topic.postStream.findLoadedPost(postId)?.post_number === floor))) {
        return finishFloorJump(timeline, floor);
      }
      renderFloorTotal(timeline);
      return;
    }
    if (!timeline.editing) {
      if (timeline.input.disabled !== (totalPosts === 1)) timeline.input.disabled = totalPosts === 1;
      renderFloorTimeline(timeline, floor);
    } else {
      // 预览以帖子身份保持选择；模型晚到时刷新日期，流增删时只更新序位。
      const target = timeline.preview;
      const location = floorTimelineLocation(timeline, target.floor, target.postId);
      const previewFloor = target.postId ? location.post?.post_number : target.floor;
      renderFloorTimeline(timeline, previewFloor, timeline.input.valueAsNumber, location);
    }
  }

  document.addEventListener(bridgeEvent("timeline-reset"), resetFloorTimeline);
  document.addEventListener(bridgeEvent("reply-jump-wait"), (event) => {
    const { topicId, requestId, until, message } = JSON.parse(event.detail);
    const timeline = floorTimeline;
    if (timeline?.topicId !== topicId || timeline.pending?.requestId !== requestId) return;
    timeline.status.textContent = message;
    armFloorJumpTimeout(timeline, Math.max(0, until - Date.now()) + timeline.timeoutMs);
  });
  document.addEventListener(bridgeEvent("reply-jumped"), (event) => {
    const { topicId, requestId, postNumber, error } = JSON.parse(event.detail);
    const timeline = floorTimeline;
    if (timeline?.topicId !== topicId || timeline.pending?.requestId !== requestId) return;
    const message = error || floorJumpInvalidation(timeline);
    if (!message) timeline.floor = postNumber;
    finishFloorJump(timeline, timeline.floor, message);
  });

  // 原站楼号链接继续使用路由；树模式下直接按实际楼号定位。
  const discourseUrl = window.require("discourse/lib/url").default;
  const routeTo = discourseUrl.routeTo;
  discourseUrl.routeTo = function (url, options) {
    const match = String(url).match(/^\/t\/(?:(\d+)|[^/]+\/(\d+))(?:\/(\d+))?\/?(?:[?#].*)?$/);
    if (replyTopicId && (match?.[1] || match?.[2]) === replyTopicId && document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]')) {
      jumpReply(Number(match[3]) || 1);
      return;
    }
    return routeTo.call(this, url, options);
  };

  function replyAuthorError(topicId, error) {
    console.error("[betterLD] 作者附加信息渲染失败", error);
    document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), {
      detail: JSON.stringify({ topicId, error: `作者附加信息渲染失败：${error.message}` })
    }));
  }

  function resetReplyAuthors(postIds) {
    const ids = postIds || [...replyAuthors.keys()];
    for (const id of ids) {
      const entry = replyAuthors.get(id);
      if (!entry) continue;
      entry.user.off("status-changed", entry, entry.onStatus);
      if (entry.tracking) entry.user.statusManager.stopTrackingStatus();
      for (const view of entry.views) view.message?.destroy();
      if (entry.badgeHost) releaseHostResources({ host: entry.badgeHost }, false);
      if (entry.ownsUser) entry.user.destroy();
      replyAuthors.delete(id);
    }
    // 只有换树/离开话题才清同步签名；原位更新单楼不制造额外回流。
    if (!postIds) {
      replyTopicSnapshot = null;
      replyPostSnapshots.clear();
    }
  }

  document.addEventListener(bridgeEvent("reply-author-reset"), (event) => {
    resetReplyAuthors(event.detail ? JSON.parse(event.detail).postIds : undefined);
  });

  function renderReplyAuthorStatus(entry, view) {
    view.message?.destroy();
    view.message = null;
    view.statusHost?.remove();
    view.statusHost = null;
    const status = entry.user.status;
    if (!entry.owner.lookup("service:site-settings").enable_emoji || !status?.emoji
      || (status.ends_at && Date.parse(status.ends_at) <= Date.now())) return;
    const { UserStatusMessage } = window.require("discourse/lib/user-status-message");
    const message = new UserStatusMessage(entry.owner, status);
    view.message = message;
    message.html.classList.add("fk-d-tooltip__trigger");
    message.html.dataset.identifier = "user-status-message-tooltip";
    message.html.dataset.trigger = "";
    message.html.id = message.tooltipInstance.id;
    message.html.setAttribute("role", "button");
    message.html.tabIndex = 0;
    message.html.setAttribute("aria-label", status.description || status.emoji);
    message.html.setAttribute("aria-expanded", "false");
    message.tooltipInstance.options.onShow = () => {
      message.html.classList.add("-expanded");
      message.html.setAttribute("aria-expanded", "true");
    };
    message.tooltipInstance.options.onClose = () => {
      message.html.classList.remove("-expanded");
      message.html.setAttribute("aria-expanded", "false");
    };
    const trigger = document.createElement("span");
    trigger.className = "fk-d-tooltip__trigger-container";
    trigger.append(...message.html.childNodes);
    message.html.append(trigger);
    message.html.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      message.tooltipInstance.onClick(event).catch((error) => replyAuthorError(entry.topicId, error));
    });
    // 原站公开的命令式组件与 Glimmer 组件共用 FloatKit，补齐后者的说明布局。
    const until = message.content.querySelector(".user-status-tooltip-until");
    if (until) {
      const inlineUntil = document.createElement("span");
      inlineUntil.className = until.className;
      inlineUntil.textContent = until.textContent;
      until.replaceWith(inlineUntil);
    }
    const wrapper = document.createElement("div");
    wrapper.className = "user-status-tooltip-wrapper";
    wrapper.append(...message.content.querySelectorAll(".user-status-tooltip-description, .user-status-tooltip-until"));
    message.content.append(wrapper);
    // 命令式 API 多一层宿主，展平后沿用原站 inner-content 的间距，避免叠加 padding。
    message.content.style.display = "contents";
    const host = document.createElement("span");
    host.className = "user-status-message-wrap betterld-reply-tree__user-status";
    host.append(message.html);
    view.statusHost = host;
    view.author.append(host);
  }

  function trackReplyAuthor(owner, post, liveUser, topicId) {
    const postId = post.id;
    const existing = replyAuthors.get(postId);
    if (existing) return existing;
    const User = window.require("discourse/models/user").default;
    const user = liveUser || User.create({
      id: post.user_id, username: post.username, name: post.name,
      status: post.user_status ?? null, title: post.user_title,
      primary_group_name: post.primary_group_name,
      admin: post.admin, moderator: post.moderator, trust_level: post.trust_level,
      flair_name: post.flair_name, flair_url: post.flair_url,
      flair_bg_color: post.flair_bg_color, flair_color: post.flair_color,
      flair_group_id: post.flair_group_id, avatar_template: post.avatar_template
    });
    const entry = { owner, topicId, user, ownsUser: !liveUser, tracking: owner.lookup("service:user-status").isEnabled, views: [], onStatus() {
      try {
        for (const view of this.views) renderReplyAuthorStatus(this, view);
        document.dispatchEvent(new CustomEvent(bridgeEvent("reply-author-status"), {
          detail: JSON.stringify({ topicId, postId, status: user.status ?? null })
        }));
      } catch (error) {
        replyAuthorError(topicId, error);
      }
    } };
    // 原帖每楼各持一个 User；按楼复用，避免同作者的不同头衔/群组快照互相覆盖。
    replyAuthors.set(postId, entry);
    user.on("status-changed", entry, entry.onStatus);
    if (entry.tracking) user.statusManager.trackStatus();
    entry.onStatus();
    return entry;
  }

  function renderReplyAuthorTitle(author, post, user) {
    const { applyValueTransformer } = window.require("discourse/lib/transformer");
    const title = applyValueTransformer("poster-name-user-title", user.title, { post, user });
    if (!title) return;
    const host = document.createElement("span");
    host.className = "user-title betterld-reply-tree__user-title";
    host.classList.add(`user-title--${title.replace(/\s+/g, "-").toLowerCase()}`);
    if (post.title_is_group && user.primary_group_name) {
      host.classList.add(`user-title--${user.primary_group_name.replace(/\s+/g, "-").toLowerCase()}`);
      const link = document.createElement("a");
      link.className = "user-group trigger-group-card";
      link.dataset.groupCard = user.primary_group_name;
      link.href = window.require("discourse/lib/get-url").default(`/g/${encodeURIComponent(user.primary_group_name)}`);
      link.textContent = title;
      host.append(link);
    } else host.textContent = title;
    author.append(host);
  }

  function replyPosterBadgeSettings() {
    const moduleName = Object.keys(window.require.entries).find((name) =>
      name.endsWith("/discourse/initializers/initialize-discourse-post-badges"));
    const match = moduleName?.match(/\/theme-(\d+)\//);
    if (!match) return null;
    return window.require("discourse/lib/theme-settings-store").getObjectForTheme(Number(match[1]));
  }

  let cachedPosterBadgeOrder;

  function replyPosterBadgeOrder(names) {
    if (cachedPosterBadgeOrder && cachedPosterBadgeOrder.names === names) return cachedPosterBadgeOrder.ranks;
    const ranks = new Map();
    for (const name of names.split("|")) {
      const key = name.toLowerCase();
      if (key && !ranks.has(key)) ranks.set(key, ranks.size);
    }
    cachedPosterBadgeOrder = { names, ranks };
    return ranks;
  }

  function renderReplyPosterBadges(author, post, settings) {
    if (!settings) return;
    const ranks = replyPosterBadgeOrder(settings.badges);
    const badges = [];
    let highestTrustBadge = 0;
    for (const badge of post.user_badges) {
      if (badge.badge_grouping_id === 4) highestTrustBadge = Math.max(highestTrustBadge, badge.id);
      const rank = ranks.get(badge.name.toLowerCase());
      if (rank !== undefined) badges.push({ badge, rank });
    }
    if (!badges.length) return;
    badges.sort((a, b) => a.rank - b.rank);
    const { iconHTML } = window.require("discourse/lib/icon-library");
    const getURL = window.require("discourse/lib/get-url").default;
    const group = document.createElement("span");
    group.className = "poster-icon-container betterld-reply-tree__poster-badges";
    for (const { badge } of badges) {
      if (settings.only_show_highest_trust_level && badge.id >= 1 && badge.id <= 4 && badge.id !== highestTrustBadge) continue;
      const host = document.createElement("span");
      host.className = `poster-icon badge-type-${["gold", "silver", "bronze"][badge.badge_type_id - 1]}`;
      host.title = badge.description;
      const link = document.createElement("a");
      const username = settings.badge_link_destination === "user's badge page" ? `?username=${encodeURIComponent(post.username)}` : "";
      link.href = getURL(`/badges/${badge.id}/${encodeURIComponent(badge.slug)}${username}`);
      link.setAttribute("aria-label", `${badge.name}：${badge.description}`);
      const image = badge.image_url || badge.image;
      if (image) {
        const icon = document.createElement("img");
        icon.src = image;
        icon.alt = "";
        link.append(icon);
      } else {
        const template = document.createElement("template");
        template.innerHTML = iconHTML(badge.icon.replace("fa-", ""));
        link.append(template.content);
      }
      host.append(link);
      group.append(host);
    }
    if (group.childElementCount) author.append(group);
  }

  function renderReplyGrantedBadges(author, data, entry, topic) {
    if (!data.badges_granted?.length) return;
    // 首次桥接可能先于正文挂载，仍通过既有登记入口取得同一个原站模型。
    registerTreePosts(entry.owner, topic, [data]);
    const post = resolveTreePost(topic, data.id).post;
    const badges = post.badgesGranted;
    if (!badges?.length) return;
    const { i18n } = window.require("discourse-i18n");
    const UserBadge = window.require("discourse/components/user-badge").default;
    const Component = window.require("@ember/component");
    const Container = window.require("discourse/components/render-glimmer-container").default;
    const curry = window.require("ember-curry-component").default;
    const group = document.createElement("span");
    group.className = "user-badge-buttons";
    const registrations = badges.map((badge) => {
      const element = document.createElement("span");
      element.className = `user-badge-button-${badge.slug}`;
      group.append(element);
      badge.description = i18n("post.badge_granted_tooltip", { username: post.username, badge_name: badge.name });
      return { element, component: curry(UserBadge, { badge, showName: false, user: entry.user }, entry.owner), data: {} };
    });
    author.append(group);
    const Host = Component.default.extend({
      layout: Component.getComponentTemplate(Container),
      renderGlimmer: { _registrations: registrations }
    });
    window.require("@ember/runloop").join(() => {
      if (entry.badgeHost && !entry.badgeHost.isDestroyed) entry.badgeHost.destroy();
      entry.badgeHost = Host.create(entry.owner.ownerInjection());
      entry.badgeHost.appendTo(document.body);
    });
  }

  // 分页作者复用原站已有模型能力，不加入 postStream 或补发逐用户请求。
  function enhanceReplyAuthors(topicId) {
    const pending = document.querySelectorAll(".betterld-reply-tree__avatar-wrap[data-betterld-author-details]");
    if (!pending.length) return;
    const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
    const topic = owner.lookup("controller:topic").model;
    if (String(topic.id) !== topicId) return;
    const site = owner.lookup("service:site");
    const statusEnabled = owner.lookup("service:user-status").isEnabled;
    let posterBadgeSettings;
    const livePosts = new Map();
    for (const post of topic.postStream.posts) livePosts.set(post.id, post);
    const autoGroupFlairForUser = window.require("discourse/lib/avatar-flair").default;
    const { convertIconClass, iconHTML } = window.require("discourse/lib/icon-library");
    for (const host of pending) {
      try {
        const post = JSON.parse(host.dataset.betterldAuthorDetails);
        delete host.dataset.betterldAuthorDetails;
        const livePost = livePosts.get(post.id);
        const entry = trackReplyAuthor(owner, post, livePost?.user, topicId);
        const user = entry.user;
        const flair = !user.flair_group_id ? null : user.flair_url || user.flair_bg_color ? user : autoGroupFlairForUser(site, user);
        if (flair) {
          const badge = document.createElement("div");
          badge.className = "avatar-flair";
          if (flair.flair_name) {
            const safeFlairName = String(flair.flair_name).trim().replace(/\s+/g, "-");
            if (safeFlairName) badge.classList.add(`avatar-flair-${safeFlairName}`);
            badge.title = flair.flair_name;
            badge.setAttribute("aria-label", flair.flair_name);
            badge.setAttribute("role", "img");
          }
          if (flair.flair_bg_color) {
            badge.classList.add("rounded");
            badge.style.backgroundColor = `#${flair.flair_bg_color}`;
          }
          if (flair.flair_color) badge.style.color = `#${flair.flair_color}`;
          if (flair.flair_url && !flair.flair_url.includes("/")) {
            const template = document.createElement("template");
            template.innerHTML = iconHTML(convertIconClass(flair.flair_url));
            badge.append(template.content);
          } else {
            badge.classList.add("avatar-flair-image");
            if (flair.flair_url) badge.style.backgroundImage = `url(${JSON.stringify(flair.flair_url)})`;
          }
          host.append(badge);
        }
        const author = host.closest(".betterld-reply-tree__card").querySelector(".betterld-reply-tree__author");
        renderReplyAuthorTitle(author, livePost || post, user);
        if (statusEnabled) {
          const view = { author, message: null, statusHost: null };
          entry.views.push(view);
          renderReplyAuthorStatus(entry, view);
        }
        renderReplyGrantedBadges(author, post, entry, topic);
        if (post.user_badges?.length) {
          if (posterBadgeSettings === undefined) posterBadgeSettings = replyPosterBadgeSettings() ?? null;
          renderReplyPosterBadges(author, post, posterBadgeSettings);
        }
      } catch (error) {
        replyAuthorError(topicId, error);
      }
    }
  }

  document.addEventListener(bridgeEvent("reply-author-details"), (event) => {
    const { topicId } = JSON.parse(event.detail);
    try {
      enhanceReplyAuthors(topicId);
    } catch (error) {
      replyAuthorError(topicId, error);
    }
  });

  // 原帖的正文组件承载站点全部插件装饰：惰性媒体、投票、图表、公式等。
  // 必须在 Ember runloop 内挂载；树节点移除后同时销毁宿主与装饰器。
  const cookedHosts = new Map();
  const postMenuHosts = new Map();
  const menuCleanup = { hosts: postMenuHosts, attribute: "data-betterld-menu-id", failed: new Map() };
  const cookedCleanup = { hosts: cookedHosts, attribute: "data-betterld-cooked-id", failed: new Map() };

  function replyMountLookup(attribute, entries) {
    let targets;
    if (entries.length > 1) {
      const requested = new Set(entries.map((entry) => entry?.id));
      targets = new Map();
      for (const element of document.querySelectorAll(`[${attribute}]`)) {
        const id = element.getAttribute(attribute);
        if (requested.has(id)) targets.set(id, targets.has(id) ? null : element);
      }
    }
    return (id) => {
      const element = targets?.get(id);
      // 同批原站组件可能替换后续宿主；缺失、重号或已移走时按当前 DOM 定位。
      if (element?.getRootNode() === document && element.getAttribute(attribute) === id) return element;
      return document.querySelector(`[${attribute}="${CSS.escape(id)}"]`);
    };
  }

  let treePollSync = null;
  let treePollRevision = 0;

  function releaseTreePollSync() {
    if (!treePollSync) return;
    treePollSync.bus.unsubscribe(`/polls/${treePollSync.topicId}`, treePollSync.onMessage);
    treePollSync.appEvents.off('poll:voted', treePollSync.onVote);
    treePollSync = null;
  }

  function syncTreePolls(owner, topic) {
    if (treePollSync?.topicId === String(topic.id)) return;
    const revisions = new Map();
    releaseTreePollSync();
    const onMessage = (message) => {
      const post = topic.postStream.findLoadedPost(message.post_id);
      revisions.set(message.post_id, ++treePollRevision);
      // on_vote 广播可能只带人数；原站回调先消费同一载荷，缺失票数也可能已被它补成 0。
      // 原生组件实际显示结果才补读，作者、管理员和关闭后可见等权限仍由它决定。
      if (!post) return;
      let elements;
      for (const poll of message.polls) {
        if (!(poll.voters > 0 && ['regular', 'multiple', 'number'].includes(poll.type)
          && poll.options?.length && poll.options.every((option) => !option.votes))) continue;
        if (!elements) {
          if (!document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]')) return;
          elements = [];
          for (const entry of cookedHosts.values()) {
            if (entry.post === post && entry.element.isConnected) elements.push(entry.element);
          }
          if (!elements.length) return;
        }
        const selector = `[data-poll-name="${CSS.escape(poll.name)}"] [class*="-results"]`;
        if (elements.some((element) => element.querySelector(selector))) {
          document.dispatchEvent(new CustomEvent(bridgeEvent('reply-poll-refresh'), {
            detail: JSON.stringify({ topicId: String(topic.id), postId: post.id, revision: revisions.get(post.id) })
          }));
          return;
        }
      }
    };
    const onVote = (poll, post) => {
      if (String(post.topic_id) !== String(topic.id)
        || !document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]')) return;
      revisions.set(post.id, ++treePollRevision);
      // 投票/撤票响应是本次操作的权威结果；同步原始 polls 与 tracked pollsObject。
      post.polls = post.polls.map((entry) => entry.name === poll.name ? poll : entry);
    };
    const bus = owner.lookup('service:message-bus');
    const appEvents = owner.lookup('service:app-events');
    bus.subscribe(`/polls/${topic.id}`, onMessage);
    appEvents.on('poll:voted', onVote);
    treePollSync = { topicId: String(topic.id), bus, appEvents, onMessage, onVote, revisions };
  }

  document.addEventListener(bridgeEvent('reply-poll-data'), (event) => {
    const { topicId, postId, polls, revision } = JSON.parse(event.detail);
    const topic = window.require('discourse/lib/get-owner').getOwnerWithFallback().lookup('controller:topic').model;
    if (String(topic?.id) !== topicId || treePollSync?.topicId !== topicId
      || treePollSync.revisions.get(postId) !== revision) return;
    const post = topic.postStream.findLoadedPost(postId);
    if (post) window.require('@ember/runloop').join(() => { post.polls = polls; });
  });
  document.addEventListener(bridgeEvent('reply-reading-release'), releaseTreePollSync);
  window.addEventListener('pagehide', releaseTreePollSync);
  function releaseHostResources(entry, menu) {
    const errors = [];
    window.require("@ember/runloop").join(() => {
      const resources = entry.host ? [["host", () => entry.host.destroy()]] : [];
      if (menu && entry.bookmarkEvents) resources.push(["bookmark-events", () => entry.bookmarkEvents.off("bookmarks:changed", entry, entry.onBookmark)]);
      if (menu && entry.solvedEvents) resources.push(["solved-events", () => entry.solvedEvents.off("discourse-solved:solution-toggled", entry, entry.onSolved)]);
      if (menu && entry.behavior) resources.push(["behavior", () => window.require("@ember/destroyable").destroy(entry.behavior)]);
      if (entry.ownsPost) resources.push(["post", () => entry.post.destroy()]);
      for (const [key, release] of resources) {
        if (entry.released?.has(key)) continue;
        try {
          release();
          (entry.released ||= new Set()).add(key);
        } catch (error) {
          errors.push(error);
        }
      }
    });
    if (errors.length) throw new AggregateError(errors, "原站组件资源释放失败");
  }

  function releaseRegisteredHost(id, cleanup) {
    const entry = cleanup.hosts.get(id);
    try {
      releaseHostResources(entry, cleanup === menuCleanup);
      cleanup.hosts.delete(id);
      cleanup.failed.delete(id);
    } catch (error) {
      cleanup.failed.set(id, entry);
      throw error;
    }
  }

  function releaseDetachedHost(element, cleanup) {
    const id = element.getAttribute(cleanup.attribute);
    const entry = cleanup.hosts.get(id);
    if (!entry || entry.element !== element || element.isConnected) return;
    try {
      releaseRegisteredHost(id, cleanup);
    } catch (error) {
      console.error(`[betterLD] ${cleanup.attribute} ${id} cleanup failed`, error);
    }
  }

  document.addEventListener(bridgeEvent("host-cleanup"), () => {
    if (document.hidden) return;
    for (const cleanup of [menuCleanup, cookedCleanup]) {
      for (const [id, entry] of cleanup.failed) {
        if (cleanup.hosts.get(id) !== entry) cleanup.failed.delete(id);
        else releaseDetachedHost(entry.element, cleanup);
      }
    }
  });

  const cookedObserver = new MutationObserver((records) => {
    if (!cookedHosts.size && !postMenuHosts.size) return;
    // 只处理真正移除的正文/菜单节点；正文装饰或无关页面变化无需扫描全部宿主。
    const selector = "[data-betterld-cooked-id], [data-betterld-menu-id]";
    const removed = new Set();
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) continue;
        if (node.matches(selector)) removed.add(node);
        if (node.firstElementChild) node.querySelectorAll(selector).forEach((element) => removed.add(element));
      }
    }
    for (const element of removed) {
      if (element.hasAttribute("data-betterld-menu-id")) releaseDetachedHost(element, menuCleanup);
      if (element.hasAttribute("data-betterld-cooked-id")) releaseDetachedHost(element, cookedCleanup);
    }
  });
  cookedObserver.observe(document.documentElement, { childList: true, subtree: true });
  function replyBodyWithSignature(owner, Component) {
    const siteSettings = owner.lookup("service:site-settings");
    if (!siteSettings.signatures_enabled) return null;
    const NativeSignature = window.require("discourse/plugins/discourse-signatures/discourse/components/post-signature").default;
    class TreeBody extends window.require("@glimmer/component").default {
      get showSignature() {
        return Boolean(NativeSignature && NativeSignature.shouldRender({ post: this.args.post }, {
          currentUser: owner.lookup("service:current-user"), siteSettings
        }));
      }
    }
    // <@body />{{#if this.showSignature}}<NativeSignature @post={{@post}} />{{/if}}
    // 签名位于原生正文出口之后；同一宿主负责更新/释放，不另包一层 DOM 或复制签名规则。
    Component.setComponentTemplate(window.require("@ember/template-factory").createTemplateFactory({
      id: null,
      block: '[[[8,[30,1],null,null,null],[41,[30,0,["showSignature"]],[[[8,[32,0],null,[["@post"],[[30,2]]],null]],[]],null]],["@body","@post"],["if"]]',
      moduleName: "betterld/tree-body",
      scope: () => ({ NativeSignature }),
      isStrictMode: true
    }), TreeBody);
    return TreeBody;
  }

  document.addEventListener(bridgeEvent("reply-cooked-mount"), (event) => {
    const { topicId, bodies } = JSON.parse(event.detail);
    const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
    const topic = owner.lookup("controller:topic")?.model;
    if (String(topic?.id) !== topicId) return;
    const Component = window.require("@ember/component");
    const NativeCooked = window.require("discourse/components/post/cooked-html").default;
    class Native extends NativeCooked {
      get isIgnored() {
        return !treeRevealedIgnoredIds.has(String(this.args.post.id)) && super.isIgnored;
      }
    }
    const Container = window.require("discourse/components/render-glimmer-container").default;
    const curry = window.require("ember-curry-component").default;
    const join = window.require("@ember/runloop").join;
    const TreeBody = replyBodyWithSignature(owner, Component);
    const findElement = replyMountLookup(cookedCleanup.attribute, bodies);
    for (const body of bodies) {
      const element = findElement(body.id);
      if (!element) continue;
      const existing = cookedHosts.get(body.id);
      if (existing?.element === element) continue;
      let host;
      let post;
      let ownsPost = false;
      try {
        if (existing) releaseRegisteredHost(body.id, cookedCleanup);
        // 正文统一走 identityMap：普通楼层按 postId 复用已登记的原站模型，嵌入的 Boost 正文保持自己的模型。
        const embedded = body.post;
        ({ post, ownsPost } = embedded ? createEmbeddedTreePost(owner, topic, embedded) : resolveTreePost(topic, body.postId));
        const smallAction = !embedded?.embeddedPost && post.post_type === 3;
        const NativeBody = smallAction ? window.require("discourse/components/post/small-action").default : Native;
        const args = { post, streamElement: true, className: embedded?.embeddedPost ? "betterld-embedded-cooked" : "cooked",
          embeddedPost: embedded?.embeddedPost, selectionBarrier: Boolean(embedded?.embeddedPost) };
        if (smallAction) {
          const controller = owner.lookup("controller:topic");
          args.editPost = () => controller.send("editPost", post);
          args.deletePost = (...values) => controller.send("deletePost", post, ...values);
          args.recoverPost = () => controller.send("recoverPost", post);
        }
        const nativeBody = curry(NativeBody, args, owner);
        const component = TreeBody && !embedded && !smallAction ? curry(TreeBody, { body: nativeBody, post }, owner) : nativeBody;
        const Host = Component.default.extend({
          layout: Component.getComponentTemplate(Container),
          renderGlimmer: { _registrations: [{ element, component, data: {} }] }
        });
        join(() => {
          // 宿主从空容器直接挂载，不再先展示一份临时HTML再清空重排。
          host = Host.create(owner.ownerInjection());
          host.appendTo(document.body);
        });
        cookedHosts.set(body.id, { element, host, post, ownsPost });
        if (post.polls?.length && !embedded) syncTreePolls(owner, topic);
        element.dataset.betterldCookedMounted = "true";
      } catch (error) {
        if (host || (ownsPost && post)) {
          try {
            releaseHostResources({ host, post, ownsPost }, false);
          } catch (cleanupError) {
            console.error("[betterLD] failed cooked mount cleanup", cleanupError);
          }
        }
        element.dataset.betterldCookedMounted = "error";
        const notice = document.createElement("p");
        notice.className = "notice error";
        notice.setAttribute("role", "alert");
        notice.textContent = `原站正文增强失败：${error.message}。请返回原帖查看。`;
        element.append(notice);
        console.error("[betterLD] native cooked mount failed", error);
      }
    }
  });

  // 注册先于挂载同步执行：树内所有楼层进同一个 identityMap，后续正文/操作/回复/Boost 共用同一模型。
  document.addEventListener(bridgeEvent("reply-register-posts"), (event) => {
    const { topicId, posts } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const topic = owner.lookup("controller:topic")?.model;
      if (String(topic?.id) !== topicId) throw new Error('主题已切换，楼层尚未登记');
      registerTreePosts(owner, topic, posts);
      document.dispatchEvent(new CustomEvent(bridgeEvent('reply-posts-registered'), { detail: JSON.stringify({ topicId, postIds: posts.map((post) => post.id) }) }));
      queueMicrotask(() => document.dispatchEvent(new CustomEvent(bridgeEvent('reply-sync'), { detail: JSON.stringify({ topicId }) })));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent('reply-data'), { detail: JSON.stringify({ topicId, error: error.message }) }));
    }
  });

  document.addEventListener(bridgeEvent("reply-menu-mount"), (event) => {
    const { id, topicId, postId } = JSON.parse(event.detail);
    let host;
    let post;
    let behavior;
    let ownsPost = false;
    const join = window.require("@ember/runloop").join;
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const controller = owner.lookup("controller:topic");
      const topic = controller.model;
      if (String(topic?.id) !== topicId) throw new Error("当前主题已切换");
      const element = document.querySelector(`[data-betterld-menu-id="${CSS.escape(id)}"]`);
      if (!element) throw new Error("帖子操作入口已移除");
      // 操作菜单同样走 identityMap：用树已登记的同一模型，不再新建或 HTTP 补读。
      ({ post, ownsPost } = resolveTreePost(topic, postId));
      const Native = window.require("discourse/components/post/menu").default;
      // 已在树操作栏提供的动作保留一份；其余顺序、权限与插件注册交给原站。
      const existingActions = new Set(["like", "copyLink", "reply", "replies", "showMore", "discourse-reactions-actions", "discourse-boosts-action", "solved"]);
      class MoreMenu extends Native {
        constructor(...args) {
          super(...args);
          this.collapsed = false;
        }
        get availableButtons() {
          return super.availableButtons.filter((button) => !existingActions.has(button.key));
        }
        get extraControls() {
          return super.extraControls.filter((button) => !existingActions.has(button.key));
        }
      }
      const Post = window.require("discourse/components/post").default;
      behavior = new Post(owner, { post });
      const args = {
        post, canCreatePost: topic.details.can_create_post,
        showReadIndicator: controller.showReadIndicator,
        copyLink: behavior.copyLink, share: behavior.share, toggleLike: behavior.toggleLike,
        showFlags: () => controller.send("showPostFlags", post),
        showLogin: () => owner.lookup("route:application").send("showLogin"),
        showPagePublish: () => controller.send("showPagePublish", post),
        editPost: () => controller.send("editPost", post),
        deletePost: (...args) => controller.send("deletePost", post, ...args),
        recoverPost: () => controller.send("recoverPost", post),
        replyToPost: () => controller.send("replyToPost", post)
      };
      for (const action of ["changeNotice", "changePostOwner", "grantBadge", "lockPost", "permanentlyDeletePost", "rebakePost", "togglePostType", "toggleWiki", "unhidePost", "unlockPost"]) {
        args[action] = (...values) => controller.send(action, post, ...values);
      }
      const Component = window.require("@ember/component");
      const Container = window.require("discourse/components/render-glimmer-container").default;
      const curry = window.require("ember-curry-component").default;
      const Host = Component.default.extend({
        layout: Component.getComponentTemplate(Container),
        renderGlimmer: { _registrations: [{ element, component: curry(MoreMenu, args, owner), data: {} }] }
      });
      join(() => {
        host = Host.create(owner.ownerInjection());
        host.appendTo(document.body);
      });
      const bookmarkEvents = owner.lookup("service:app-events");
      const entry = { element, host, post, ownsPost, behavior, bookmarkEvents, onBookmark(data, target) {
        if (target?.target !== "post" || String(target.targetId) !== String(post.id)) return;
        document.dispatchEvent(new CustomEvent(bridgeEvent("reply-bookmark-changed"), {
          detail: JSON.stringify({ topicId, title: topic.title, postId: post.id, postNumber: post.post_number, bookmarked: Boolean(data) })
        }));
      } };
      bookmarkEvents.on("bookmarks:changed", entry, entry.onBookmark);
      postMenuHosts.set(id, entry);
      element.dataset.betterldMenuMounted = "true";
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-menu-mounted"), { detail: JSON.stringify({ id }) }));
    } catch (error) {
      try {
        releaseHostResources({ host, behavior, post, ownsPost }, true);
      } catch (cleanupError) {
        console.error("[betterLD] failed post menu mount cleanup", cleanupError);
      }
      console.error("[betterLD] native post menu mount failed", error);
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-menu-mounted"), { detail: JSON.stringify({ id, error: error.message }) }));
    }
  });

  // 完整 TopicMap 统一提供统计、链接、用户和 AI 总结出口，沿原站布局与实时模型。
  // 不移动原生 Glimmer 节点；树宿主沿菜单共用的生命周期清理。
  document.addEventListener(bridgeEvent("reply-topic-map-mount"), (event) => {
    const { id, topicId } = JSON.parse(event.detail);
    let host;
    const element = document.querySelector(`[data-betterld-menu-id="${CSS.escape(id)}"]`);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const topic = owner.lookup("controller:topic").model;
      if (String(topic?.id) !== topicId) throw new Error("当前主题已切换");
      if (!element || postMenuHosts.has(id)) return;
      const Native = window.require("discourse/components/topic-map/index").default;
      const Component = window.require("@ember/component");
      const Container = window.require("discourse/components/render-glimmer-container").default;
      const curry = window.require("ember-curry-component").default;
      const Host = Component.default.extend({
        layout: Component.getComponentTemplate(Container),
        renderGlimmer: { _registrations: [{ element, component: curry(Native, { model: topic, topicDetails: topic.details, postStream: topic.postStream }, owner), data: {} }] }
      });
      window.require("@ember/runloop").join(() => {
        host = Host.create(owner.ownerInjection());
        host.appendTo(document.body);
      });
      postMenuHosts.set(id, { element, host, ownsPost: false });
      element.dataset.betterldMenuMounted = "true";
    } catch (error) {
      if (element) element.dataset.betterldMenuMounted = "error";
      try {
        releaseHostResources({ host }, false);
      } catch (cleanupError) {
        console.error("[betterLD] failed topic map mount cleanup", cleanupError);
      }
      console.error("[betterLD] native topic map mount failed", error);
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), {
        detail: JSON.stringify({ topicId, error: `主题统计加载失败：${error.message}` })
      }));
    }
  });

  // 解决方案沿用原站菜单注册和摘要组件；同一 identityMap 同时覆盖树补载楼层与实时采纳更新。
  document.addEventListener(bridgeEvent("reply-solved-mount"), (event) => {
    const { topicId, slots } = JSON.parse(event.detail);
    const findElement = replyMountLookup(menuCleanup.attribute, slots);
    for (const slot of slots) {
      let host;
      try {
        const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
        const topic = owner.lookup("controller:topic").model;
        if (String(topic?.id) !== topicId) throw new Error("当前主题已切换");
        const element = findElement(slot.id);
        if (!element || postMenuHosts.has(slot.id)) continue;
        const { post } = resolveTreePost(topic, slot.postId);
        const NativeMenu = window.require("discourse/components/post/menu").default;
        class SolvedMenu extends NativeMenu {
          constructor(...args) {
            super(...args);
            this.collapsed = false;
          }
          get availableButtons() {
            return super.availableButtons.filter((button) => button.key === "solved");
          }
          get extraControls() {
            return super.extraControls.filter((button) => button.key === "solved");
          }
        }
        const Native = slot.summary
          ? window.require("discourse/plugins/discourse-solved/discourse/components/solved-accepted-answers").default
          : SolvedMenu;
        const Component = window.require("@ember/component");
        const Container = window.require("discourse/components/render-glimmer-container").default;
        const curry = window.require("ember-curry-component").default;
        const Host = Component.default.extend({
          layout: Component.getComponentTemplate(Container),
          renderGlimmer: { _registrations: [{ element, component: curry(Native, { post }, owner), data: {} }] }
        });
        window.require("@ember/runloop").join(() => {
          host = Host.create(owner.ownerInjection());
          host.appendTo(document.body);
        });
        const entry = { element, host, post, ownsPost: false };
        if (!slot.summary) {
          entry.solvedEvents = owner.lookup("service:app-events");
          entry.onSolved = (changedPost) => {
            if (changedPost !== post) return;
            document.dispatchEvent(new CustomEvent(bridgeEvent("reply-sync"), { detail: JSON.stringify({ topicId }) }));
          };
          entry.solvedEvents.on("discourse-solved:solution-toggled", entry, entry.onSolved);
        }
        postMenuHosts.set(slot.id, entry);
        element.dataset.betterldMenuMounted = "true";
      } catch (error) {
        const element = document.querySelector(`[data-betterld-menu-id="${CSS.escape(slot.id)}"]`);
        if (element) element.dataset.betterldMenuMounted = "error";
        try {
          releaseHostResources({ host }, false);
        } catch (cleanupError) {
          console.error("[betterLD] failed solved mount cleanup", cleanupError);
        }
        console.error("[betterLD] native solved mount failed", error);
        document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), {
          detail: JSON.stringify({ topicId, error: `解决方案加载失败：${error.message}` })
        }));
      }
    }
  });

  // 只投影原站已加载的用户资料；补读由内容脚本共用的串行队列负责。
  function userIdentityDetails(user) {
    return {
      id: user.id, username: user.username, created_at: user.created_at,
      invited_by: user.invited_by ? { id: user.invited_by.id, username: user.invited_by.username } : null,
      groups: user.visibleGroups.map((group) => ({ name: group.name }))
    };
  }

  document.addEventListener(bridgeEvent("user-identities-request"), (event) => {
    const { users } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const cardElement = document.querySelector("#user-card.show");
      const cardUser = cardElement && owner.lookup("-view-registry:main")[cardElement.id]?.user;
      const profileUser = document.querySelector(".user-main .user-profile-names") && owner.lookup("controller:user")?.model;
      const requestedIds = new Set(users);
      const completeUsers = new Map();
      function collectUser(value) {
        const user = value?.user || value;
        if (!user || (user !== cardUser && user !== profileUser && !requestedIds.has(user.id))) return;
        // 同一用户可能对应多个楼层模型，沿用最后一份完整资料。
        if (user.created_at && user.invited_by !== undefined && Array.isArray(user.visibleGroups)) completeUsers.set(user.id, user);
      }
      collectUser(cardUser);
      collectUser(profileUser);
      collectUser(owner.lookup("service:current-user"));
      replyAuthors.forEach(collectUser);
      document.dispatchEvent(new CustomEvent(bridgeEvent("user-identities"), {
        detail: JSON.stringify({
          card: cardUser ? { id: cardUser.id, username: cardUser.username } : null,
          profile: profileUser ? { id: profileUser.id, username: profileUser.username } : null,
          users: Array.from(completeUsers.values(), userIdentityDetails)
        })
      }));
    } catch (error) {
      console.error("[betterLD] user identity unavailable", error);
    }
  });

  // 用户卡片身份只在卡片已加载模型时读取：view-registry 按元素 id 持有卡片实例，不新增任何用户请求。
  document.addEventListener(bridgeEvent("user-card-request"), (event) => {
    const { id } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const element = document.querySelector("#user-card");
      const card = element && owner.lookup("-view-registry:main")[element.id];
      const user = card?.user;
      // 卡片先渲染 loading 骨架，user 稍后赋值：未载入时返回 pending，由卡片 DOM 变化重试。
      if (!user) {
        document.dispatchEvent(new CustomEvent(bridgeEvent("user-card"), {
          detail: JSON.stringify({ id, pending: true })
        }));
        return;
      }
      document.dispatchEvent(new CustomEvent(bridgeEvent("user-card"), {
        detail: JSON.stringify({ id, payload: { userId: user.id, username: user.username, avatarTemplate: user.avatar_template || "" } })
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("user-card"), {
        detail: JSON.stringify({ id, error: error.message })
      }));
    }
  });

  // 静态头像身份只读原站已加载的模型，不发任何用户请求；CDN 解析交给原站 getURLWithCDN。
  function readModelAvatarTemplates(owner, map, ids, pairs) {
    let missingNames = new Set();
    for (const { username } of pairs) {
      // 只有 ID 时要读到最后一条 ID 映射，也要保留可能属于该用户名的早期模板。
      if (!username) {
        missingNames = null;
        break;
      }
      if (!map.has(username)) missingNames.add(username);
    }
    if (missingNames?.size === 0) return;

    function collect(user) {
      const username = typeof user?.username === "string" ? user.username.trim() : "";
      if (!username || (missingNames && !missingNames.has(username))) return false;
      if (!missingNames && Number.isSafeInteger(user.id)) ids.set(user.id, username);
      if (map.has(username)) return false;
      const template = typeof user.avatar_template === "string" ? user.avatar_template.trim() : "";
      if (!template) return false;
      map.set(username, template);
      missingNames?.delete(username);
      return missingNames?.size === 0;
    }

    const topic = owner.lookup("controller:topic")?.model;
    if (topic) {
      if (collect(topic.details?.created_by) || (topic.details?.participants || []).some(collect)) return;
      const foundAllInPosts = (topic.postStream?.posts || []).some((post) =>
        collect(post) || collect(post.user) || (post.boosts || []).some((boost) => collect(boost.user)));
      if (foundAllInPosts || (topic.postStream?.users || []).some(collect)) return;
    }
    if (collect(owner.lookup("service:current-user"))) return;
    const element = document.querySelector("#user-card");
    const card = element && owner.lookup("-view-registry:main")[element.id];
    collect(card?.user);
  }

  document.addEventListener(bridgeEvent("media-data-request"), (event) => {
    const { id, pairs, templates } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const getURLWithCDN = window.require("discourse/lib/get-url").getURLWithCDN;
      const map = new Map(Object.entries(templates || {}));
      const ids = new Map();
      readModelAvatarTemplates(owner, map, ids, pairs || []);
      const urls = {};
      const missing = [];
      (pairs || []).forEach((pair) => {
        const username = pair.username || ids.get(Number(pair.userId)) || "";
        const template = map.get(username);
        if (!template) {
          missing.push(pair.key);
          return;
        }
        urls[`${pair.key}|${pair.size}`] = getURLWithCDN(String(template).replace("{size}", String(pair.size)));
      });
      document.dispatchEvent(new CustomEvent(bridgeEvent("media-data"), {
        detail: JSON.stringify({ id, payload: { urls, missing } })
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("media-data"), {
        detail: JSON.stringify({ id, error: error.message })
      }));
    }
  });

  document.addEventListener(bridgeEvent("reading-filter-request"), async (event) => {
    const { id, topicId, username } = JSON.parse(event.detail);
    let stream;
    let previous;
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const controller = owner.lookup("controller:topic");
      if (String(controller.model?.id) !== topicId) throw new Error("当前主题已切换");
      stream = controller.model.postStream;
      if (stream.loadingFilter) throw new Error("原站正在切换筛选，请稍后重试");
      previous = { userFilters: [...stream.userFilters], filter: stream.filter,
        filterRepliesToPostNumber: stream.filterRepliesToPostNumber, filterUpwardsPostID: stream.filterUpwardsPostID };
      if (username) await stream.filterParticipant(username);
      else await stream.refresh({ cancelFilter: true });
      const pathTopicId = location.pathname.match(/^\/t\/(?:(\d+)|[^/]+\/(\d+))(?:\/|$)/);
      if (String(controller.model?.id) !== topicId || (pathTopicId?.[1] || pathTopicId?.[2]) !== topicId) throw new Error("当前主题已切换");
      controller.updateQueryParams();
      // 本次筛选需要完整快照，不能沿用前一种筛选的增量签名。
      replyTopicSnapshot = null;
      replyPostSnapshots.clear();
      document.dispatchEvent(new CustomEvent(bridgeEvent("reading-filter-result"), {
        detail: JSON.stringify({ id, topicId, userFilters: [...stream.userFilters], topReplies: stream.filter === "summary" })
      }));
      // 即使内容脚本等待已超时，迟到的原站成功也必须重新同步，而不是留下旧视图。
      queueMicrotask(() => document.dispatchEvent(new CustomEvent(bridgeEvent("reply-sync"), { detail: JSON.stringify({ topicId }) })));
    } catch (error) {
      if (stream && previous) {
        stream.setProperties({ ...previous, loadingFilter: false });
      }
      document.dispatchEvent(new CustomEvent(bridgeEvent("reading-filter-result"), {
        detail: JSON.stringify({ id, topicId, error: error.message || "原站筛选失败" })
      }));
    }
  });

  document.addEventListener(bridgeEvent("export-topic-request"), (event) => {
    const { id, topicId, loaded } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const topic = owner.lookup("controller:topic").model;
      if (String(topic?.id) !== topicId) throw new Error("当前主题已切换");
      const stream = topic.postStream;
      if (stream.loadingFilter) throw new Error("主题正在切换筛选，请稍后导出");
      document.dispatchEvent(new CustomEvent(bridgeEvent("export-topic-result"), {
        detail: JSON.stringify({ id, payload: {
          id: topic.id, title: topic.title, posts_count: topic.posts_count,
          // 作者筛选与摘要筛选都只给出命中楼，导出全部回复时不能把这套流当成完整流。
          filtered: Boolean(stream.filter) || stream.userFilters.length > 0,
          post_stream: { stream: [...stream.stream], posts: stream.posts.map((post) => postFieldValues(post)) },
          // 已加载范围读取整个 identityMap（含翻页移出窗口与树登记的楼层），其他范围不序列化这份数据。
          ...(loaded ? { loaded_posts: Array.from(stream.loadedPosts)
            .filter((post) => String(post.topic_id) === topicId)
            .map((post) => postFieldValues(post)) } : {})
        } })
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("export-topic-result"), {
        detail: JSON.stringify({ id, error: error.message })
      }));
    }
  });

  // 导出只投影原生组件已经给出的状态文案；临时宿主和模型在读取后立即释放。
  document.addEventListener(bridgeEvent("export-states-request"), async (event) => {
    const { id, topicId, posts } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const topic = owner.lookup("controller:topic").model;
      if (String(topic?.id) !== topicId) throw new Error("当前主题已切换");
      const Component = window.require("@ember/component");
      const Container = window.require("discourse/components/render-glimmer-container").default;
      const curry = window.require("ember-curry-component").default;
      const runloop = window.require("@ember/runloop");
      const bodies = {};
      for (const data of posts) {
        if (!Number.isInteger(data.id) || !Number.isInteger(data.post_number)
          || (data.topic_id !== undefined && String(data.topic_id) !== topicId)) throw new Error("导出状态楼层身份不正确");
        const { post } = createEmbeddedTreePost(owner, topic, data);
        const element = document.createElement("div");
        element.hidden = true;
        document.body.append(element);
        let host;
        try {
          const Native = window.require(data.post_type === 3 ? "discourse/components/post/small-action" : "discourse/components/post/cooked-html").default;
          const Host = Component.default.extend({ layout: Component.getComponentTemplate(Container), renderGlimmer: {
            _registrations: [{ element, component: curry(Native, { post, streamElement: true }, owner), data: {} }]
          } });
          await new Promise((resolve) => runloop.join(() => {
            host = Host.create(owner.ownerInjection());
            host.appendTo(document.body);
            runloop.schedule("afterRender", resolve);
          }));
          if (String(owner.lookup("controller:topic").model?.id) !== topicId) throw new Error("当前主题已切换");
          const view = element.cloneNode(true);
          view.querySelectorAll("button, input, select, textarea, script, style, svg").forEach((node) => node.remove());
          const text = view.textContent.trim();
          if (!text) throw new Error(`#${data.post_number} 楼原站未提供可导出的状态文案`);
          const paragraph = document.createElement("p");
          paragraph.textContent = text;
          bodies[data.id] = paragraph.outerHTML;
        } finally {
          try { releaseHostResources({ host, post, ownsPost: true }, false); }
          finally { element.remove(); }
        }
      }
      document.dispatchEvent(new CustomEvent(bridgeEvent("export-states-result"), { detail: JSON.stringify({ id, bodies }) }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("export-states-result"), { detail: JSON.stringify({ id, error: error.message }) }));
    }
  });

  function postSyncStatus(post) {
    const author = replyAuthors.get(post.id);
    if (author) return author.user.status ?? null;
    const status = post.user?.status;
    return status === undefined ? post.user_status ?? null : status;
  }

  // 原站模型上的 computed 投影：HTTP 载荷里没有这两个字段，只有在模型上取值，
  // 树内的点赞入口才不会因为字段缺失而全部禁用。
  function postComputedValues(post) {
    const status = postSyncStatus(post);
    const { showLike, canToggleLike } = post;
    return {
      user_status: status,
      showLike: showLike === undefined ? null : Boolean(showLike),
      canToggleLike: canToggleLike === undefined ? null : Boolean(canToggleLike)
    };
  }

  function snapshotPost(post, computed, previous) {
    let fields = previous;
    let index = 0;
    function record(value) {
      const current = value && typeof value === "object" ? JSON.stringify(value) : value;
      // 首处变化才复制已核对的前缀，已发布的快照始终只读。
      if (fields === previous && (!previous || previous[index] !== current)) {
        fields = previous ? previous.slice(0, index) : [];
      }
      if (fields !== previous) fields.push(current);
      index++;
    }
    for (const key of postFields) record(post[key]);
    for (const key in computed) {
      if (Object.hasOwn(computed, key)) record(computed[key]);
    }
    const boosts = post.boosts;
    if (Array.isArray(boosts) && !boosts.length) {
      // 空数组的 JSON 快照固定，仍与未提供 Boost 字段区分。
      record("[]");
      return fields;
    }
    // 先记录条目结构和权限，再按原顺序比较正文原串，避免每次同步转义 HTML。
    record(boosts?.map((boost) => {
      const metadata = [];
      for (const key of boostFields) {
        const value = boost[key];
        metadata.push(key === "cooked" && typeof value === "string" ? "" : value);
      }
      const user = boost.user;
      for (const key of boostUserFields) metadata.push(user?.[key]);
      return metadata;
    }));
    boosts?.forEach((boost) => {
      const body = boost.cooked;
      record(typeof body === "string" ? body : undefined);
    });
    return fields;
  }

  function boostUserValues(user) {
    const values = {};
    for (const key of boostUserFields) values[key] = user?.[key];
    return values;
  }

  function postSyncValues(post, computed) {
    const values = Object.assign(postFieldValues(post), computed ?? postComputedValues(post));
    values.boosts = post.boosts?.map((boost) => {
      const data = {};
      for (const key of boostFields) data[key] = boost[key];
      data.user = boostUserValues(boost.user);
      return data;
    });
    return values;
  }

  document.addEventListener(bridgeEvent("reply-sync"), (event) => {
    if (document.hidden) return;
    const { topicId } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const topic = owner.lookup("controller:topic").model;
      if (!topicId || String(topic?.id) !== topicId) {
        replyTopicId = "";
        replyTopicSnapshot = null;
        replyPostSnapshots.clear();
        treeRegisteredPostIds.clear();
        treeRevealedIgnoredIds.clear();
        treeRegisteredTopicId = '';
        releaseTreePollSync();
        releaseTreeReading();
        resetFloorTimeline();
        return;
      }
      if (replyTopicId !== topicId) {
        releaseTreePollSync();
        replyTopicSnapshot = null;
        replyPostSnapshots.clear();
        // 内容脚本可能已为新主题登记，不因首个同步再清一次。
        if (treeRegisteredTopicId !== topicId) {
          treeRegisteredPostIds.clear();
          treeRevealedIgnoredIds.clear();
          treeRegisteredTopicId = topicId;
        }
        releaseTreeReading();
      }
      replyTopicId = topicId;
      const stream = topic.postStream;
      if (stream.loadingFilter) return;
      if (treePollSync?.topicId !== topicId && cookedHosts.size && document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]')) {
        for (const entry of cookedHosts.values()) {
          if (entry.element.isConnected && String(entry.post.topic_id) === topicId && entry.post.polls?.length && !entry.ownsPost) {
            syncTreePolls(owner, topic);
            break;
          }
        }
      }
      // loadedPosts 覆盖整个原站 identityMap：既包括当前窗口，也包括原站翻页后留下的缓存和树登记楼层。
      const changedPosts = [];
      const snapshots = new Map();
      for (const post of stream.loadedPosts) {
        const id = String(post.id);
        // 原始字符串直接比较；嵌套字段核对完整内容，保留中间楼原位编辑/回应。
        // 完整对象投影只在变化楼层执行，未变 cooked 不做转义和跨世界序列化。
        const previous = replyPostSnapshots.get(id);
        const computed = postComputedValues(post);
        const snapshot = snapshotPost(post, computed, previous);
        snapshots.set(id, snapshot);
        if (snapshot !== previous) changedPosts.push(postSyncValues(post, computed));
      }
      const ids = stream.stream;
      const data = { topicId, topReplies: stream.filter === "summary", userFilters: [...stream.userFilters], ownerUsername: topic.details.created_by?.username || "", user_badges: topic.user_badges, context: replyTreeContext(owner, topic) };
      const signature = JSON.stringify(data);
      // 原站可能原位增删或重排，以上次发送的独立序列逐项比较。
      const previousIds = replyTopicSnapshot?.ids;
      const sameStream = previousIds?.length === ids.length && previousIds.every((id, index) => id === ids[index]);
      if (!sameStream || signature !== replyTopicSnapshot.signature || changedPosts.length) {
        const sentIds = sameStream ? previousIds : [...ids];
        document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), { detail: JSON.stringify({ ...data, stream: sentIds, posts: changedPosts }) }));
        replyTopicSnapshot = { signature, ids: sentIds };
      }
      replyPostSnapshots = snapshots;
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), {
        detail: JSON.stringify({ topicId, error: error.message || "原站回复同步失败" })
      }));
    }
  });

  document.addEventListener(bridgeEvent('reply-read-state-request'), (event) => {
    const { topicId } = JSON.parse(event.detail);
    try {
      const owner = window.require('discourse/lib/get-owner').getOwnerWithFallback();
      const topic = owner.lookup('controller:topic').model;
      if (String(topic?.id) !== topicId) throw new Error('当前主题与已读同步请求不一致');
      const posts = new Map(topic.postStream.posts.map((post) => [String(post.id), post]));
      if (treeRegisteredTopicId === topicId) {
        for (const id of treeRegisteredPostIds) {
          if (posts.has(id)) continue;
          const post = topic.postStream.findLoadedPost(id);
          if (post) posts.set(id, post);
        }
      }
      document.dispatchEvent(new CustomEvent(bridgeEvent('reply-read-state'), {
        detail: JSON.stringify({ topicId, posts: [...posts.values()].map((post) => ({ id: post.id, read: post.read })) })
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent('reply-read-state'), {
        detail: JSON.stringify({ topicId, error: error.message || '原站已读状态读取失败' })
      }));
    }
  });

  let treeReading = null;

  function releaseTreeReading() {
    if (!treeReading) return;
    const { service, original, wrapped, appEvents, onTimings, onFailure, jquery } = treeReading;
    if (service.setOnscreen === wrapped) {
      original.call(service, [], []);
      service.setOnscreen = original;
    }
    appEvents.off('topic:timings-sent', onTimings);
    jquery(document).off('ajaxError.betterldReading', onFailure);
    treeReading = null;
  }

  function trackTreeReading(owner, topic, visiblePostIds) {
    const service = owner.lookup('service:screen-track');
    if (treeReading && (treeReading.service !== service || treeReading.topicId !== String(topic.id))) releaseTreeReading();
    if (!treeReading) {
      const original = service.setOnscreen;
      const appEvents = owner.lookup('service:app-events');
      const reading = { service, original, appEvents, topicId: String(topic.id), onScreen: [], readOnScreen: [] };
      reading.wrapped = function (onscreen, readOnscreen) {
        const active = !document.hidden && String(owner.lookup('controller:topic').model?.id) === reading.topicId
          && document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]');
        return original.call(this, active ? reading.onScreen : onscreen, active ? reading.readOnScreen : readOnscreen);
      };
      reading.jquery = window.require('jquery').default;
      reading.onFailure = (_event, xhr, request) => {
        if (new URL(request.url, location.href).pathname !== '/topics/timings') return;
        const requestTopicId = typeof request.data === 'string' ? new URLSearchParams(request.data).get('topic_id') : request.data?.topic_id;
        if (String(requestTopicId) !== reading.topicId || String(owner.lookup('controller:topic').model?.id) !== reading.topicId) return;
        const errors = xhr.responseJSON?.errors;
        const message = Array.isArray(errors) ? errors.join('；') : xhr.responseJSON?.error || xhr.statusText || '网络请求失败';
        document.dispatchEvent(new CustomEvent(bridgeEvent('reply-reading-status'), {
          detail: JSON.stringify({ topicId: reading.topicId, error: `阅读登记失败（HTTP ${xhr.status}）：${message}；等待原站恢复` })
        }));
      };
      reading.onTimings = (data) => {
        if (String(data.topic_id) !== reading.topicId || String(owner.lookup('controller:topic').model?.id) !== reading.topicId) return;
        document.dispatchEvent(new CustomEvent(bridgeEvent('reply-reading-status'), { detail: JSON.stringify({ topicId: reading.topicId, error: '' }) }));
        const numbers = new Set(Object.keys(data.timings).map(Number));
        for (const id of treeRegisteredPostIds) {
          const post = topic.postStream.findLoadedPost(id);
          if (post && numbers.has(post.post_number)) post.set('read', true);
        }
        document.dispatchEvent(new CustomEvent(bridgeEvent('reply-sync'), { detail: JSON.stringify({ topicId: reading.topicId }) }));
      };
      service.setOnscreen = reading.wrapped;
      appEvents.on('topic:timings-sent', reading.onTimings);
      reading.jquery(document).on('ajaxError.betterldReading', reading.onFailure);
      treeReading = reading;
    }
    const ignored = owner.lookup('service:current-user')?.ignored_users || [];
    const onScreen = [];
    const readOnScreen = [];
    for (const id of new Set(visiblePostIds)) {
      const post = topic.postStream.findLoadedPost(id);
      if (!post || post.cooked_hidden || typeof post.cooked !== 'string' || !post.cooked.trim()) continue;
      if (ignored.includes(post.username) && !treeRevealedIgnoredIds.has(String(post.id))) continue;
      onScreen.push(post.post_number);
      if (post.read) readOnScreen.push(post.post_number);
    }
    treeReading.onScreen = onScreen;
    treeReading.readOnScreen = readOnScreen;
    treeReading.original.call(service, treeReading.onScreen, treeReading.readOnScreen);
  }

  document.addEventListener(bridgeEvent('reply-reading-release'), releaseTreeReading);
  window.addEventListener('pagehide', releaseTreeReading);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseTreeReading();
  });

  document.addEventListener(bridgeEvent("reply-position"), (event) => {
    const { topicId, postNumber, postId, streamIndex, ratio, visiblePostIds = [], active, timeoutMs, canReturnToTree } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const controller = owner.lookup("controller:topic");
      const topic = controller.model;
      if (String(topic?.id) !== topicId || !active || document.hidden) {
        releaseTreeReading();
        if (String(topic?.id) !== topicId) return;
      } else {
        trackTreeReading(owner, topic, visiblePostIds);
        const post = topic.postStream.findLoadedPost(postId);
        if (post && visiblePostIds.includes(post.id) && streamIncludesPost(topic.postStream.stream, post.id, streamIndex)) {
          if (String(controller.currentPostId) !== String(post.id)) controller.currentPostChanged({ post });
          controller.currentPostScrolled({ percent: Number(ratio) || 0 });
        }
      }
      syncFloorTimeline(topic, active ? Number(postNumber) : nativePostNumber(controller), active, timeoutMs, canReturnToTree);
    } catch (error) {
      console.error("[betterLD] floor timeline sync failed", error);
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-data"), { detail: JSON.stringify({ topicId, error: error.message }) }));
    }
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.('.topic-timeline :is(.start-date, .now-date)');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
      || !document.querySelector('.container.posts[data-betterld-reply-tree-active="true"]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    jumpReply(Number(link.pathname.split('/').pop()));
  }, true);

  document.addEventListener(bridgeEvent("reply-compose"), async (event) => {
    const { id, topicId, postId } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const controller = owner.lookup("controller:topic");
      const topic = controller.model;
      if (String(topic?.id) !== topicId) throw new Error("主题已切换，请在当前主题重新回复");
      if (!topic.details.can_create_post) throw new Error("当前主题不允许回复");
      // 树登记的楼层已在原站 identityMap 里，不再另发一次 HTTP find。
      const post = topic.postStream.findLoadedPost(postId);
      if (!post) throw new Error("目标楼层尚未登记，请重试");
      if (String(controller.model?.id) !== topicId) throw new Error("主题已切换，请在当前主题重新回复");
      if (Number(post.topic_id) !== Number(topicId)) throw new Error("回复目标不属于当前主题");
      post.set("topic", topic);
      await controller.replyToPost(post);
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-composed"), { detail: JSON.stringify({ id }) }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("reply-composed"), {
        detail: JSON.stringify({ id, error: error.message || "原站回复编辑器打开失败" })
      }));
    }
  });

  // Boost 用原站自己的创建流程：它负责乐观写入模型、CSRF 与错误弹窗，模型随后回到同一条同步路径。
  document.addEventListener(bridgeEvent("reply-boost"), async (event) => {
    const { id, topicId, postId, raw } = JSON.parse(event.detail);
    let boost = null;
    let error = "";
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const controller = owner.lookup("controller:topic");
      const topic = controller.model;
      if (String(topic?.id) !== topicId) throw new Error("主题已切换，请在当前主题重新 Boost");
      const currentUser = owner.lookup("service:current-user");
      if (!currentUser) throw new Error("请登录后使用 Boost");
      // 树登记的楼层已在原站 identityMap 里，不再另发一次 HTTP find。
      const post = topic.postStream.findLoadedPost(postId);
      if (!post) throw new Error("目标楼层尚未载入，请重试");
      if (post.can_boost !== true) throw new Error("当前楼层不允许 Boost");
      post.set("topic", topic);
      // 插件模块不在核心模块命名空间，直接走原站的 ajax（带 CSRF）调同一接口，并按插件自己的方式写回模型。
      const { ajax } = window.require("discourse/lib/ajax");
      const created = await ajax(`/discourse-boosts/posts/${post.id}/boosts`, { type: "POST", data: { raw } });
      if (!created?.id) throw new Error("原站没有返回这条 Boost");
      // 原站的 boost_added 实时回调也会写模型，所以按插件自己的去重规则（id 或同一用户）合并，不盲目追加。
      const boosts = post.boosts || [];
      const existing = boosts.some((boost) => boost.id === created.id || boost.user?.id === created.user?.id);
      post.set("boosts", existing
        ? boosts.map((boost) => (boost.id === created.id || boost.user?.id === created.user?.id ? created : boost))
        : [...boosts, created]);
      post.set("can_boost", false);
      boost = {
        id: created.id,
        cooked: created.cooked,
        can_delete: created.can_delete,
        can_flag: created.can_flag,
        user: boostUserValues(created.user)
      };
    } catch (e) {
      error = e.message || "Boost 提交失败";
    }
    document.dispatchEvent(new CustomEvent(bridgeEvent("reply-boosted"), {
      detail: JSON.stringify({ id, error, boost })
    }));
  });

  document.addEventListener(bridgeEvent('reply-action'), async (event) => {
    const { id, topicId, postId, action, boostId, permissions, cooked, updated } = JSON.parse(event.detail);
    let result = {};
    try {
      const owner = window.require('discourse/lib/get-owner').getOwnerWithFallback();
      const controller = owner.lookup('controller:topic');
      const topic = controller.model;
      const post = topic?.postStream.findLoadedPost(postId);
      const assertTopic = () => {
        if (String(controller.model?.id) !== topicId || Number(post?.topic_id) !== Number(topicId)) throw new Error('目标楼层不属于当前主题');
      };
      assertTopic();
      if (action === 'reveal') {
        if (!post.can_see_hidden_post || typeof cooked !== 'string' || !cooked.trim()) throw new Error('隐藏正文权限或响应无效');
        post.setProperties({ cooked, cooked_hidden: false });
      } else if (action === 'like-check') {
        if (!owner.lookup('service:current-user') || post.showLike === false || post.canToggleLike === false) throw new Error('当前不允许更改回应');
      } else if (action === 'reaction-update') {
        if (Number(updated?.id) !== Number(post.id) || Number(updated.post_number) !== post.post_number) throw new Error('回应结果楼层不匹配');
        post.setProperties(Object.fromEntries(['reactions', 'reaction_users_count', 'current_user_reaction', 'actions_summary'].filter((key) => key in updated).map((key) => [key, updated[key]])));
      } else if (action === 'ignore-reveal') {
        const ignored = owner.lookup('service:current-user')?.ignored_users || [];
        if (!ignored.includes(post.username)) throw new Error('当前楼层不处于忽略状态');
        if (updated) {
          if (Number(updated.id) !== Number(post.id) || updated.post_number !== post.post_number || (updated.topic_id !== undefined && Number(updated.topic_id) !== Number(topicId))) throw new Error('忽略回复响应身份不匹配');
          post.setProperties(postFieldValues(updated, true));
        }
        if (!post.cooked_hidden && !post.deleted_post_placeholder && !post.deleted_at && !post.user_deleted && (typeof post.cooked !== 'string' || !post.cooked.trim())) throw new Error('该忽略回复的正文尚未载入');
        treeRevealedIgnoredIds.add(String(post.id));
      } else {
        const currentUser = owner.lookup('service:current-user');
        if (!currentUser) throw new Error('请登录后管理 Boost');
        const boost = post.boosts?.find((entry) => Number(entry.id) === Number(boostId));
        if (!boost) throw new Error('这条 Boost 已不存在');
        if (permissions) Object.assign(boost, {
          can_delete: permissions.can_delete, can_flag: permissions.can_flag,
          available_flags: permissions.available_flags, user_flag_status: permissions.user_flag_status
        });
        if (action === 'boost-delete') {
          if (boost.can_delete !== true) throw new Error('当前无权删除这条 Boost');
          const own = Number(boost.user?.id) === Number(currentUser.id);
          if (!own) {
            document.dispatchEvent(new CustomEvent(bridgeEvent('reply-action-wait'), { detail: JSON.stringify({ id, waiting: true }) }));
            try {
              const confirmed = await owner.lookup('service:dialog').yesNoConfirm({
                message: window.require('discourse-i18n').i18n('discourse_boosts.confirm_delete_boost')
              });
              if (!confirmed) result.cancelled = true;
            } finally {
              document.dispatchEvent(new CustomEvent(bridgeEvent('reply-action-wait'), { detail: JSON.stringify({ id, waiting: false }) }));
            }
          }
          if (!result.cancelled) {
            assertTopic();
            if (boost.can_delete !== true || !post.boosts?.some((entry) => Number(entry.id) === Number(boost.id))) throw new Error('Boost状态已改变，请重试');
            await window.require('discourse/lib/ajax').ajax(`/discourse-boosts/boosts/${boost.id}`, { type: 'DELETE' });
            assertTopic();
            post.set('boosts', (post.boosts || []).filter((entry) => Number(entry.id) !== Number(boost.id)));
            if (own) post.set('can_boost', true);
          }
        } else if (action === 'boost-flag') {
          if (boost.can_flag !== true || !Array.isArray(boost.available_flags)) throw new Error('当前无权举报这条 Boost或举报选项不可用');
          const moduleName = Object.keys(window.require.entries).find((name) => name.endsWith('/lib/boost-flag'));
          if (!moduleName) throw new Error('原站 Boost 举报组件不可用');
          const FlagTarget = window.require(moduleName).default;
          const flagTarget = new FlagTarget(owner);
          flagTarget.boostId = boost.id;
          flagTarget.availableFlags = boost.available_flags;
          owner.lookup('service:modal').show(window.require('discourse/components/modal/flag').default, {
            model: { flagTarget, flagModel: { ...boost, user_id: boost.user.id, username: boost.user.username }, setHidden: () => {} }
          });
        } else if (action !== 'boost-inspect') throw new Error('不支持的树内操作');
        // 嵌套 Boost 对象不是 tracked；更新数组让所有原站宿主收到权限变化。
        post.set('boosts', [...(post.boosts || [])]);
      }
      result.post = postSyncValues(post);
      queueMicrotask(() => document.dispatchEvent(new CustomEvent(bridgeEvent('reply-sync'), { detail: JSON.stringify({ topicId }) })));
    } catch (error) {
      result.error = error.message || '原站操作失败';
    }
    document.dispatchEvent(new CustomEvent(bridgeEvent('reply-action-result'), { detail: JSON.stringify({ id, ...result }) }));
  });

  // 当前列表路由的主题数据就在站点自己的模型里（服务端预载、无限滚动、客户端路由取回的都在），
  // 直接投影列表条目与已有计数，头像按模板解析、统计展示仍由内容脚本共用实现。
  function isoOrEmpty(value) {
    if (!value) return "";
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
    return typeof value === "string" ? value : "";
  }

  // 原站模型里没有的字段一律留空，消费端按缺字段处理，不写占位假值。
  function numberOrNull(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
  }

  function stringOrEmpty(value) {
    return typeof value === "string" ? value : "";
  }

  function arrayOrEmpty(value) {
    return Array.isArray(value) ? value : [];
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  // 列表条目的最终形状在这里定下来：内容脚本直接消费 entries，不再自己 join 用户表。
  function topicListEntry(topic, users) {
    const posters = arrayOrEmpty(topic.posters);
    const firstPoster = posters[0];
    const firstPosterId = firstPoster?.user?.id ?? firstPoster?.user_id ?? firstPoster?.userId;
    const firstPosterUser = users.get(firstPosterId);
    const participants = [];
    const seenAvatars = new Set();
    for (const poster of posters) {
      const user = users.get(poster.user?.id ?? poster.user_id ?? poster.userId);
      if (!user) continue;
      const avatarTemplate = stringOrEmpty(user.avatar_template ?? user.avatarTemplate).trim();
      if (!avatarTemplate || seenAvatars.has(avatarTemplate)) continue;
      seenAvatars.add(avatarTemplate);
      participants.push({ username: cleanText(user.username), avatarTemplate });
      if (participants.length === 4) break;
    }
    const creatorAvatar = stringOrEmpty(topic.creator?.avatar_template ?? topic.creator?.avatarTemplate);
    return {
      id: String(topic.id),
      watched: topic.visited === true || numberOrNull(topic.last_read_post_number) > 0,
      // 列表与详情推荐模型都带创建者身份；没有 id 时退回 posters[0]。
      authorId: numberOrNull(topic.creator_id ?? topic.creator?.id) || Number(firstPosterId) || 0,
      authorAvatar: creatorAvatar || stringOrEmpty(firstPosterUser?.avatar_template ?? firstPosterUser?.avatarTemplate),
      author: cleanText(topic.creator?.username) || cleanText(firstPosterUser?.username),
      activityAt: cleanText(isoOrEmpty(topic.last_posted_at ?? topic.lastPostedAt)
        || isoOrEmpty(topic.bumped_at ?? topic.bumpedAt)),
      createdAt: cleanText(isoOrEmpty(topic.created_at ?? topic.createdAt)),
      counts: {
        posts_count: numberOrNull(topic.posts_count ?? topic.postsCount),
        reply_count: numberOrNull(topic.reply_count ?? topic.replyCount),
        like_count: numberOrNull(topic.like_count ?? topic.likeCount),
        views: numberOrNull(topic.views)
      },
      participants
    };
  }

  function currentTopicListPayload() {
    const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
    const name = owner.lookup("service:router")?.currentRouteName;
    const model = name ? owner.lookup(`route:${name}`)?.currentModel : null;
    const currentTopic = name?.startsWith("topic.") ? owner.lookup("controller:topic")?.model : null;
    const category = currentTopic?.category;
    const currentMetadata = currentTopic ? {
      id: String(currentTopic.id),
      ...(currentTopic.details?.created_by?.username?.trim() ? { author: currentTopic.details.created_by.username.trim() } : {}),
      ...(currentTopic.details?.created_by?.avatar_template ? { author_avatar_template: currentTopic.details.created_by.avatar_template } : {}),
      ...(category?.id && category.name ? { category: { id: String(category.id), name: category.name } }
        : currentTopic.category_id === null ? { category: null } : {}),
      ...(Array.isArray(currentTopic.tags) ? { tags: currentTopic.tags.map((tag) => typeof tag === "string" ? tag : tag.name).filter((tag) => typeof tag === "string" && tag.trim()) } : {})
    } : null;
    let list = model?.list ?? model;
    if (name === "full-page-search") list = owner.lookup("controller:full-page-search")?.model;
    if (name?.startsWith("topic.")) {
      const topic = owner.lookup("controller:topic")?.model;
      list = { topics: [...arrayOrEmpty(topic?.suggestedTopics), ...arrayOrEmpty(topic?.relatedTopics)] };
    }
    const topics = Array.isArray(list?.topics) ? list.topics
      : Array.isArray(list?.topic_list?.topics) ? list.topic_list.topics : null;
    if (!topics?.length && !currentMetadata) return null;
    const entries = topics || [];
    const users = new Map([
      ...arrayOrEmpty(list?.users ?? model?.users),
      ...entries.flatMap((topic) => arrayOrEmpty(topic.posters).map((poster) => poster.user).filter(Boolean))
    ].map((user) => [user.id, user]));
    return {
      current_topic: currentMetadata,
      entries: entries.map((topic) => topicListEntry(topic, users))
    };
  }

  document.addEventListener(bridgeEvent("topic-list-request"), (event) => {
    const { id } = JSON.parse(event.detail);
    let payload = null;
    try {
      payload = currentTopicListPayload();
    } catch (error) {
      console.error("[betterLD] 原站主题列表读取失败", error);
    }
    document.dispatchEvent(new CustomEvent(bridgeEvent("topic-list"), {
      detail: JSON.stringify({ id, payload })
    }));
  });

  document.addEventListener(bridgeEvent("search-state-request"), (event) => {
    const { id } = JSON.parse(event.detail);
    try {
      const owner = window.require("discourse/lib/get-owner").getOwnerWithFallback();
      const route = owner.lookup("service:router").currentRouteName;
      const controller = route === "full-page-search" ? owner.lookup("controller:full-page-search") : null;
      const model = controller?.model;
      const term = model?.grouped_search_result?.term;
      const ready = Boolean(controller && typeof term === "string" && term === controller.q
        && Array.isArray(model.posts) && !controller.searching && !controller.loading
        && !controller.error && !controller.invalidSearch && controller.searchActive
        && controller.usingDefaultSearchType && !controller.context && !controller.isPrivateMessage && !controller.isPMOnly);
      // 搜索命中帖的作者以原站搜索模型的 user_id 为准，不从用户名字符串反推。
      const authors = ready ? Object.fromEntries(model.posts.map((post) => [String(post.topic_id), post.user_id])) : {};
      // resultCount 包含 AI 推荐及用户等其他结果，不能代表普通主题搜索是否命中。
      document.dispatchEvent(new CustomEvent(bridgeEvent("search-state"), {
        detail: JSON.stringify({ id, ready, query: ready ? term : "", empty: ready && model.posts.length === 0, authors })
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(bridgeEvent("search-state"), { detail: JSON.stringify({ id, error: error.message }) }));
    }
  });

  document.addEventListener(bridgeEvent("refresh"), async (event) => {
    const { id, href } = JSON.parse(event.detail);
    try {
      if (href !== location.href) throw new Error("页面已切换，请在当前页面重新刷新");
      if (pending && pendingHref !== href) throw new Error("上一页面仍在刷新，请稍后再试");
      if (!pending) {
        pendingHref = href;
        pending = (async () => {
          const { getOwnerWithFallback } = window.require("discourse/lib/get-owner");
          const owner = getOwnerWithFallback();
          const router = owner.lookup("service:router");
          if (router.currentRouteName.startsWith("topic.")) {
            const controller = owner.lookup("controller:topic");
            const stream = controller.model.postStream;
            let refresh;
            window.require("@ember/runloop").join(() => {
              const loaded = stream.loaded;
              refresh = stream.refresh({
                nearPost: nativePostNumber(controller) || 1,
                forceLoad: true,
                refreshInPlace: true
              });
              // forceLoad 同步清 loaded；原站模板据此卸载整个帖子区。
              // 同一 runloop 保留已有内容；请求更新与拒绝仍沿原站 refresh 返回。
              if (loaded) stream.loaded = true;
            });
            await refresh;
          } else {
            await router.refresh();
          }
        })().finally(() => { pending = null; });
      }
      await pending;
      document.dispatchEvent(new CustomEvent(bridgeEvent("refreshed"), {
        detail: JSON.stringify({ id, href })
      }));
    } catch (error) {
      const response = error?.jqXHR || error;
      const header = (name) => response?.getResponseHeader?.(name) || "";
      document.dispatchEvent(new CustomEvent(bridgeEvent("refreshed"), {
        detail: JSON.stringify({
          id, href,
          error: error.message || "原站局部刷新失败",
          status: response?.status,
          retryAfter: header("Retry-After"),
          // 可读取响应头时上报站点挑战，与插件主动请求共用后台冷却。
          challenge: header("cf-mitigated") === "challenge"
        })
      }));
    }
  });

  // 动效订阅独立于正文桥初始化，失败明确报告且不阻断原有功能。
  try {
    const navigationEvents = window.require('discourse/lib/get-owner').getOwnerWithFallback().lookup('service:app-events');
    navigationEvents.on('page:changed', () => {
      document.dispatchEvent(new CustomEvent(bridgeEvent('page-changed')));
    });
  } catch (error) {
    console.error('[betterLD] navigation event subscription failed', error);
  }
})();
