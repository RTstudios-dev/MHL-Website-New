'use strict';

const XP_PER_LEVEL = 10000;
const TIME_ZONE = 'Europe/Berlin';
const MAX_PROCESSED_GAMES = 50000;

const statValue = (stats, key) => {
  const value = Number(stats && stats[key]);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

const currentPeriods = (timestamp = Date.now()) => {
  const date = new Date(timestamp);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const day = `${values.year}-${values.month}-${values.day}`;
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
  }).format(date);
  const daysSinceMonday = ({ Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 })[weekday];
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const weekStart = new Date(Date.UTC(year, month - 1, dayOfMonth - daysSinceMonday));
  const week = [
    weekStart.getUTCFullYear(),
    String(weekStart.getUTCMonth() + 1).padStart(2, '0'),
    String(weekStart.getUTCDate()).padStart(2, '0'),
  ].join('-');
  return { day, week };
};

const levelForXp = xp => Math.floor(Math.max(0, Number(xp) || 0) / XP_PER_LEVEL) + 1;
const levelTier = level => {
  if (level <= 9) return 'blue-gold';
  if (level <= 24) return 'gold';
  if (level <= 49) return 'red';
  if (level <= 99) return 'white';
  return 'purple';
};

const metricValues = stats => {
  const values = {};
  Object.entries(stats || {}).forEach(([key, raw]) => {
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0)
      values[key] = value;
  });
  const goals = statValue(stats, 'goals');
  const assists = statValue(stats, 'assists');
  const shots = statValue(stats, 'shots');
  values.points = goals + assists;
  values.goalPercentage = shots > 0 ? goals / shots * 100 : 0;
  const level = Number(stats && stats.level);
  values.level = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 0;
  const saveGames = statValue(stats, 'savePercentageGames');
  values.savePercentage = saveGames > 0
    ? statValue(stats, 'savePercentageTotalBasisPoints') / saveGames / 100
    : 0;
  return values;
};

const requirementProgress = (requirements, requireAllStats, stats) => {
  const metrics = metricValues(stats);
  const entries = Object.entries(requirements || {})
    .map(([key, target]) => [key, Number(target)])
    .filter(([, target]) => Number.isFinite(target) && target > 0);
  if (!entries.length) return { current: 0, target: 0, ratio: 0, complete: false };
  const ratios = entries.map(([key, target]) => {
    const current = statValue(metrics, key);
    return Math.max(0, Math.min(1, current / target));
  });
  const complete = requireAllStats !== false
    ? ratios.every(ratio => ratio >= 1)
    : ratios.some(ratio => ratio >= 1);
  const ratio = requireAllStats !== false
    ? ratios.reduce((sum, value) => sum + value, 0) / ratios.length
    : Math.max(...ratios);
  const primary = entries[0];
  return {
    current: statValue(metrics, primary[0]),
    target: primary[1],
    ratio,
    complete,
    stats: Object.fromEntries(entries.map(([key]) => [key, statValue(metrics, key)])),
  };
};

const createProgress = () => ({
  xp: 0,
  statXp: 0,
  achievementXp: 0,
  dailyPeriod: '',
  weeklyPeriod: '',
  dailyStats: {},
  weeklyStats: {},
  baseStats: {},
  dailyCompletedIds: [],
  weeklyCompletedIds: [],
  baseCompletedIds: [],
  processedGameIds: [],
  notifications: [],
});

const ensureProgress = value => {
  const progress = value && typeof value === 'object' && !Array.isArray(value)
    ? value : createProgress();
  progress.xp = Number.isSafeInteger(progress.xp) && progress.xp >= 0 ? progress.xp : 0;
  for (const key of [
    'dailyStats', 'weeklyStats', 'baseStats',
  ]) {
    if (!progress[key] || typeof progress[key] !== 'object' || Array.isArray(progress[key]))
      progress[key] = {};
  }
  for (const key of [
    'dailyCompletedIds', 'weeklyCompletedIds', 'baseCompletedIds',
    'processedGameIds', 'notifications',
  ]) {
    if (!Array.isArray(progress[key])) progress[key] = [];
  }
  return progress;
};

const resetAchievementPeriods = (storedProgress, timestamp = Date.now()) => {
  const progress = ensureProgress(storedProgress);
  const periods = currentPeriods(timestamp);
  let changed = false;
  if (progress.dailyPeriod !== periods.day) {
    progress.dailyPeriod = periods.day;
    progress.dailyStats = {};
    progress.dailyCompletedIds = [];
    changed = true;
  }
  if (progress.weeklyPeriod !== periods.week) {
    progress.weeklyPeriod = periods.week;
    progress.weeklyStats = {};
    progress.weeklyCompletedIds = [];
    changed = true;
  }
  return { progress, changed };
};

const addStats = (target, increments) => {
  for (const [key, value] of Object.entries(increments)) {
    if (!Number.isFinite(value) || value <= 0) continue;
    target[key] = Math.min(Number.MAX_SAFE_INTEGER,
      (Number(target[key]) || 0) + value);
  }
};

const addXp = (progress, amount) => {
  const value = Math.floor(Number(amount) || 0);
  if (value <= 0) return 0;
  const before = progress.xp;
  progress.achievementXp = Math.min(Number.MAX_SAFE_INTEGER,
    progress.achievementXp + value);
  progress.xp = Math.min(Number.MAX_SAFE_INTEGER, before + value);
  return progress.xp - before;
};

const statXpFor = (stats, config) => {
  const metrics = metricValues(stats);
  let total = 0;
  for (const [key, rawRate] of Object.entries(config && config.statXp || {})) {
    if (key === 'level' || key === 'pugMmr') continue;
    const rate = Number(rawRate);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    total = Math.min(Number.MAX_SAFE_INTEGER,
      total + Math.floor(statValue(metrics, key) * rate));
  }
  return total;
};

const syncProgressXp = (progress, lifetimeStats, config) => {
  const before = progress.xp;
  const beforeStatXp = progress.statXp;
  const validAchievementXp = Number.isSafeInteger(progress.achievementXp)
    && progress.achievementXp >= 0;
  if (!validAchievementXp) {
    const previousStatXp = statXpFor(progress.baseStats, config);
    progress.achievementXp = Math.max(0, progress.xp - previousStatXp);
  }
  progress.statXp = statXpFor(lifetimeStats, config);
  progress.xp = Math.min(Number.MAX_SAFE_INTEGER,
    progress.achievementXp + progress.statXp);
  return {
    progress,
    changed: before !== progress.xp || beforeStatXp !== progress.statXp || !validAchievementXp,
  };
};

const applyCompletedGame = ({
  storedProgress,
  gameId,
  gameStats,
  lifetimeStats,
  lifetimeStatsBefore,
  mmr, // the current value, if the player has one; it is compared, never counted
  config,
  timestamp = Date.now(),
}) => {
  const progress = ensureProgress(storedProgress);
  syncProgressXp(progress, progress.baseStats, config);
  syncProgressXp(progress, lifetimeStatsBefore || progress.baseStats, config);
  const beforeLevel = levelForXp(progress.xp);
  const beforeXp = progress.xp;
  if (!gameId || progress.processedGameIds.includes(gameId)) {
    syncProgressXp(progress, lifetimeStats || progress.baseStats, config);
    return { progress, xpGained: 0, completions: [], leveledUp: [] };
  }

  progress.processedGameIds.push(gameId);
  if (progress.processedGameIds.length > MAX_PROCESSED_GAMES)
    progress.processedGameIds.splice(0, progress.processedGameIds.length - MAX_PROCESSED_GAMES);

  resetAchievementPeriods(progress, timestamp);

  const increments = metricValues(gameStats);
  addStats(progress.baseStats, increments);
  addStats(progress.dailyStats, increments);
  addStats(progress.weeklyStats, increments);
  syncProgressXp(progress, lifetimeStats || progress.baseStats, config);
  const level = levelForXp(progress.xp);

  const completions = [];
  const evaluate = (category, stats, completedIds) => {
    const achievements = Array.isArray(config && config[category]) ? config[category] : [];
    for (const achievement of achievements) {
      if (!achievement || completedIds.includes(achievement.id)) continue;
      const state = requirementProgress(
        achievement.requirements, achievement.requireAllStats, { ...stats, level, pugMmr: mmr });
      if (!state.complete) continue;
      completedIds.push(achievement.id);
      progress.completedAt = progress.completedAt || {};
      progress.completedAt[`${category}:${achievement.id}`] = new Date(timestamp).toISOString();
      const earned = addXp(progress, achievement.xp);
      const completion = {
        id: achievement.id,
        category,
        name: achievement.name,
        xp: earned,
        progress: state,
      };
      completions.push(completion);
      progress.notifications.push({
        id: `${gameId}:${category}:${achievement.id}`,
        type: 'achievement',
        title: achievement.name,
        category,
        xp: earned,
        progress: state,
        createdAt: new Date(timestamp).toISOString(),
        read: false,
      });
    }
  };

  evaluate('daily', progress.dailyStats, progress.dailyCompletedIds);
  evaluate('weekly', progress.weeklyStats, progress.weeklyCompletedIds);
  evaluate('base', progress.baseStats, progress.baseCompletedIds);

  syncProgressXp(progress, lifetimeStats || progress.baseStats, config);
  const xpGained = Math.max(0, progress.xp - beforeXp);
  const afterLevel = levelForXp(progress.xp);
  const leveledUp = [];
  for (let level = beforeLevel + 1; level <= afterLevel; level++) {
    leveledUp.push(level);
    progress.notifications.push({
      id: `${gameId}:level:${level}`,
      type: 'level',
      title: `Level ${level}`,
      level,
      xp: progress.xp,
      createdAt: new Date(timestamp).toISOString(),
      read: false,
    });
  }
  progress.notifications = progress.notifications.slice(-100);
  return { progress, xpGained, completions, leveledUp };
};

const playerAchievementList = (config, progress, lifetimeStats, mmr) => {
  const current = ensureProgress(progress);
  const definitions = [];
  for (const category of ['daily', 'weekly', 'base']) {
    const stats = category === 'daily'
      ? current.dailyStats
      : category === 'weekly' ? current.weeklyStats : current.baseStats;
    const completed = category === 'daily'
      ? current.dailyCompletedIds
      : category === 'weekly' ? current.weeklyCompletedIds : current.baseCompletedIds;
    const statsWithLevel = { ...stats, level: levelForXp(current.xp), pugMmr: mmr };
    for (const achievement of Array.isArray(config && config[category]) ? config[category] : []) {
      const state = requirementProgress(
        achievement.requirements, achievement.requireAllStats, statsWithLevel);
      definitions.push({
        ...achievement,
        category,
        current: state.current,
        target: state.target,
        ratio: state.ratio,
        progressStats: state.stats,
        completed: completed.includes(achievement.id),
        // Empty for achievements unlocked before dates were recorded.
        completedAt: (completed.includes(achievement.id)
          && current.completedAt && current.completedAt[`${category}:${achievement.id}`]) || '',
      });
    }
  }
  return definitions;
};

module.exports = {
  XP_PER_LEVEL,
  applyCompletedGame,
  createProgress,
  currentPeriods,
  ensureProgress,
  levelForXp,
  levelTier,
  metricValues,
  playerAchievementList,
  requirementProgress,
  resetAchievementPeriods,
  syncProgressXp,
};
