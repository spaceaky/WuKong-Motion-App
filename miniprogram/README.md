# WuKong Motion 家庭健身数字化微信小程序

基于设计报告实现的微信小程序，支持**深蹲、俯卧撑、平板支撑**三种运动的实时监测、数据曲线与成绩报告。

## 功能概览

- **首页**：三种运动入口，点击进入连接/佩戴页
- **训练**：快捷开始训练、最近记录列表
- **我的**：用户信息、清除本地数据
- **连接页**：蓝牙搜索 WuKong Motion、佩戴说明，支持「无设备时使用模拟数据」
- **训练监测页**：实时次数/时长、身体倾角、深度/稳定性评分、Pitch 曲线（Canvas）、姿态提醒、暂停/结束/放弃
- **训练结果页**：总次数/时长、标准度、评分、Pitch 对比曲线、保存/再来一组/分享

## 设计规范（已落地）

- 主色科技蓝 `#2563EB`，成功绿 `#10B981`，错误红 `#EF4444`，预警橙 `#F97316`
- 全局样式：`app.wxss`（rpx、卡片、主/次按钮、安全区）
- 底部 Tab：首页、训练、我的（图标见 `assets/icons/`，可替换为 81×81 设计图）

## 本地运行

1. 用**微信开发者工具**打开项目目录：`miniprogram`
2. 在 `project.config.json` 中可填写自己的 `appid` 或保持 `tourist` 体验
3. 编译运行后，从首页选择任一运动 → 在连接页点击「无设备，使用模拟数据」→ 进入监测页即可看到模拟曲线与计数

## 与 WuKong Motion 真实设备对接

- 蓝牙流程见 `utils/bluetooth.js`：`openBluetoothAdapter` → `startSearch` → `createConnection` → 获取服务与特征值 → `notifyBLECharacteristicValueChange`
- 在 `utils/bluetooth.js` 中按 WuKong Motion（兼容 BWT901CL）协议实现 `parseBWT901CLBuffer`，在 `wx.onBLECharacteristicValueChange` 中解析并回调到监测页
- 监测页当前使用 `utils/sensorMock.js` 的 50Hz 模拟数据；接入真实设备后可改为订阅蓝牙特征值通知并解析

## 目录结构

```
miniprogram/
├── app.js / app.json / app.wxss
├── pages/
│   ├── index/           # 首页
│   ├── training/        # 训练 tab
│   ├── mine/            # 我的 tab
│   └── exercise/
│       ├── connect/     # 连接传感器 + 佩戴说明
│       ├── monitor/     # 训练中实时监测
│       └── result/      # 训练完成报告
├── utils/
│   ├── config.js        # 运动类型、标题、佩戴位置
│   ├── bluetooth.js     # 蓝牙 API 封装与 WuKong Motion / BWT901CL 解析占位
│   └── sensorMock.js   # 模拟 WuKong Motion 传感器数据
├── assets/icons/        # Tab 图标（可替换）
├── project.config.json
└── sitemap.json
```

## 备注

- 分享卡片：`result` 页使用 `onShareAppMessage` 生成转发文案与 path，如需分享图可后续接入 canvas 导出或服务端生成
- 数据存储：训练记录存于 `wx.setStorageSync('exercise_records')`，最多保留 100 条
