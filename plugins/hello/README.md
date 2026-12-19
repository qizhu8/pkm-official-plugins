# Hello（插件模板）

新插件从复制这个目录开始。

- `pkm-plugin.json`：manifest（`pkm.plugin/v3`），声明提供和依赖的 capability、命令、MCP 工具、视图、设置项。
- `src/`：实现。只依赖 `@pkm/sdk`，构建时 bundle 成 `dist/index.js` 一个文件。
- `ui/`：视图。所有 UI host（Desktop、VS Code、Browser）渲染的是同一份。视图只能用 [PKM UI kit](../../framework/ui-kit/README.md) 的样式变量和组件（`ui/pkm-ui/`，用 `pkm-plugin ui-kit .` 拷入，不要改），文字全部放进 `ui/locales/<语言>.js` 翻译。`pkm-plugin check-ui .` 会检查。
- `tests/`：用 `@pkm/sdk/testing` 的 `createTestHost()` 做单元测试，不需要启动内核。

```sh
npm run build -w @pkm/plugin-hello   # 类型检查 → bundle → 写入文件摘要
npm test -w @pkm/plugin-hello       # 单元测试 + pkm-plugin check（在临时内核里做一致性检查）
```

API 和 manifest 字段见 [SDK v1](../../framework/sdk/README.md)。

数据：插件只写 `context.dataDir`。升级插件时数据保留；卸载时除非明确要求清除，否则也保留。
