# betterLD

> 面向 [LinuxDo](https://linux.do/) 的浏览器美化与阅读增强扩展：Material 3 主题列表、树状回复、真实网页预览与可配置背景。

支持 **Chrome / Firefox 桌面端**，采用零运行时依赖的 Manifest V3，使用原生 JavaScript / CSS / HTML。

当前版本：**[v1.0.7](https://github.com/xMuelsysex/betterLD/releases/tag/v1.0.7)** · [更新日志](CHANGELOG.md)

## 效果预览

| 首页主题列表 | 树状回复 | 设置页 |
| --- | --- | --- |
| ![首页主题列表](docs/screenshots/home.png) | ![树状回复](docs/screenshots/reply-tree.png) | ![设置页](docs/screenshots/settings.png) |

## 核心功能

| 功能 | 可以做什么 |
| --- | --- |
| 原生列表美化 | 首页、搜索及帖底推荐共用 Material 3 条目，保留分类、标签、未读、置顶、排序和分页；活动／发布时间分行显示，可设置时区和 12／24 小时制；可统一切回原站列表样式 |
| 活动与消息外观 | 活动各子页及作品集可独立选择原版或 Material 3，消息单独设置；保留原站列表内容与操作 |
| 树状回复 | 按真实回复关系组织多级讨论，支持分支收放、跳楼和双向续读；保留原站正文、媒体、引用、签名、回应、Boost 与楼层操作，板底保留原站浏览量、赞、链接、参与用户与 AI 总结 |
| 网页预览 | 从主题菜单手动打开真实 LinuxDo 网页，在预览内阅读回复树、切换帖子，关闭即卸载 |
| 外观定制 | 随机、内置、远程或本地壁纸，搭配页面遮罩、毛玻璃、主题色及明暗模式 |
| 稍后再看与收藏 | 本机保存主题和楼层，收藏支持文件夹、导入导出与 WebDAV 备份；阅读历史沿用 LinuxDo 原生「已读」 |
| 帖子导出 | 按主帖、全部回复、已加载回复或指定楼层导出 HTML、Markdown、PNG；HTML 可选择完全离线内嵌或远程引用 |
| 个人表情库 | 保存帖子图片、导入图片或 ZIP、分组管理静态图与动图，在发帖／回复编辑器中选图上传并插入草稿 |
| 筛选与私人标记 | 按标题、分类、标签、作者等规则筛选主题，给用户添加仅本机可见的短标签和备注 |
| 空搜索补充 | 可选 Bing / DuckDuckGo，在符合条件的站内空搜索中补充 LinuxDo 帖子，保留原帖及命中楼层链接 |

## 安装与快速上手

### 加载扩展

1. 下载并解压 [v1.0.7 源码](https://github.com/xMuelsysex/betterLD/archive/refs/tags/v1.0.7.zip)。也可从 [最新 Release](https://github.com/xMuelsysex/betterLD/releases/latest) 获取已发布的浏览器包，请先核对版本：[Chrome ZIP](https://github.com/xMuelsysex/betterLD/releases/latest/download/betterLD-chrome.zip) · [Firefox ZIP](https://github.com/xMuelsysex/betterLD/releases/latest/download/betterLD-firefox.zip)。
2. 加载解压后的扩展：
   - **Chrome**：打开 `chrome://extensions` → 启用「开发者模式」→「加载已解压的扩展程序」→ 选择包含 `manifest.json` 的目录。
   - **Firefox**：打开 `about:debugging#/runtime/this-firefox` →「临时载入附加组件」→ 选择解压后的 `manifest.json`。浏览器重启后需重新载入。
3. 打开或刷新 [LinuxDo](https://linux.do/)。

如果使用本地打包目录，则加载 `dist/betterLD/`（Firefox 选择其中的 `manifest.json`）。更新文件后，在扩展管理页重新载入**实际加载路径**的扩展，再刷新 LinuxDo 标签页；仅覆盖文件不会更新已打开页面的脚本与样式。

### 第一次使用

- **打开设置**：点击页面浮动「设置」按钮，或浏览器工具栏中的 betterLD 图标；两处均可调整设置，修改立即保存并生效。
- **调整外观**：设置 → 外观 → 壁纸，选择背景；设置 → 常规 → 表面与毛玻璃，开启「毛玻璃效果」并调整「表面模糊」。
- **阅读讨论**：进入主题默认显示树状回复。父楼按钮收放子分支，长竖线上的按钮收放后续同级回复。从楼号打开原帖回复后，可从时间轴「返回树状回复」回到当前楼层。
- **先看再打开**：在主题条目的菜单中选择「打开原帖预览」，手动打开网页预览；默认不会在列表滚动或悬停时请求正文。

## 常用入口

以下设置路径均从页面「设置」或工具栏 betterLD 弹窗进入，也可用设置页顶部搜索框定位。

| 想做什么 | 入口 |
| --- | --- |
| 切换列表外观 | 设置 → 页面 → 主题列表 → 列表样式，选择「美化后／美化前（原站样式）」 |
| 切换活动／消息外观 | 设置 → 页面 → 活动与消息 → 对应子页外观，选择「原版／Material 3」，修改立即保存 |
| 调整列表时间 | 设置 → 页面 → 主题列表 → 列表时间时区／时间制式，默认北京时间、24 小时制 |
| 调整回复作者名称 | 设置 → 页面 → 树状回复 → 回复作者名称 |
| 使用预览打开主题 | 设置 → 组件 → 打开方式与预览 → 主题打开方式 |
| 保存稍后再看 | 主题条目旁「稍后再看」；点击浮动收藏库入口查看 |
| 收藏当前主题 | 帖子底部操作栏 → 收藏；在浮动收藏库中按标题、作者、分类或标签搜索已保存的主题 |
| 导出帖子 | 帖底「导出」（页底未装载时位于标题块）；网页预览内也可使用 |
| 使用个人表情 | 发帖／回复编辑器工具栏 →「个人表情包」→「导入图片或 ZIP」；帖子图片右键 →「保存到表情包面板」 |
| 备份表情库或调整容量 | 设置 → 高级 → 表情包 |
| 开启外部搜索补充 | 设置 → 页面 → 搜索 → 外部搜索补充，选择 Bing 或 DuckDuckGo 并授予访问权限；网页内提示授权时，点击「打开扩展授权页」完成 |
| 管理过滤规则 | 设置 → 页面 → 筛选；主题列表当前批次被全部过滤时，可在原位临时显示该批主题 |
| 管理私人标签和备注 | 用户卡片中编辑；设置 → 页面 → 用户标记，启用或集中管理 |
| 备份设置、规则与收藏库 | 设置 → 高级 → 导入与导出；WebDAV 地址及备份操作位于「高级 → 同步与缓存」；WebDAV 密码只能在扩展设置页或工具栏弹窗中填写，规则与收藏须使用不同的备份文件地址 |

### 导出与离线保存

在导出对话框选择格式与范围，指定楼层可写为 `1,3-8`。选择「已加载回复」只导出已有内容，不补读其他楼层；PNG 会按配置拆分长图。

- **HTML 完全离线内嵌**：默认方式，将头像、图片及可归档的媒体、附件内嵌到单文件。缺少资源权限时，到「设置 → 高级 → 导入与导出 → HTML 导出离线归档授权」授权所列域名，再回到原导出窗口点击「继续本次导出」。资源下载失败、超限或遇到 B 站／YouTube 等无法直接归档的外部播放器时会明确停止，保留失败原因。
- **HTML 远程引用**：保留媒体地址，不下载资源；打开需联网，原帖删除或资源失效后媒体可能无法显示。
- **Markdown**：保留远程媒体链接。

HTML 文件不执行脚本；树视图导出保留父子连线，原帖视图导出保持平铺。

### 表情、收藏与外部服务

个人表情保存在本机，点击后先通过 LinuxDo 原站上传器上传，再插入草稿光标处，发帖仍由你确认；聊天暂不支持。Telegram 的 TGS 和视频贴纸需先转换为 GIF、WebP 等支持的图片格式。批量操作只针对当前分组可见的表情，切换分组会清空选择。跨设备迁移使用表情库导入／导出。

收藏库中的「稍后再看／收藏」属于本机数据。树内原站书签操作成功后可镜像到本机收藏，本机删除收藏不会删除原站书签。

外部搜索**默认关闭**，仅在原站「相关结果」关闭、普通主题搜索完成且无结果时补充，AI 推荐不计入普通主题命中。启用后搜索词会发送给所选引擎，并追加 `site:linux.do`；结果只保留 LinuxDo 帖子。打开原站「相关结果」会收起补充面板。

## 开发说明

无需安装依赖或编译源码，可直接加载项目根目录；固定交付包通过以下命令生成：

```bash
npm run check   # JavaScript 语法检查
npm run package # 原位更新 dist/betterLD/ 和 Chrome / Firefox ZIP
```

打包使用 Node.js 与 Python 3 标准库，生成 `dist/betterLD-chrome.zip` 和 `dist/betterLD-firefox.zip`。使用 ZIP 时，先将新包解压覆盖实际加载目录，再按安装部分说明重新载入扩展与刷新页面。

### 目录结构

```text
manifest.json             Chrome / Firefox 共用 Manifest V3 配置
betterld.config.js        运行参数与设置默认值的唯一来源
src/startup.js            提前读取设置并准备首屏外观
src/appearance.js         共用视觉 Token 与明暗配色
src/content.js/.css       原生列表、搜索、网页预览与树状回复
src/page-refresh.js       原站模型与组件桥接
src/topic-library.js/.css 本机稍后再看与收藏库
src/topic-export.js/.css  帖子导出与对话框
src/sticker-library.js    个人表情面板与图片管理
src/options.html/.js/.css 设置页及工具栏弹窗
```

运行参数集中于 `betterld.config.js`。原生列表保留站点节点，元信息只读已有预载和模型，不额外逐主题请求；树楼层与 Boost 正文复用原站 `PostCookedHtml`。插件自有网页预览使用同站 iframe，关闭时卸载。

- [产品契约与功能边界](CONTEXT.md)
- [开发、打包与发布约定](AGENTS.md)
- [固定回归用例与浏览器验收](docs/regression.md)：备齐开发依赖并打包后运行 `npm test`。
- [实际功能、接口与架构审计](docs/architecture-interface-audit.md)

导出转换代码来自 [Linuxdo-Export-Markdown](https://github.com/kai-wei-kfuse/Linuxdo-Export-Markdown)，完整 MIT 声明保留在 `src/topic-export.js` 并随包分发。

## 友情链接

[LINUX DO](https://linux.do/)
