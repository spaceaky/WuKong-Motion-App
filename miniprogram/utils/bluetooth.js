/**
 * WuKong Motion 传感器（兼容 WT9011DCL-BT50 / BWT901CL）蓝牙 5.0 驱动（微信小程序 BLE API）
 * 参考：WIT 标准通讯协议、BLE 5.0 协议（服务 0xFFE0，特征 0xFFE5）
 * 官方资料：https://wit-motion.yuque.com/wumwnr/docs/eeb0ridm0cnakfyn
 *          https://wit-motion.gitbook.io/witmotion-sdk/wit-standard-protocol/wit-standard-communication-protocol
 */

const { parseStream, toAppFrame, PACKET_LEN, PACKET_LEN_61, HEAD, HEAD_61 } = require('./witProtocol.js');

/** 将 ArrayBuffer 转为十六进制字符串，便于调试 */
function bufferToHex(buffer, maxBytes) {
  if (!buffer || !buffer.byteLength) return '';
  const arr = new Uint8Array(buffer);
  const len = maxBytes ? Math.min(arr.length, maxBytes) : arr.length;
  let s = '';
  for (let i = 0; i < len; i++) s += ('0' + arr[i].toString(16)).slice(-2) + ' ';
  return s.trim().toUpperCase();
}

// 维特 BLE 5.0 常用 UUID（微信小程序需完整 128 位格式）
const SERVICE_UUID = '0000FFE0-0000-1000-8000-00805F9B34FB';
const CHARACTERISTIC_UUID = '0000FFE5-0000-1000-8000-00805F9B34FB';

// 设备名过滤（含项目内使用的 WuKong Motion，兼容旧型号 WT901BLE67）
const DEVICE_NAME_PATTERNS = ['WUKONG MOTION', 'WT901', 'BWT901', 'WIT', 'WT9011', 'BT50', 'WT901BLE'];

function openBluetoothAdapter() {
  return new Promise((resolve, reject) => {
    wx.openBluetoothAdapter({
      success: resolve,
      fail: reject
    });
  });
}

function startSearch() {
  return new Promise((resolve, reject) => {
    wx.startBluetoothDevicesDiscovery({
      allowDuplicatesKey: false,
      success: resolve,
      fail: reject
    });
  });
}

function stopSearch() {
  wx.stopBluetoothDevicesDiscovery({});
}

// WuKong Motion（WT901BLE67 型号）实际服务/特征 UUID（末尾 9A）
const SERVICE_FFE5_9A = '0000FFE5-0000-1000-8000-00805F9A34FB';
const CHAR_FFE4_9A = '0000FFE4-0000-1000-8000-00805F9A34FB';

/** 获取已连接的蓝牙设备（需传主服务 UUID；系统无法忽略设备时用此项仍可连上） */
function getConnectedBluetoothDevices(services) {
  return new Promise((resolve) => {
    wx.getConnectedBluetoothDevices({
      services: services || [SERVICE_FFE5_9A, '0000FFE5-0000-1000-8000-00805F9B34FB', '0000FFE0-0000-1000-8000-00805F9B34FB'],
      success: (res) => resolve(res.devices || []),
      fail: () => resolve([])
    });
  });
}

function createConnection(deviceId) {
  return new Promise((resolve, reject) => {
    wx.createBLEConnection({
      deviceId,
      timeout: 10000,
      success: resolve,
      fail: reject
    });
  });
}

function getBLEDeviceServices(deviceId) {
  return new Promise((resolve, reject) => {
    wx.getBLEDeviceServices({
      deviceId,
      success: (res) => resolve(res.services),
      fail: reject
    });
  });
}

function getBLEDeviceCharacteristics(deviceId, serviceId) {
  return new Promise((resolve, reject) => {
    wx.getBLEDeviceCharacteristics({
      deviceId,
      serviceId,
      success: (res) => resolve(res.characteristics),
      fail: reject
    });
  });
}

function notifyBLECharacteristicValueChange(deviceId, serviceId, charId) {
  const id = (charId != null && String(charId).trim()) ? String(charId).trim() : CHAR_FFE4_9A;
  if (!deviceId || !serviceId) {
    return Promise.reject(new Error('deviceId 或 serviceId 为空'));
  }
  console.log('[BLE] notify 参数', { deviceId: !!deviceId, serviceId, characteristicId: id });
  return new Promise((resolve, reject) => {
    wx.notifyBLECharacteristicValueChange({
      state: true,
      deviceId,
      serviceId,
      characteristicId: id,
      success: resolve,
      fail: reject
    });
  });
}

/** 向特征写入二进制数据（微信要求 value 为 ArrayBuffer）；写时优先使用 writeCharId 避免 10007 */
function writeBLECharacteristicValue(deviceId, serviceId, charId, value, writeCharId) {
  const id = (writeCharId != null && String(writeCharId).trim()) ? String(writeCharId).trim() : ((charId != null && String(charId).trim()) ? String(charId).trim() : CHAR_FFE4_9A);
  const buf = value != null && value instanceof ArrayBuffer ? value : new Uint8Array([0x01]).buffer;
  return new Promise((resolve) => {
    wx.writeBLECharacteristicValue({
      deviceId,
      serviceId,
      characteristicId: id,
      value: buf,
      success: () => resolve(),
      fail: (err) => {
        console.warn('[BLE] write 失败(可忽略)', err);
        resolve();
      }
    });
  });
}

/** 按 WIT 官方协议顺序下发初始化指令（解锁→输出内容→50Hz→保存），每条间隔 80ms；若有 writeCharId 则用其写入以减少 10007 */
function sendWitInitCommands(deviceId, serviceId, charId, writeCharId) {
  const { getInitCommandSequence } = require('./witCommands.js');
  const commands = getInitCommandSequence();
  let p = Promise.resolve();
  commands.forEach((buf) => {
    p = p.then(() => writeBLECharacteristicValue(deviceId, serviceId, charId, buf, writeCharId)).then(() => new Promise((r) => setTimeout(r, 80)));
  });
  return p;
}

/** 从特征对象取 UUID 字符串（微信返回用 uuid，characterId 常为 undefined） */
function getCharId(ch) {
  if (!ch) return '';
  const id = ch.uuid || ch.characterId || ch.characteristicId;
  if (id == null) return '';
  return typeof id === 'string' ? id : String(id);
}

/**
 * 在指定服务下查找可 notify 的特征，以及可 write 的特征（用于发初始化指令，避免 10007）
 * WT901BLE 常用 FFE4 数据/notify，FFE9 可写
 */
function findNotifyCharacteristic(deviceId, serviceId) {
  return getBLEDeviceCharacteristics(deviceId, serviceId).then((chars) => {
    const list = chars || [];
    console.log('[BLE] 特征列表', list.map((ch) => ({ uuid: ch.uuid, characterId: ch.characterId, properties: ch.properties })));
    const u = (ch) => getCharId(ch).toUpperCase();
    // 可写特征：优先 FFE9（常见为写通道），否则任意 properties.write 的
    let writeCh = list.find((ch) => (ch.properties && (ch.properties.write || ch.properties.writeNoResponse)) && u(ch).indexOf('FFE9') >= 0);
    if (!writeCh) writeCh = list.find((ch) => ch.properties && (ch.properties.write || ch.properties.writeNoResponse));
    const writeCharId = writeCh ? (getCharId(writeCh) || '').trim() : '';
    if (writeCharId) console.log('[BLE] 使用可写特征', writeCharId);
    // 先按 UUID 选 notify（WuKong Motion / WT901BLE67 下 FFE4 为数据通道）
    let c = list.find((ch) => u(ch).indexOf('FFE4') >= 0);
    if (!c) c = list.find((ch) => u(ch).indexOf('FFE9') >= 0);
    if (!c) c = list.find((ch) => u(ch).indexOf('FFE5') >= 0);
    if (!c) c = list.find((ch) => u(ch).indexOf('FFE6') >= 0);
    if (!c) c = list.find((ch) => u(ch).indexOf('FFE1') >= 0);
    if (!c) c = list.find((ch) => ch.properties && ch.properties.notify);
    if (!c) c = list[0];
    if (!c) {
      console.log('[BLE] 该服务下特征列表', list);
      throw new Error('该服务下未找到可通知特征');
    }
    const rawId = (c.uuid != null ? c.uuid : c.characterId) || '';
    const charId = (typeof rawId === 'string' ? rawId : String(rawId)).trim() || CHAR_FFE4_9A;
    return { deviceId, serviceId, charId, writeCharId: writeCharId || null };
  });
}

/**
 * 发现可用服务与特征：优先 FFE0/FFE4 服务，否则遍历所有服务找第一个可 notify 的特征
 */
function discoverServiceAndCharacteristic(deviceId) {
  const tryOnce = () =>
    getBLEDeviceServices(deviceId).then((services) => {
      const list = services || [];
      console.log('[BLE] 服务列表', list.map((s) => s.uuid));
      const u = (sv) => (sv.uuid || '').toUpperCase();
      // WuKong Motion / WT901BLE67 等设备可能只暴露 FFE5 服务（0000FFE5-...-00805F9A34FB）
      let s = list.find((sv) => u(sv).indexOf('FFE0') >= 0);
      if (!s) s = list.find((sv) => u(sv).indexOf('FFE4') >= 0);
      if (!s) s = list.find((sv) => u(sv).indexOf('FFE5') >= 0);
      if (s) return findNotifyCharacteristic(deviceId, s.uuid);
      if (list.length === 0) return Promise.reject(new Error('未获取到任何服务，请稍后重试'));
      const skip = ['1800', '1801', '180A', '180F'];
      const customServices = list.filter((sv) => !skip.some((x) => u(sv).indexOf(x) >= 0));
      const toTry = customServices.length ? customServices : list;
      return tryFindNotifyInServices(deviceId, toTry, 0);
    });

  return tryOnce().catch((err) => {
    if (err.message && err.message.indexOf('未获取到任何服务') >= 0) {
      return new Promise((r) => setTimeout(r, 500))
        .then(() => tryOnce());
    }
    throw err;
  });
}

/**
 * 在多个服务中依次查找可 notify 的特征
 */
function tryFindNotifyInServices(deviceId, services, index) {
  if (index >= services.length) {
    const uuids = services.map((s) => (s.uuid || '').toUpperCase());
    return Promise.reject(new Error('未找到数据特征。设备服务: ' + uuids.join(', ')));
  }
  const serviceId = services[index].uuid;
  return getBLEDeviceCharacteristics(deviceId, serviceId)
    .then((chars) => {
      const list = chars || [];
      const u = (ch) => getCharId(ch).toUpperCase();
      let writeCh = list.find((ch) => (ch.properties && (ch.properties.write || ch.properties.writeNoResponse)) && u(ch).indexOf('FFE9') >= 0);
      if (!writeCh) writeCh = list.find((ch) => ch.properties && (ch.properties.write || ch.properties.writeNoResponse));
      const writeCharId = writeCh ? (getCharId(writeCh) || '').trim() : null;
      let c = list.find((ch) => u(ch).indexOf('FFE4') >= 0);
      if (!c) c = list.find((ch) => u(ch).indexOf('FFE9') >= 0);
      if (!c) c = list.find((ch) => u(ch).indexOf('FFE5') >= 0);
      if (!c) c = list.find((ch) => u(ch).indexOf('FFE6') >= 0);
      if (!c) c = list.find((ch) => u(ch).indexOf('FFE1') >= 0);
      if (!c) c = list.find((ch) => ch.properties && ch.properties.notify);
      if (!c) c = list[0];
      if (c) {
        const charId = (getCharId(c) || '').trim() || CHAR_FFE4_9A;
        if (charId) return { deviceId, serviceId, charId, writeCharId };
      }
      return tryFindNotifyInServices(deviceId, services, index + 1);
    });
}

/**
 * 判断是否为目标设备（名称或本机 UUID 列表中含 FFE0）
 */
function isTargetDevice(dev) {
  const name = (dev.name || '').toUpperCase();
  if (DEVICE_NAME_PATTERNS.some((p) => name.indexOf(p.toUpperCase()) >= 0)) return true;
  const uuids = dev.advertisServiceUUIDs || [];
  return uuids.some((u) => (u || '').toUpperCase().indexOf('FFE0') >= 0);
}

/**
 * 连接 WuKong Motion 传感器（兼容 WT9011DCL-BT50 / BWT901CL）
 * 流程：开适配器 → 搜设备（监听 onBluetoothDeviceFound）→ 连接 → 找 FFE0 服务 → 找 FFE5 特征 → 开启 notify
 * @returns { Promise<{ deviceId, serviceId, charId } | null> }
 */
function connectBWT901CL() {
  return new Promise((resolve, reject) => {
    let found = null;
    let resolved = false;

    const onFound = (res) => {
      const devices = res.devices || [];
      for (let i = 0; i < devices.length; i++) {
        const d = devices[i];
        if (isTargetDevice(d)) {
          found = d;
          break;
        }
      }
    };

    wx.onBluetoothDeviceFound(onFound);

    const cleanup = () => {
      wx.offBluetoothDeviceFound(onFound);
      stopSearch();
    };

    openBluetoothAdapter()
      .then(() => startSearch())
      .then(() => {
        return new Promise((resolveSearch, rejectSearch) => {
          const t = setTimeout(async () => {
            if (resolved) return;
            cleanup();
            if (found && found.deviceId) {
              resolveSearch(found.deviceId);
              return;
            }
            // 扫描未发现时，尝试从「已连接设备」里取（系统蓝牙里无法忽略时仍可连上）
            try {
              const connected = await getConnectedBluetoothDevices();
              const dev = (connected || []).find((d) => isTargetDevice(d));
              if (dev && dev.deviceId) {
                resolveSearch(dev.deviceId);
                return;
              }
            } catch (e) {}
            rejectSearch(new Error('未发现 WT901BLE 设备，请确认已开机并在范围内'));
          }, 10000);
          const check = setInterval(() => {
            if (found && found.deviceId) {
              clearTimeout(t);
              clearInterval(check);
              cleanup();
              resolveSearch(found.deviceId);
            }
          }, 500);
        });
      })
      .then((deviceId) => {
        return createConnection(deviceId).then(() => deviceId);
      })
      .then((deviceId) => {
        // 连接后等待再取服务，WT901BLE 等设备需较长时间才返回完整服务列表
        return new Promise((r) => setTimeout(r, 800)).then(() => deviceId);
      })
      .then((deviceId) => discoverServiceAndCharacteristic(deviceId))
      .then((conn) => {
        let charId = (conn && (conn.charId || conn.characterId)) ? String(conn.charId || conn.characterId).trim() : '';
        if (!charId) charId = CHAR_FFE4_9A;
        return notifyBLECharacteristicValueChange(conn.deviceId, conn.serviceId, charId).then(() => ({ ...conn, charId }));
      })
      .then((conn) => {
        return sendWitInitCommands(conn.deviceId, conn.serviceId, conn.charId, conn.writeCharId || null).then(() => conn);
      })
      .then((conn) => {
        resolved = true;
        resolve(conn);
      })
      .catch((err) => {
        if (!resolved) {
          resolved = true;
          cleanup();
          reject(err);
        }
      });
  });
}

/**
 * 解析 BWT901CL 上报的二进制数据（可能多包/分包）
 * 使用缓冲区拼接，按 0x55 对齐 11 字节包后解析
 * @param {ArrayBuffer} buffer 本次收到的 BLE 数据
 * @param {ArrayBuffer} prevBuf 上一轮未处理完的尾部（可选）
 * @returns {{ parsed: object, rest: ArrayBuffer }} 解析出的最新一帧 + 未处理尾部
 */
function parseBWT901CLBuffer(buffer, prevBuf) {
  const { parseStream: ps, toAppFrame } = require('./witProtocol.js');
  let input = buffer;
  if (prevBuf && prevBuf.byteLength > 0) {
    const total = prevBuf.byteLength + buffer.byteLength;
    const merged = new Uint8Array(total);
    merged.set(new Uint8Array(prevBuf));
    merged.set(new Uint8Array(buffer), prevBuf.byteLength);
    input = merged.buffer;
  }
  const parsed = ps(input);
  const frame = toAppFrame(parsed);

  let rest = null;
  const arr = new Uint8Array(input);
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] === HEAD) {
      const needLen = (i + 1 < arr.length && arr[i + 1] === HEAD_61) ? PACKET_LEN_61 : PACKET_LEN;
      if (i + needLen <= arr.length) break;
      rest = input.slice(i);
      break;
    }
  }
  return { parsed: frame, rest };
}

/**
 * 注册 BLE 特征值变化回调，持续解析并回调应用层一帧数据
 * @param {Function} onFrame (frame) => {}  frame: { pitch, roll, yaw, ax, ay, az, gx, gy, gz, azG, timestamp }
 * @returns {Function} 取消监听函数
 */
function listenBLECharacteristicValueChange(onFrame) {
  let restBuf = null;
  let _rawLogCount = 0;
  const handler = (res) => {
    const buf = res.value;
    if (!buf || !buf.byteLength) return;
    if (_rawLogCount < 3) {
      _rawLogCount += 1;
      console.log('[BLE] 原始数据 #' + _rawLogCount + ' len=' + buf.byteLength + ' hex=' + bufferToHex(buf, 22));
    }
    const { parsed, rest } = parseBWT901CLBuffer(buf, restBuf || null);
    restBuf = rest;
    if (parsed && onFrame) onFrame(parsed);
  };
  wx.onBLECharacteristicValueChange(handler);
  return () => {
    wx.offBLECharacteristicValueChange(handler);
    restBuf = null;
  };
}

/**
 * 判断指定设备是否已连接（不调用 wx.getBLEConnectionState，避免低版本基础库报错）
 */
function getBLEConnectionState(deviceId) {
  return new Promise((resolve) => {
    if (!deviceId) {
      resolve(false);
      return;
    }
    const app = getApp && getApp();
    if (app && app.globalData && app.globalData.deviceId === deviceId && app.globalData.sensorConnected) {
      resolve(true);
      return;
    }
    getConnectedBluetoothDevices().then((devices) => {
      const found = (devices || []).some((d) => d.deviceId === deviceId);
      resolve(!!found);
    }).catch(() => resolve(false));
  });
}

module.exports = {
  SERVICE_UUID,
  CHARACTERISTIC_UUID,
  openBluetoothAdapter,
  startSearch,
  stopSearch,
  createConnection,
  getBLEDeviceServices,
  getBLEDeviceCharacteristics,
  notifyBLECharacteristicValueChange,
  writeBLECharacteristicValue,
  getBLEConnectionState,
  sendWitInitCommands,
  connectBWT901CL,
  parseBWT901CLBuffer,
  listenBLECharacteristicValueChange,
  isTargetDevice
};
