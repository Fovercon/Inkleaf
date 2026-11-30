# 墨页 · Inkleaf 0.5.6

- **Linux AppImage 更新恢复**。上次安装中断、重开后仍在运行旧版时，墨页会提示恢复更新。确认重试后会核对正式发布包，校验通过的暂存文件可继续使用。 [#20](https://github.com/Fovercon/Inkleaf/issues/20)
- **最近书库**。列表按路径去重，显示书库名和完整路径提示。重新打开书库后会记录打开时间和 Markdown 文档数。打开书库与移除记录使用独立按钮。 [#21](https://github.com/Fovercon/Inkleaf/issues/21)
- **模型连接**。填写服务地址和模型名后，可在保存前发送一条测试请求，直接查看连接结果。凭证区域提供独立的清除 Key 按钮。 [#22](https://github.com/Fovercon/Inkleaf/issues/22)
- **PlantUML 图表插件 1.2.0**。PlantUML 和 Kroki 现在都支持渲染器自带的标准库。官方 C4 示例的常用入口会转换为对应的库引用，例如 `!include <C4/C4_Container>`。 [#23](https://github.com/Fovercon/Inkleaf/issues/23)
- **更新后的磁盘清理**。Mac 和 AppImage 确认新版启动成功后会清理该次更新的旧程序和可确认的下载包。更新失败时保留回滚文件，书库、设置、插件和文档历史继续保存在原位置。

本版提供 macOS Apple Silicon 的 ZIP，以及 Linux x64 和 ARM64 的 AppImage 与 deb。每个安装包均附 SHA-256 校验文件。仍在旧版上遇到更新中断的用户，可以从本页下载对应安装包完成升级。
