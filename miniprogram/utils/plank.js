/**
 * 平板支撑/侧平板支撑特征与评分计算
 * 输入：监控页采集到的原始帧列表（含时间戳、姿态角、加速度）
 * 输出：时长、有效时长、稳定性评分等指标
 */

function clamp(x, min, max) {
  return Math.max(min, Math.min(max, x));
}

/**
 * 将监控页的帧数据转换为平板支撑训练特征
 * @param {Array} frames - 形如 { t, pitch, roll, ax, ay, az } 的数组
 * @param {number} windowMs - 滑动窗口大小（毫秒）
 * @param {{ pitch?: number, roll?: number }} baseline - 本次训练的个性化基准零点
 */
function computePlankFeatures(frames, windowMs = 500, baseline) {
  if (!frames || frames.length < 3) return null;

  // 按时间排序，并转换为相对时间
  const sorted = frames
    .filter((f) => f && typeof f.pitch === 'number' && typeof f.roll === 'number')
    .sort((a, b) => (a.t || 0) - (b.t || 0));
  if (!sorted.length) return null;

  const t0 = sorted[0].t || 0;
  const samples = sorted.map((f) => ({
    t: (f.t || 0) - t0,
    pitch: f.pitch,
    roll: f.roll,
    ax: typeof f.ax === 'number' ? f.ax : 0,
    ay: typeof f.ay === 'number' ? f.ay : 0,
    az: typeof f.az === 'number' ? f.az : 0
  }));

  const totalTimeMs = samples[samples.length - 1].t - samples[0].t;
  if (totalTimeMs <= 0) return null;

  const windows = [];
  let startIdx = 0;

  while (startIdx < samples.length) {
    const startTime = samples[startIdx].t;
    const endTime = startTime + windowMs;
    let endIdx = startIdx;
    while (endIdx < samples.length && samples[endIdx].t <= endTime) endIdx++;
    if (endIdx - startIdx < 3) break;

    const slice = samples.slice(startIdx, endIdx);
    const n = slice.length;

    let sumPitch = 0;
    let sumRoll = 0;
    let sumAbsPitchDev = 0;
    let sumAbsRollDev = 0;
    // 平板支撑个性化基准姿态：来自训练前 3 秒采样
    const hasBaseline = baseline && typeof baseline === 'object';
    const pitchRef = hasBaseline && typeof baseline.pitch === 'number' ? baseline.pitch : 2.5;
    const rollRef = hasBaseline && typeof baseline.roll === 'number' ? baseline.roll : 0;

    const mags = [];
    for (let i = 0; i < n; i++) {
      const p = slice[i];
      sumPitch += p.pitch;
      sumRoll += p.roll;
      const pitchDev = Math.abs(p.pitch - pitchRef);
      const rollDev = Math.abs(p.roll - rollRef);
      sumAbsPitchDev += pitchDev;
      sumAbsRollDev += rollDev;
      const mag = Math.sqrt(p.ax * p.ax + p.ay * p.ay + p.az * p.az);
      mags.push(mag);
    }

    const pitchMean = sumPitch / n;
    const rollMean = sumRoll / n;
    const pitchDevMean = sumAbsPitchDev / n;
    const rollDevMean = sumAbsRollDev / n;

    const pitchDev = Math.abs(pitchMean - pitchRef);
    const rollDev = Math.abs(rollMean - rollRef);

    const accMean = mags.reduce((s, v) => s + v, 0) / n;
    const accVar =
      mags.reduce((s, v) => s + (v - accMean) * (v - accMean), 0) / n;

    // 有效姿态：躯干前后倾在 0~3° 内，左右侧倾在 ±2° 内（围绕个性化基准）
    const isValidPosture = pitchDev <= 3 && rollDev <= 2;

    const accVarClamped = clamp(accVar, 0.005, 0.05);
    const stabilityScore =
      100 * (1 - (accVarClamped - 0.005) / (0.05 - 0.005));

    windows.push({
      startTime,
      endTime: slice[slice.length - 1].t,
      pitchMean,
      rollMean,
      accVar,
      isValidPosture,
      stabilityScore,
      pitchDevMean,
      rollDevMean
    });

    startIdx = endIdx;
  }

  if (!windows.length) return null;

  const totalTimeSec = totalTimeMs / 1000;
  let validTimeMs = 0;
  let stabilitySum = 0;
  let stabilityValidSum = 0;
  let stabilityValidCount = 0;
  let invalidCount = 0;

  let maxPitchDev = 0;
  let accVarSum = 0;
  let accVarMax = 0;
  let postureDevSqSum = 0;
  let postureDevCount = 0;

  windows.forEach((w) => {
    const dt = w.endTime - w.startTime;
    stabilitySum += w.stabilityScore;
    accVarSum += w.accVar;
    if (w.accVar > accVarMax) accVarMax = w.accVar;

    const postureDevSq =
      w.pitchDevMean * w.pitchDevMean + w.rollDevMean * w.rollDevMean;
    postureDevSqSum += postureDevSq;
    postureDevCount++;

    if (Math.abs(w.pitchMean) > maxPitchDev) {
      maxPitchDev = Math.abs(w.pitchMean);
    }

    if (w.isValidPosture) {
      validTimeMs += dt;
      stabilityValidSum += w.stabilityScore;
      stabilityValidCount++;
    } else {
      invalidCount++;
    }
  });

  const avgStability =
    stabilityValidCount > 0
      ? stabilityValidSum / stabilityValidCount
      : stabilitySum / windows.length;

  const validTimeSec = validTimeMs / 1000;
  const validRatio = totalTimeSec > 0 ? validTimeSec / totalTimeSec : 0;
  const avgAccVar = accVarSum / windows.length;
  const postureDevRms =
    postureDevCount > 0 ? Math.sqrt(postureDevSqSum / postureDevCount) : 0;

  // 目标时间先按 60 秒，可根据用户水平后续动态调整
  const targetTimeSec = 60;
  const completionRatio = clamp(validTimeSec / targetTimeSec, 0, 1);

  const totalScore =
    0.4 * avgStability +
    0.3 * completionRatio * 100 +
    0.3 * validRatio * 100;

  return {
    totalTimeSec,
    validTimeSec,
    validRatio,
    avgStability,
    totalScore,
    maxPitchDev,
    avgAccVar,
    accVarMax,
    invalidCount,
    postureDevRms,
    windows
  };
}

module.exports = {
  computePlankFeatures
};

