/**
 * 运动类型配置（当前版本仅保留平板支撑）
 */
const TYPE_NAMES = {
  plank: '平板支撑'
};

const MONITOR_TITLES = {
  plank: '平板支撑 | 核心稳定监测'
};

/** 传感器佩戴位置 */
const WEAR_POSITION = {
  plank: '腰部'
};

/** 实时曲线默认显示类型：pitch / roll / acc / gyro / both */
const DEFAULT_CURVE_TYPE = {
  plank: 'pitch'
};

/** 是否为计次类运动（显示次数）；否则为计时类 */
const IS_COUNT_EXERCISE = {
  plank: false
};

/** 首页运动列表（当前仅平板支撑） */
const EXERCISE_LIST = [
  { type: 'plank', icon: '🔥', brief: '腰部 · 核心稳定监测' }
];

module.exports = {
  TYPE_NAMES,
  MONITOR_TITLES,
  WEAR_POSITION,
  DEFAULT_CURVE_TYPE,
  IS_COUNT_EXERCISE,
  EXERCISE_LIST
};
