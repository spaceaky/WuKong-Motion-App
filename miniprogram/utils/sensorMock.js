/**
 * 模拟 WuKong Motion 传感器数据（无设备时用于界面与逻辑联调）
 * 采样率 50Hz 模拟，每 20ms 推送一帧
 */

let timer = null;
let startTime = 0;
let count = 0;

function startMock(callback) {
  if (timer) return;
  startTime = Date.now();
  count = 0;
  timer = setInterval(() => {
    const t = (Date.now() - startTime) / 1000;
    count++;
    const pitch = -35 + Math.sin(t * 2) * 8 + (Math.random() - 0.5) * 4;
    const roll = (Math.random() - 0.5) * 4;
    const yaw = (Math.random() - 0.5) * 10;
    const az = 0.2 + (Math.random() - 0.5) * 0.3;
    const gx = (Math.random() - 0.5) * 100;
    const ax = (Math.random() - 0.5) * 0.5;
    const ay = (Math.random() - 0.5) * 0.5;
    callback({
      pitch,
      roll,
      yaw,
      ax,
      ay,
      az,
      azG: az / 9.8,
      gx,
      gy: (Math.random() - 0.5) * 80,
      gz: (Math.random() - 0.5) * 60,
      timestamp: Date.now()
    });
  }, 20);
}

function stopMock() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  startMock,
  stopMock
};
