const app = getApp();

const TYPE_NAMES = { plank: '平板支撑' };

Page({
  data: {
    records: []
  },

  onShow() {
    this.loadRecords();
  },

  loadRecords() {
    try {
      const list = wx.getStorageSync('exercise_records') || [];
      const records = list.slice(0, 10).map((item, i) => ({
        id: item.id || i,
        typeName: TYPE_NAMES[item.type] || item.type,
        summary: item.summary || (item.type === 'plank' ? `时长 ${item.duration || 0}s` : `次数 ${item.count || 0} 次`)
      }));
      this.setData({ records });
    } catch (e) {
      this.setData({ records: [] });
    }
  },

  onStartExercise(e) {
    const type = e.currentTarget.dataset.type;
    if (!type) return;
    const app = getApp();
    const { getBLEConnectionState } = require('../../utils/bluetooth.js');
    if (app.globalData.sensorConnected && app.globalData.deviceId) {
      getBLEConnectionState(app.globalData.deviceId).then((connected) => {
        if (connected) {
          app.globalData.exerciseType = type;
          wx.navigateTo({ url: `/pages/exercise/monitor/monitor?type=${type}` });
          return;
        }
        wx.navigateTo({ url: `/pages/exercise/connect/connect?type=${type}` });
      });
    } else {
      wx.navigateTo({ url: `/pages/exercise/connect/connect?type=${type}` });
    }
  },

  onViewRecord(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/exercise/result/result?from=record&id=${id}`
    });
  }
});
