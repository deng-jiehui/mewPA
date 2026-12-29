# mewPA 热更新

1.7 及更早的安卓包需要先覆盖安装 1.8 或更新版。已装 1.8 至 1.8.3 可以直接升级到 1.9.0。使用[文件工具](file-tools.md)需同步更新配对电脑并重新扫码。网页和已安装的 PWA 直接打开[发布站点](https://deng-jiehui.github.io/mewPA/)。已有客户端如果还在旧版页面，先结束旧页面再打开一次。

## 手机上怎么用

启动和回到前台时自动检查，前台检查间隔为 15 分钟。也可点「设置」底部版本号右边的「检查更新」。设置图标出现圆点表示有新版。下载并校验完成后，可点「立即更新」切换，也可下次启动再用新版。切换会重新载入界面。正在输入、有未发送的附件、临时内容或未保存设置时，不强制重载。手动重开应用前请先完成未保存的工作。

| 范围 | 生效方式 |
| --- | --- |
| 对话、检索和记忆逻辑、布局、静态资源 | 同源网页更新，安卓包使用签名资源 |
| 安卓权限、系统通知监听、设备桥接和更新器本身 | 安装同签名的新版 APK |
| 电脑端的配对服务、语音模型和隧道程序 | 独立更新电脑服务 |

## 验证与回退

- 网页由 [Service Worker](../scripts/worker.js) 预缓存发布清单中的静态资源。新缓存验证完成才激活。打开中的页面保留草稿，上一版带内容指纹的代码仍可按需读取。公开站点依赖 HTTPS 和站点发布权限保护，浏览器不使用安卓签名作为信任根。检查流程参考 [MDN 的更新接口](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/update)。
- 安卓只从固定的 HTTPS 发布目录获取签名清单和文件，拒绝重定向。签名公钥来自 APK 中的原生资源。通过 [SHA256withRSA 验签](https://developer.android.com/reference/java/security/Signature) 后，逐一核对路径、长度和 SHA-256。相同文件复用本机副本，更新器不发送配对凭证或聊天资料。清单只允许约定的网页资源。网页继续使用原有来源、权限校验和内容安全策略，参考 [Android 本地内容加载](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)和[动态加载的安全考虑](https://developer.android.com/privacy-and-security/risks/dynamic-code-loading)。
- [安卓更新器](../android/app/src/main/java/cn/mewpa/mobile/WebUpdate.java)只接受更高版本和兼容的桥接协议。下载中断沿用原版。第一次启动新资源时，React 挂载后通过消息端口确认构建编号。20 秒未确认或试启动异常退出时，退回上次成功版或内置版本。被回退的版本号不会反复尝试。已成功启动后发现业务回归，应发布更高版本的修复。资源回退不撤销已发生的数据库写入，后续数据格式变化需保证向后兼容。
- 手机网页和安装包的存储彼此独立。更新不会把网页上的账本迁移到安装包。

## 如何发布下一版

1. 在受信任的发布机上提高 `package.json` 和锁文件的版本号。例如在 `1.8.2` 之后发布下一个补丁可用 `npm version patch --no-git-tag-version`。同一版本不能覆盖已安装的安卓网页资源。正式版高于同号预览版。若依赖新的原生功能，同步提高 `vite.config.ts` 的最低桥接版本和新 APK 的 `BRIDGE`。
2. 运行 `npm ci`、`npm run check` 和 `npm run update:pack`。最后一条命令重建、校验、签名并输出独立的 `release/web-版本-构建号` 目录。核对其中的 `web-update.txt`、`release.txt`、`index.html` 和 `sw.js`。只将该目录的完整内容发布到 `gh-pages`。单独上传普通的 `dist` 无法给安卓发布签名更新。
3. 旧版回归和上线前验证可参考 [功能验证](validation.md)。执行 `npm run check:update` 和 `npm run check:update -- --webkit` 可在隔离站点重放损坏资源、草稿保护、版本切换和离线重启。安卓测试随 `android/build.ps1` 运行。[VerifyUpdate.java](../android/tools/VerifyUpdate.java) 可使用同版本 APK 的实际公钥检查发布目录，输入依次为安装包路径和发布目录。如果改用上一版 APK 验证实际升级路径，追加 `--upgrade`。
4. 网页更新私钥与 APK 签名分开保管。默认在 Windows 的 `%LOCALAPPDATA%\mewPA\Signing\web-update.pem`，也可通过 `MEWPA_WEB_SIGNING_KEY` 指向项目目录之外的文件。请将它单独安全备份。没有私钥的开发机仍能构建和测试，但不能签发新版。私钥丢失或需要轮换时，先更新公钥并通过新 APK 建立信任，不能通过远程清单替换公钥。
