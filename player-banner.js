(() => {
  const euroFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const compactEuroFormat = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'EUR',
    notation: 'compact',
    maximumFractionDigits: 1,
  });

  const ensureConfig = signup => {
    const config = signup.bannerConfig && typeof signup.bannerConfig === 'object'
      ? signup.bannerConfig : {};
    if (!Array.isArray(config.equippedStats))
      config.equippedStats = ['Goals', 'Assists', 'Saves'];
    else config.equippedStats = [...new Set(config.equippedStats)].slice(0, 3);
    if (!config.equippedStats.length)
      config.equippedStats = ['Goals', 'Assists', 'Saves'];
    if (typeof config.poseId !== 'string')
      config.poseId = signup.bannerDefaults && typeof signup.bannerDefaults.poseId === 'string'
        ? signup.bannerDefaults.poseId : '';
    config.defaultBadgeCleared = config.defaultBadgeCleared === true;
    signup.bannerConfig = config;
    return config;
  };

  // The background of a pose is never locked: the one with the torso's name, otherwise the pose's first.
  // The same rule is in scorer-card.js for the server and in admin.html for its preview.
  const nameOf = item => String(item && item.name || '').trim().toLowerCase();
  const backgroundFor = (backgrounds, poseId, torso) => {
    const items = (backgrounds || []).filter(item => item.image && (!poseId || item.poseId === poseId));
    return items.find(item => nameOf(torso) && nameOf(item) === nameOf(torso)) || items[0];
  };

  // Every pose keeps its own reskins: bannerConfig.poseReskins = { poseId: { helmetSpriteId, … } }. The fields
  // directly in bannerConfig are the ones of the pose shown now.
  const RESKINS = {
    bannerSpriteId: 'bannerSprites', helmetSpriteId: 'helmetSprites', torsoSpriteId: 'torsoSprites',
    stickSpriteId: 'stickSprites', puckSpriteId: 'puckSprites',
  };
  const rememberReskins = signup => {
    const config = ensureConfig(signup);
    if (!config.poseId) return config;
    config.poseReskins = { ...config.poseReskins,
      [config.poseId]: Object.fromEntries(Object.keys(RESKINS).map(field => [field, config[field] || ''])) };
    return config;
  };
  // A pose used before looks as it was left. The first time it takes the reskins of the same name, where there are any.
  // Only looking at a pose is not using it.
  const onlySeen = new WeakMap();
  const wornNow = config => JSON.stringify([config.poseId, ...Object.keys(RESKINS).map(field => config[field] || '')]);
  const switchPose = (signup, poseId) => {
    const seen = onlySeen.get(signup) === wornNow(ensureConfig(signup));
    const config = seen ? ensureConfig(signup) : rememberReskins(signup);
    const before = config.poseReskins && config.poseReskins[poseId];
    Object.entries(RESKINS).forEach(([field, key]) => {
      const all = signup[key] || [], worn = all.find(item => item.id === config[field]);
      const free = all.filter(item => item.poseId === poseId && item.image && item.unlocked !== false);
      const item = before ? free.find(entry => entry.id === before[field])
        : worn && free.find(entry => nameOf(entry) === nameOf(worn));
      config[field] = item ? item.id : '';
    });
    config.poseId = poseId;
    if (before) onlySeen.delete(signup);
    else onlySeen.set(signup, wornNow(config));
    return config;
  };

  const formatValue = raw => {
    const value = Number(raw) || 0;
    if (!value) return '—';
    return value >= 1_000_000
      ? compactEuroFormat.format(value).replace(/([KMBT])$/, (_, suffix) => suffix.toLowerCase())
      : euroFormat.format(value);
  };

  const fit = (viewport, canvas) => {
    const width = viewport.clientWidth || 590;
    const scale = width / 849;
    canvas.style.transform = `scale(${scale})`;
    const borderOverlay = getBorderOverlay(canvas);
    if (borderOverlay) borderOverlay.style.transform = `scale(${scale})`;
  };

  const getBorderOverlay = canvas => {
    const sibling = canvas && canvas.nextElementSibling;
    return sibling && sibling.classList.contains('player-banner-border-overlay')
      ? sibling : null;
  };

  const ensureBorderOverlay = canvas => {
    const existing = getBorderOverlay(canvas);
    if (existing) return existing;
    if (!canvas || !canvas.parentElement) return null;
    const overlay = document.createElement('div');
    overlay.className = 'player-banner-border-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    canvas.parentElement.insertBefore(overlay, canvas.nextSibling);
    return overlay;
  };

  const replaceBadgeSlot = (slots, slot, badgeId) => {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 3)
      throw new RangeError('Badge slot must be between 0 and 2.');
    const updated = Array.isArray(slots) ? slots.slice(0, 3) : [];
    while (updated.length < 3) updated.push('');
    updated[slot] = badgeId;
    return updated;
  };

  const resolveBadgeTargetSlot = (fallbackSlot, event, canvas, targets) => {
    if (!event || !canvas || !targets || !targets.length)
      return fallbackSlot;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height
        || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY))
      return fallbackSlot;

    const x = (event.clientX - bounds.left) * 849 / bounds.width;
    const y = (event.clientY - bounds.top) * 1200 / bounds.height;
    let nearestSlot = fallbackSlot;
    let nearestDistance = Infinity;
    targets.forEach(target => {
      if (x < target.x || x > target.x + target.width
          || y < target.y || y > target.y + target.height)
        return;
      const centerX = target.x + target.width / 2;
      const centerY = target.y + target.height / 2;
      const distance = (x - centerX) ** 2 + (y - centerY) ** 2;
      if (distance < nearestDistance) {
        nearestSlot = target.slot;
        nearestDistance = distance;
      }
    });
    return nearestSlot;
  };

  const render = (viewport, canvas, signup, options = {}) => {
    canvas.replaceChildren();
    const borderOverlay = ensureBorderOverlay(canvas);
    if (borderOverlay) borderOverlay.replaceChildren();
    if (!signup) return;

    const config = ensureConfig(signup);
    const defaults = signup.bannerDefaults || {};
    const activePoseId = config.poseId || defaults.poseId || '';
    const badgeFrameSize = 500;
    const badgeImageSize = 400;
    const badgeScaleRatio = 184 / badgeImageSize;
    const levelBadgeEditorSize = 144;
    const levelBadgeEditorBorderWidth = 5;
    const levelBadgeEditorNumberSize = 30;
    const targeting = ['badges', 'stats'].includes(options.targeting) ? options.targeting : '';
    const onTarget = typeof options.onTarget === 'function' ? options.onTarget : () => {};
    const badgeTargetAreas = [];
    const clampScale = value => Math.max(0.1, Math.min(5, Number(value) || 1));
    const transformAt = (values, index, fallback, minScale = 0.1) => {
      const transform = Array.isArray(values) && values[index] && typeof values[index] === 'object'
        ? values[index] : fallback;
      return {
        x: Number.isFinite(Number(transform.x)) ? Number(transform.x) : fallback.x,
        y: Number.isFinite(Number(transform.y)) ? Number(transform.y) : fallback.y,
        scale: Math.max(minScale, Math.min(5, Number(transform.scale) || 1)),
      };
    };
    const makeTarget = (element, category, target) => {
      if (targeting !== category) return;
      element.classList.add('player-banner-target');
      element.setAttribute('role', 'button');
      element.setAttribute('tabindex', '0');
      element.setAttribute('aria-label', category === 'badges'
        ? `Badge slot ${target.slot + 1}`
        : `Stat position ${target.slot + 1}`);
      element.removeAttribute('aria-hidden');
      const select = event => {
        event.preventDefault();
        event.stopPropagation();
        const selectedTarget = target.category === 'badges'
          ? {
            ...target,
            slot: resolveBadgeTargetSlot(target.slot, event, canvas, badgeTargetAreas),
          }
          : target;
        onTarget(selectedTarget);
      };
      const baseTransform = element.style.transform;
      const scaleOnHover = () => {
        if (baseTransform) element.style.transform = `${baseTransform} scale(1.055)`;
      };
      const resetHoverScale = () => {
        if (baseTransform) element.style.transform = baseTransform;
      };
      element.addEventListener('click', select);
      element.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') select(event);
      });
      element.addEventListener('pointerenter', scaleOnHover);
      element.addEventListener('pointerleave', resetHoverScale);
      element.addEventListener('focus', scaleOnHover);
      element.addEventListener('blur', resetHoverScale);
    };
    const applyPosition = (element, transform) => {
      element.style.left = `${transform.x}px`;
      element.style.top = `${transform.y}px`;
      element.style.transform = `scale(${transform.scale})`;
      element.style.transformOrigin = 'top left';
    };
    const addImage = (item, key, zIndex, category = '', container = canvas) => {
      if (!item || !item.image) return;
      const transform = item.transform && typeof item.transform === 'object'
        ? item.transform : {};
      const scale = clampScale(transform.scale);
      const image = document.createElement('img');
      image.className = 'player-banner-image';
      image.src = item.image;
      image.alt = '';
      image.setAttribute('aria-hidden', 'true');
      image.dataset.layerKey = key;
      image.style.zIndex = String(zIndex);
      image.style.left = `${Number(transform.x) || 0}px`;
      image.style.top = `${Number(transform.y) || 0}px`;
      const setDimensions = () => {
        image.style.width = `${(Number(item.naturalWidth) || image.naturalWidth || 260) * scale}px`;
        image.style.height = `${(Number(item.naturalHeight) || image.naturalHeight || 260) * scale}px`;
      };
      image.addEventListener('load', setDimensions);
      setDimensions();
      if (category) {
        image.dataset.spriteCategory = category;
        makeTarget(image, category, { category, itemId: item.id });
      }
      container.append(image);
    };

    const collections = {
      helmet: { items: signup.helmetSprites || [], configKey: 'helmetSpriteId' },
      torso: { items: signup.torsoSprites || [], configKey: 'torsoSpriteId' },
      stick: { items: signup.stickSprites || [], configKey: 'stickSpriteId' },
      border: { items: signup.borderSprites || [], configKey: 'borderSpriteId' },
    };
    if (activePoseId) {
      Object.entries(collections).forEach(([key, collection]) => {
        if (key !== 'border')
          collection.items = collection.items.filter(item => item.poseId === activePoseId);
      });
    }
    const customLayers = Array.isArray(signup.bannerLayers) ? signup.bannerLayers : [];
    const defaultOrder = ['border', 'badges', 'stick', 'torso', 'helmet'];
    const validKeys = new Set(['border', 'helmet', 'torso', 'stick', 'badges', ...customLayers.map(layer => `custom:${layer.id}`)]);
    const layerOrder = Array.isArray(defaults.layerOrder)
      ? defaults.layerOrder.filter((key, index, order) =>
        key !== 'background' && validKeys.has(key) && order.indexOf(key) === index)
      : [];
    if (!layerOrder.includes('border')) layerOrder.unshift('border');
    defaultOrder.forEach(key => { if (!layerOrder.includes(key)) layerOrder.push(key); });
    customLayers.forEach(layer => {
      const key = `custom:${layer.id}`;
      if (!layerOrder.includes(key)) layerOrder.unshift(key);
    });
    layerOrder.forEach((key, index) => {
      const zIndex = 10 + layerOrder.length - index;
      if (key.startsWith('custom:')) {
        const layer = customLayers.find(item => item.id === key.slice(7));
        addImage(layer, key, zIndex);
        return;
      }
      const collection = collections[key];
      if (!collection) return;
      const items = collection.items;
      const availableItems = items.filter(entry => entry.image && entry.unlocked !== false);
      const selectedId = config[collection.configKey];
      const item = availableItems.find(entry => entry.id === selectedId)
        || availableItems.find(entry => entry.id === defaults[key])
        || availableItems[0];
      const container = key === 'border' ? borderOverlay || canvas : canvas;
      if (key === 'torso') { // on the same level and before the torso: directly behind it
        const background = backgroundFor(signup.backgroundSprites, activePoseId, item);
        addImage(background, `sprite:${background && background.id || 'background'}`, zIndex);
      }
      addImage(item, `sprite:${item && item.id || key}`, key === 'border' ? 250 : zIndex,
        ['helmet', 'torso', 'stick', 'puck'].includes(key) ? key : '', container);
    });

    const badges = Array.isArray(signup.badges) ? signup.badges : [];
    const badgeSlots = Array.isArray(signup.badgeSlots) ? signup.badgeSlots : [];
    const defaultBadge = badges.find(item => item.id === defaults.badge && item.image && item.unlocked !== false);
    for (let index = 0; index < 3; index++) {
      const equipped = badges.find(item => item.id === badgeSlots[index] && item.unlocked && item.image);
      const badge = equipped || (index === 0 && !config.defaultBadgeCleared ? defaultBadge : null);
      let transform = transformAt(defaults.badgeTransforms, index,
        { x: [50, 332, 614][index], y: 180, scale: 1 }, 0.02);
      if ((Number(defaults.canvasVersion) || 0) < 6) {
        const migratedScale = transform.scale * badgeScaleRatio;
        const inset = (badgeFrameSize - badgeImageSize) * migratedScale / 2;
        transform = {
          x: transform.x - inset,
          y: transform.y - inset,
          scale: migratedScale,
        };
      }
      const badgeScale = badge
        ? badgeScaleRatio * clampScale((Number(badge.scale) || 1) * (transform.scale / badgeScaleRatio))
        : 0;
      if (badge) {
        const frameSize = badgeFrameSize * transform.scale;
        if (badge.isLevelBadge) {
          const levelSize = badgeImageSize * badgeScale;
          const levelBadge = document.createElement('div');
          levelBadge.className = `player-banner-level-badge level-tier-${badge.levelTier || 'blue-gold'}${badge.levelBadgeImageIsStage ? ' has-art' : ''}`;
          levelBadge.dataset.layerKey = `badge-slot:${index}`;
          levelBadge.style.zIndex = '200';
          levelBadge.style.left = `${transform.x + (frameSize - levelSize) / 2}px`;
          levelBadge.style.top = `${transform.y + (frameSize - levelSize) / 2}px`;
          levelBadge.style.width = `${levelSize}px`;
          levelBadge.style.height = `${levelSize}px`;
          if (!badge.levelBadgeImageIsStage)
            levelBadge.style.borderWidth =
              `${levelBadgeEditorBorderWidth * levelSize / levelBadgeEditorSize}px`;
          if (badge.image) {
            const border = document.createElement('img');
            border.src = badge.image;
            border.alt = '';
            border.setAttribute('aria-hidden', 'true');
            if (badge.levelBadgeImageIsStage) {
              const imageScale = Number(badge.levelBadgeImageScale);
              const renderedImageScale = Number.isFinite(imageScale) ? imageScale : 100;
              border.style.inset = 'auto';
              border.style.left = '50%';
              border.style.top = '50%';
              border.style.width = `${renderedImageScale}%`;
              border.style.height = `${renderedImageScale}%`;
              border.style.transform = 'translate(-50%, -50%)';
            }
            levelBadge.append(border);
          }
          const level = document.createElement('span');
          level.textContent = String(Math.max(1, Number(badge.level) || 1));
          const numberLayout = badge.levelBadgeNumber || {};
          const numberCoordinate = value => {
            const number = Number(value);
            return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 50;
          };
          level.style.left = `${numberCoordinate(numberLayout.x)}%`;
          level.style.top = `${numberCoordinate(numberLayout.y)}%`;
          const numberScale = Number(numberLayout.scale);
          const renderedNumberScale = Number.isFinite(numberScale) ? numberScale : 100;
          level.style.fontSize = `${
            levelBadgeEditorNumberSize * levelSize / levelBadgeEditorSize
            * renderedNumberScale / 100
          }px`;
          if (/^#[0-9a-f]{6}$/i.test(numberLayout.color || ''))
            level.style.color = numberLayout.color;
          levelBadge.append(level);
          canvas.append(levelBadge);
        } else {
          const image = document.createElement('img');
          image.className = 'player-banner-image';
          image.src = badge.image;
          image.alt = '';
          image.setAttribute('aria-hidden', 'true');
          image.dataset.layerKey = `badge-slot:${index}`;
          image.style.zIndex = '200';
          const sizeBadge = () => {
            if (!image.naturalWidth || !image.naturalHeight) return;
            const imageWidth = image.naturalWidth * badgeScale;
            const imageHeight = image.naturalHeight * badgeScale;
            image.style.left = `${transform.x + (frameSize - imageWidth) / 2}px`;
            image.style.top = `${transform.y + (frameSize - imageHeight) / 2}px`;
            image.style.width = `${imageWidth}px`;
            image.style.height = `${imageHeight}px`;
          };
          image.addEventListener('load', sizeBadge);
          canvas.append(image);
          if (image.complete && image.naturalWidth) sizeBadge();
        }
      }
      if (targeting === 'badges') {
        const target = document.createElement('button');
        target.type = 'button';
        target.className = 'player-banner-badge-target';
        target.setAttribute('aria-label', `Badge slot ${index + 1}`);
        target.style.zIndex = '201';
        target.style.left = `${transform.x}px`;
        target.style.top = `${transform.y}px`;
        target.style.width = `${badgeFrameSize * transform.scale}px`;
        target.style.height = `${badgeFrameSize * transform.scale}px`;
        badgeTargetAreas.push({
          slot: index,
          x: transform.x,
          y: transform.y,
          width: badgeFrameSize * transform.scale,
          height: badgeFrameSize * transform.scale,
        });
        makeTarget(target, 'badges', { category: 'badges', slot: index });
        canvas.append(target);
      }
    }

    const addText = (text, className, transform, zIndex, target = null) => {
      if (!text) return;
      const element = document.createElement('div');
      element.className = `player-banner-text ${className}`;
      element.textContent = text;
      element.style.zIndex = String(zIndex);
      if (className === 'player-banner-name') {
        element.style.left = `${transform.x}px`;
        element.style.top = `${transform.y}px`;
        element.style.transform = `translateX(-50%) scale(${transform.scale})`;
        element.style.transformOrigin = 'top center';
      } else {
        applyPosition(element, transform);
      }
      if (target) makeTarget(element, target.category, target);
      canvas.append(element);
      if (className === 'player-banner-name') {
        const characters = Array.from(text);
        if (characters.length > 9) {
          const measureCanvas = document.createElement('canvas');
          const context = measureCanvas.getContext('2d');
          let scale = Math.min(1, 9 / characters.length);
          if (context) {
            context.font = getComputedStyle(element).font;
            const fullWidth = context.measureText(text).width;
            const nineCharacterWidth = context.measureText(characters.slice(0, 9).join('')).width;
            if (fullWidth > nineCharacterWidth && fullWidth > 0)
              scale = nineCharacterWidth / fullWidth;
          }
          element.style.transform = `translateX(-50%) scale(${transform.scale * scale})`;
        }
      }
    };
    const addRankedText = (text, rank, className, transform, zIndex, target = null) => {
      if (!text) return;
      const rankedTransform = rank >= 1 && rank <= 3
        ? { ...transform, x: transform.x + 50 * transform.scale }
        : transform;
      if (rank >= 1 && rank <= 3) {
        const rankNames = { 1: '1st', 2: '2nd', 3: '3rd' };
        const rankClasses = { 1: 'gold', 2: 'silver', 3: 'bronze' };
        const rankElement = document.createElement('div');
        rankElement.className = `player-banner-stat-rank player-banner-stat-rank-${rankClasses[rank]}`;
        rankElement.textContent = rankNames[rank];
        rankElement.style.zIndex = String(zIndex + 1);
        rankElement.style.left = `${transform.x}px`;
        rankElement.style.top = `${rankedTransform.y}px`;
        rankElement.style.height = '64px';
        rankElement.style.lineHeight = '64px';
        rankElement.style.transform = `scale(${rankedTransform.scale})`;
        rankElement.style.transformOrigin = 'top left';
        canvas.append(rankElement);
      }
      addText(text, className, rankedTransform, zIndex, target);
    };
    const playerNameTransform = transformAt(
      [defaults.playerNameTransform], 0, { x: 424.5, y: 45, scale: 1 });
    if ((Number(defaults.canvasVersion) || 0) < 5) playerNameTransform.x = 424.5;
    addText(signup.name || 'Player', 'player-banner-name', playerNameTransform, 100);
    addText(formatValue(signup.value), 'player-banner-value',
      transformAt([defaults.playerValueTransform], 0, { x: 50, y: 120, scale: 1 }), 100);

    const stats = signup.trackedStats || {};
    const statValue = stat => {
      if (stat === 'MMR') return stats.pugMmr == null ? '-' : String(stats.pugMmr);
      if (stat === 'Donations') {
        return new Intl.NumberFormat('en-IE', {
          style: 'currency',
          currency: 'EUR',
        }).format(Number(stats.donations) || 0);
      }
      const values = {
        Goals: stats.goals, 'Volley Goals': stats.volleyGoals, Assists: stats.assists, Saves: stats.saves,
        Wins: stats.wins, Losses: stats.losses, 'Stick Saves': stats.stickSaves,
        'Body Saves': stats.bodySaves, Passes: stats.passes, 'Games Played': stats.gamesPlayed,
        Shots: stats.shots, 'Game-Winning Goals': stats.gameWinningGoals,
        'Goals Against': stats.goalsAgainst, 'Blocked Shots': stats.blockedShots,
        Hits: stats.hits, Takeaways: stats.takeaways, Giveaways: stats.giveaways,
        'Faceoffs Won': stats.faceoffs, 'Time on Ice': stats.timeOnIce,
        'Distance Skated': stats.distanceSkated,
        'Goalie Games': stats.goalieGames, 'Skater Games': stats.skaterGames,
        'Games Scored In': stats.gamesScoredIn, '3-Goal Games': stats.gamesWith3Goals,
        '5-Goal Games': stats.gamesWith5Goals, '10-Goal Games': stats.gamesWith10Goals,
        'Games With 100% Goal Percentage': stats.gamesWith100PercentGoalPercentage,
        '100% Save Percentage Games': stats.gamesWith100PercentSavePercentage,
        '10-Save Games': stats.gamesWith10Saves, '20-Save Games': stats.gamesWith20Saves,
        '30-Save Games': stats.gamesWith30Saves,
      };
      if (stat === 'Time on Ice' || stat === 'Distance Skated')
        return (Number(values[stat]) || 0).toFixed(2);
      if (Object.prototype.hasOwnProperty.call(values, stat)) return String(Number(values[stat]) || 0);
      if (stat === 'Skater Value' || stat === 'Goalie Value') {
        const amount = Number(stat === 'Goalie Value' ? signup.goalieValue : signup.skaterValue) || 0;
        return String(amount);
      }
      if (stat === 'Save Percentage') {
        const games = Number(stats.savePercentageGames) || 0;
        const basis = Number(stats.savePercentageTotalBasisPoints) || 0;
        return games ? (basis / games / 100).toFixed(1) : '0.0';
      }
      if (stat === 'Goal Percentage') {
        const shots = Number(stats.shots) || 0;
        const goals = Number(stats.goals) || 0;
        return shots ? (goals / shots * 100).toFixed(1) : '0.0';
      }
      return '0';
    };
    config.equippedStats.slice(0, 3).forEach((stat, index) => {
      if (!signup.donationsStatEnabled && stat === 'Donations') return;
      const labelTransform = transformAt(defaults.statTransforms, index, { x: 50, y: [760, 900, 1040][index], scale: 1 });
      const valueTransform = transformAt(defaults.statValueTransforms, index, { x: 50, y: [803, 943, 1083][index], scale: 1 });
      const target = targeting === 'stats' ? { category: 'stats', slot: index } : null;
      addText(stat, 'player-banner-stat-label', labelTransform, 300, target);
      const rank = Number(signup.statRanks && signup.statRanks[stat]) || 0;
      addRankedText(statValue(stat), rank, 'player-banner-stat-value', valueTransform, 301, target);
    });
    fit(viewport, canvas);
  };

  window.MHLPlayerBanner = {
    backgroundFor,
    rememberReskins,
    switchPose,
    ensureConfig,
    fit,
    render,
    replaceBadgeSlot,
    resolveBadgeTargetSlot,
  };
})();
