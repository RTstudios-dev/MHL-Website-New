(() => {
  const status = document.getElementById('achievementStatus');
  const content = document.getElementById('achievementContent');
  const levelSummary = document.getElementById('achievementLevelSummary');
  const achievementList = document.getElementById('achievementList');
  const toastStack = document.getElementById('achievementToastStack');
  const statLabels = {
    goals: 'Goals',
    volleyGoals: 'Volley goals',
    pugMmr: 'MMR',
    assists: 'Assists',
    saves: 'Saves',
    wins: 'Wins',
    losses: 'Losses',
    stickSaves: 'Stick saves',
    bodySaves: 'Body saves',
    passes: 'Passes',
    gamesPlayed: 'Games played',
    shots: 'Shots',
    gameWinningGoals: 'Game-winning goals',
    goalsAgainst: 'Goals against',
    blockedShots: 'Blocked shots',
    hits: 'Hits',
    takeaways: 'Takeaways',
    giveaways: 'Giveaways',
    faceoffs: 'Faceoffs won',
    timeOnIce: 'Time on ice',
    distanceSkated: 'Distance skated',
    goalPercentage: 'Goal percentage',
    savePercentage: 'Save percentage',
    goalieGames: 'Goalie games',
    skaterGames: 'Skater games',
    points: 'Points',
    level: 'Level',
    gamesScoredIn: 'Games scored in',
    gamesWith3Goals: '3-goal games',
    gamesWith5Goals: '5-goal games',
    gamesWith10Goals: '10-goal games',
    gamesWith100PercentGoalPercentage: '100% goal games',
    gamesWith100PercentSavePercentage: '100% save games',
    gamesWith10Saves: '10-save games',
    gamesWith20Saves: '20-save games',
    gamesWith30Saves: '30-save games',
  };
  const seenNotifications = new Set();
  let achievementData = null;
  let achievementFilter = 'all';

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.classList.toggle('error', isError);
  };
  const formatProgressValue = (key, value) => {
    const number = Number(value) || 0;
    if (key === 'goalPercentage' || key === 'savePercentage')
      return `${number.toFixed(1)}%`;
    if (key === 'timeOnIce' || key === 'distanceSkated')
      return number.toFixed(2).replace(/\.?0+$/, '');
    return String(Math.floor(number));
  };
  const achievementCategories = [
    { id: 'daily', title: 'Daily Achievements', subtitle: 'Complete these before the daily reset.' },
    { id: 'weekly', title: 'Weekly Achievements', subtitle: 'Complete these before the weekly reset.' },
    { id: 'base', title: 'Base Achievements', subtitle: 'Long-term achievements that do not reset.' },
  ];
  const renderLevel = () => {
    const level = Math.max(1, Number(achievementData.level) || 1);
    const xpIntoLevel = Number(achievementData.xpIntoLevel) || 0;
    const circle = document.createElement('div');
    circle.className = `achievement-level-circle level-tier-${achievementData.levelTier || 'blue-gold'}${achievementData.levelBadgeImageIsStage ? ' has-art' : ''}`;
    if (achievementData.levelBadgeImage) {
      const border = document.createElement('img');
      border.src = achievementData.levelBadgeImage;
      border.alt = '';
      if (achievementData.levelBadgeImageIsStage) {
        const imageScale = Number(achievementData.levelBadgeImageScale);
        const renderedImageScale = Number.isFinite(imageScale) ? imageScale : 100;
        border.style.inset = 'auto';
        border.style.left = '50%';
        border.style.top = '50%';
        border.style.width = `${renderedImageScale}%`;
        border.style.height = `${renderedImageScale}%`;
        border.style.transform = 'translate(-50%, -50%)';
      }
      circle.append(border);
    }
    const number = document.createElement('span');
    number.textContent = String(level);
    const numberLayout = achievementData.levelBadgeNumber || {};
    const numberCoordinate = value => {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) ? Math.max(0, Math.min(100, numberValue)) : 50;
    };
    number.style.left = `${numberCoordinate(numberLayout.x)}%`;
    number.style.top = `${numberCoordinate(numberLayout.y)}%`;
    const numberScale = Number(numberLayout.scale);
    number.style.fontSize = `${Number.isFinite(numberScale) ? numberScale : 100}%`;
    if (/^#[0-9a-f]{6}$/i.test(numberLayout.color || ''))
      number.style.color = numberLayout.color;
    circle.append(number);
    const copy = document.createElement('div');
    copy.className = 'achievement-level-copy';
    const levelTitle = document.createElement('strong');
    levelTitle.textContent = `Level ${level}`;
    const xpLine = document.createElement('small');
    xpLine.textContent = `${xpIntoLevel} / 10,000 XP to next level`;
    const track = document.createElement('div');
    track.className = 'achievement-xp-track';
    const fill = document.createElement('span');
    fill.style.width = `${Math.max(0, Math.min(100, xpIntoLevel / 100))}%`;
    track.append(fill);
    copy.append(levelTitle, xpLine, track);
    levelSummary.replaceChildren(circle, copy);
  };
  const createAchievementCard = achievement => {
    const card = document.createElement('article');
    card.className = `achievement-card${achievement.completed ? ' completed' : ''}`;
    const copy = document.createElement('div');
    copy.className = 'achievement-copy';
    const title = document.createElement('strong');
    title.textContent = achievement.name || 'Achievement';
    const description = document.createElement('p');
    description.textContent = achievement.description || (
      achievement.category === 'daily' ? 'Daily achievement' :
        achievement.category === 'weekly' ? 'Weekly achievement' : 'Base achievement');
    const tags = document.createElement('div');
    tags.className = 'achievement-tags';
    Object.entries(achievement.requirements || {}).forEach(([key, target]) => {
      if (!(Number(target) > 0)) return;
      const tag = document.createElement('span');
      tag.className = 'achievement-tag';
      const current = achievement.progressStats && achievement.progressStats[key] || 0;
      tag.textContent = `${formatProgressValue(key, current)} / ${formatProgressValue(key, target)} ${statLabels[key] || key}`;
      tags.append(tag);
    });
    if (!tags.childElementCount) {
      const tag = document.createElement('span');
      tag.className = 'achievement-tag';
      tag.textContent = 'No stat requirements';
      tags.append(tag);
    }
    const track = document.createElement('div');
    track.className = 'achievement-progress-track';
    const fill = document.createElement('span');
    fill.style.width = `${Math.max(0, Math.min(100, (Number(achievement.ratio) || 0) * 100))}%`;
    track.append(fill);
    copy.append(title, description, tags, track);
    const reward = document.createElement('div');
    reward.className = 'achievement-reward';
    reward.textContent = `+${Number(achievement.xp) || 0} XP`;
    const rewardType = document.createElement('small');
    rewardType.textContent = achievement.completed ? 'Completed' : 'Reward';
    reward.append(rewardType);
    card.append(copy, reward);
    return card;
  };
  const renderAchievements = () => {
    const achievements = Array.isArray(achievementData.achievements)
      ? achievementData.achievements : [];
    const visible = achievements.filter(item =>
      achievementFilter === 'all' || item.category === achievementFilter);
    achievementList.replaceChildren();
    achievementList.classList.toggle('grouped', achievementFilter === 'all');
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'help';
      empty.textContent = 'No achievements have been added to this category yet.';
      achievementList.append(empty);
      return;
    }
    if (achievementFilter !== 'all') {
      visible.forEach(achievement =>
        achievementList.append(createAchievementCard(achievement)));
      return;
    }
    const categorized = new Set();
    achievementCategories.forEach(category => {
      const items = visible.filter(item => item.category === category.id);
      if (!items.length) return;
      items.forEach(item => categorized.add(item));
      const group = document.createElement('section');
      group.className = 'achievement-group';
      const heading = document.createElement('header');
      heading.className = 'achievement-group-heading';
      const title = document.createElement('h2');
      title.textContent = category.title;
      const subtitle = document.createElement('p');
      subtitle.textContent = category.subtitle;
      heading.append(title, subtitle);
      const cards = document.createElement('div');
      cards.className = 'achievement-group-list';
      items.forEach(item => cards.append(createAchievementCard(item)));
      group.append(heading, cards);
      achievementList.append(group);
    });
    const uncategorized = visible.filter(item => !categorized.has(item));
    if (uncategorized.length) {
      const group = document.createElement('section');
      group.className = 'achievement-group';
      const heading = document.createElement('header');
      heading.className = 'achievement-group-heading';
      const title = document.createElement('h2');
      title.textContent = 'Other Achievements';
      const subtitle = document.createElement('p');
      subtitle.textContent = 'Additional achievements to work toward.';
      heading.append(title, subtitle);
      const cards = document.createElement('div');
      cards.className = 'achievement-group-list';
      uncategorized.forEach(item => cards.append(createAchievementCard(item)));
      group.append(heading, cards);
      achievementList.append(group);
    }
  };
  const showToast = notification => {
    const toast = document.createElement('article');
    toast.className = 'achievement-toast';
    const title = document.createElement('strong');
    title.textContent = notification.type === 'level'
      ? 'Level up!'
      : 'Achievement completed';
    const detail = document.createElement('p');
    detail.textContent = notification.type === 'level'
      ? `You reached ${notification.title}.`
      : `${notification.title} · +${Number(notification.xp) || 0} XP`;
    const progress = document.createElement('div');
    progress.className = 'achievement-progress-track';
    const fill = document.createElement('span');
    fill.style.width = '100%';
    progress.append(fill);
    toast.append(title, detail, progress);
    toastStack.append(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    window.setTimeout(() => {
      toast.classList.remove('visible');
      window.setTimeout(() => toast.remove(), 350);
    }, 5200);
  };
  const renderNotifications = async notifications => {
    const pending = (notifications || []).filter(notification =>
      notification && notification.id && !seenNotifications.has(notification.id));
    if (!pending.length) return;
    pending.forEach(notification => {
      seenNotifications.add(notification.id);
      showToast(notification);
    });
    const response = await fetch('/api/player/achievements/read', { method: 'POST' });
    if (!response.ok) throw new Error('Achievements loaded, but notifications could not be marked as read.');
  };
  const refresh = async showNotifications => {
    const response = await MHL.ask('/api/player/achievements');
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Could not load achievements.'), { signedOut: response.status === 401 });
    achievementData = result;
    renderLevel();
    renderAchievements();
    content.hidden = false;
    status.hidden = true;
    if (showNotifications)
      await renderNotifications(result.notifications);
  };
  document.querySelectorAll('[data-achievement-filter]').forEach(button => {
    button.addEventListener('click', () => {
      achievementFilter = button.dataset.achievementFilter;
      document.querySelectorAll('[data-achievement-filter]').forEach(tab => {
        tab.setAttribute('aria-selected', String(tab === button));
      });
      renderAchievements();
    });
  });
  refresh(true).catch(error => {
    setStatus(error.message || 'Could not load achievements. Please reload and try again.', true);
    if (error.signedOut) {
      const link = document.createElement('a');
      link.href = '/player-login';
      link.textContent = ' Open your player profile to sign in.';
      status.append(link);
    }
  });
  // Background tabs don't refresh; the visible page checks once a minute (and right away
  // when the tab comes back into view).
  const refreshVisible = () => {
    if (document.hidden) return;
    refresh(true).catch(error => {
      console.error('Achievement refresh failed:', error);
      if (achievementData)
        setStatus(error.message || 'Could not refresh achievements.', true);
    });
  };
  window.setInterval(refreshVisible, 60000);
  document.addEventListener('visibilitychange', refreshVisible);
})();
