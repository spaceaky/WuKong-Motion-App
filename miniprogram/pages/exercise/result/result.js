const { TYPE_NAMES, IS_COUNT_EXERCISE } = require('../../../utils/config.js');

const SCORE_LABELS = { squat: '下蹲深度', pushup: '下降幅度', plank: '稳定性', side_plank: '稳定性', lunge: '弓步深度', crunch: '卷腹幅度', lunge_stretch: '拉伸幅度' };

Page({
  data: {
    type: 'squat',
    typeName: '深蹲',
    id: null,
    count: 0,
    durationText: '00:00',
    effectiveDuration: '00:00',
    effectivePercent: 0,
    standardRate: 92,
    depthScore: 87,
    avgPitchDev: 2,
    maxDev: 6,
    kneeHyper: 0,
    peakAcc: '1.2',
    avgCycle: '1.8',
    collapseCount: 0,
    minAcc: '0.9',
    invalidCount: 0,
    maxPitchDev: 3,
    avgAccVar: '0.28',
    // 平板支撑专属：五维雷达 + 疲劳点
    radar: null,
    fatigueHint: '',
    curveData: [],
    isCountType: true,
    scoreLabel: '下蹲深度'
  },

  onLoad(options) {
    const type = (options && options.type) || 'squat';
    const id = options && options.id;
    if (id && options.from === 'record') {
      this._loadRecord(id);
      return;
    }
    this.setData({
      type,
      typeName: TYPE_NAMES[type] || type,
      id: id || Date.now(),
      count: 0,
      durationText: '00:00',
        effectiveDuration: '00:00',
        effectivePercent: 0,
      standardRate: 92,
      depthScore: 87,
      avgPitchDev: 2,
      maxDev: 6,
      curveData: [],
      isCountType: !!IS_COUNT_EXERCISE[type],
      scoreLabel: SCORE_LABELS[type] || '评分'
    });
    this._applyFromMonitor(type);
  },

  _applyFromMonitor(type) {
    const app = getApp();
    const payload = app.globalData.lastResultPayload;
    if (payload && payload.type === type) {
      const plankDetail = payload.plankDetail || {};
      const radar = plankDetail.radar || null;
      const fatigue = plankDetail.fatigue || {};
      let fatigueHint = '';
      if (fatigue && typeof fatigue.timeSec === 'number') {
        const t = Math.max(0, fatigue.timeSec);
        const m = Math.floor(t / 60);
        const s = Math.floor(t % 60);
        const drop = fatigue.dropPercent != null ? fatigue.dropPercent : 30;
        fatigueHint = `约在 ${m}分${s}秒 时，核心稳定性较开头下降约 ${drop}% ，建议在此时间段注意呼吸与核心控制。`;
      }
      this.setData({
        count: payload.count || 0,
        durationText: payload.durationText || '00:00',
        effectiveDuration: payload.effectiveDuration || '00:00',
        effectivePercent: payload.effectivePercent || 0,
        standardRate: (type === 'plank' || type === 'side_plank')
          ? Math.round(plankDetail.totalScore != null ? plankDetail.totalScore : (payload.standardRate || 92))
          : (payload.standardRate || 92),
        depthScore: (type === 'plank' || type === 'side_plank')
          ? Math.round(plankDetail.avgStability != null ? plankDetail.avgStability : (payload.depthScore || 87))
          : (payload.depthScore || 87),
        avgPitchDev: payload.avgPitchDev || 2,
        curveData: payload.curveData || [],
        maxDev: (payload.avgPitchDev || 2) + 4,
        kneeHyper: 0,
        peakAcc: '1.2',
        avgCycle: '1.8',
        collapseCount: 0,
        minAcc: '0.9',
        invalidCount: (type === 'plank' || type === 'side_plank')
          ? (plankDetail.invalidCount || 0)
          : 0,
        maxPitchDev: (type === 'plank' || type === 'side_plank')
          ? (plankDetail.maxPitchDev != null ? plankDetail.maxPitchDev : 3)
          : 3,
        avgAccVar: (type === 'plank' || type === 'side_plank')
          ? (plankDetail.avgAccVar != null ? plankDetail.avgAccVar.toFixed ? plankDetail.avgAccVar.toFixed(2) : plankDetail.avgAccVar : '0.28')
          : '0.28',
        radar,
        fatigueHint,
        isCountType: !!IS_COUNT_EXERCISE[type],
        scoreLabel: SCORE_LABELS[type] || '评分'
      });
      app.globalData.lastResultPayload = null;
    }
  },

  _loadRecord(id) {
    try {
      const list = wx.getStorageSync('exercise_records') || [];
      const item = list.find((r) => String(r.id) === String(id));
      if (item) {
        const t = item.type || 'squat';
        this.setData({
          type: t,
          typeName: TYPE_NAMES[t] || t,
          id: item.id,
          count: item.count || 0,
          durationText: item.durationText || '00:00',
          effectiveDuration: item.effectiveDuration || '00:00',
          effectivePercent: item.effectivePercent || 0,
          standardRate: item.standardRate || 92,
          depthScore: item.depthScore || 87,
          avgPitchDev: item.avgPitchDev || 2,
          curveData: item.curveData || [],
          maxDev: (item.avgPitchDev || 2) + 4,
          kneeHyper: 0,
          peakAcc: '1.2',
          avgCycle: '1.8',
          collapseCount: 0,
          minAcc: '0.9',
          invalidCount: 0,
          maxPitchDev: 3,
          avgAccVar: '0.28',
          isCountType: !!IS_COUNT_EXERCISE[t],
          scoreLabel: SCORE_LABELS[t] || '评分'
        });
      }
    } catch (e) {}
  },

  onReady() {
    this._drawResultCurve();
    this._drawRadar();
  },

  _drawResultCurve() {
    const list = this.data.curveData || [];
    if (list.length < 2) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('#resultCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0]) return;
        const canvas = res[0].node;
        const dpr = wx.getSystemInfoSync().pixelRatio;
        const width = res[0].width || 600;
        const height = res[0].height || 160;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        const padding = { top: 16, right: 16, bottom: 20, left: 36 };
        const plotW = width - padding.left - padding.right;
        const plotH = height - padding.top - padding.bottom;
        const slice = list.slice(-200);
        const getPitch = (d) => d.pitch;
        const minP = Math.min(...slice.map(getPitch));
        const maxP = Math.max(...slice.map(getPitch));
        const range = Math.max(1, maxP - minP);
        const mid = (maxP + minP) / 2;
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 2;
        ctx.beginPath();
        slice.forEach((d, i) => {
          const x = padding.left + (i / slice.length) * plotW;
          const y = padding.top + plotH - ((getPitch(d) - mid) / range + 0.5) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // 若存在疲劳点，在曲线上标注一条竖线
        const app = getApp();
        const payload = app.globalData.lastResultPayload;
        const detail = payload && payload.plankDetail;
        const fatigue = detail && detail.fatigue;
        if (fatigue && typeof fatigue.timeSec === 'number' && slice.length > 1) {
          const totalDuration = (slice[slice.length - 1].t - slice[0].t) / 1000 || 1;
          const ratio = Math.max(0, Math.min(1, fatigue.timeSec / totalDuration));
          const fx = padding.left + ratio * plotW;
          ctx.strokeStyle = '#F97316';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(fx, padding.top);
          ctx.lineTo(fx, padding.top + plotH);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      });
  },

  _drawRadar() {
    const radar = this.data.radar;
    if (!radar) return;
    const query = wx.createSelectorQuery().in(this);
    query
      .select('#radarCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0]) return;
        const canvas = res[0].node;
        const dpr = wx.getSystemInfoSync().pixelRatio;
        const width = res[0].width || 260;
        const height = res[0].height || 260;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        const cx = width / 2;
        const cy = height / 2;
        const maxR = Math.min(width, height) * 0.35;

        const axes = [
          { key: 'endurance', label: '持久度' },
          { key: 'stability', label: '稳定性' },
          { key: 'balance', label: '平衡力' },
          { key: 'posture', label: '姿态标准' },
          { key: 'explosiveness', label: '爆发力' }
        ];
        const n = axes.length;

        ctx.clearRect(0, 0, width, height);

        // 网格
        ctx.strokeStyle = '#E5E7EB';
        ctx.lineWidth = 1;
        for (let level = 1; level <= 3; level++) {
          const r = (maxR * level) / 3;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
            const x = cx + r * Math.cos(angle);
            const y = cy + r * Math.sin(angle);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.stroke();
        }

        // 轴线与标签
        ctx.font = '12px sans-serif';
        ctx.fillStyle = '#6B7280';
        axes.forEach((axis, i) => {
          const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
          const x = cx + maxR * Math.cos(angle);
          const y = cy + maxR * Math.sin(angle);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(x, y);
          ctx.stroke();
          const labelX = cx + (maxR + 16) * Math.cos(angle);
          const labelY = cy + (maxR + 16) * Math.sin(angle);
          ctx.fillText(axis.label, labelX - 12, labelY + 4);
        });

        // 数据区域
        ctx.beginPath();
        axes.forEach((axis, i) => {
          const val = Math.max(0, Math.min(100, radar[axis.key] || 0));
          const r = (val / 100) * maxR;
          const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(37, 99, 235, 0.18)';
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      });
  },

  onSave() {
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  onAgain() {
    wx.navigateTo({
      url: `/pages/exercise/connect/connect?type=${this.data.type}`
    });
  },

  onShareAppMessage() {
    return {
      title: `${this.data.typeName}成绩单`,
      path: `/pages/exercise/result/result?type=${this.data.type}&id=${this.data.id}`,
      imageUrl: ''
    };
  }
});
