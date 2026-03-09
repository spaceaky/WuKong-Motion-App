const app = getApp();

Page({
  data: {
    userInfo: {}
  },

  onShow() {
    this.setData({
      userInfo: app.globalData.userInfo || {}
    });
  },

  onGetUserInfo(e) {
    if (e.detail.userInfo) {
      app.globalData.userInfo = e.detail.userInfo;
      this.setData({ userInfo: e.detail.userInfo });
    }
  },

  onClearStorage() {
    wx.showModal({
      title: '清除数据',
      content: '确定清除所有本地训练记录吗？',
      success: (res) => {
        if (res.confirm) {
          wx.removeStorageSync('exercise_records');
          wx.showToast({ title: '已清除', icon: 'success' });
        }
      }
    });
  }
});
