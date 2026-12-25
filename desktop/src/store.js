"use strict";

const fs = require("node:fs");
const path = require("node:path");
const profiles = require("./profiles");

function store(directory) {
  const file = path.join(directory, "profiles.json");
  let data = {schema: 1, last: null, profiles: []};
  if (fs.existsSync(file)) data = profiles.document(JSON.parse(fs.readFileSync(file, "utf8")));
  function write(next) {
    const clean = profiles.document(next);
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), {mode: 0o600});
    fs.renameSync(tmp, file);
    data = clean;
    return data;
  }
  const without = id => data.profiles.filter(p => p.id !== id);
  return {
    list: () => data,
    get: id => data.profiles.find(p => p.id === id),
    select: id => write({...data, last: id}),
    save(input) {
      const p = profiles.normalize(input);
      return write({...data, profiles: [...without(p.id), p]});
    },
    remove: id => write({...data, profiles: without(id)})
  };
}
module.exports = store;
