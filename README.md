# 官网静态站点素材

面向美国用户的 Listo 产品官网，纯静态、零外部依赖，可原地部署。跨版本原地更新，不随版本复制。

## 当前文件

- `index.html` — 官网首页（价值主张、核心功能、7 大场景分类、隐私 band）
- `privacy.html` — 隐私政策（设备端识别、本地存储、权限、COPPA/CCPA/CPRA）
- `terms.html` — 使用条款（订阅开放后适用，当前未启用）
- `support.html` — 技术支持（FAQ 形式）
- `assets/style.css` — 共享样式（移动优先、响应式）
- `assets/icon.png` — App 图标，**从 `ios-listo/Resources/Assets.xcassets/AppIcon.appiconset/icon.png` 原样复制**，SHA256 一致。禁止重新生成或替换。

## 提审前必须替换的占位项

每个 HTML 文件顶部均有 `PLACEHOLDERS TO REPLACE BEFORE SUBMISSION` 注释列出：

- App Store 下载链接：`https://apps.apple.com/`
- 联系邮箱：`support@listo.example`
- 隐私政策 / 条款生效日期：`December 14, 2026`

替换后需同步 `ios-listo/Resources/Config.plist` 的 `privacyURL` / `termsURL`，使其指向本站点实际的隐私政策与条款页面 URL（当前仍为 `example.com` 占位）。

## 内容口径

页面数字与事实来自真实工程：42 场景 / 7 分类各 6 / 332 轮对话 / 171 关键句式 / 166 学习目标；on-device 语音识别、无账号、无第三方分析广告、iOS 17+。订阅当前未启用（`paywallEnabled=false`），价格口径 $6.99/周、$59.99/年仅作为"开放后预期"表述，不得作为在售承诺。
