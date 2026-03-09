const { MONITOR_TITLES, DEFAULT_CURVE_TYPE, IS_COUNT_EXERCISE } = require('../../../utils/config.js');
const { computePlankFeatures } = require('../../../utils/plank.js');
const sensorMock = require('../../../utils/sensorMock.js');
const bluetooth = require('../../../utils/bluetooth.js');

const WINDOW = 10;          // 窗口时长（秒）
const SAMPLE_RATE = 50;     // 采样频率（Hz）
const MAX_POINTS = WINDOW * SAMPLE_RATE; // 固定为最近 10 秒窗口
const MIN_Y_RANGE = 8;
const LINE_WIDTH_PX = 2;
const ANOMALY_SEGMENT_LEN = 20;

Page({
  data: {
    type: 'squat',
    pageTitle: '深蹲训练 | 实时监测',
    count: 0,
    duration: 0,
    durationText: '00:00',
    pitchText: '0',
    pitchClass: '',
    depthScore: 0,
    stabilityScore: 90,
    effectiveDuration: '00:00',
    effectivePercent: 0,
    currentPitch: 0,
    currentRoll: 0,
    curveType: 'pitch',
    feedbackText: '',
    feedbackType: 'ok',
    uniformity: 95,
    symmetry: 92,
    frequency: 25,
    jitter: '1.3',
    postureDev: '2',
    stabilityIndex: 80,
    bubbleX: 0,
    bubbleY: 0,
    bubbleDanger: false,
    bubbleEffective: false,
    baselineSeconds: 6,
    baselineLeft: 6,
    baselineCollected: false,
    paused: false,
    curveData: []
  },

  _timer: null,
  _startTime: 0,
  _pausedAt: 0,
  _totalPaused: 0,
  _canvas: null,
  _ctx: null,
  _effectiveStart: null,
  _effectiveTotal: 0,
  _allFrames: [],
  _offBLE: null, // 取消 BLE 监听的函数
  _frames: [],
  _lastRenderTs: 0,
  _baselineSumPitch: 0,
  _baselineSumRoll: 0,
  _baselineCount: 0,
  _baselinePitch: null,
  _baselineRoll: null,

  onLoad(options) {
    const type = (options && options.type) || 'plank';
    const defaultCurve = DEFAULT_CURVE_TYPE[type] || 'pitch';
    const depthLabels = { squat: '下蹲深度', pushup: '下降幅度', plank: '稳定性', side_plank: '稳定性', lunge: '弓步深度', crunch: '卷腹幅度', lunge_stretch: '拉伸幅度' };
    this.setData({
      type,
      pageTitle: MONITOR_TITLES[type] || '训练 | 实时监测',
      curveType: defaultCurve,
      isCountExercise: !!IS_COUNT_EXERCISE[type],
      depthScoreLabel: depthLabels[type] || '评分'
    });
    this._startTime = Date.now();
    this._totalPaused = 0;
    if (type === 'plank' || type === 'side_plank') this._effectiveStart = Date.now();
  },

  onReady() {
    this._initCanvas();
    this._startDurationTimer();
    this._startDataStream();
    // 训练过程中保持屏幕常亮，避免息屏中断体验
    wx.setKeepScreenOn && wx.setKeepScreenOn({ keepScreenOn: true });
  },

  onUnload() {
    this._stopDurationTimer();
    sensorMock.stopMock();
    wx.setKeepScreenOn && wx.setKeepScreenOn({ keepScreenOn: false });
    if (this._offBLE) {
      this._offBLE();
      this._offBLE = null;
    }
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
        const height = res[0].height || 440;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        this._canvas = canvas;
        this._ctx = ctx;
        this._canvasW = width;
        this._canvasH = height;
        this._drawCurve([]);
      });
  },

  _startDurationTimer() {
    this._timer = setInterval(() => {
      if (this.data.paused) return;
      const elapsed = Math.floor((Date.now() - this._startTime - this._totalPaused) / 1000);
      const m = Math.floor(elapsed / 60);
      const s = elapsed % 60;
      const durationText = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      let effectiveDuration = '00:00';
      let effectivePercent = 0;
      if ((this.data.type === 'plank' || this.data.type === 'side_plank') && this._effectiveStart) {
        const effSec = Math.floor(this._effectiveTotal / 1000);
        effectiveDuration = `${String(Math.floor(effSec / 60)).padStart(2, '0')}:${String(effSec % 60).padStart(2, '0')}`;
        effectivePercent = elapsed > 0 ? Math.round((this._effectiveTotal / 1000 / elapsed) * 100) : 0;
      }
      this.setData({
        duration: elapsed,
        durationText,
        effectiveDuration,
        effectivePercent
      });
    }, 200);
  },

  _stopDurationTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  _startDataStream() {
    const that = this;
    const app = getApp();
    const useBLE = app.globalData.deviceId && app.globalData.sensorConnected;

    const pushFrame = (raw) => {
      if (that.data.paused) return;
      // 本地缓冲保存满窗口数据，保持 50Hz 接收
      that._frames = (that._frames || []).slice(-MAX_POINTS);
      const frame = {
        t: raw.timestamp || Date.now(),
        pitch: raw.pitch,
        roll: raw.roll,
        az: raw.az,
        gx: raw.gx,
        ax: raw.ax,
        ay: raw.ay
      };
      that._frames.push(frame);
      // 额外保留完整序列用于平板支撑/侧平板的稳定性分析
      that._allFrames = (that._allFrames || []);
      that._allFrames.push(frame);

      // 平板支撑：前 baselineSeconds 秒自动采样个性化基准姿态
      if (that.data.type === 'plank' || that.data.type === 'side_plank') {
        const elapsedSec = (Date.now() - that._startTime - that._totalPaused) / 1000;
        if (!that.data.baselineCollected && elapsedSec >= 0) {
          that._baselineSumPitch += raw.pitch;
          that._baselineSumRoll += raw.roll;
          that._baselineCount += 1;
          const left = Math.max(0, that.data.baselineSeconds - elapsedSec);
          that.setData({ baselineLeft: Math.ceil(left) });
          if (elapsedSec >= that.data.baselineSeconds && that._baselineCount > 0) {
            that._baselinePitch = that._baselineSumPitch / that._baselineCount;
            that._baselineRoll = that._baselineSumRoll / that._baselineCount;
            that.setData({
              baselineCollected: true,
              baselineLeft: 0
            });
          }
        }
      }

      // 降频刷新 UI：约每 50ms 一次，减少 setData / 绘图开销
      const now = Date.now();
      if (that._lastRenderTs && now - that._lastRenderTs < 50) {
        return;
      }
      that._lastRenderTs = now;

      const list = that._frames;
      that.setData({
        currentPitch: Math.round(raw.pitch),
        currentRoll: Math.round(raw.roll),
        pitchText: String(Math.round(raw.pitch))
      });
      that._updateScores(raw);
      that._updateFeedback(raw);
      if (IS_COUNT_EXERCISE[that.data.type]) that._detectRep(raw, list);
      else if (that.data.type === 'plank' || that.data.type === 'side_plank') {
        that._updatePlankEffective(raw);
        that._updatePlankVisuals(list);
      }
      that._drawCurve(list, null, that.data.feedbackType === 'err');
    };

    if (useBLE) {
      this._offBLE = bluetooth.listenBLECharacteristicValueChange((frame) => {
        if (!frame) return;
        pushFrame({
          ...frame,
          az: frame.az,
          azG: frame.azG != null ? frame.azG : (frame.az / 9.8)
        });
      });
    } else {
      sensorMock.startMock(pushFrame);
    }
  },

  _updateScores(raw) {
    const { type } = this.data;
    if (type === 'squat' || type === 'lunge') {
      const depth = Math.max(-45, Math.min(-30, raw.pitch));
      const depthScore = Math.round(60 + (depth + 30) / 15 * 40);
      this.setData({ depthScore: Math.min(100, Math.max(0, depthScore)) });
    } else if (type === 'pushup') {
      const depth = Math.min(45, Math.max(0, raw.pitch));
      const depthScore = Math.round(60 + (depth - 30) / 15 * 40);
      this.setData({ depthScore: Math.min(100, Math.max(0, depthScore)) });
    } else if (type === 'plank' || type === 'side_plank') {
      // 实时抖动：以 azG 偏离 1g 映射到厘米级抖动，整体限制在 0~5cm 以内
      const gDiff = typeof raw.azG === 'number' ? Math.abs(raw.azG - 1) : 0;
      const jitterCm = Math.min(5, Math.max(0, gDiff * 5));

      // 姿态偏差展示参考：以完全水平（pitch≈0°, roll≈0°）为 0
      const posturePitchDev = Math.abs(raw.pitch); // 以 0° 为基准
      const postureRollDev = Math.abs(raw.roll);
      const posture = Math.round(posturePitchDev + postureRollDev);

      this.setData({
        jitter: jitterCm.toFixed(1),
        postureDev: posture
      });
    } else if (type === 'crunch') {
      const depth = Math.min(60, Math.max(0, raw.pitch));
      const depthScore = Math.round(50 + (depth / 60) * 50);
      this.setData({ depthScore: Math.min(100, Math.max(0, depthScore)) });
    } else if (type === 'lunge_stretch') {
      const depth = Math.min(90, Math.max(0, Math.abs(raw.pitch)));
      const depthScore = Math.round(60 + (depth / 90) * 40);
      this.setData({ depthScore: Math.min(100, Math.max(0, depthScore)) });
    }
  },

  _updateFeedback(raw) {
    const { type } = this.data;
    let text = '';
    let type_ = 'ok';
    if (type === 'squat' || type === 'lunge') {
      if (raw.pitch > -30) {
        text = `姿态偏浅，继续下蹲 Pitch偏差${Math.round(Math.abs(raw.pitch + 38))}°`;
        type_ = 'err';
      } else {
        text = `动作标准，继续保持 Pitch偏差${Math.round(Math.min(10, Math.abs(raw.pitch + 38)))}°`;
      }
    } else if (type === 'pushup') {
      if (Math.abs(raw.roll) > 4) {
        text = `塌腰预警，调整核心 Roll偏差${Math.round(Math.abs(raw.roll))}°`;
        type_ = 'err';
      } else {
        text = `身体平直，发力标准 Roll偏差${Math.round(Math.abs(raw.roll))}°`;
      }
    } else if (type === 'plank' || type === 'side_plank') {
      if (raw.pitch > 5 || raw.pitch < 0 || Math.abs(raw.roll) > 3) {
        text = `翘臀/塌腰预警，调整身体 Pitch偏差${Math.round(raw.pitch)}°`;
        type_ = 'err';
      } else {
        text = `核心收紧，保持稳定 Pitch偏差${Math.round(raw.pitch)}°`;
      }
    } else if (type === 'crunch') {
      if (raw.pitch < 15) {
        text = `卷腹幅度偏小 Pitch${Math.round(raw.pitch)}°`;
        type_ = 'err';
      } else {
        text = `卷腹幅度良好 Pitch${Math.round(raw.pitch)}°`;
      }
    } else if (type === 'lunge_stretch') {
      if (Math.abs(raw.pitch) < 20) {
        text = `拉伸幅度可加大 当前${Math.round(Math.abs(raw.pitch))}°`;
        type_ = 'err';
      } else {
        text = `拉伸幅度良好 ${Math.round(Math.abs(raw.pitch))}°`;
      }
    } else {
      text = `Pitch ${Math.round(raw.pitch)}° Roll ${Math.round(raw.roll)}°`;
    }
    this.setData({ feedbackText: text, feedbackType: type_ });
  },
  _detectRep(raw, list) {
    const len = list.length;
    if (len < 20) return;
    const prev = list[len - 15];
    const cur = raw.pitch;
    const type = this.data.type;
    if ((type === 'squat' || type === 'lunge') && prev.pitch > -32 && cur <= -35) {
      this.setData({ count: this.data.count + 1 });
    } else if (type === 'pushup' && prev.pitch < 32 && cur >= 35) {
      this.setData({ count: this.data.count + 1 });
    } else if (type === 'crunch' && prev.pitch < 25 && cur >= 30) {
      this.setData({ count: this.data.count + 1 });
    }
  },

  _updatePlankEffective(raw) {
    // 未完成个性化基准采样前，不计入有效支撑
    const refPitch = typeof this._baselinePitch === 'number' ? this._baselinePitch : 2.5;
    const refRoll = typeof this._baselineRoll === 'number' ? this._baselineRoll : 0;
    const pitchDev = Math.abs(raw.pitch - refPitch);
    const rollDev = Math.abs(raw.roll - refRoll);
    // 有效：围绕个性化基准，pitch 误差 ≤3°，roll 误差 ≤2°
    if (pitchDev <= 3 && rollDev <= 2) {
      const now = Date.now();
      if (this._effectiveStart) this._effectiveTotal += now - this._effectiveStart;
      this._effectiveStart = now;
    } else {
      this._effectiveStart = null;
    }
  },

  // 平板支撑：水平仪 + 震颤指数
  _updatePlankVisuals(list) {
    if (!list || !list.length) return;
    const latest = list[list.length - 1];
    const pitch = latest.pitch || 0;
    const roll = latest.roll || 0;

    // 水平仪：根据 pitch / roll 计算气泡偏移，限定在安全范围内
    const maxOffset = 40; // rpx
    const normPitch = Math.max(-10, Math.min(10, pitch));
    const normRoll = Math.max(-10, Math.min(10, roll));
    const bubbleX = (normRoll / 10) * maxOffset;
    const bubbleY = (-normPitch / 10) * maxOffset;

    const refPitch = typeof this._baselinePitch === 'number' ? this._baselinePitch : 2.5;
    const refRoll = typeof this._baselineRoll === 'number' ? this._baselineRoll : 0;
    const pitchDev = Math.abs(pitch - refPitch);
    const rollDev = Math.abs(roll - refRoll);
    const tilt = Math.sqrt(pitchDev * pitchDev + rollDev * rollDev);
    const bubbleDanger = tilt > 8; // 明显离开安全区
    // 与有效支撑判定基本一致：围绕个性化基准姿态的容差（略宽一点作提示）
    const bubbleEffective = pitchDev <= 4 && rollDev <= 3;

    // 震颤指数：使用最近一段时间的 gx 方差映射到 0~100
    const windowSize = Math.min(80, list.length);
    const recent = list.slice(-windowSize);
    const gxVals = recent
      .map((d) => (typeof d.gx === 'number' ? d.gx : 0));
    const meanGx = gxVals.reduce((s, v) => s + v, 0) / gxVals.length;
    const varGx =
      gxVals.reduce((s, v) => s + (v - meanGx) * (v - meanGx), 0) /
      gxVals.length;
    // gx 方差越大，震颤越大；这里反向映射为“稳定度分数”
    const varClamped = Math.max(0, Math.min(400, varGx));
    const stabilityIndex = Math.round(100 * (1 - varClamped / 400));

    // 仅在从安全 -> 危险切换时触发一次震动
    if (bubbleDanger && !this._lastBubbleDanger) {
      wx.vibrateShort({ type: 'medium' });
    }
    this._lastBubbleDanger = bubbleDanger;

    this.setData({
      bubbleX,
      bubbleY,
      bubbleDanger,
      bubbleEffective,
      stabilityIndex,
      // 将顶部展示用的“稳定性得分”与震颤指数统一为一个指标，避免概念混淆
      stabilityScore: stabilityIndex
    });
  },

  _clearCurve() {
    const ctx = this._ctx;
    if (!ctx) return;
    const w = this._canvasW || 360;
    const h = this._canvasH || 440;
    ctx.clearRect(0, 0, w, h);
  },

  _drawCurve(list, curveType, lastIsAbnormal) {
    const ctx = this._ctx;
    if (!ctx) return;
    const w = this._canvasW || 360;
    const h = this._canvasH || 440;
    ctx.clearRect(0, 0, w, h);
    if (!list || list.length < 2) return;
    const abnormal = !!lastIsAbnormal;
    const type = this.data.type;
    const curType = curveType != null ? curveType : this.data.curveType;
    const slice = list.slice(-MAX_POINTS);
    const getPitch = (d) => d.pitch;
    const getRoll = (d) => d.roll;
    const getAz = (d) => (d.az != null ? d.az : 0);
    const getGx = (d) => (d.gx != null ? d.gx : 0);
    const padding = { top: 20, right: 24, bottom: 24, left: 24 };
    const plotW = w - padding.left - padding.right;
    const plotH = h - padding.top - padding.bottom;
    const n = slice.length - 1 || 1;
    const zeroRatio = 0.4; // 0 轴略高于中线，留更多空间给负向
    const zeroY = padding.top + plotH * zeroRatio;

    // 背景网格：横向 + 纵向，颜色略浅于卡片底色
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    // 纵向网格（时间刻度）
    const vLines = 10;
    for (let i = 0; i <= vLines; i++) {
      const x = padding.left + (plotW / vLines) * i;
      ctx.beginPath();
      ctx.moveTo(x, padding.top);
      ctx.lineTo(x, padding.top + plotH);
      ctx.stroke();
    }
    // 横向网格（幅值刻度）
    const hLines = 6;
    for (let j = 0; j <= hLines; j++) {
      const y = padding.top + (plotH / hLines) * j;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(padding.left + plotW, y);
      ctx.stroke();
    }
    ctx.restore();

    // 0 轴：略高于中线，便于正负对比
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding.left, zeroY);
    ctx.lineTo(padding.left + plotW, zeroY);
    ctx.stroke();

    const lineW = LINE_WIDTH_PX;
    const drawOne = (getVal, minRange) => {
      const vals = slice.map(getVal);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const range = Math.max(minRange, maxV - minV);
      const mid = (maxV + minV) / 2;
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = lineW;
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const y = padding.top + plotH * (zeroRatio - (getVal(d) - mid) / (2 * range));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (abnormal && slice.length >= ANOMALY_SEGMENT_LEN) {
        const seg = slice.slice(-ANOMALY_SEGMENT_LEN);
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = lineW;
        ctx.beginPath();
        seg.forEach((d, i) => {
          const idx = slice.length - ANOMALY_SEGMENT_LEN + i;
          const x = padding.left + (idx / n) * plotW;
          const y = padding.top + plotH * (zeroRatio - (getVal(d) - mid) / (2 * range));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    };

    if (curType === 'acc') {
      ctx.strokeStyle = '#00E5FF';
      ctx.lineWidth = lineW;
      const vals = slice.map(getAz);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const maxAbs = Math.max(2, Math.max(Math.abs(minV), Math.abs(maxV)));
      const range = maxAbs || 1; // [-range, range]
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const v = getAz(d);
        const y = padding.top + plotH * (zeroRatio - v / (2 * range));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (abnormal && slice.length >= ANOMALY_SEGMENT_LEN) {
        const seg = slice.slice(-ANOMALY_SEGMENT_LEN);
        ctx.strokeStyle = '#EF4444';
        ctx.beginPath();
        seg.forEach((d, i) => {
          const idx = slice.length - ANOMALY_SEGMENT_LEN + i;
          const x = padding.left + (idx / n) * plotW;
          const v = getAz(d);
          const y = padding.top + plotH * (zeroRatio - v / (2 * range));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    } else if (curType === 'gyro') {
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = lineW;
      const vals = slice.map(getGx);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const maxAbs = Math.max(5, Math.max(Math.abs(minV), Math.abs(maxV)));
      const range = maxAbs || 1;
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const v = getGx(d);
        const y = padding.top + plotH * (zeroRatio - v / (2 * range));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (abnormal && slice.length >= ANOMALY_SEGMENT_LEN) {
        const seg = slice.slice(-ANOMALY_SEGMENT_LEN);
        ctx.strokeStyle = '#EF4444';
        ctx.beginPath();
        seg.forEach((d, i) => {
          const idx = slice.length - ANOMALY_SEGMENT_LEN + i;
          const x = padding.left + (idx / n) * plotW;
          const v = getGx(d);
          const y = padding.top + plotH * (zeroRatio - v / (2 * range));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    } else {
      const minP = Math.min(...slice.map(getPitch));
      const maxP = Math.max(...slice.map(getPitch));
      const maxAbsP = Math.max(MIN_Y_RANGE, Math.max(Math.abs(minP), Math.abs(maxP)));
      const rangeP = maxAbsP || MIN_Y_RANGE;
      ctx.strokeStyle = '#00E5FF';
      ctx.lineWidth = lineW;
      ctx.beginPath();
      slice.forEach((d, i) => {
        const x = padding.left + (i / n) * plotW;
        const v = getPitch(d);
        const y = padding.top + plotH * (zeroRatio - v / (2 * rangeP));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (abnormal && slice.length >= ANOMALY_SEGMENT_LEN) {
        const seg = slice.slice(-ANOMALY_SEGMENT_LEN);
        ctx.strokeStyle = '#FF9100';
        ctx.beginPath();
        seg.forEach((d, i) => {
          const idx = slice.length - ANOMALY_SEGMENT_LEN + i;
          const x = padding.left + (idx / n) * plotW;
          const v = getPitch(d);
          const y = padding.top + plotH * (zeroRatio - v / (2 * rangeP));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      if (type === 'plank' || type === 'side_plank') {
        const minR = Math.min(...slice.map(getRoll));
        const maxR = Math.max(...slice.map(getRoll));
        const maxAbsR = Math.max(MIN_Y_RANGE, Math.max(Math.abs(minR), Math.abs(maxR)));
        const rangeR = maxAbsR || MIN_Y_RANGE;
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = lineW;
        ctx.beginPath();
        slice.forEach((d, i) => {
          const x = padding.left + (i / n) * plotW;
          const v = getRoll(d);
          const y = padding.top + plotH * (zeroRatio - v / (2 * rangeR));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    }
  },

  onSwitchCurve(e) {
    const t = e.currentTarget.dataset.type;
    this._clearCurve();
    this.setData({ curveType: t }, () => {
      this._drawCurve(this.data.curveData || [], t, false);
    });
  },

  onPause() {
    const paused = !this.data.paused;
    if (paused) this._pausedAt = Date.now();
    else this._totalPaused += Date.now() - this._pausedAt;
    this.setData({ paused });
  },

  onEnd() {
    sensorMock.stopMock();
    this._stopDurationTimer();
    const { type, count, duration, durationText, depthScore, stabilityScore } = this.data;
    const isDurationType = type === 'plank' || type === 'side_plank' || type === 'lunge_stretch';
    // 结束前将本地缓冲写回 data，供结果页与记录使用
    const curveForSave = (this._frames && this._frames.length) ? this._frames.slice(-MAX_POINTS) : (this.data.curveData || []);

    // 平板支撑/侧平板：基于完整时序做稳定性与有效时长分析
    let effectiveDuration = this.data.effectiveDuration;
    let effectivePercent = this.data.effectivePercent;
    let standardRate = (type === 'plank' || type === 'side_plank') ? stabilityScore : (isDurationType ? depthScore : (count > 0 ? Math.min(100, depthScore + 5) : 0));
    let depthScoreFinal = (type === 'plank' || type === 'side_plank') ? stabilityScore : depthScore;
    let plankDetail = null;
    if (type === 'plank' || type === 'side_plank') {
      const features = computePlankFeatures(
        this._allFrames || this._frames || [],
        500,
        { pitch: this._baselinePitch, roll: this._baselineRoll }
      );
      if (features) {
        const totalSec = duration || features.totalTimeSec;
        const validSec = features.validTimeSec;
        const validRatio = totalSec > 0 ? (validSec / totalSec) : features.validRatio;
        const effSec = Math.round(validSec);
        effectiveDuration = `${String(Math.floor(effSec / 60)).padStart(2, '0')}:${String(effSec % 60).padStart(2, '0')}`;
        effectivePercent = Math.round(validRatio * 100);
        standardRate = Math.round(features.totalScore);
        depthScoreFinal = Math.round(features.avgStability);
        // 五维雷达：持久度/稳定性/平衡力/姿态标准度/爆发力
        const enduranceScore = Math.min(100, Math.round((totalSec / 60) * 100)); // 60s 为满分

        // 平衡力：左右横滚偏差越小越好
        const allRollAbs = (this._allFrames || []).map((f) => Math.abs(f.roll || 0));
        const avgRollAbs =
          allRollAbs.length > 0
            ? allRollAbs.reduce((s, v) => s + v, 0) / allRollAbs.length
            : 0;
        const balanceScore = Math.max(
          0,
          Math.min(100, Math.round(100 - avgRollAbs * 10))
        );

        // 姿态标准度：参考 pitch 偏离 2.5°
        const allPitchDev = (this._allFrames || []).map((f) =>
          Math.abs((f.pitch || 0) - 2.5)
        );
        const avgPitchDevAll =
          allPitchDev.length > 0
            ? allPitchDev.reduce((s, v) => s + v, 0) / allPitchDev.length
            : 0;
        const postureScore = Math.max(
          0,
          Math.min(100, Math.round(100 - avgPitchDevAll * 10))
        );

        // 爆发力：第一次进入有效姿态所需时间（越短越好）
        let firstEffectiveTimeSec = totalSec;
        for (let i = 0; i < features.windows.length; i++) {
          const w = features.windows[i];
          if (w.isValidPosture) {
            firstEffectiveTimeSec = w.startTime / 1000;
            break;
          }
        }
        const explosivenessScore = Math.max(
          0,
          Math.min(100, Math.round(100 - firstEffectiveTimeSec * 20))
        );

        // 疲劳临界点：与前 20% 窗口平均稳定度相比下降 30% 的时间点
        let fatigueTimeSec = null;
        let fatigueDropPercent = null;
        if (features.windows.length > 5) {
          const n = features.windows.length;
          const headCount = Math.max(1, Math.floor(n * 0.2));
          const headAvg =
            features.windows
              .slice(0, headCount)
              .reduce((s, w) => s + w.stabilityScore, 0) / headCount;
          for (let i = headCount; i < n; i++) {
            const w = features.windows[i];
            if (w.stabilityScore < headAvg * 0.7) {
              fatigueTimeSec = w.startTime / 1000;
              fatigueDropPercent = Math.round(
                ((headAvg - w.stabilityScore) / headAvg) * 100
              );
              break;
            }
          }
        }

        plankDetail = {
          totalScore: features.totalScore,
          avgStability: features.avgStability,
          validTimeSec: features.validTimeSec,
          validRatio: features.validRatio,
          invalidCount: features.invalidCount,
          maxPitchDev: features.maxPitchDev,
          avgAccVar: features.avgAccVar,
          accVarMax: features.accVarMax,
          radar: {
            endurance: enduranceScore,
            stability: Math.round(features.avgStability),
            balance: balanceScore,
            posture: postureScore,
            explosiveness: explosivenessScore
          },
          fatigue: {
            timeSec: fatigueTimeSec,
            dropPercent: fatigueDropPercent
          }
        };
      }
    }

    const payload = {
      type,
      count: isDurationType ? 0 : count,
      duration: this.data.duration,
      durationText,
      standardRate,
      depthScore: depthScoreFinal,
      avgPitchDev: Math.round(Math.random() * 4 + 2),
      uniformity: this.data.uniformity,
      symmetry: this.data.symmetry,
      effectiveDuration: (type === 'plank' || type === 'side_plank') ? effectiveDuration : '',
      effectivePercent: (type === 'plank' || type === 'side_plank') ? effectivePercent : 0,
      curveData: curveForSave,
      plankDetail
    };
    const id = Date.now();
    const summary = (type === 'plank' || type === 'side_plank') ? `时长 ${duration}s` : (type === 'lunge_stretch' ? `拉伸 ${duration}s` : `次数 ${count} 次`);
    const record = { id, ...payload, summary };
    try {
      const records = wx.getStorageSync('exercise_records') || [];
      records.unshift(record);
      wx.setStorageSync('exercise_records', records.slice(0, 100));
    } catch (e) {}
    getApp().globalData.lastResultPayload = payload;
    wx.redirectTo({
      url: `/pages/exercise/result/result?type=${type}&id=${id}`
    });
  },

  onAbort() {
    wx.showModal({
      title: '放弃训练',
      content: '确定放弃本组训练？数据将不保存。',
      success: (res) => {
        if (res.confirm) {
          sensorMock.stopMock();
          this._stopDurationTimer();
          wx.navigateBack();
        }
      }
    });
  },

  onBack() {
    wx.navigateBack();
  },

  onClose() {
    wx.showModal({
      title: '结束训练',
      content: '是否结束并保存本次训练？',
      success: (res) => { if (res.confirm) this.onEnd(); }
    });
  }
});
