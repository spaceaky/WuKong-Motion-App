const app = getApp();
const bluetooth = require('../../utils/bluetooth.js');

const MAX_POINTS = 40; // 保留约 0.8 秒窗口，提升跟手感
const MIN_Y_RANGE = 8; // 最小显示范围（度），避免曲线压成一条线
const CURVE_TYPES = ['pitch', 'both', 'acc', 'gyro'];
const CURVE_LABELS = { pitch: 'Pitch 俯仰角 (°)', both: 'Pitch + Roll 角度 (°)', acc: '加速度 Az (m/s²)', gyro: '角速度 Gz (°/s)' };

Page({
  data: {
    connected: false,
    deviceId: '',
    streaming: false,
    pitch: '--',
    roll: '--',
    yaw: '--',
    ax: '--',
    ay: '--',
    az: '--',
    gx: '--',
    gy: '--',
    gz: '--',
    packetCount: 0,
    curveData: [],
    curveType: 'pitch',
    curveLabel: 'Pitch 俯仰角 (°)'
  },

  _offBLE: null,
  _canvas: null,
  _ctx: null,
  _frames: [],
  _lastRenderTs: 0,

  onLoad() {
    this._checkConnection();
  },

  onShow() {
    this._checkConnection();
  },

  onUnload() {
    this._stopStream();
  },

  _checkConnection() {
    const deviceId = (app.globalData && app.globalData.deviceId) || '';
    const connected = !!(app.globalData && app.globalData.sensorConnected && deviceId);
    this.setData({
      connected,
      deviceId: deviceId ? deviceId.slice(-8) : '',
      streaming: connected && this.data.streaming
    });
  },

  onGoConnect() {
    wx.navigateTo({ url: '/pages/exercise/connect/connect' });
  },

  onStartStream() {
    if (!app.globalData.deviceId || !app.globalData.sensorConnected) {
      wx.showToast({ title: '请先连接 WuKong Motion 传感器', icon: 'none' });
      return;
    }
    if (this._offBLE) {
      this._stopStream();
      return;
    }
    this._frames = [];
    this._lastRenderTs = 0;
    this.setData({ streaming: true, packetCount: 0 });
    this._initCanvas();
    this._offBLE = bluetooth.listenBLECharacteristicValueChange((frame) => {
      if (!frame) return;
      // 存入本地缓冲，保持 50Hz 接收
      this._frames = (this._frames || []).slice(-MAX_POINTS);
      this._frames.push({
        t: frame.timestamp || Date.now(),
        pitch: frame.pitch,
        roll: frame.roll,
        az: frame.az,
        gz: frame.gz
      });

      // 降频刷新 UI：约每 40ms 刷新一次，进一步降低滞后
      const now = Date.now();
      if (this._lastRenderTs && now - this._lastRenderTs < 40) return;
      this._lastRenderTs = now;

      const last = frame;
      this.setData({
        pitch: last.pitch != null ? last.pitch.toFixed(2) : '--',
        roll: last.roll != null ? last.roll.toFixed(2) : '--',
        yaw: last.yaw != null ? last.yaw.toFixed(2) : '--',
        ax: last.ax != null ? last.ax.toFixed(2) : '--',
        ay: last.ay != null ? last.ay.toFixed(2) : '--',
        az: last.az != null ? last.az.toFixed(2) : '--',
        gx: last.gx != null ? last.gx.toFixed(2) : '--',
        gy: last.gy != null ? last.gy.toFixed(2) : '--',
        gz: last.gz != null ? last.gz.toFixed(2) : '--',
        packetCount: this.data.packetCount + 1
      });
      this._drawCurve();
    });
    wx.showToast({ title: '已开始读取', icon: 'success' });
  },

  _stopStream() {
    if (this._offBLE) {
      this._offBLE();
      this._offBLE = null;
    }
    this.setData({ streaming: false });
  },

  _initCanvas() {
    const query = wx.createSelectorQuery().in(this);
    query.select('#curveCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0]) return;
        const canvas = res[0].node;
        const dpr = wx.getSystemInfoSync().pixelRatio;
        const width = res[0].width || 360;
        const height = res[0].height || 280;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        this._canvas = canvas;
        this._ctx = ctx;
        this._drawCurve(this.data.curveData || []);
      });
  },

  _clearCurve() {
    const ctx = this._ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, 360, 280);
  },

  _drawCurve(list, curveType) {
    const ctx = this._ctx;
    if (!ctx) return;
    const w = 360;
    const h = 280;
    ctx.clearRect(0, 0, w, h);
    const type = curveType != null ? curveType : this.data.curveType;
    const source = list && list.length ? list : this._frames || [];
    if (!source || source.length < 2) return;
    const slice = source.slice(-MAX_POINTS);
    const n = slice.length - 1 || 1;
    const padding = { top: 20, right: 24, bottom: 20, left: 24 };
    const plotW = w - padding.left - padding.right;
    const plotH = h - padding.top - padding.bottom;

    // 中轴线固定在画布中间，所有曲线都围绕 0 对称
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top + plotH / 2);
    ctx.lineTo(padding.left + plotW, padding.top + plotH / 2);
    ctx.stroke();

    const drawZeroCentered = (getVal, fixedRange, color) => {
      const range = Math.max(fixedRange, 1); // 映射 [-range, range]，0 在中线
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const v = getVal(d);
        const y = padding.top + plotH * (0.5 - v / (2 * range)); // v=0 → 中线
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    if (type === 'acc') {
      const getAz = (d) => d.az != null ? d.az : 0;
      // 以 0 为中心，固定量程，避免曲线上下跳动
      drawZeroCentered(getAz, 3, '#10B981'); // 大约 ±3 m/s²
    } else if (type === 'gyro') {
      const getGz = (d) => d.gz != null ? d.gz : 0;
      drawZeroCentered(getGz, 250, '#8B5CF6'); // 大约 ±250 °/s
    } else {
      const getPitch = (d) => d.pitch;
      const getRoll = (d) => d.roll;
      // 姿态调试时，希望 0° 始终在中线，量程固定
      const pitchRange = 60; // 固定 ±60°
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 2;
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const v = getPitch(d);
        const y = padding.top + plotH * (0.5 - v / (2 * pitchRange));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      if (type === 'both') {
        const rollRange = 45; // Roll 固定 ±45°
        ctx.strokeStyle = '#F97316';
        ctx.beginPath();
        slice.forEach((d, i) => {
          const x = padding.left + (i / n) * plotW;
          const v = getRoll(d);
          const y = padding.top + plotH * (0.5 - v / (2 * rollRange));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    }
  },

  onSwitchCurve() {
    const idx = CURVE_TYPES.indexOf(this.data.curveType);
    const next = CURVE_TYPES[(idx + 1) % CURVE_TYPES.length];
    this._clearCurve();
    this.setData({ curveType: next, curveLabel: CURVE_LABELS[next] }, () => {
      this._drawCurve(this._frames || [], next);
    });
  }
});
