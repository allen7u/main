# 双击 index.html 与通过 Server 运行的差别备忘

这个项目主要是静态前端应用，但浏览器对 `file://` 和 `http://localhost/...` 的安全权限不同，所以双击 `index.html` 运行和通过本地 server 运行会有一些功能差别。

## 主要差别

1. Excel 解析性能
   - 项目会优先使用 `new Worker('excel-worker.js')` 后台解析 Excel。
   - 双击打开时，部分浏览器会因为 `file://` 安全限制拦截 Worker。
   - 项目已有兜底逻辑：Worker 失败后会退回主线程解析，所以 Excel 通常仍能打开。
   - 大文件在双击模式下更容易卡顿；server 运行时 Worker 更稳定。

2. AI 总结接口
   - AI 总结通过 `fetch(`${state.ai.baseUrl}/v1/chat/completions`, ...)` 调用接口。
   - 双击打开时页面来源是 `Origin: null`，有些 API 服务或网关会拒绝这种来源。
   - server 运行时来源类似 `http://localhost:8000`，更符合常见 CORS 规则。
   - 即使用 server，如果 API 服务本身不允许浏览器跨域请求，AI 总结仍可能失败。

3. 复制功能
   - 普通文本复制有 fallback，双击和 server 下大多可用。
   - “复制渲染”等富文本复制依赖更现代的 Clipboard API，在 `localhost` 下通常更可靠。
   - `file://` 下可能因浏览器权限策略降级为纯文本复制，或提示复制失败。

4. 本地存储
   - 主题、AI 设置、总结缓存都存在 `localStorage`。
   - 双击打开时存储归属于 `file://` 来源。
   - server 运行时存储归属于 `http://localhost:端口`。
   - 两种打开方式下保存的设置可能不是同一份，例如 API Key 可能需要重新填写。

5. 基础静态资源和离线功能
   - `styles.css`、`themes.css`、`app.js`、`xlsx.full.min.js` 都是普通相对路径。
   - 样式、基础交互、文件选择、拖拽、消息统计、关键词统计、正文浏览等离线功能通常都能正常使用。

## 建议

小文件、只做离线统计时，双击 `index.html` 基本可用。

如果要解析较大的 Excel、使用 AI 总结，或希望复制和缓存行为更稳定，建议通过本地 server 运行：

```bash
python3 -m http.server 8000
```

然后打开：

```text
http://localhost:8000
```
