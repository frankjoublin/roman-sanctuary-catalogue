const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'prototype-data');

for (const file of fs.readdirSync(dataDir).filter((name) => name.endsWith('.json') && name !== 'references.json' && !name.endsWith('.backup.json'))) {
  const target = path.join(dataDir, file);
  const colony = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (Array.isArray(colony.Excerpts)) continue;

  const backup = `${target}.pre-excerpts-migration.backup.json`;
  if (!fs.existsSync(backup)) fs.copyFileSync(target, backup);

  const excerpts = [];
  for (const item of colony.generalExcerpts || []) excerpts.push({ ...item, category: 'general' });
  for (const sanctuary of colony.sanctuaries || []) {
    for (const item of sanctuary.excerpts || []) excerpts.push({ ...item, category: sanctuary.id });
    delete sanctuary.excerpts;
  }

  const ids = new Set();
  for (const excerpt of excerpts) {
    const originalId = excerpt.id || `${colony.id}-excerpt`;
    let candidate = originalId;
    let suffix = 2;
    while (ids.has(candidate)) candidate = `${originalId}-${suffix++}`;
    excerpt.id = candidate;
    ids.add(candidate);
  }

  delete colony.generalExcerpts;
  colony.Excerpts = excerpts;
  fs.writeFileSync(target, `${JSON.stringify(colony, null, 2)}\n`, 'utf8');
  console.log(`${file}: ${excerpts.length} excerpts migrated; backup saved as ${path.basename(backup)}`);
}
