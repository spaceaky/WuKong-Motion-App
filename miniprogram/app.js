// WuKong Motion 家庭健身数字化微信小程序
App({
  globalData: {
    sensorConnected: false,
    deviceId: null,
    serviceId: null,
    charId: null,
    exerciseType: null, // squat | pushup | plank
    userInfo: null,
    calibrated: false  // 本次会话是否已校准，连接复用时不要求每次校准
  },

  onLaunch() {
    wx.getSetting({
      success: (res) => {
        if (res.authSetting['scope.userInfo']) {
          wx.getUserInfo({
            success: (res) => {
              this.globalData.userInfo = res.userInfo;
            }
          });
        }
      }
    });
    wx.onBLEConnectionStateChange((res) => {
      if (!res.connected && this.globalData.deviceId === res.deviceId) {
        this.globalData.sensorConnected = false;
        this.globalData.deviceId = null;
        this.globalData.serviceId = null;
        this.globalData.charId = null;
      }
    });
  }
});
