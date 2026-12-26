// What a replay card shows of a game's top scorer: the pose and the badges this player has on their own banner, as the
// banner editor stored them. Only r_607's uploaded pictures are used; a player without a banner gets no picture.
// The choices are the ones player-banner.js makes. server.js hands in its own rules for what a player has unlocked.
'use strict';
const WIDTH = 849, HEIGHT = 1200; // the banner's canvas
const PARTS = { helmet: 'helmetSprites', torso: 'torsoSprites', stick: 'stickSprites' };
const list = value => Array.isArray(value) ? value : [];
const nameOf = item => String(item && item.name || '').trim().toLowerCase();
// The background of a pose is never locked: the one with the torso's name, otherwise the pose's first. As in player-banner.js.
const backgroundFor = (backgrounds, pose, torso) => {
  const items = list(backgrounds).filter(item => item.image && (!pose || item.poseId === pose));
  return items.find(item => nameOf(torso) && nameOf(item) === nameOf(torso)) || items[0];
};
const percent = (value, whole) => Math.round(value / whole * 10000) / 100;

module.exports = ({ configOf, badgesOf, slotsOf, unlocked }) => (data, signup) => {
  const config = configOf(data, signup), defaults = data.bannerDefaults || {}, pose = config.poseId || defaults.poseId || '';
  const usable = (part, item) => item.image && (!pose || item.poseId === pose) && unlocked(data, signup, item, PARTS[part]);
  const pick = part => {
    const items = list(data[PARTS[part]]), byId = id => id && items.find(item => item.id === id && usable(part, item));
    return byId(config[part + 'SpriteId']) || byId(defaults[part]) || items.find(item => usable(part, item));
  };
  // The first in the order is in front; here the last one is, as pictures on a page go.
  const order = [...new Set([...list(defaults.layerOrder), 'stick', 'torso', 'helmet'])].filter(part => part in PARTS).reverse();
  const parts = order.flatMap(part => {
    const item = pick(part);
    return part === 'torso' ? [backgroundFor(data.backgroundSprites, pose, item), item] : [item];
  });
  const layers = parts.filter(Boolean).map(({ image, transform, naturalWidth, naturalHeight }) => {
    const { x, y, scale } = transform || {}, size = Math.max(0.1, Math.min(5, Number(scale) || 1));
    return { image, x: percent(Number(x) || 0, WIDTH), y: percent(Number(y) || 0, HEIGHT), scale: size,
      ...(naturalWidth > 0 && naturalHeight > 0 ? { w: percent(naturalWidth * size, WIDTH), h: percent(naturalHeight * size, HEIGHT) } : {}) };
  });

  const badges = badgesOf(data, signup).filter(badge => badge.image && badge.unlocked), slots = slotsOf(data, signup);
  const worn = [0, 1, 2].map(i => badges.find(badge => badge.id === slots[i]) || (i === 0 && !config.defaultBadgeCleared && badges.find(badge => badge.id === defaults.badge)));
  return {
    pose: layers,
    badges: worn.filter(Boolean).map(badge => ({
      name: badge.name || '', image: badge.image,
      ...(badge.isLevelBadge ? { level: badge.level, tier: badge.levelTier, art: !!badge.levelBadgeImageIsStage, artScale: badge.levelBadgeImageScale, number: badge.levelBadgeNumber } : {}),
    })),
  };
};
module.exports.backgroundFor = backgroundFor;
