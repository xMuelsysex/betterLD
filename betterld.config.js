const wallpaperModes = Object.freeze({
  none: "none",
  random: "random",
  builtin: "builtin",
  url: "url",
  local: "local"
});

// 空值表示不写 order 参数，即 LinuxDo 默认的最后回复（bumped_at）倒序
const topicSortOrders = Object.freeze({
  activity: "",
  created: "created"
});

const userPageAppearances = Object.freeze([
  Object.freeze({ path: "activity", key: "userActivityAllAppearance", label: "全部活动", englishLabel: "All activity" }),
  Object.freeze({ path: "activity/topics", key: "userActivityTopicsAppearance", label: "话题", englishLabel: "Topics" }),
  Object.freeze({ path: "activity/replies", key: "userActivityRepliesAppearance", label: "回复", englishLabel: "Replies" }),
  Object.freeze({ path: "activity/read", key: "userActivityReadAppearance", label: "已读", englishLabel: "Read" }),
  Object.freeze({ path: "activity/drafts", key: "userActivityDraftsAppearance", label: "草稿", englishLabel: "Drafts" }),
  Object.freeze({ path: "activity/likes-given", key: "userActivityLikesGivenAppearance", label: "赞", englishLabel: "Likes" }),
  Object.freeze({ path: "activity/bookmarks", key: "userActivityBookmarksAppearance", label: "书签", englishLabel: "Bookmarks" }),
  Object.freeze({ path: "activity/bookmarks-with-reminders", key: "userActivityBookmarkRemindersAppearance", label: "带提醒的书签", englishLabel: "Bookmarks with reminders" }),
  Object.freeze({ path: "activity/pending", key: "userActivityPendingAppearance", label: "待审核帖子", englishLabel: "Pending posts" }),
  Object.freeze({ path: "activity/payments", key: "userActivityPaymentsAppearance", label: "付款", englishLabel: "Payments" }),
  Object.freeze({ path: "activity/shared-artifacts", key: "userActivitySharedArtifactsAppearance", label: "共享制品", englishLabel: "Shared artifacts" }),
  Object.freeze({ path: "activity/assigned", key: "userActivityAssignedAppearance", label: "已指定", englishLabel: "Assigned" }),
  Object.freeze({ path: "activity/boosts-given", key: "userActivityBoostsGivenAppearance", label: "Boosts", englishLabel: "Boosts" }),
  Object.freeze({ path: "activity/reactions", key: "userActivityReactionsAppearance", label: "回应", englishLabel: "Reactions" }),
  Object.freeze({ path: "activity/votes", key: "userActivityVotesAppearance", label: "投票", englishLabel: "Votes" }),
  Object.freeze({ path: "activity/solved", key: "userActivitySolvedAppearance", label: "已解决", englishLabel: "Solved" }),
  Object.freeze({ path: "activity/shared-ai-artifacts", key: "userActivitySharedAiArtifactsAppearance", label: "共享 AI 制品", englishLabel: "Shared AI artifacts" }),
  Object.freeze({ path: "activity/shared-ai-conversations", key: "userActivitySharedAiConversationsAppearance", label: "共享 AI 对话", englishLabel: "Shared AI conversations" }),
  Object.freeze({ path: "activity/portfolio", key: "userActivityPortfolioAppearance", label: "作品集", englishLabel: "Portfolio" }),
  Object.freeze({ path: "messages", key: "userMessagesAppearance", label: "消息", englishLabel: "Messages" })
]);
const userPageAppearanceOptions = Object.freeze(["material", "original"]);

const wallpaperDefaults = Object.freeze({
  wallpaper: "",
  wallpaperMode: wallpaperModes.none,
  wallpaperId: "",
  wallpaperUrl: "",
  wallpaperLocalId: "",
  wallpaperRandomDate: "",
  wallpaperRandomUrl: ""
});

globalThis.BETTERLD_CONFIG = Object.freeze({
  homepagePath: "/",
  userProfilePath: "/u/",
  userPageAppearances,
  topicSortOrderParam: "order",
  topicSortOrders,
  topicTimeFormat: Object.freeze({ locale: "zh-CN", calendar: "gregory", numberingSystem: "latn" }),
  routePollMs: 500,
  pageDataSyncMs: 5000,
  syncDebounceMs: 160,
  navigationMotion: Object.freeze({ durationMs: 160, fromOpacity: 0.82, easing: "cubic-bezier(0.2, 0, 0, 1)" }),
  navigationPageMotion: Object.freeze({ durationMs: 240, fromOpacity: 0.68, easing: "cubic-bezier(0.2, 0, 0, 1)" }),
  syncQuotaBytes: 102400,
  syncItemQuotaBytes: 8192,
  syncChunkPrefix: "betterld.settings.chunk.",
  settingsCommitDelayMs: 220,
  settingsSearchResultLimit: 12,
  settingsSearchHighlightMs: 2400,
  browserDnsGuides: Object.freeze({
    chrome: Object.freeze({
      label: "Chrome",
      url: "chrome://settings/security",
      path: "设置 → 隐私和安全 → 安全 → 使用安全 DNS",
      hint: "也可在 Chrome 设置中搜索「安全 DNS」，选择服务商或自定义地址。",
      canOpen: true
    }),
    firefox: Object.freeze({
      label: "Firefox",
      url: "about:preferences#privacy",
      path: "设置 → 隐私与安全 → 基于 HTTPS 的 DNS",
      hint: "复制下方地址到浏览器地址栏，找到「基于 HTTPS 的 DNS」，选择保护级别与服务商。",
      canOpen: false
    })
  }),
  fontRecommendedStack: "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif",
  listControlsScrollThreshold: 8,
  scrollTopThreshold: 16,
  authorLoadingLabel: "作者信息加载中…",
  authorPlaceholder: "作者信息不可用",
  topicRequestMinIntervalMs: 800,
  topicRequestTimeoutMs: 30000,
  // 后台许可涵盖取数与原站投影；文档退出后在此期限回收占位。
  topicRequestLeaseMs: 120000,
  topicRequestWindowMs: 8000,
  topicRequestMaxPerWindow: 10,
  topicExport: Object.freeze({
    filenamePrefix: "linuxdo",
    filenameTitleMaxLength: 80,
    objectUrlRevokeMs: 3000,
    bridgeTimeoutMs: 1500,
    htmlMaxDepth: 8,
    htmlResourceMode: "offline",
    maxRangePosts: 10000,
    // 完全离线 HTML 导出：头像按原站模板的 {size} 取值，资源由后台串行下载后内嵌为 data URL。
    // 单个资源上限是二进制字节；后台一次消息返回 base64（约 4/3），须低于浏览器消息序列化上限。
    avatarSize: 96,
    offlineFetchTimeoutMs: 20000,
    offlineMaxAssetBytes: 32 * 1024 * 1024,
    // 内嵌资源总量上限：按 base64 后长度乘以引用次数累计，即最终文件里的资源写入量。
    offlineMaxTotalBytes: 256 * 1024 * 1024,
    offlinePermissionStorageKey: "betterld.topic-export-origins",
    // 分享图排版参数逐项传给 share-image.js，缺项直接报错，模块内不设隐式默认值。
    imageShare: Object.freeze({
      width: 1080,
      maxHeight: 12000,
      padding: 64,
      fontSize: 28,
      lineHeight: 42,
      titleFontSize: 44,
      headingFontSize: 34,
      avatarSize: 56,
      imageMaxHeight: 1600,
      gap: 24,
      bg: "#f8f6ff",
      text: "#24202e",
      primary: "#6750a4",
      muted: "#625b71"
    })
  }),
  youthUser: Object.freeze({
    label: "青春版",
    registrationAfter: "2026-08-19",
    timeZone: "Asia/Shanghai",
    excludedInviter: "system",
    excludedGroup: "premium",
    cacheMs: 5 * 60 * 1000
  }),
  replyTreePageSize: 20,
  replyTreeAuthorNameMaxWidthEm: 12,
  // 可见回复缺父楼时定点补一页，额外请求沿用主题队列并单独降低频率。
  replyTreeParentLoadIntervalMs: 5000,
  replyTreeLoadAheadPx: 400,
  replyTreeBackwardLoadAheadPosts: 5,
  // 速度以 px/ms 采样，耗时包含队列等待、取数与原生正文挂载；缓冲只计展开正文。
  replyTreePrefetch: Object.freeze({
    minScreens: 2,
    maxScreens: 6,
    initialLoadMs: 1200,
    latencyMarginMs: 300,
    scrollIdleMs: 1500,
    speedSampleWeight: 0.35,
    maxBatchesPerScroll: 3
  }),
  // 树内等待状态的可见刷新间隔：只读本地队列与冷却，不产生任何请求。
  replyTreeStatusTickMs: 1000,
  // 主题请求队列优先级：数字越小越先出队；刷新沿用原有最高优先，跳楼 > 正文 > 父楼。
  topicRequestPriority: Object.freeze({ refresh: -1, jump: 0, body: 1, parent: 2, user: 3 }),
  replyTreeTimeRefreshMs: 60000,
  replyTreeActionTimeoutMs: 8000,
  replyTreeReactionHoldMs: 500,
  replyTreeReactionHoverMs: 400,
  replyTreeReactionUsersPageSize: 30,
  replyTreeReactionSummaryLimit: 3,
  replyTreeEmojiBaseUrl: "https://cdn.ldstatic.com/images/emoji/",
  replyTreeCustomEmojiUrls: Object.freeze({
    tieba_087: "https://cdn3.ldstatic.com/original/3X/2/e/2e09f3a3c7b27eacbabe9e9614b06b88d5b06343.png?v=15",
    bili_057: "https://cdn3.ldstatic.com/original/3X/1/a/1a9f6c30e88a7901b721fffc1aaeec040f54bdf3.png?v=15"
  }),
  pageRefreshMinIntervalMs: 3000,
  pageRefreshTimeoutMs: 30000,
  // 限流/质询首次等待10秒，连续失败每次增加同等时长；成功后重置。
  topicRequestCooldownMs: 10000,
  topicRequestCooldownStorageKey: "betterld.request-cooldown",
  siteTopicListTimeoutMs: 1500,
  refreshScrollTopStorageKey: "betterld.refresh-scroll-top",
  refreshScrollTopWindowMs: 2500,
  searchLoadMoreTimeoutMs: 8000,
  searchNoMoreLabels: ["没有找到更多结果", "没有更多结果", "No more results"],
  searchHistoryPanelMaxItems: 8,
  headerBlurFadePx: 32,
  sidebarTopGapPx: 24,
  libraryStorageKey: "betterld.library",
  librarySchemaVersion: 1,
  libraryFoldersMax: 64,
  libraryFolderNameMaxLength: 40,
  topicReadingViewStorageKey: "betterld.topic-reading-view",
  userMarksStorageKey: "betterld.user-marks",
  userMarksLimits: Object.freeze({ tagMaxLength: 16, noteMaxLength: 200, maxEntries: 500 }),
  libraryPositionStorageKey: "betterld.library-position",
  // 个人表情库：图片本体存扩展后台 IndexedDB，容量上限由设置项控制，缺项按默认值。
  stickerLibrary: Object.freeze({
    dbName: "betterld-stickers",
    dbVersion: 1,
    schema: "betterld.stickers",
    schemaVersion: 1,
    // 缩略图只在面板里预览，原始图片始终单独取回，避免整库大载荷往返。
    thumbnailMaxSizePx: 160,
    thumbnailType: "image/webp",
    nameMaxLength: 60,
    foldersMax: 64,
    folderNameMaxLength: 40,
    itemsMax: 5000,
    thumbBatchSize: 60,
    importMaxFiles: 500,
    zipMaxEntries: 2000,
    supportedExtensions: Object.freeze(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"]),
    // 明确不支持的格式各自报出原因，不静默跳过也不转换。
    unsupportedExtensions: Object.freeze({
      tgs: "Telegram TGS 动画",
      lottie: "Lottie 动画",
      json: "Telegram TGS／Lottie 数据文件",
      mp4: "视频文件",
      webm: "视频文件",
      mov: "视频文件",
      mkv: "视频文件",
      avi: "视频文件",
      ts: "视频文件"
    }),
    defaultOrigins: Object.freeze(["https://cdn.ldstatic.com", "https://cdn3.ldstatic.com"]),
    pendingOriginsStorageKey: "betterld.sticker-pending-origins",
    pendingOriginsMax: 12,
    // 同一批导入会连续写入，广播合并到一个窗口内，避免其他标签反复整库刷新。
    broadcastDebounceMs: 400,
    uploadTimeoutMs: 120000,
    bridgeTimeoutMs: 8000,
    panelWidthPx: 460,
    panelMaxHeightPx: 560,
    panelInsetPx: 12,
    panelGapPx: 8,
    toastDurationMs: 6000,
    acquisitionLinks: Object.freeze([
      Object.freeze({ label: "Telegram 下载 Bot", url: "https://t.me/DownloadStickersBot" }),
      Object.freeze({ label: "本地下载／转换工具", url: "https://github.com/SwaggyMacro/LottieViewConvert" })
    ]),
    downloadFilenamePrefix: "betterld-sticker",
    downloadNameMaxLength: 60,
    contextMenuIds: Object.freeze({
      save: "betterld-sticker-save-image",
      download: "betterld-sticker-download-image"
    })
  }),
  libraryDragThresholdPx: 6,
  libraryMoveStepPx: 16,
  libraryViewportInsetPx: 12,
  libraryPanelGapPx: 12,
  libraryTitleMaxLength: 500,
  webdavMaxBodyLength: 1024 * 1024,
  webdavTimeoutMs: 30000,
  externalSearch: Object.freeze({
    nativeStateTimeoutMs: 1500,
    timeoutMs: 15000,
    maxResults: 20,
    engines: Object.freeze({
      bing: Object.freeze({ label: "Bing", url: "https://www.bing.com/search", queryParam: "q" }),
      duckduckgo: Object.freeze({ label: "DuckDuckGo", url: "https://html.duckduckgo.com/html/", queryParam: "q" })
    })
  }),
  listRefreshScrollTopWindowMs: 10000,
  versionCheckUrl: "https://api.github.com/repos/xMuelsysex/betterLD/releases/latest",
  topicCardMotion: Object.freeze({
    durationMs: 200,
    easing: "ease",
    spreadPx: 6,
    hoverOpacity: 0.2,
    activeOpacity: 0.3
  }),
  topicPreview: Object.freeze({
    aspectRatio: 4 / 3,
    viewportArea: 0.7,
    marginPx: 16,
    slowAfterMs: 3000
  }),
  storageKey: "betterld.settings",
  syncMetadataKey: "betterld.sync-meta",
  wallpaperLocalStorageKey: "betterld.local-wallpaper",
  wallpaperRemoteCacheKey: "betterld.remote-wallpaper-cache",
  wallpaperRandomSeedPattern: "https://picsum.photos/seed/{date}/2560/1440/?nature",
  wallpaperColorSampleSize: 32,
  wallpaperUpload: Object.freeze({
    maxWidth: 2560,
    maxHeight: 1440,
    quality: 0.9,
    maxBytes: 8 * 1024 * 1024
  }),
  wallpaperModes,
  wallpaperCatalog: Object.freeze([
    {
      id: "lorem-picsum-random",
      mode: wallpaperModes.random,
      name: "LoremPicsum Random Image",
      url: "https://picsum.photos/2560/1440/?nature",
      thumbnail: "https://picsum.photos/2560/1440/?nature"
    },
    {
      id: "rocky-mountain-cloudscape",
      mode: wallpaperModes.builtin,
      name: "Nicolas Lafargue - Rocky Mountain Cloudscape",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/rocky-mountain-cloudscape.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/rocky-mountain-cloudscape-thumbnail.jpg"
    },
    {
      id: "green-white-mountains",
      mode: wallpaperModes.builtin,
      name: "Zongnan Bao- Green white mountains",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/green-white-mountains.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/green-white-mountains-thumbnail.jpg"
    },
    {
      id: "night-sky-stars",
      mode: wallpaperModes.builtin,
      name: "Colin Watts - Night Sky Stars",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/night-sky-stars.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/night-sky-stars-thumbnail.jpg"
    },
    {
      id: "sailboats-at-exumas",
      mode: wallpaperModes.builtin,
      name: "Ryan Geller - Sailboats moored at Land and Sea Park in The Exumas",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/sailboats-moored-at-the-exumas.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/sailboats-moored-at-the-exumas-thumbnail.jpg"
    },
    {
      id: "outer-space-photo",
      mode: wallpaperModes.builtin,
      name: "NASA - Outer Space Photo",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/outer-space-photo.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/outer-space-photo-thumbnail.jpg"
    },
    {
      id: "bml2019-vr",
      mode: wallpaperModes.builtin,
      name: "BML2019 VR (pid: 74271400)",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/bml2019-vr.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/bml2019-vr-thumbnail.jpg"
    },
    {
      id: "2020-new-year-festival",
      mode: wallpaperModes.builtin,
      name: "2020 拜年祭活动",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/2020-拜年祭活动.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/2020-拜年祭活动-thumbnail.jpg"
    },
    {
      id: "2020-bdf",
      mode: wallpaperModes.builtin,
      name: "2020 BDF",
      url: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/2020-bdf.jpg",
      thumbnail: "https://cdn.jsdelivr.net/gh/BewlyBewly/Imgs/wallpapers/2020-bdf-thumbnail.jpg"
    }
  ]),
  wallpaperDefaults,
  themeCatalog: Object.freeze([
    {
      id: "material-purple",
      name: "Material Purple",
      lightPrimary: "#6750a4",
      darkPrimary: "#d0bcff",
      lightOnPrimary: "#ffffff",
      darkOnPrimary: "#381e72"
    },
    {
      id: "ocean-blue",
      name: "Ocean Blue",
      lightPrimary: "#315f90",
      darkPrimary: "#a8c8f0",
      lightOnPrimary: "#ffffff",
      darkOnPrimary: "#12304f"
    },
    {
      id: "forest-green",
      name: "Forest Green",
      lightPrimary: "#386a20",
      darkPrimary: "#9dd67e",
      lightOnPrimary: "#ffffff",
      darkOnPrimary: "#17380b"
    },
    {
      id: "sunset-orange",
      name: "Sunset Orange",
      lightPrimary: "#8b5000",
      darkPrimary: "#ffb95c",
      lightOnPrimary: "#ffffff",
      darkOnPrimary: "#472900"
    }
  ]),
  topicListMaxWidthPx: 1420,
  topicDetailWidthPercent: 90,
  topicDetailMaxWidthPx: 1420,
  topicTimelineSpacePx: 176,
  topicNavigationItems: Object.freeze([
    "latest",
    "new",
    "unread",
    "hot",
    "top",
    "posted",
    "read",
    "bookmarks",
    "categories"
  ]),
  topicCardContextMenuActions: Object.freeze([
    "openCurrentTab",
    "openNewTab",
    "openBackground",
    "openDrawer",
    "copyTopicUrl",
    "copyCleanUrl",
    "copyTopicId",
    "openCategory",
    "openAuthor",
    "ignoreAuthor"
  ]),
  actionRailItems: Object.freeze(["settings", "theme"]),
  // 返回顶部与刷新固定在操作栏尾部，它们的显隐分别只由对应的开关决定
  actionRailTailOrder: 90,
  settingsEnums: Object.freeze({
    themeMode: Object.freeze(["auto", "system", "light", "dark", "scheduled"]),
    fontMode: Object.freeze(["default", "recommended", "custom"]),
    fontScope: Object.freeze(["own", "managed"]),
    shadowMode: Object.freeze(["default", "none", "custom"]),
    topicListAppearance: Object.freeze(["material", "original"]),
    ...Object.fromEntries(userPageAppearances.map(({ key }) => [key, userPageAppearanceOptions])),
    replyTreeNameMode: Object.freeze(["both", "nickname", "username"]),
    topicSortMode: Object.freeze(Object.keys(topicSortOrders)),
    topicTimeZone: Object.freeze(["Asia/Shanghai", "UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "Asia/Shanghai")]),
    topicTimeHourCycle: Object.freeze(["h23", "h12"]),
    topicTitleFontSize: Object.freeze(["responsive", "small", "base", "large"]),
    topicAuthorFontSize: Object.freeze(["small", "base", "large"]),
    topicMetaFontSize: Object.freeze(["small", "base", "large"]),
    topicNavigationAlignment: Object.freeze(["left", "center"]),
    headerVisualMode: Object.freeze(["native", "transparent", "frosted", "solid"]),
    sidebarPosition: Object.freeze(["original", "right"]),
    actionRailPosition: Object.freeze(["left", "right", "bottom"]),
    actionRailVisibility: Object.freeze(["always", "auto", "hidden"]),
    topicCardOpenMode: Object.freeze(["currentTab", "newTab", "background", "drawer"]),
    navigationOpenMode: Object.freeze(["currentTab", "newTab", "background", "currentTabIfHomepage", "currentTabIfNotHomepage"]),
    searchOpenMode: Object.freeze(["currentTab", "newTab", "background", "currentTabIfHomepage", "currentTabIfNotHomepage"]),
    notificationOpenMode: Object.freeze(["page", "newTab"]),
    topicFilterMode: Object.freeze(["hide", "dim", "highlight", "include"]),
    topicFilterMatchMode: Object.freeze(["contains", "whole", "regex"]),
    externalSearchEngine: Object.freeze(["off", "bing", "duckduckgo"]),
    searchResultsPaginationMode: Object.freeze(["scroll", "pagination"]),
    searchPageWallpaperMode: Object.freeze(["inherit", "builtin", "url"]),
    touchOptimization: Object.freeze(["auto", "on", "off"]),
    language: Object.freeze(["zh-CN", "en-US"]),
    wallpaperRemoteCacheDays: Object.freeze([0, 1, 7, 30])
  }),
  // 主题过滤的规则组顺序即设置窗口里的展示顺序；白名单最后且优先级最高
  // 服务端屏蔽使用 Discourse 的 notification_level 接口，过期时间给一个远期值即相当于永久
  discourseIgnoreExpiringAt: "3026-08-01 08:00+08:00",
  topicRuleGroups: Object.freeze([
    { key: "topicTitleRules", title: "标题规则", empty: "暂无标题规则", help: "匹配主题标题。" },
    { key: "topicCategoryRules", title: "分类规则", empty: "暂无分类规则", help: "匹配分类名称。" },
    { key: "topicTagRules", title: "标签规则", empty: "暂无标签规则", help: "匹配主题标签，部分分类列表不显示标签。" },
    { key: "topicAuthorRules", title: "作者规则", empty: "暂无作者规则", help: "列表匹配主题作者，搜索匹配命中帖的作者。" },
    { key: "topicWhitelistRules", title: "白名单规则", empty: "暂无白名单规则", help: "匹配的主题始终保留。" }
  ]),
  // 媒体降噪只处理已取证的平台与节点：未知播放器不猜参数，跨域播放器内部状态无法控制。
  media: Object.freeze({
    observerDebounceMs: 120,
    manualActivationWindowMs: 4000,
    missingRetryMs: 60000,
    animatedAvatarPattern: "\\.gif(?:[?#]|$)",
    embedAutoplayParam: "autoplay",    embedAutoplayHosts: Object.freeze([
      "www.youtube.com",
      "youtube.com",
      "m.youtube.com",
      "www.youtube-nocookie.com",
      "youtube-nocookie.com",
      "player.bilibili.com"
    ]),
    avatarUnmappedTitle: "betterLD 静态头像：暂无该用户的静态头像资源，继续使用原图",
    embedBoundaryTitle: "betterLD：该嵌入播放器在开关启用前已加载，跨域地址无法在不重载的前提下修改，仍由站点控制"
  }),
  settingsCategories: Object.freeze([
    {
      id: "general",
      title: "常规",
      icon: "settings",
      subcategories: [
        {
          id: "theme",
          title: "主题",
          description: "设置明暗模式、主题色与切换动效。",
          keys: [
            "language",
            "themeMode",
            "themeScheduleStart",
            "themeScheduleEnd",
            "themeColor",
            "wallpaperThemeColor",
            "darkModeBaseColor",
            "useGradientThemeColorBackground",
            "liquidSegmentIndicatorEnabled"
          ]
        },
        {
          id: "surface",
          title: "表面与毛玻璃",
          description: "调整卡片、菜单与面板的模糊、背景和阴影。",
          keys: ["frostedGlassEnabled", "surfaceBlurPx", "readingPanelBackgroundOpacity", "sidebarCoverBlurEnabled", "userCardCoverMaskEnabled", "userCardCoverMaskOpacity", "shadowMode", "shadowHeight"]
        },
        {
          id: "font",
          title: "字体与文本",
          description: "设置字体、作用范围与中文排版。",
          keys: ["fontMode", "fontScope", "fontFamily", "removeChinesePunctuationIndent"]
        },
        {
          id: "behavior",
          title: "页面行为",
          description: "调整触屏操作与导航滚动。",
          keys: ["touchOptimization", "enableHorizontalNavigationScroll", "showHomeButtonInTouchMode"]
        }
      ]
    },
    {
      id: "pages",
      title: "页面",
      icon: "pages",
      subcategories: [
        {
          id: "card",
          title: "主题列表",
          description: "调整首页、搜索与帖底推荐的样式、信息和字号。",
          keys: [
            "topicListAppearance",
            "topicSortMode",
            "showTopicAvatar",
            "showTopicAuthor",
            "showTopicCategory",
            "showTopicTags",
            "showTopicMeta",
            "showTopicActivityTime",
            "topicTimeZone",
            "topicTimeHourCycle",
            "showTopicReplies",
            "showTopicLikes",
            "showTopicViews",
            "showTopicUnreadState",
            "showTopicPinnedState",
            "showTopicWatchedState",
            "topicTitleFontSize",
            "topicAuthorFontSize",
            "topicMetaFontSize"
          ]
        },
        {
          id: "userPages",
          title: "活动与消息",
          description: "各活动页可单独选择样式，消息样式适用于全部消息分类。",
          keys: userPageAppearances.map(({ key }) => key)
        },
        {
          id: "replyTree",
          title: "树状回复",
          description: "选择回复作者的名称显示方式。",
          keys: ["replyTreeNameMode"]
        },
        {
          id: "userMarks",
          title: "用户标记",
          description: "管理本机私人标签与备注。",
          keys: ["userMarksEnabled"]
        },
        {
          id: "filter",
          title: "筛选",
          description: "按规则筛选主题列表与搜索结果。",
          keys: ["topicFilterEnabled", "topicFilterMode", "topicFilterMatchMode", "topicFilterMaxAgeDays", "topicFilterHideLv1", "topicFilterHideLv2", "topicFilterHideLv3", "topicFilterBinEnabled"]
        },
        {
          id: "media",
          title: "阅读与媒体",
          description: "关闭视频自动播放，改用静态头像。",
          keys: ["mediaBlockAutoplay", "staticAvatarsEnabled"]
        },
        {
          id: "search",
          title: "搜索",
          description: "设置搜索历史、结果加载、壁纸与外部搜索。",
          keys: [
            "externalSearchEngine",
            "showTopicExcerpt",
            "searchHistoryEnabled",
            "searchHistoryPanelEnabled",
            "searchRecommendationEnabled",
            "searchFocusDimming",
            "searchFocusBlur",
            "searchResultsPaginationMode",
            "searchPageWallpaperMode",
            "searchPageWallpaperId",
            "searchPageWallpaperUrl"
          ]
        }
      ]
    },
    {
      id: "components",
      title: "组件",
      icon: "components",
      subcategories: [
        {
          id: "navigation",
          title: "主题导航",
          description: "调整导航排列、固定方式与数量显示。",
          keys: ["topicNavigationAlignment", "topicNavigationSticky", "showTopicNavigationCounts"]
        },
        {
          id: "shell",
          title: "顶栏与侧栏",
          description: "调整顶栏、侧栏与站点标志。",
          keys: [
            "headerVisible",
            "headerVisualMode",
            "autoHideHeader",
            "sidebarPosition",
            "autoHideSidebar",
            "showSettingsTrigger",
            "showThemeToggle",
            "siteLogoVisible",
            "siteLogoOutline",
            "siteLogoGlow"
          ]
        },
        {
          id: "actionRail",
          title: "浮动操作",
          description: "设置操作栏、返回顶部与刷新入口。",
          keys: [
            "actionRailEnabled",
            "actionRailPosition",
            "actionRailVisibility",
            "actionRailGlow",
            "showBackToTopButton",
            "showRefreshButton",
            "separateNavigationActions",
          ]
        },
        {
          id: "interaction",
          title: "打开方式与预览",
          description: "设置链接打开方式与预览关闭方式。",
          keys: [
            "topicCardOpenMode",
            "navigationOpenMode",
            "searchOpenMode",
            "notificationOpenMode",
            "drawerCloseOnOverlay",
            "drawerCloseOnEscape"
          ]
        }
      ]
    },
    {
      id: "appearance",
      title: "外观",
      icon: "appearance",
      subcategories: [
        {
          id: "wallpaper",
          title: "壁纸",
          description: "选择背景图片来源。",
          keys: ["wallpaperMode", "wallpaper", "wallpaperId", "wallpaperUrl", "wallpaperLocalId"]
        },
        {
          id: "effect",
          title: "页面效果",
          description: "调整遮罩、背景模糊与卡片透明度。",
          keys: ["maskOpacity", "blurPx", "cardOpacity"]
        },
        {
          id: "customCss",
          title: "自定义 CSS",
          description: "为 betterLD 内容添加自定义样式。",
          keys: ["customCssEnabled", "customCss"]
        }
      ]
    },
    {
      id: "shortcuts",
      title: "快捷键",
      icon: "keyboard",
      subcategories: [
        {
          id: "shortcuts",
          title: "按键",
          description: "设置常用操作的按键，输入文字时停用。",
          keys: ["shortcutsEnabled"]
        }
      ]
    },
    {
      id: "advanced",
      title: "高级",
      icon: "advanced",
      subcategories: [
        {
          id: "network",
          title: "浏览器网络",
          description: "查找浏览器的加密 DNS 设置。",
          keys: []
        },
        {
          id: "maintenance",
          title: "同步与缓存",
          description: "同步设置、管理壁纸缓存与 WebDAV 备份。",
          keys: ["syncEnabled", "wallpaperRemoteCacheDays", "webdavUrl", "webdavUsername", "webdavPassword", "libraryWebdavUrl"]
        },
        {
          id: "sticker",
          title: "表情包",
          description: "管理本机表情库的容量、备份与图片授权。",
          keys: ["stickerMaxItemMiB", "stickerMaxTotalMiB"]
        },
        {
          id: "data",
          title: "导入与导出",
          description: "备份与导入设置、规则和收藏，管理离线导出授权。",
          keys: []
        },
        {
          id: "reset",
          title: "恢复默认",
          description: "将全部设置恢复为默认值。",
          keys: []
        }
      ]
    },
    {
      id: "about",
      title: "关于",
      icon: "about",
      subcategories: [
        {
          id: "about",
          title: "关于",
          description: "版本、运行环境与项目链接。",
          keys: []
        }
      ]
    }
  ]),
  settingsDefaults: Object.freeze({
    ...wallpaperDefaults,
    settingsVersion: 2,
    language: "zh-CN",
    maskOpacity: 0.42,
    blurPx: 18,
    cardOpacity: 0.82,
    themeMode: "auto",
    themeScheduleStart: "18:00",
    themeScheduleEnd: "07:00",
    themeColor: "#6750a4",
    wallpaperThemeColor: true,
    darkModeBaseColor: "#141218",
    useGradientThemeColorBackground: false,
    liquidSegmentIndicatorEnabled: false,
    frostedGlassEnabled: true,
    sidebarCoverBlurEnabled: true,
    userCardCoverMaskEnabled: true,
    userCardCoverMaskOpacity: 0.78,
    surfaceBlurPx: 16,
    readingPanelBackgroundOpacity: 0.72,
    shadowMode: "default",
    shadowHeight: 1,
    shadowCurve: [
      { position: 0, opacity: 0.12 },
      { position: 0.5, opacity: 0.08 },
      { position: 1, opacity: 0 }
    ],
    fontMode: "default",
    fontScope: "own",
    fontFamily: "",
    removeChinesePunctuationIndent: false,
    customCssEnabled: false,
    customCss: "",
    wallpaperRemoteCacheDays: 0,
    showTopicAvatar: true,
    showTopicAuthor: true,
    showTopicCategory: true,
    showTopicExcerpt: true,
    showTopicTags: true,
    showTopicMeta: true,
    showTopicActivityTime: true,
    topicTimeZone: "Asia/Shanghai",
    topicTimeHourCycle: "h23",
    showTopicReplies: true,
    showTopicLikes: true,
    showTopicViews: true,
    showTopicUnreadState: true,
    showTopicPinnedState: true,
    showTopicWatchedState: true,
    topicListAppearance: "material",
    ...Object.fromEntries(userPageAppearances.map(({ key }) => [key, "material"])),
    replyTreeNameMode: "both",
    userMarksEnabled: true,
    mediaBlockAutoplay: false,
    staticAvatarsEnabled: false,
    topicSortMode: "activity",
    topicCardContextMenuConfig: [
      { key: "openCurrentTab", visible: true, order: 0 },
      { key: "openNewTab", visible: true, order: 1 },
      { key: "copyTopicUrl", visible: true, order: 2 },
      { key: "copyTopicId", visible: true, order: 3 },
      { key: "openDrawer", visible: true, order: 4 }
    ],
    topicTitleFontSize: "responsive",
    topicAuthorFontSize: "base",
    topicMetaFontSize: "base",
    topicNavigationConfig: [],
    topicNavigationAlignment: "left",
    topicNavigationSticky: true,
    showTopicNavigationCounts: true,
    headerVisible: true,
    headerVisualMode: "native",
    autoHideHeader: false,
    sidebarPosition: "original",
    autoHideSidebar: false,
    showSettingsTrigger: true,
    showThemeToggle: true,
    siteLogoVisible: true,
    siteLogoOutline: false,
    siteLogoGlow: false,
    actionRailEnabled: false,
    actionRailPosition: "right",
    actionRailVisibility: "auto",
    actionRailGlow: true,
    actionRailItemsConfig: [
      { key: "settings", visible: true, order: 0 },
      { key: "theme", visible: false, order: 2 }
    ],
    showBackToTopButton: false,
    showRefreshButton: false,
    separateNavigationActions: true,
    topicCardOpenMode: "currentTab",
    navigationOpenMode: "currentTab",
    searchOpenMode: "currentTab",
    notificationOpenMode: "page",
    drawerCloseOnOverlay: true,
    drawerCloseOnEscape: true,
    topicFilterEnabled: false,
    topicFilterMode: "hide",
    topicFilterMatchMode: "contains",
    topicFilterMaxAgeDays: 0,
    topicFilterHideLv1: false,
    topicFilterHideLv2: false,
    topicFilterHideLv3: false,
    topicFilterBinEnabled: true,
    topicTitleRules: [],
    topicAuthorRules: [],
    topicCategoryRules: [],
    topicTagRules: [],
    topicWhitelistRules: [],
    externalSearchEngine: "off",
    searchHistoryEnabled: false,
    searchHistoryPanelEnabled: false,
    searchRecommendationEnabled: false,
    searchFocusDimming: false,
    searchFocusBlur: false,
    searchResultsPaginationMode: "scroll",
    searchPageWallpaperMode: "inherit",
    searchPageWallpaperId: "",
    searchPageWallpaperUrl: "",
    searchHistory: [],
    touchOptimization: "auto",
    enableHorizontalNavigationScroll: true,
    showHomeButtonInTouchMode: true,
    shortcutsEnabled: false,
    shortcuts: {
      refreshTopics: "R",
      openSettings: "",
      toggleListControls: ""
    },
    syncEnabled: false,
    webdavUrl: "",
    webdavUsername: "",
    webdavPassword: "",
    libraryWebdavUrl: "",
    // 表情库容量按图片本体大小计量；调低上限不清理已有图片。
    stickerMaxItemMiB: 10,
    stickerMaxTotalMiB: 200
  }),
  settingsLimits: Object.freeze({
    maskOpacity: Object.freeze({ min: 0, max: 0.8, step: 0.01 }),
    blurPx: Object.freeze({ min: 0, max: 32, step: 1 }),
    cardOpacity: Object.freeze({ min: 0.55, max: 0.95, step: 0.01 }),
    surfaceBlurPx: Object.freeze({ min: 0, max: 32, step: 1 }),
    readingPanelBackgroundOpacity: Object.freeze({ min: 0, max: 1, step: 0.01 }),
    userCardCoverMaskOpacity: Object.freeze({ min: 0, max: 1, step: 0.01 }),
    shadowHeight: Object.freeze({ min: 0, max: 2, step: 0.1 }),
    shadowCurveOpacity: Object.freeze({ min: 0, max: 1, step: 0.01 }),
    fontFamily: Object.freeze({ maxLength: 200 }),
    customCss: Object.freeze({ maxLength: 64 * 1024 }),
    ruleKeyword: Object.freeze({ maxLength: 200 }),
    ruleRemark: Object.freeze({ maxLength: 200 }),
    ruleCount: Object.freeze({ max: 64 }),
    topicFilterMaxAgeDays: Object.freeze({ min: 0, max: 3650, step: 1 }),
    webdavUsername: Object.freeze({ maxLength: 200 }),
    webdavPassword: Object.freeze({ maxLength: 200 }),
    webdavUrl: Object.freeze({ maxLength: 2048 }),
    libraryWebdavUrl: Object.freeze({ maxLength: 2048 }),
    stickerMaxItemMiB: Object.freeze({ min: 1, max: 64, step: 1 }),
    stickerMaxTotalMiB: Object.freeze({ min: 20, max: 4096, step: 10 }),
    shortcut: Object.freeze({ maxLength: 24 }),
    searchHistory: Object.freeze({ maxItems: 50, maxLength: 200 })
  })
});
