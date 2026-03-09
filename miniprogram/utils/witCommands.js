/**
 * WIT 标准通讯协议 - 写指令封装（WT9011DCL-BT50 / BWT901CL 等）
 * 格式：0xFF 0xAA ADDR DATAL DATAH（5 字节），数据为 16 位低字节在前
 * 参考：WIT Standard Communication Protocol 官方协议
 */

/**
 * 构建单条写指令：0xFF 0xAA ADDR DATAL DATAH
 * @param {number} addr 寄存器地址 (0x00~0xFF)
 * @param {number} value 16 位数据
 * @returns {ArrayBuffer}
 */
function buildWriteCommand(addr, value) {
  const buf = new ArrayBuffer(5);
  const arr = new Uint8Array(buf);
  arr[0] = 0xFF;
  arr[1] = 0xAA;
  arr[2] = addr & 0xFF;
  arr[3] = value & 0xFF;
  arr[4] = (value >> 8) & 0xFF;
  return buf;
}

/** 解锁（写 KEY 寄存器 0x69，值 0xB588）必须先执行，10 秒内完成后续写操作 */
const CMD_UNLOCK = buildWriteCommand(0x69, 0xB588);

/** 保存并重启（寄存器 0x00，值 0x0000） */
const CMD_SAVE = buildWriteCommand(0x00, 0x0000);

/** 输出内容 RSW 寄存器 0x02：bit0=TIME, bit1=ACC(0x51), bit2=GYRO(0x52), bit3=ANGLE(0x53), bit4=MAG(0x54), bit5=PORT → 0x003E 只输出加速度+角速度+角度+磁力+端口 */
const CMD_RSW_OUTPUT = buildWriteCommand(0x02, 0x003E);

/** 输出速率 RRATE 寄存器 0x03：0x08=50Hz（设计报告要求 50Hz） */
const CMD_RRATE_50HZ = buildWriteCommand(0x03, 0x08);

/** 校准模式 CALSW 寄存器 0x01：0x04=航向角归零（校准时用） */
const CMD_CAL_HEADING_ZERO = buildWriteCommand(0x01, 0x04);

/**
 * 获取连接后建议下发的指令序列（先解锁，再设输出与速率，最后保存）
 * 每条返回 ArrayBuffer，需按序写入并适当间隔（建议 50~100ms）
 */
function getInitCommandSequence() {
  return [
    CMD_UNLOCK,
    CMD_RSW_OUTPUT,
    CMD_RRATE_50HZ,
    CMD_SAVE
  ];
}

/**
 * 获取校准指令序列（解锁 + 航向角归零 + 保存）
 */
function getCalibrateCommandSequence() {
  return [
    CMD_UNLOCK,
    CMD_CAL_HEADING_ZERO,
    CMD_SAVE
  ];
}

module.exports = {
  buildWriteCommand,
  CMD_UNLOCK,
  CMD_SAVE,
  CMD_RSW_OUTPUT,
  CMD_RRATE_50HZ,
  CMD_CAL_HEADING_ZERO,
  getInitCommandSequence,
  getCalibrateCommandSequence
};
