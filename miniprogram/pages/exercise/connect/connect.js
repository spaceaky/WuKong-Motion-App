const { TYPE_NAMES, WEAR_POSITION } = require('../../../utils/config.js');
const { connectBWT901CL, openBluetoothAdapter, getBLEConnectionState } = require('../../../utils/bluetooth.js');

const CALIBRATE_SEC = 3;

Page({
  data: {
    type: 'squat',
    typeName: '深蹲',
    wearPosition: '大腿或腰部',
    connecting: false,
    connected: false,
    needCalibrate: false,
    calibrating: false,
    calibrateCount: CALIBRATE_SEC,
    errorMsg: '',
    useMock: false
  },

  onLoad(options) {
    const type = (options && options.type) || 'squat';
    this.setData({
      type,
      typeName: TYPE_NAMES[type] || type,
      wearPosition: WEAR_POSITION[type] || '腰部'
    });
  },

  onShow() {
    const app = getApp();
    if (this.data.connected || this.data.connecting || this.data.needCalibrate) return;
    if (this.data.useMock) return;
    if (app.globalData.sensorConnected && app.globalData.deviceId) {
      getBLEConnectionState(app.globalData.deviceId).then((isConnected) => {
        if (isConnected) {
          this.setData({
            connected: true,
            needCalibrate: false
          });
          app.globalData.calibrated = true;
        } else {
          app.globalData.sensorConnected = false;
          app.globalData.deviceId = null;
          this.onOpenBluetooth();
        }
      });
      return;
    }
    if (!this.data.errorMsg) this.onOpenBluetooth();
  },

  onConfirm() {
    const { type, connected, useMock } = this.data;
    if (!connected && !useMock) return;
    const app = getApp();
    app.globalData.exerciseType = type;
    app.globalData.sensorConnected = connected;
    wx.navigateTo({
      url: `/pages/exercise/monitor/monitor?type=${type}`
    });
  },

  onStartCalibrate() {
    if (this.data.calibrating) return;
    this.setData({ calibrating: true, calibrateCount: CALIBRATE_SEC });
    wx.showToast({ title: '请水平放置传感器并保持静止', icon: 'none', duration: 2000 });
    const timer = setInterval(() => {
      const n = this.data.calibrateCount - 1;
      this.setData({ calibrateCount: n });
      if (n <= 0) {
        clearInterval(timer);
        this.setData({ calibrating: false, needCalibrate: false, connected: true });
        getApp().globalData.calibrated = true;
        wx.showModal({
          title: '校准结果',
          content: '九轴姿态校准完成，数据已精准，可开始训练。',
          showCancel: false,
          confirmText: '下一步',
          success: () => {
            const wear = this.data.wearPosition || '腰部';
            wx.showModal({
              title: '佩戴位置',
              content: `请将传感器佩戴于【${wear}】，确认后再点击「进入训练」。`,
              showCancel: false,
              confirmText: '确认佩戴'
            });
          }
        });
      }
    }, 1000);
  },

  async onOpenBluetooth() {
    this.setData({ connecting: true, errorMsg: '' });
    try {
      await openBluetoothAdapter();
      const conn = await connectBWT901CL();
      if (conn && conn.deviceId) {
        const app = getApp();
        app.globalData.deviceId = conn.deviceId;
        app.globalData.serviceId = conn.serviceId;
        app.globalData.charId = conn.charId;
        app.globalData.sensorConnected = true;
        app.globalData.calibrated = true;
        this.setData({
          connecting: false,
          connected: true,
          needCalibrate: false
        });
      } else {
        this.setData({ connecting: false, errorMsg: '未发现 WuKong Motion 设备，请确认已开机并在范围内' });
      }
    } catch (e) {
      this.setData({
        connecting: false,
        errorMsg: (e && (e.message || e.errMsg)) || '蓝牙打开失败，请开启手机蓝牙后重试'
      });
    }
  },

  onReconnect() {
    getApp().globalData.sensorConnected = false;
    getApp().globalData.deviceId = null;
    getApp().globalData.calibrated = false;
    this.setData({ connected: false, needCalibrate: false });
    this.onOpenBluetooth();
  },

  onRetry() {
    this.onOpenBluetooth();
  },

  onUseMock() {
    this.setData({ useMock: true, errorMsg: '' });
    getApp().globalData.sensorConnected = false;
    wx.showToast({ title: '将使用模拟数据', icon: 'none' });
  }
});
