const app = getApp();
const { getBLEConnectionState } = require('../../utils/bluetooth.js');
const { TYPE_NAMES, EXERCISE_LIST } = require('../../utils/config.js');

Page({
  data: {
    exercises: EXERCISE_LIST.map((item) => ({
      type: item.type,
      icon: item.icon,
      name: TYPE_NAMES[item.type] || item.type,
      brief: item.brief
    }))
  },

  onSelectExercise(e) {
    const type = e.currentTarget.dataset.type;
    if (!type) return;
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
  }
});
