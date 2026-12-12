'use strict';

const {PacketBuilder, build_friend_entry, build_ignore_entry, build_social_list_complete} = require('./packets.js');

const WORLD = 'Deko Bloko';
const decoder = new TextDecoder('windows-1252');
const key = name => name.trim().toLowerCase();
const has = (names, name) => names.some(value => key(value) === key(name));

function profile(saved) {
  return {
    friends: Array.isArray(saved?.friends) ? saved.friends.filter(n => typeof n === 'string') : [],
    ignored: Array.isArray(saved?.ignored) ? saved.ignored.filter(n => typeof n === 'string') : [],
    visibility: Number.isInteger(saved?.visibility) ? saved.visibility : 2,
  };
}

// ArrayWidgetContainer.readSocialListUpdate reads the world before a friend's
// name. An empty world means offline. The last string is the previous name.
function friend(name, online) {
  return build_friend_entry(name, {world: online ? WORLD : ''});
}

function initialize(data, send, online) {
  send(new PacketBuilder().u8(4).cstring(WORLD).u8(data.visibility).finish());
  for (const name of data.friends) send(friend(name, online(name)));
  for (const name of data.ignored) send(build_ignore_entry(name));
  send(build_social_list_complete());
}

function readName(bytes) {
  if (!bytes.length || bytes.length > 12) return null;
  const name = key(decoder.decode(bytes));
  if (!/^[\p{L}\p{N} _#\[\]-]+$/u.test(name)) return null;
  const label = name.replace(/(^| )\p{L}/gu, value => value.toUpperCase());
  return key(label) === name ? label : name;
}

function update(data, self, payload, send, online) {
  const action = payload[0];
  if (action === 4) {
    if (payload.length !== 2 || [0, 2, 4].some(shift => (payload[1] >> shift & 3) === 3)) return false;
    data.visibility = payload[1] & 63;
    return true;
  }
  if (action > 3 || payload.length < 3 || payload.at(-1) !== 0) return false;
  const name = readName(payload.subarray(1, -1));
  if (!name || key(name) === key(self)) return false;
  const list = action < 2 ? data.friends : data.ignored;
  if (action & 1) {
    // The client removes the row locally before sending this request.
    const index = list.findIndex(value => key(value) === key(name));
    if (index < 0) return false;
    list.splice(index, 1);
  } else {
    if (list.length >= (action === 0 ? 200 : 100) || has(data.friends, name) || has(data.ignored, name)) return false;
    list.push(name);
    send(action === 0 ? friend(name, online(name)) : build_ignore_entry(name));
  }
  return true;
}

module.exports = {profile, initialize, update, key, has, friend, readName};
