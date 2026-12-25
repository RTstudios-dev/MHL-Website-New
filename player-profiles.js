// Who has a profile on the website: Steam ID -> the public id a name links to (/?player=<id>, the profile of the home
// page's player search). Players the admins took off the player list have none. Steam IDs never leave the server.
'use strict';
module.exports = (data, steamIdOf) => {
  const hidden = new Set(data.playerListExclusions || []), ids = new Map();
  for (const signup of data.signups || []) {
    const steamId = signup && signup.id && !hidden.has(signup.id) && steamIdOf(signup);
    if (steamId) ids.set(steamId, signup.id);
  }
  return ids;
};
