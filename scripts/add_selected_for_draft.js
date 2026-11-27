const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'prototype-data');

for (const file of fs.readdirSync(dataDir).filter((name) => name.endsWith('.json') && name !== 'references.json' && !name.endsWith('.backup.json'))) {
  const target = path.join(dataDir, file);
  const colony = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (!Array.isArray(colony.Excerpts)) continue;

  let changed = false;
  for (const excerpt of colony.Excerpts) {
    if (typeof excerpt.selectedForDraft !== 'boolean') {
      excerpt.selectedForDraft = true;
      changed = true;
    }
  }
  if (!changed) continue;

  const backup = `${target}.pre-selection-field.backup.json`;
  if (!fs.existsSync(backup)) fs.copyFileSync(target, backup);
  fs.writeFileSync(target, `${JSON.stringify(colony, null, 2)}\n`, 'utf8');
  console.log(`${file}: added selectedForDraft to ${colony.Excerpts.length} excerpts`);
}
