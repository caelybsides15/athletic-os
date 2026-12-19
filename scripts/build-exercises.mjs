// Builds src/data/exercises.json from the wger exercise fixtures (CC-BY-SA 3.0/4.0 and CC0 data).
// Usage: node scripts/build-exercises.mjs /path/to/wger/wger/exercises/fixtures
// Attribution (author + license) is kept per exercise; rows without a stated license are skipped.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('Pass the wger fixtures directory');
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const cats = Object.fromEntries(load('categories.json').map((c) => [c.pk, c.fields.name]));
const equip = Object.fromEntries(load('equipment.json').map((e) => [e.pk, e.fields.name]));
const MUSCLE_FALLBACK = { 'Serratus anterior': 'Serratus', Trapezius: 'Traps', Brachialis: 'Biceps', 'Obliquus externus abdominis': 'Obliques', Soleus: 'Calves' };
const muscles = Object.fromEntries(load('muscles.json').map((m) => [m.pk, m.fields.name_en || MUSCLE_FALLBACK[m.fields.name] || m.fields.name]));
const licenses = { 1: 'CC-BY-SA-3.0', 2: 'CC-BY-SA-4.0', 3: 'CC0-1.0' };
const bases = Object.fromEntries(load('exercise-base-data.json').map((b) => [b.pk, b.fields]));
const tr = load('translations.json').filter((t) => t.fields.language === 2 && t.fields.name);

const UNI = /\b(single[- ]arm|one[- ]arm|single[- ]leg|one[- ]leg(ged)?|unilateral|bulgarian|split squat|lunge|step[- ]up|pistol|concentration curl|kickback)\b/i;
function loadType(eqNames, name) {
  const n = name.toLowerCase();
  if (/assisted/.test(n)) return 'assisted_bodyweight';
  if (/weighted (pull|chin|dip|push)/.test(n)) return 'weighted_bodyweight';
  if (eqNames.includes('Barbell') || eqNames.includes('SZ-Bar')) return 'barbell';
  if (eqNames.includes('Dumbbell') || eqNames.includes('Kettlebell')) return 'dumbbell';
  if (eqNames.includes('Cable machine') || /machine|cable|smith|press machine|lat pull|leg press|pec deck/.test(n)) return 'machine';
  if (eqNames.includes('none (bodyweight exercise)') || eqNames.includes('Pull-up bar') || eqNames.includes('Gym mat') || /push[- ]?up|pull[- ]?up|chin[- ]?up|dip|plank|muscle[- ]up|handstand|l-sit|lever|planche/.test(n)) return 'bodyweight';
  return 'machine';
}

const seen = new Set();
const out = [];
for (const t of tr) {
  const b = bases[t.fields.exercise];
  if (!b) continue;
  const lic = licenses[t.fields.license] ?? licenses[b.license];
  if (!lic) continue;
  const name = t.fields.name.trim().replace(/\s+/g, ' ');
  const key = name.toLowerCase();
  if (seen.has(key)) continue;
  seen.add(key);
  const eqNames = (b.equipment ?? []).map((e) => equip[e]).filter(Boolean);
  out.push({
    ref: b.uuid,
    name,
    category: cats[b.category] ?? 'Other',
    primary: [...new Set((b.muscles ?? []).map((m) => muscles[m]).filter(Boolean))],
    secondary: [...new Set((b.muscles_secondary ?? []).map((m) => muscles[m]).filter(Boolean))],
    equipment: eqNames,
    loadType: loadType(eqNames, name),
    laterality: UNI.test(name) ? 'unilateral' : 'bilateral',
    license: lic,
    author: (t.fields.license_author || b.license_author || '').slice(0, 120),
  });
}
out.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(new URL('../src/data/exercises.json', import.meta.url), JSON.stringify(out));
console.log(`wrote ${out.length} exercises`);
