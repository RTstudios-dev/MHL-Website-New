// What a replay card shows of a game's top scorer: the pose and the badges this player has on their own banner, as the
// banner editor stored them. Only r_607's uploaded pictures are used; a player without a banner gets no picture.
// The choices are the ones player-banner.js makes. server.js hands in its own rules for what a player has unlocked.
'use strict';
const WIDTH = 849, HEIGHT = 1200; // the banner's canvas
const PARTS = { helmet: 'helmetSprites', torso: 'torsoSprites', stick: 'stickSprites' };
const list = value => Array.isArray(value) ? value : [];
const same = (a, b) => String(a.name || '').trim().toLowerCase() === String(b.name || '').trim().toLowerCase();
const percent = (value, whole) => Math.round(value / whole * 10000) / 100;

module.exports = ({ configOf, badgesOf, slotsOf, unlocked }) => (data, signup) => {
  const config = configOf(data, signup), defaults = data.bannerDefaults || {}, pose = config.poseId || defaults.poseId || '';
  const usable = (part, item) => {
    if (!item.image || (pose && item.poseId !== pose) || !unlocked(data, signup, item, PARTS[part])) return false;
    const behind = part === 'torso' && String(item.name || '').trim()
      && list(data.backgroundSprites).find(other => other.poseId === pose && other.image && same(other, item));
    return !behind || unlocked(data, signup, behind, 'backgroundSprites');
  };
  const pick = part => {
    const items = list(data[PARTS[part]]), byId = id => id && items.find(item => item.id === id && usable(part, item));
    return byId(config[part + 'SpriteId']) || byId(defaults[part]) || items.find(item => usable(part, item));
  };
  // The first in the order is in front; here the last one is, as pictures on a page go.
  const order = [...new Set([...list(defaults.layerOrder), 'stick', 'torso', 'helmet'])].filter(part => part in PARTS).reverse();
  const layers = order.map(pick).filter(Boolean).map(({ image, transform, naturalWidth, naturalHeight }) => {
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
