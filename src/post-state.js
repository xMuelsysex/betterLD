(() => {
  "use strict";

  // 合并、分页与导出共用服务端状态；普通空正文始终保留为数据缺口。
  function bodyState(post) {
    if (post.cooked_hidden) return "hidden";
    if (post.deleted_post_placeholder || post.deleted_at || post.user_deleted) return "deleted";
    if (post.post_type === 3) return "action";
    if (typeof post.cooked === "string" && post.cooked.trim()) return "ready";
    return "";
  }

  globalThis.BETTERLD_POST_STATE = Object.freeze({ bodyState });
})();
