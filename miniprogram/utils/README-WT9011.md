# WuKong Motion / WT9011DCL-BT50 / BWT901CL 蓝牙驱动说明

## 参考文档

- 官方资料站：https://wit-motion.yuque.com/wumwnr/docs/eeb0ridm0cnakfyn  
- WIT 标准通讯协议：https://wit-motion.gitbook.io/witmotion-sdk/wit-standard-protocol/wit-standard-communication-protocol  
- 蓝牙 5.0 示例：https://github.com/WITMOTION/WitBluetooth_BWT901BLE5_0  

## 数据帧解析（0x55 包，符合官方规范）

- **数据包**：固定 11 字节，格式 `0x55` + `TYPE(1)` + `DATA(8)` + `SUM(1)`  
- **校验和**：`SUM = (0x55 + TYPE + DATA1L + DATA1H + ... + DATA4H) & 0xFF`  
- **TYPE**：`0x51` 加速度，`0x52` 角速度，`0x53` 角度，`0x54` 磁力等  
- **数据**：各 16 位有符号，低字节在前（DATA1L、DATA1H…）  
  - 加速度 0x51：raw/32768×16 (g)，再乘 9.8 得 m/s²  
  - 角速度 0x52：raw/32768×2000 (°/s)  
  - 角度 0x53：Roll/Pitch/Yaw = raw/32768×180 (°)  

## 写指令封装（0xFF 0xAA，符合官方规范）

- **格式**：`0xFF` `0xAA` `ADDR` `DATAL` `DATAH`（5 字节），数据 16 位低字节在前  
- **步骤**：1）解锁 `0xFF 0xAA 0x69 0x88 0xB5`；2）下发要修改的寄存器；3）保存 `0xFF 0xAA 0x00 0x00 0x00`  
- **初始化序列**（连接后下发）：解锁 → RSW(0x02)=0x003E（输出加速度/角速度/角度等）→ RRATE(0x03)=0x08（50Hz）→ 保存  
- 见 `witCommands.js`：`buildWriteCommand`、`getInitCommandSequence`、`getCalibrateCommandSequence`  

## BLE 与微信 API

- 设备可能只暴露服务 `0000FFE5-...-00805F9A34FB`，特征 FFE4/FFE9 等  
- **writeBLECharacteristicValue** 的 `value` 必须为 **ArrayBuffer**（微信要求）  
- 连接并订阅 notify 后，通过 `sendWitInitCommands` 按序写入上述 ArrayBuffer 指令  

## 文件

- `witProtocol.js`：0x55 数据帧解析、校验和、`parseStream` / `toAppFrame`  
- `witCommands.js`：0xFF 0xAA 写指令封装、初始化与校准指令序列  
- `bluetooth.js`：连接、订阅、**ArrayBuffer 写入**、`sendWitInitCommands`、解析回调  
