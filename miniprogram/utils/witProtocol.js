/**
 * WIT 标准通讯协议解析（参考官方协议文档）
 * 适用于 WT9011DCL-BT50 / BWT901CL 等维特九轴传感器
 * 支持两种格式：
 * 1) 11 字节：0x55 + TYPE(1) + DATA(8) + SUM(1)
 * 2) 20 字节合帧 0x55 0x61：Roll,Pitch,Yaw + Ax,Ay,Az + Gx,Gy,Gz（int16 LE，同量纲）
 */

const PACKET_LEN = 11;
const PACKET_LEN_61 = 20;
const HEAD = 0x55;
const HEAD_61 = 0x61;

const TYPE_TIME = 0x50;
const TYPE_ACC = 0x51;
const TYPE_GYRO = 0x52;
const TYPE_ANGLE = 0x53;
const TYPE_MAG = 0x54;
const TYPE_PORT = 0x55;
const TYPE_QUAT = 0x59;

/**
 * 从 11 字节包计算校验和（取低 8 位）
 */
function calcChecksum(buf, offset) {
  const arr = new Uint8Array(buf, offset, PACKET_LEN - 1);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum & 0xff;
}

/**
 * 校验包是否有效
 */
function verifyPacket(buf, offset) {
  if (offset + PACKET_LEN > buf.byteLength) return false;
  const arr = new Uint8Array(buf, offset, PACKET_LEN);
  const expected = calcChecksum(buf, offset);
  return arr[PACKET_LEN - 1] === expected;
}

/**
 * 有符号 16 位：低字节在前 (L, H)
 * DATA = (short)((short)H<<8 | L)
 */
function readInt16LE(buf, offset) {
  const arr = new Uint8Array(buf, offset, 2);
  const l = arr[0], h = arr[1];
  let v = (h << 8) | l;
  if (v > 32767) v -= 65536;
  return v;
}

/**
 * 解析 0x51 加速度包
 * Ax,Ay,Az = raw/32768*16 (单位 g)，温度 = (TH<<8|TL)/100 ℃
 */
function parseAcceleration(buf, offset) {
  if (!verifyPacket(buf, offset)) return null;
  const arr = new Uint8Array(buf, offset, PACKET_LEN);
  if (arr[0] !== HEAD || arr[1] !== TYPE_ACC) return null;
  // 加速度 = raw/32768*16g，转为 m/s² 即 *9.8
  const ax = (readInt16LE(buf, offset + 2) / 32768) * 16 * 9.8;
  const ay = (readInt16LE(buf, offset + 4) / 32768) * 16 * 9.8;
  const az = (readInt16LE(buf, offset + 6) / 32768) * 16 * 9.8;
  const temp = (readInt16LE(buf, offset + 8) / 100);
  return { ax, ay, az, temp, type: TYPE_ACC };
}

/**
 * 解析 0x52 角速度包
 * Wx,Wy,Wz = raw/32768*2000 °/s
 */
function parseAngularVelocity(buf, offset) {
  if (!verifyPacket(buf, offset)) return null;
  const arr = new Uint8Array(buf, offset, PACKET_LEN);
  if (arr[0] !== HEAD || arr[1] !== TYPE_GYRO) return null;
  const scale = 2000 / 32768;
  const gx = (readInt16LE(buf, offset + 2) / 32768) * 2000;
  const gy = (readInt16LE(buf, offset + 4) / 32768) * 2000;
  const gz = (readInt16LE(buf, offset + 6) / 32768) * 2000;
  const vol = readInt16LE(buf, offset + 8) / 100; // 电压
  return { gx, gy, gz, vol, type: TYPE_GYRO };
}

/**
 * 解析 0x53 角度包
 * Roll, Pitch, Yaw = raw/32768*180 (°)
 */
function parseAngle(buf, offset) {
  if (!verifyPacket(buf, offset)) return null;
  const arr = new Uint8Array(buf, offset, PACKET_LEN);
  if (arr[0] !== HEAD || arr[1] !== TYPE_ANGLE) return null;
  const scale = 180 / 32768;
  const roll = (readInt16LE(buf, offset + 2) / 32768) * 180;
  const pitch = (readInt16LE(buf, offset + 4) / 32768) * 180;
  const yaw = (readInt16LE(buf, offset + 6) / 32768) * 180;
  return { roll, pitch, yaw, type: TYPE_ANGLE };
}

var _parseStreamDebugCount = 0;

/**
 * 解析单帧 20 字节 0x55 0x61 合帧（Roll,Pitch,Yaw + Ax,Ay,Az + Gx,Gy,Gz，均为 int16 LE）
 * 量纲与 11 字节协议一致：角 raw/32768*180°，加速度 raw/32768*16*9.8 m/s²，角速度 raw/32768*2000 °/s
 */
function parseFrame61(buf, offset) {
  if (offset + PACKET_LEN_61 > buf.byteLength) return null;
  const arr = new Uint8Array(buf, offset, PACKET_LEN_61);
  if (arr[0] !== HEAD || arr[1] !== HEAD_61) return null;
  const roll = (readInt16LE(buf, offset + 2) / 32768) * 180;
  const pitch = (readInt16LE(buf, offset + 4) / 32768) * 180;
  const yaw = (readInt16LE(buf, offset + 6) / 32768) * 180;
  const ax = (readInt16LE(buf, offset + 8) / 32768) * 16 * 9.8;
  const ay = (readInt16LE(buf, offset + 10) / 32768) * 16 * 9.8;
  const az = (readInt16LE(buf, offset + 12) / 32768) * 16 * 9.8;
  const gx = (readInt16LE(buf, offset + 14) / 32768) * 2000;
  const gy = (readInt16LE(buf, offset + 16) / 32768) * 2000;
  const gz = (readInt16LE(buf, offset + 18) / 32768) * 2000;
  return { roll, pitch, yaw, ax, ay, az, gx, gy, gz };
}

/**
 * 从缓冲区中解析：优先识别 20 字节 0x55 0x61 合帧，否则按 11 字节 0x55+type 包解析
 * 返回合并后的最新姿态+加速度+角速度（用于单帧显示）
 */
function parseStream(buffer) {
  const arr = new Uint8Array(buffer);
  let last = { pitch: 0, roll: 0, yaw: 0, ax: 0, ay: 0, az: 0, gx: 0, gy: 0, gz: 0 };
  for (let i = 0; i <= arr.length - PACKET_LEN_61; i++) {
    if (arr[i] === HEAD && arr[i + 1] === HEAD_61) {
      const r = parseFrame61(buffer, i);
      if (r) {
        last.roll = r.roll;
        last.pitch = r.pitch;
        last.yaw = r.yaw;
        last.ax = r.ax;
        last.ay = r.ay;
        last.az = r.az;
        last.gx = r.gx;
        last.gy = r.gy;
        last.gz = r.gz;
      }
      i += PACKET_LEN_61 - 1;
      continue;
    }
  }
  for (let i = 0; i <= arr.length - PACKET_LEN; i++) {
    if (arr[i] !== HEAD) continue;
    const type = arr[i + 1];
    if (type === HEAD_61) continue;
    if (!verifyPacket(buffer, i)) continue;
    if (type === TYPE_ANGLE) {
      const r = parseAngle(buffer, i);
      if (r) {
        last.roll = r.roll;
        last.pitch = r.pitch;
        last.yaw = r.yaw;
      }
    } else if (type === TYPE_ACC) {
      const r = parseAcceleration(buffer, i);
      if (r) {
        last.ax = r.ax;
        last.ay = r.ay;
        last.az = r.az;
      }
    } else if (type === TYPE_GYRO) {
      const r = parseAngularVelocity(buffer, i);
      if (r) {
        last.gx = r.gx;
        last.gy = r.gy;
        last.gz = r.gz;
      }
    }
  }
  return last;
}

/**
 * 兼容设计报告中的字段名：pitch/roll/yaw + 加速度(m/s²) + 角速度(°/s)
 * 并转换为 g 单位加速度（az/9.8 等）供业务使用
 */
function toAppFrame(parsed) {
  if (!parsed || (parsed.pitch === undefined && parsed.ax === undefined)) return null;
  return {
    pitch: parsed.pitch,
    roll: parsed.roll,
    yaw: parsed.yaw,
    ax: parsed.ax,
    ay: parsed.ay,
    az: parsed.az,
    gx: parsed.gx,
    gy: parsed.gy,
    gz: parsed.gz,
    // 加速度以 g 为单位（1g≈9.8m/s²），便于与设计报告中的 0.8g~1.2g 等对比
    azG: parsed.az != null ? parsed.az / 9.8 : undefined,
    timestamp: Date.now()
  };
}

module.exports = {
  PACKET_LEN,
  PACKET_LEN_61,
  HEAD,
  HEAD_61,
  TYPE_ACC,
  TYPE_GYRO,
  TYPE_ANGLE,
  calcChecksum,
  verifyPacket,
  readInt16LE,
  parseAcceleration,
  parseAngularVelocity,
  parseAngle,
  parseFrame61,
  parseStream,
  toAppFrame
};
