(() => {
  "use strict";

  const config = globalThis.BETTERLD_CONFIG;
  if (!config?.settingsDefaults || !config?.settingsLimits) {
    throw new Error("betterLD settings configuration is unavailable");
  }

  const defaults = config.settingsDefaults;
  const limits = config.settingsLimits;
  const enums = config.settingsEnums || {};
  const modes = config.wallpaperModes;
  const maxRuleCount = limits.ruleCount?.max || 64;
  const contextMenuActions = new Set(config.topicCardContextMenuActions || []);
  const navigationItems = new Set(config.topicNavigationItems || []);
  const actionRailItems = new Set(config.actionRailItems || []);
  const ruleGroupKeys = (config.topicRuleGroups || []).map((group) => group.key);
  const allowedCustomCssProperties = new Set([
    "accent-color",
    "background",
    "background-color",
    "background-image",
    "background-position",
    "background-size",
    "border",
    "border-color",
    "border-radius",
    "border-style",
    "border-width",
    "box-shadow",
    "color",
    "filter",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "gap",
    "height",
    "letter-spacing",
    "line-height",
    "margin",
    "max-height",
    "max-width",
    "min-height",
    "min-width",
    "object-fit",
    "opacity",
    "overflow",
    "padding",
    "text-align",
    "text-decoration",
    "text-overflow",
    "transform",
    "width",
    "white-space",
    "-webkit-backdrop-filter",
    "backdrop-filter"
  ]);
  const forbiddenCustomCssValue = /url\s*\(|image-set\s*\(|@import|expression\s*\(|javascript\s*:|behavior\s*:|-moz-binding|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/i;
  const booleanKeys = [
    "wallpaperThemeColor",
    "useGradientThemeColorBackground",
    "liquidSegmentIndicatorEnabled",
    "frostedGlassEnabled",
    "sidebarCoverBlurEnabled",
    "userCardCoverMaskEnabled",
    "userMarksEnabled",
    "mediaBlockAutoplay",
    "staticAvatarsEnabled",
    "removeChinesePunctuationIndent",
    "customCssEnabled",
    "showTopicAvatar",
    "showTopicAuthor",
    "showTopicCategory",
    "showTopicExcerpt",
    "showTopicTags",
    "showTopicMeta",
    "showTopicActivityTime",
    "showTopicReplies",
    "showTopicLikes",
    "showTopicViews",
    "showTopicUnreadState",
    "showTopicPinnedState",
    "showTopicWatchedState",
    "topicNavigationSticky",
    "showTopicNavigationCounts",
    "headerVisible",
    "autoHideHeader",
    "autoHideSidebar",
    "showSettingsTrigger",
    "showThemeToggle",
    "siteLogoVisible",
    "siteLogoOutline",
    "siteLogoGlow",
    "actionRailEnabled",
    "actionRailGlow",
    "showBackToTopButton",
    "showRefreshButton",
    "separateNavigationActions",
    "drawerCloseOnOverlay",
    "drawerCloseOnEscape",
    "topicFilterEnabled",
    "topicFilterHideLv1",
    "topicFilterHideLv2",
    "topicFilterHideLv3",
    "topicFilterBinEnabled",
    "searchHistoryEnabled",
    "searchHistoryPanelEnabled",
    "searchRecommendationEnabled",
    "searchFocusDimming",
    "searchFocusBlur",
    "enableHorizontalNavigationScroll",
    "showHomeButtonInTouchMode",
    "shortcutsEnabled",
    "syncEnabled"
  ];
  const rangedKeys = [
    "maskOpacity",
    "blurPx",
    "cardOpacity",
    "readingPanelBackgroundOpacity",
    "surfaceBlurPx",
    "userCardCoverMaskOpacity",
    "shadowHeight",
    "topicFilterMaxAgeDays",
    "stickerMaxItemMiB",
    "stickerMaxTotalMiB"
  ];
  const textKeys = ["fontFamily", "customCss", "webdavUsername", "webdavPassword"];
  const textLimits = {
    fontFamily: limits.fontFamily?.maxLength,
    customCss: limits.customCss?.maxLength,
    webdavUsername: limits.webdavUsername?.maxLength,
    webdavPassword: limits.webdavPassword?.maxLength
  };
  const enumKeys = Object.keys(enums).filter((key) => key !== "wallpaperRemoteCacheDays");

  function isPlainObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function clone(value) {
    if (Array.isArray(value)) {
      return value.map(clone);
    }
    if (isPlainObject(value)) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
    }
    return value;
  }

  function defaultSettings() {
    return clone(defaults);
  }

  function text(value, fallback = "", maxLength = Infinity) {
    const result = String(value ?? fallback).trim();
    return result.slice(0, maxLength);
  }

  function boolean(value, fallback) {
    return typeof value === "boolean" ? value : fallback;
  }

  function bounded(value, limit, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return fallback;
    }
    return Math.min(limit.max, Math.max(limit.min, number));
  }

  function enumValue(key, value) {
    const allowed = enums[key] || [];
    return allowed.includes(value) ? value : defaults[key];
  }

  function safeWebdavUrl(value) {
    const input = text(value, "", limits.webdavUrl?.maxLength || 2048);
    if (!input) {
      return "";
    }
    try {
      const url = new URL(input);
      if (url.protocol === "https:") {
        return url.href;
      }
      // http 只允许环回地址，避免凭据在公网明文传输
      const loopback = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
      return loopback ? url.href : "";
    } catch {
      return "";
    }
  }

  function webdavUrlAllowed(value) {
    const input = text(value);
    return !input || Boolean(safeWebdavUrl(input));
  }

  // 请求不发送 URL 片段，规则与收藏备份按去掉片段后的实际目标判定同址。
  function webdavRequestTarget(value) {
    const href = safeWebdavUrl(value);
    return href ? href.split("#")[0] : "";
  }

  function webdavBackupConflict(ruleUrl, libraryUrl) {
    const target = webdavRequestTarget(ruleUrl);
    return target && target === webdavRequestTarget(libraryUrl)
      ? "收藏备份地址不能与规则备份地址相同，否则会互相覆盖"
      : "";
  }

  // 备份条件提交的保护字段：本次差异、目标地址与凭据；页面固定基线和后台核对共用。
  function webdavBackupGuardKeys(patch, urlKey) {
    return [...new Set([...Object.keys(patch), urlKey, "webdavUsername", "webdavPassword"])];
  }

  function safeHttpsUrl(value) {
    const input = text(value);
    if (!input) {
      return "";
    }
    try {
      const url = new URL(input);
      return url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function safeColor(value, fallback) {
    const color = text(value);
    return /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(color) ? color : fallback;
  }

  function safeFontFamily(value, fallback) {
    const family = text(value, fallback, textLimits.fontFamily || 200);
    return /[;{}()/:\\]/.test(family) ? fallback : family;
  }

  function safeTime(value, fallback) {
    const time = text(value);
    const match = time.match(/^(\d{2}):(\d{2})$/);
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
      return fallback;
    }
    return time;
  }

  function safeDate(value) {
    const date = text(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  }

  function ruleKeyword(value) {
    return text(value, "", limits.ruleKeyword?.maxLength || 200);
  }

  // 过滤匹配忽略大小写，规则身份与之一致。
  function ruleIdentity(keyword) {
    return ruleKeyword(keyword).toLocaleLowerCase();
  }

  // 先去重再按容量截断，重复项不占名额。
  function normalizeRules(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    const seen = new Set();
    const result = [];
    for (const item of value) {
      if (result.length >= maxRuleCount) {
        break;
      }
      if (!isPlainObject(item)) {
        continue;
      }
      const keyword = ruleKeyword(item.keyword);
      if (!keyword) {
        continue;
      }
      const identity = keyword.toLocaleLowerCase();
      if (seen.has(identity)) {
        continue;
      }
      seen.add(identity);
      result.push({
        keyword,
        remark: text(item.remark, "", limits.ruleRemark?.maxLength || 200)
      });
    }
    return result;
  }

  // 已存在的同义规则原样保留（含备注与位置）；满额时拒绝新增，不挤掉旧规则。
  function addRule(rules, keyword) {
    const current = normalizeRules(rules);
    const identity = ruleIdentity(keyword);
    if (!identity) {
      throw new Error("规则关键词不能为空");
    }
    if (current.some((rule) => rule.keyword.toLocaleLowerCase() === identity)) {
      return { rules: current, added: false };
    }
    if (current.length >= maxRuleCount) {
      throw new Error(`规则已达上限（${maxRuleCount} 条），请先删除不需要的规则`);
    }
    return { rules: [{ keyword: ruleKeyword(keyword), remark: "" }, ...current], added: true };
  }

  function normalizeOrderedConfig(value, allowed, fallback) {
    if (!Array.isArray(value)) {
      return clone(fallback);
    }
    const seen = new Set();
    const result = value
      .filter((item) => isPlainObject(item) && allowed.has(item.key) && !seen.has(item.key) && seen.add(item.key))
      .map((item, index) => ({
        key: item.key,
        visible: boolean(item.visible, true),
        order: Number.isFinite(Number(item.order)) ? Number(item.order) : index
      }))
      .sort((left, right) => left.order - right.order);
    if (!result.length) {
      return clone(fallback);
    }
    // 新增的配置项按默认值补齐：否则已经保存过这份配置的用户永远看不到后来加的入口
    for (const item of clone(fallback)) {
      if (!seen.has(item.key)) {
        result.push(item);
      }
    }
    return result.sort((left, right) => left.order - right.order);
  }

  function normalizeNavigationConfig(value) {
    const fallback = clone(defaults.topicNavigationConfig);
    if (!Array.isArray(value)) {
      return fallback;
    }
    const seen = new Set();
    const result = value
      .filter((item) => isPlainObject(item) && navigationItems.has(item.id) && !seen.has(item.id) && seen.add(item.id))
      .map((item, index) => ({
        id: item.id,
        visible: boolean(item.visible, true),
        order: Number.isFinite(Number(item.order)) ? Number(item.order) : index
      }))
      .sort((left, right) => left.order - right.order);
    if (!result.length) {
      return fallback;
    }
    if (!result.some((item) => item.visible)) {
      result[0].visible = true;
    }
    return result;
  }

  function normalizeSearchHistory(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    const maxItems = limits.searchHistory?.maxItems || 50;
    const maxLength = limits.searchHistory?.maxLength || 200;
    const seen = new Set();
    return value
      .map((item) => text(item, "", maxLength))
      .filter((item) => item && !seen.has(item.toLocaleLowerCase()) && seen.add(item.toLocaleLowerCase()))
      .slice(0, maxItems);
  }

  function normalizeShortcuts(value) {
    const source = isPlainObject(value) ? value : {};
    const maxLength = limits.shortcut?.maxLength || 24;
    return {
      refreshTopics: text(source.refreshTopics, defaults.shortcuts.refreshTopics, maxLength),
      openSettings: text(source.openSettings, defaults.shortcuts.openSettings, maxLength),
      toggleListControls: text(source.toggleListControls, defaults.shortcuts.toggleListControls, maxLength)
    };
  }

  function normalizeShadowCurve(value) {
    const source = Array.isArray(value) ? value : [];
    const fallback = Array.isArray(defaults.shadowCurve) ? defaults.shadowCurve : [
      { position: 0, opacity: 0.12 },
      { position: 0.5, opacity: 0.08 },
      { position: 1, opacity: 0 }
    ];
    const opacityLimit = limits.shadowCurveOpacity || { min: 0, max: 1 };
    return [0, 0.5, 1].map((position, index) => {
      const candidate = source.find((item) => Number(item?.position) === position) || source[index] || fallback[index];
      return {
        position,
        opacity: Math.min(opacityLimit.max, Math.max(opacityLimit.min, Number.isFinite(Number(candidate?.opacity)) ? Number(candidate.opacity) : fallback[index].opacity))
      };
    });
  }

  function normalizeSettings(value) {
    const source = isPlainObject(value) ? value : {};
    const result = defaultSettings();
    const legacyWallpaper = text(source.wallpaper, defaults.wallpaper);
    const validModes = Object.values(modes);
    let wallpaperMode = validModes.includes(source.wallpaperMode)
      ? source.wallpaperMode
      : (legacyWallpaper ? modes.url : defaults.wallpaperMode);
    let wallpaperId = text(source.wallpaperId, defaults.wallpaperId);
    const wallpaperUrl = safeHttpsUrl(source.wallpaperUrl || (wallpaperMode === modes.url ? legacyWallpaper : ""));

    if (wallpaperMode === modes.random) {
      wallpaperId = config.wallpaperCatalog.find((item) => item.mode === modes.random)?.id || "";
    } else if (wallpaperMode === modes.builtin && !config.wallpaperCatalog.some((item) => item.id === wallpaperId && item.mode === modes.builtin)) {
      wallpaperMode = modes.none;
      wallpaperId = "";
    } else if (wallpaperMode !== modes.builtin) {
      wallpaperId = "";
    }

    result.wallpaper = legacyWallpaper;
    result.wallpaperMode = wallpaperMode;
    result.wallpaperId = wallpaperId;
    result.wallpaperUrl = wallpaperUrl;
    result.wallpaperLocalId = text(source.wallpaperLocalId, defaults.wallpaperLocalId, 120);
    result.wallpaperRandomDate = safeDate(source.wallpaperRandomDate);
    result.wallpaperRandomUrl = safeHttpsUrl(source.wallpaperRandomUrl);
    const cacheDays = Number(source.wallpaperRemoteCacheDays);
    result.wallpaperRemoteCacheDays = (config.settingsEnums.wallpaperRemoteCacheDays || []).includes(cacheDays)
      ? cacheDays
      : defaults.wallpaperRemoteCacheDays;
    result.settingsVersion = Number(defaults.settingsVersion);

    for (const key of enumKeys) {
      if (Object.prototype.hasOwnProperty.call(defaults, key)) {
        result[key] = enumValue(key, source[key]);
      }
    }
    for (const key of booleanKeys) {
      result[key] = boolean(source[key], defaults[key]);
    }
    for (const key of rangedKeys) {
      result[key] = bounded(source[key], limits[key], defaults[key]);
      if (key === "shadowHeight" || key === "topicFilterMaxAgeDays" || key === "stickerMaxItemMiB" || key === "stickerMaxTotalMiB") {
        result[key] = Number(result[key].toFixed(key === "shadowHeight" ? 1 : 0));
      }
    }
    for (const key of textKeys) {
      result[key] = key === "fontFamily"
        ? safeFontFamily(source[key], defaults[key])
        : text(source[key], defaults[key], textLimits[key]);
    }

    result.themeScheduleStart = safeTime(source.themeScheduleStart, defaults.themeScheduleStart);
    result.themeScheduleEnd = safeTime(source.themeScheduleEnd, defaults.themeScheduleEnd);
    result.themeColor = safeColor(source.themeColor, defaults.themeColor);
    result.darkModeBaseColor = safeColor(source.darkModeBaseColor, defaults.darkModeBaseColor);
    result.shadowCurve = normalizeShadowCurve(source.shadowCurve);
    result.topicNavigationConfig = normalizeNavigationConfig(source.topicNavigationConfig);
    result.actionRailItemsConfig = normalizeOrderedConfig(source.actionRailItemsConfig, actionRailItems, defaults.actionRailItemsConfig);
    result.topicCardContextMenuConfig = normalizeOrderedConfig(source.topicCardContextMenuConfig, contextMenuActions, defaults.topicCardContextMenuConfig);
    ruleGroupKeys.forEach((key) => {
      result[key] = normalizeRules(source[key]);
    });
    result.shortcuts = normalizeShortcuts(source.shortcuts);
    result.searchPageWallpaperId = text(source.searchPageWallpaperId, defaults.searchPageWallpaperId, 120);
    result.searchPageWallpaperUrl = safeHttpsUrl(source.searchPageWallpaperUrl);
    result.webdavUrl = safeWebdavUrl(source.webdavUrl);
    result.libraryWebdavUrl = safeWebdavUrl(source.libraryWebdavUrl);
    result.searchHistory = normalizeSearchHistory(source.searchHistory);

    return result;
  }

  function stripCssComments(css) {
    let result = "";
    let quote = "";
    for (let index = 0; index < css.length; index += 1) {
      const char = css[index];
      if (quote) {
        result += char;
        if (char === "\\" && index + 1 < css.length) {
          index += 1;
          result += css[index];
        } else if (char === quote) {
          quote = "";
        }
        continue;
      }
      if (char === "\"" || char === "'") {
        quote = char;
        result += char;
        continue;
      }
      if (char === "/" && css[index + 1] === "*") {
        const end = css.indexOf("*/", index + 2);
        if (end < 0) {
          return { text: "", error: "自定义 CSS 存在未闭合的注释" };
        }
        index = end + 1;
        continue;
      }
      result += char;
    }
    if (quote) {
      return { text: "", error: "自定义 CSS 存在未闭合的字符串" };
    }
    return { text: result, error: "" };
  }

  function splitTopLevelCss(input, delimiter) {
    const parts = [];
    let current = "";
    let quote = "";
    let parens = 0;
    let brackets = 0;
    for (let index = 0; index < input.length; index += 1) {
      const char = input[index];
      if (quote) {
        current += char;
        if (char === "\\" && index + 1 < input.length) {
          index += 1;
          current += input[index];
        } else if (char === quote) {
          quote = "";
        }
        continue;
      }
      if (char === "\"" || char === "'") {
        quote = char;
        current += char;
        continue;
      }
      if (char === "(") parens += 1;
      else if (char === ")") parens -= 1;
      else if (char === "[") brackets += 1;
      else if (char === "]") brackets -= 1;
      if (parens < 0 || brackets < 0) {
        return { parts: [], error: "自定义 CSS 括号不匹配" };
      }
      if (char === delimiter && parens === 0 && brackets === 0) {
        parts.push(current);
        current = "";
        continue;
      }
      current += char;
    }
    if (quote || parens !== 0 || brackets !== 0) {
      return { parts: [], error: "自定义 CSS 括号或引号未闭合" };
    }
    parts.push(current);
    return { parts, error: "" };
  }

  // 纯 JS 解析普通 CSS 规则，确保 Chrome Service Worker（无 document）与页面端使用同一校验规则。
  function parseCustomCssRules(css) {
    const errors = [];
    const rules = [];
    let index = 0;
    while (index < css.length) {
      while (index < css.length && /\s/.test(css[index])) index += 1;
      if (index >= css.length) break;
      if (css[index] === "@") {
        errors.push("只允许普通 CSS 规则，不允许 at-rule");
        let quote = "";
        let depth = 0;
        while (index < css.length) {
          const char = css[index];
          index += 1;
          if (quote) {
            if (char === "\\" && index < css.length) index += 1;
            else if (char === quote) quote = "";
            continue;
          }
          if (char === "\"" || char === "'") quote = char;
          else if (char === "{") depth += 1;
          else if (char === "}") {
            depth -= 1;
            if (depth <= 0) break;
          } else if (char === ";" && depth === 0) {
            break;
          }
        }
        continue;
      }
      const selectorStart = index;
      let quote = "";
      let parens = 0;
      let brackets = 0;
      let braceIndex = -1;
      while (index < css.length) {
        const char = css[index];
        if (quote) {
          if (char === "\\" && index + 1 < css.length) index += 2;
          else {
            if (char === quote) quote = "";
            index += 1;
          }
          continue;
        }
        if (char === "\"" || char === "'") quote = char;
        else if (char === "(") parens += 1;
        else if (char === ")") parens -= 1;
        else if (char === "[") brackets += 1;
        else if (char === "]") brackets -= 1;
        else if (char === "{" && parens === 0 && brackets === 0) {
          braceIndex = index;
          index += 1;
          break;
        } else if (char === "}" && parens === 0 && brackets === 0) {
          errors.push("自定义 CSS 存在多余的闭合括号");
          return { rules, errors };
        }
        index += 1;
      }
      if (braceIndex < 0) {
        errors.push("自定义 CSS 存在未闭合的规则");
        break;
      }
      const selectorText = css.slice(selectorStart, braceIndex).trim();
      const bodyStart = index;
      let bodyEnd = -1;
      quote = "";
      parens = 0;
      brackets = 0;
      while (index < css.length) {
        const char = css[index];
        if (quote) {
          if (char === "\\" && index + 1 < css.length) index += 2;
          else {
            if (char === quote) quote = "";
            index += 1;
          }
          continue;
        }
        if (char === "\"" || char === "'") quote = char;
        else if (char === "(") parens += 1;
        else if (char === ")") parens -= 1;
        else if (char === "[") brackets += 1;
        else if (char === "]") brackets -= 1;
        else if (char === "{" && parens === 0 && brackets === 0) {
          errors.push("只允许普通 CSS 规则，不允许 at-rule");
          return { rules, errors };
        } else if (char === "}" && parens === 0 && brackets === 0) {
          bodyEnd = index;
          index += 1;
          break;
        }
        index += 1;
      }
      if (bodyEnd < 0) {
        errors.push("自定义 CSS 存在未闭合的括号");
        break;
      }
      rules.push({ selectorText, body: css.slice(bodyStart, bodyEnd) });
    }
    return { rules, errors };
  }

  function validateCustomCss(value) {
    const css = text(value, "", limits.customCss?.maxLength || 64 * 1024);
    if (!css) {
      return { valid: true, css, errors: [] };
    }
    if (forbiddenCustomCssValue.test(css)) {
      return { valid: false, css, errors: ["自定义 CSS 包含外部资源或脚本表达式"] };
    }
    const stripped = stripCssComments(css);
    if (stripped.error) {
      return { valid: false, css, errors: [stripped.error] };
    }
    if (forbiddenCustomCssValue.test(stripped.text)) {
      return { valid: false, css, errors: ["自定义 CSS 包含外部资源或脚本表达式"] };
    }

    const { rules, errors } = parseCustomCssRules(stripped.text);
    if (!rules.length && !errors.length) {
      errors.push("自定义 CSS 没有可解析的规则");
    }
    for (const rule of rules) {
      const splitSelectors = splitTopLevelCss(rule.selectorText, ",");
      if (splitSelectors.error) {
        errors.push(splitSelectors.error);
        continue;
      }
      const selectors = splitSelectors.parts.map((item) => item.trim());
      if (!selectors.length || selectors.some((item) => !item)) {
        errors.push("CSS 选择器为空");
        continue;
      }
      for (const selector of selectors) {
        if (selector.includes("@")) {
          errors.push("只允许普通 CSS 规则，不允许 at-rule");
          continue;
        }
        if (!/(?:\.betterld-[\w-]+|\[data-betterld-[\w-]+(?:[~|^$*]?=|\]))/i.test(selector)) {
          errors.push("每个选择器必须包含 betterLD 命名空间");
        }
        if (selector.includes("*") || /\b(?:html|body)\b|:root/i.test(selector)) {
          errors.push("选择器不能包含通配符、html、body 或 :root");
        }
      }
      const splitDeclarations = splitTopLevelCss(rule.body, ";");
      if (splitDeclarations.error) {
        errors.push(splitDeclarations.error);
        continue;
      }
      for (const raw of splitDeclarations.parts) {
        const declaration = raw.trim();
        if (!declaration) continue;
        const separator = declaration.indexOf(":");
        if (separator <= 0) {
          errors.push("自定义 CSS 声明格式无效");
          continue;
        }
        const property = declaration.slice(0, separator).trim().toLowerCase();
        const propValue = declaration.slice(separator + 1).trim();
        if (!property || !propValue) {
          errors.push("自定义 CSS 声明格式无效");
          continue;
        }
        if (!allowedCustomCssProperties.has(property)) {
          errors.push(`不允许的 CSS 属性：${property}`);
        }
        if (forbiddenCustomCssValue.test(propValue)) {
          errors.push(`CSS 属性值包含禁止内容：${property}`);
        }
      }
    }
    return { valid: errors.length === 0, css, errors: [...new Set(errors)] };
  }

  function validateSettings(value) {
    const settings = normalizeSettings(value);
    const errors = [];
    const css = validateCustomCss(settings.customCss);
    if (settings.customCssEnabled && !css.valid) {
      errors.push(...css.errors);
    }
    errors.push(...validateRuleArrays(settings));
    return { valid: errors.length === 0, settings, errors };
  }

  function validateRuleArrays(value) {
    const errors = [];
    const matchMode = value.topicFilterMatchMode ?? defaults.topicFilterMatchMode;
    ruleGroupKeys.forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        return;
      }
      if (!Array.isArray(value[key])) {
        errors.push(`${key} 必须是数组`);
        return;
      }
      value[key].forEach((item, index) => {
        if (!isPlainObject(item) || !text(item.keyword)) {
          errors.push(`${key}[${index}] 的关键词不能为空`);
          return;
        }
        if (matchMode === "regex") {
          try {
            new RegExp(text(item.keyword));
          } catch (error) {
            errors.push(`${key}[${index}] 不是合法的正则表达式`);
          }
        }
      });
    });
    return errors;
  }

  function normalizeImportedSettings(value, current = defaults) {
    if (!isPlainObject(value)) {
      throw new Error("设置文件必须是 JSON 对象");
    }
    const knownKeys = new Set(Object.keys(defaults));
    const unknownKeys = Object.keys(value).filter((key) => !knownKeys.has(key) && key !== "schema" && key !== "exportedAt");
    const sourceVersion = Number(value.settingsVersion);
    const warnings = [];
    if (Number.isFinite(sourceVersion) && sourceVersion > defaults.settingsVersion) {
      warnings.push(`设置文件版本 ${sourceVersion} 高于当前版本 ${defaults.settingsVersion}`);
    }
    const settings = normalizeSettings({ ...normalizeSettings(current), ...value });
    const validation = validateSettings(settings);
    const webdavErrors = [
      text(value.webdavUrl) && !webdavUrlAllowed(value.webdavUrl)
        ? "WebDAV 地址无效：只接受 https:// 地址，http:// 仅允许本机地址"
        : "",
      text(value.libraryWebdavUrl) && !webdavUrlAllowed(value.libraryWebdavUrl)
        ? "收藏备份 WebDAV 地址无效：只接受 https:// 地址，http:// 仅允许本机地址"
        : "",
      // 只在文件涉及备份地址时检查合并结果，未涉及时保留旧冲突配置供用户在设置中纠正。
      Object.hasOwn(value, "webdavUrl") || Object.hasOwn(value, "libraryWebdavUrl")
        ? webdavBackupConflict(settings.webdavUrl, settings.libraryWebdavUrl)
        : ""
    ].filter(Boolean);
    const ruleErrors = validateRuleArrays(value);
    const errors = [...webdavErrors, ...ruleErrors, ...validation.errors];
    const rejectedKeys = [];
    if (!validation.valid) {
      rejectedKeys.push("customCss");
    }
    ruleGroupKeys.forEach((key) => {
      if (ruleErrors.some((error) => error.startsWith(`${key} `) || error.startsWith(`${key}[`))) {
        rejectedKeys.push(key);
      }
    });
    return {
      settings,
      unknownKeys,
      warnings,
      rejectedKeys,
      errors: [...new Set(errors)]
    };
  }

  function cloneForSync(value) {
    return clone(value);
  }

  const localSettingKeys = new Set([
    "wallpaperLocalId",
    "wallpaperRandomDate",
    "wallpaperRandomUrl",
    "searchHistory",
    "webdavPassword"
  ]);

  function mergeSyncSettings(localSettings, remoteSettings) {
    const shared = Object.fromEntries(Object.entries(remoteSettings).filter(([key]) => !localSettingKeys.has(key)));
    return normalizeSettings({ ...localSettings, ...shared });
  }

  function syncMetadata(value) {
    const updatedAt = Number(value?.updatedAt);
    return {
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      origin: String(value?.origin || "")
    };
  }

  function selectActiveSettings(localSettings, remoteSettings, localMetadata, remoteMetadata) {
    const settings = normalizeSettings(localSettings);
    const local = syncMetadata(localMetadata);
    const remote = syncMetadata(remoteMetadata);
    if (settings.syncEnabled && isPlainObject(remoteSettings)
      && (!local.updatedAt || remote.updatedAt > local.updatedAt)) {
      return { settings: mergeSyncSettings(settings, remoteSettings), area: "sync" };
    }
    return { settings, area: "local" };
  }

  function toSyncSettings(value) {
    const settings = normalizeSettings(value);
    const result = {};
    for (const [key, item] of Object.entries(settings)) {
      if (!localSettingKeys.has(key)) {
        result[key] = cloneForSync(item);
      }
    }
    if (settings.wallpaperMode === modes.local) {
      result.wallpaperMode = modes.none;
      result.wallpaperId = "";
      result.wallpaperUrl = "";
      result.localWallpaperOmitted = true;
    }
    return result;
  }

  const syncChunkPrefix = config.syncChunkPrefix || "betterld.settings.chunk.";
  const syncItemQuotaBytes = config.syncItemQuotaBytes || 8192;

  function utf8Bytes(value) {
    const textValue = String(value);
    return globalThis.TextEncoder ? new TextEncoder().encode(textValue).length : textValue.length * 2;
  }

  function syncItemBytes(key, value) {
    return utf8Bytes(key) + utf8Bytes(JSON.stringify(value));
  }

  function isSyncStorageKey(key) {
    return key === config.storageKey || key === config.syncMetadataKey || String(key).startsWith(syncChunkPrefix);
  }

  // 浏览器 storage.sync 限制单键 8192 字节；超限时自动分片，未超限时沿用单键格式保持兼容。
  function packSyncItems(settings, metadata) {
    const projection = toSyncSettings(settings);
    const meta = syncMetadata(metadata);
    const items = { [config.syncMetadataKey]: meta };
    let chunked = false;
    if (syncItemBytes(config.storageKey, projection) <= syncItemQuotaBytes) {
      items[config.storageKey] = projection;
    } else {
      chunked = true;
      const serialized = JSON.stringify(projection);
      const chunks = [];
      let cursor = 0;
      while (cursor < serialized.length) {
        const chunkKey = `${syncChunkPrefix}${chunks.length}`;
        const keyBytes = utf8Bytes(chunkKey);
        const maxValueBytes = syncItemQuotaBytes - keyBytes;
        let low = 1;
        let high = Math.min(serialized.length - cursor, maxValueBytes);
        let best = 0;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const slice = serialized.slice(cursor, cursor + mid);
          if (utf8Bytes(JSON.stringify(slice)) <= maxValueBytes) {
            best = mid;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
        if (best > 1 && cursor + best < serialized.length) {
          const lastCode = serialized.charCodeAt(cursor + best - 1);
          if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
            best -= 1;
          }
        }
        if (best <= 0) {
          throw new Error("同步配置单键容量不足，无法分片写入");
        }
        chunks.push(serialized.slice(cursor, cursor + best));
        cursor += best;
      }
      items[config.storageKey] = { __betterldChunked: 1, count: chunks.length };
      chunks.forEach((chunk, index) => {
        items[`${syncChunkPrefix}${index}`] = chunk;
      });
    }
    const totalBytes = Object.entries(items).reduce((sum, [key, item]) => sum + syncItemBytes(key, item), 0);
    return { items, totalBytes, chunked };
  }

  function unpackSyncItems(stored) {
    if (!isPlainObject(stored)) {
      return undefined;
    }
    const raw = stored[config.storageKey];
    if (!isPlainObject(raw)) {
      return undefined;
    }
    if (raw.__betterldChunked !== 1) {
      return raw;
    }
    const count = Number(raw.count);
    if (!Number.isInteger(count) || count < 1) {
      throw new Error("云端同步配置分片索引无效");
    }
    const chunks = [];
    for (let index = 0; index < count; index += 1) {
      const part = stored[`${syncChunkPrefix}${index}`];
      if (typeof part !== "string") {
        throw new Error("云端同步配置分片不完整");
      }
      chunks.push(part);
    }
    const parsed = JSON.parse(chunks.join(""));
    if (!isPlainObject(parsed)) {
      throw new Error("云端同步配置格式无效");
    }
    return parsed;
  }

  function stableStringify(value) {
    if (Array.isArray(value)) {
      return `[${value.map(stableStringify).join(",")}]`;
    }
    if (isPlainObject(value)) {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  globalThis.BETTERLD_SETTINGS = Object.freeze({
    normalizeSettings,
    normalizeImportedSettings,
    webdavUrlAllowed,
    webdavBackupConflict,
    webdavBackupGuardKeys,
    addRule,
    validateCustomCss,
    validateSettings,
    toSyncSettings,
    mergeSyncSettings,
    syncMetadata,
    selectActiveSettings,
    isSyncStorageKey,
    packSyncItems,
    unpackSyncItems,
    stableStringify
  });
})();
