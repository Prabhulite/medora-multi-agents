import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyMg, dosesPerDay, ingredientsOf, needsOverride, reviewPrescription, strengthPerUnit, type SafetyItem } from './drug-safety.js';

const adult = { ageYears: 45, gender: 'male' };
let n = 0;
const med = (label: string, generic: string, extra: Partial<SafetyItem> = {}): SafetyItem => ({ ref: `new:${n++}`, label, text: `${label} ${generic}`, dosage: '1', frequency: '1-0-1', form: 'tablet', ...extra });

test('generic names are found through brands, spellings and combinations', () => {
  assert.deepEqual(ingredientsOf('Crocin Advance Paracetamol'), ['paracetamol']);
  assert.deepEqual(ingredientsOf('Tylenol acetaminophen').sort(), ['paracetamol']);
  assert.deepEqual(ingredientsOf('Combiflam Ibuprofen + Paracetamol').sort(), ['ibuprofen', 'paracetamol']);
  assert.deepEqual(ingredientsOf('Ponstan Mefenamic Acid'), ['mefenamic acid']);
  assert.deepEqual(ingredientsOf('Septran Co-trimoxazole'), ['cotrimoxazole']);
  assert.deepEqual(ingredientsOf('Vitamin D3'), []);
  assert.deepEqual(ingredientsOf('Paracetamol-free syrup ibuprofenx'), ['paracetamol'], 'Whole words only');
});

test('frequency patterns and terms become doses per day', () => {
  assert.equal(dosesPerDay('1-0-1'), 2);
  assert.equal(dosesPerDay('1-1-1-1'), 4);
  assert.equal(dosesPerDay('2-0-2'), 4);
  assert.equal(dosesPerDay('½-0-½'), 1);
  assert.equal(dosesPerDay('TDS'), 3);
  assert.equal(dosesPerDay('BD after food'), 2);
  assert.equal(dosesPerDay('Once daily'), 1);
  assert.equal(dosesPerDay('SOS'), null);
  assert.equal(dosesPerDay('Weekly'), 1 / 7);
  assert.equal(dosesPerDay('STAT'), 1);
  assert.equal(dosesPerDay(''), null);
});

test('strength and daily dose are read from tablets, mg doses, liquids and combinations', () => {
  assert.equal(strengthPerUnit({ text: 'Dolo Paracetamol', strength: '650 mg' }).get('paracetamol'), 650);
  assert.equal(strengthPerUnit({ text: 'Amoxil Amoxicillin', strength: '1 g' }).get('amoxicillin'), 1000);
  const combo = strengthPerUnit({ text: 'Combiflam Ibuprofen + Paracetamol', strength: '400 mg + 325 mg' });
  assert.equal(combo.get('ibuprofen'), 400);
  assert.equal(combo.get('paracetamol'), 325);
  assert.equal(strengthPerUnit({ text: 'Calpol Paracetamol', strength: '250 mg/5 ml' }).get('paracetamol'), 50);
  assert.equal(dailyMg(med('Dolo', 'Paracetamol', { strength: '650 mg', frequency: '1-1-1' }))?.get('paracetamol'), 1950);
  assert.equal(dailyMg(med('Dolo', 'Paracetamol', { strength: '650 mg', dosage: '2 tab', frequency: '1-1-1-1' }))?.get('paracetamol'), 5200);
  assert.equal(dailyMg(med('Dolo', 'Paracetamol', { strength: '500 mg', dosage: '1/2', frequency: 'BD' }))?.get('paracetamol'), 500);
  assert.equal(dailyMg(med('Calpol', 'Paracetamol', { strength: '250 mg/5 ml', form: 'syrup', dosage: '10 ml', frequency: '1-1-1' }))?.get('paracetamol'), 1500);
  assert.equal(dailyMg(med('Calpol', 'Paracetamol', { strength: '250 mg/5 ml', form: 'syrup', dosage: '1', frequency: '1-1-1' })), null, 'Liquid needs ml');
  assert.equal(dailyMg(med('Brufen', 'Ibuprofen', { strength: null, dosage: '400 mg', frequency: 'TDS' }))?.get('ibuprofen'), 1200);
  assert.equal(dailyMg(med('Dolo', 'Paracetamol', { strength: '650 mg', frequency: 'SOS' })), null, 'As needed: no daily total');
  assert.equal(dailyMg(med('Betnovate', 'Betamethasone', { strength: '0.1%', dosage: 'Apply' })), null);
});

test('major interactions need an override reason', () => {
  const alerts = reviewPrescription([med('Warf', 'Warfarin', { strength: '5 mg', frequency: '0-0-1' }), med('Brufen', 'Ibuprofen', { strength: '400 mg' })], adult);
  const bleed = alerts.find((a) => a.kind === 'interaction');
  assert.equal(bleed?.severity, 'major');
  assert.equal(bleed?.title, 'Bleeding risk');
  assert.deepEqual(bleed?.medicines, ['Warf', 'Brufen']);
  assert.ok(needsOverride(alerts));
  for (const [a, b, title] of [
    ['Sildenafil', 'Isosorbide Mononitrate', 'Severe low blood pressure'],
    ['Tramadol', 'Alprazolam', 'Breathing suppression'],
    ['Sertraline', 'Tramadol', 'Serotonin syndrome'],
    ['Simvastatin', 'Clarithromycin', 'Muscle breakdown (rhabdomyolysis)'],
    ['Methotrexate', 'Sulfamethoxazole + Trimethoprim', 'Methotrexate toxicity'],
    ['Metoprolol', 'Verapamil', 'Very slow heart / heart block'],
    ['Spironolactone', 'Potassium Chloride', 'Dangerous high potassium'],
    ['Colchicine', 'Clarithromycin', 'Colchicine toxicity'],
  ] as const) {
    const found = reviewPrescription([med(a, a), med(b, b)], adult).find((x) => x.kind === 'interaction' && x.title === title);
    assert.equal(found?.severity, 'major', `${a} + ${b}`);
  }
});

test('moderate and informational interactions do not block', () => {
  const qt = reviewPrescription([med('Azee', 'Azithromycin', { frequency: '1-0-0' }), med('Emeset', 'Ondansetron', { frequency: 'SOS' })], adult);
  assert.equal(qt.find((a) => a.title === 'QT prolongation')?.severity, 'moderate');
  assert.equal(needsOverride(qt), false);
  const cipro = reviewPrescription([med('Ciplox', 'Ciprofloxacin'), med('Shelcal', 'Calcium Carbonate')], adult);
  assert.equal(cipro.find((a) => a.kind === 'interaction')?.title, 'Antibiotic not absorbed');
  assert.equal(reviewPrescription([med('Pan', 'Pantoprazole'), med('Dolo', 'Paracetamol', { strength: '650 mg' })], adult).length, 0, 'Common safe pair: no noise');
});

test('duplicate therapy and the same ingredient twice', () => {
  const nsaids = reviewPrescription([med('Brufen', 'Ibuprofen'), med('Voveran', 'Diclofenac')], adult);
  assert.ok(nsaids.some((a) => a.kind === 'duplicate' && a.title === 'Two NSAIDs (painkillers)'));
  const ppis = reviewPrescription([med('Pan', 'Pantoprazole'), med('Omez', 'Omeprazole')], adult);
  assert.ok(ppis.some((a) => a.title === 'Two proton-pump inhibitors'));
  const pcm = reviewPrescription([med('Dolo', 'Paracetamol', { strength: '650 mg', frequency: '1-1-1' }), med('Combiflam', 'Ibuprofen + Paracetamol', { strength: '400 mg + 325 mg', frequency: '1-1-1' })], adult);
  assert.ok(pcm.some((a) => a.title === 'Paracetamol in two medicines'));
  assert.ok(!pcm.some((a) => a.title.startsWith('Paracetamol') && a.kind === 'dose'), '1950 + 975 = 2925 mg is within 4 g');
});

test('daily maximum: one medicine, or added across medicines', () => {
  const high = reviewPrescription([med('Dolo', 'Paracetamol', { strength: '650 mg', dosage: '2', frequency: '1-1-1-1' })], adult);
  const dose = high.find((a) => a.kind === 'dose');
  assert.equal(dose?.title, 'Paracetamol 5.2 g a day');
  assert.equal(dose?.severity, 'major', 'Paracetamol overdose is always major');
  const summed = reviewPrescription([
    med('Dolo', 'Paracetamol', { strength: '1000 mg', frequency: '1-1-1' }),
    med('Combiflam', 'Ibuprofen + Paracetamol', { strength: '400 mg + 325 mg', frequency: '1-1-1-1' }),
  ], adult);
  assert.ok(summed.some((a) => a.kind === 'dose' && a.title === 'Paracetamol 4.3 g a day' && a.medicines.length === 2));
  const ibu = reviewPrescription([med('Brufen', 'Ibuprofen', { strength: '800 mg', frequency: '1-1-1-1' })], adult);
  assert.equal(ibu.find((a) => a.kind === 'dose')?.severity, 'moderate', '3.2 g is above 2.4 g but below 1.5 × 2.4 g');
  const ibuHigh = reviewPrescription([med('Brufen', 'Ibuprofen', { strength: '800 mg', dosage: '2', frequency: '1-1-1' })], adult);
  assert.equal(ibuHigh.find((a) => a.kind === 'dose')?.severity, 'major', '4.8 g is at least 1.5 × the maximum');
  assert.equal(reviewPrescription([med('Brufen', 'Ibuprofen', { strength: '400 mg', frequency: '1-1-1' })], adult).length, 0, '1.2 g is fine');
});

test('existing medicines count, but two existing ones alone are not re-flagged', () => {
  const current = { ...med('Warf', 'Warfarin'), existing: true };
  const currentAspirin = { ...med('Ecosprin', 'Aspirin', { strength: '75 mg', frequency: '0-1-0' }), existing: true };
  assert.equal(reviewPrescription([current, currentAspirin], adult).length, 0);
  const withNew = reviewPrescription([current, med('Flagyl', 'Metronidazole', { strength: '400 mg', frequency: '1-1-1' })], adult);
  assert.equal(withNew.find((a) => a.title === 'Raised INR')?.severity, 'major');
});

test('methotrexate daily is caught; weekly is fine', () => {
  const daily = reviewPrescription([med('Folitrax', 'Methotrexate', { strength: '7.5 mg', frequency: '1-0-0' })], adult);
  assert.equal(daily.find((a) => a.kind === 'frequency')?.severity, 'major');
  assert.equal(reviewPrescription([med('Folitrax', 'Methotrexate', { strength: '7.5 mg', frequency: 'Weekly' })], adult).length, 0);
});

test('age cautions: children and older adults', () => {
  const child = { ageYears: 8, gender: 'male' };
  assert.equal(reviewPrescription([med('Ecosprin', 'Aspirin', { strength: '150 mg' })], child).find((a) => a.kind === 'age')?.severity, 'major');
  assert.equal(reviewPrescription([med('Codeine', 'Codeine Phosphate')], child).find((a) => a.kind === 'age')?.severity, 'major');
  assert.equal(reviewPrescription([med('Doxy', 'Doxycycline')], { ageYears: 6, gender: 'female' }).find((a) => a.kind === 'age')?.severity, 'moderate');
  const kidDose = reviewPrescription([med('Dolo', 'Paracetamol', { strength: '650 mg', dosage: '2', frequency: '1-1-1-1' })], child);
  assert.ok(!kidDose.some((a) => a.kind === 'dose' && a.severity !== 'info'), 'Adult maxima not applied to a child');
  assert.ok(kidDose.some((a) => a.title === 'Child: check dose by weight'));
  const old = reviewPrescription([med('Avil', 'Pheniramine'), med('Alprax', 'Alprazolam', { strength: '0.25 mg', frequency: '0-0-1' })], { ageYears: 78, gender: 'female' });
  assert.ok(old.some((a) => a.title === 'Older adult: sedating antihistamine'));
  assert.ok(old.some((a) => a.title === 'Older adult: benzodiazepine'));
  assert.equal(reviewPrescription([med('Ecosprin', 'Aspirin', { strength: '75 mg', frequency: '0-1-0' })], { ageYears: null, gender: null }).length, 0, 'Unknown age: no age alerts');
});

test('pregnancy note for women of child-bearing age only', () => {
  assert.equal(reviewPrescription([med('Valparin', 'Sodium Valproate')], { ageYears: 28, gender: 'female' }).find((a) => a.kind === 'pregnancy')?.severity, 'info');
  assert.equal(reviewPrescription([med('Valparin', 'Sodium Valproate')], { ageYears: 28, gender: 'male' }).length, 0);
  assert.equal(reviewPrescription([med('Valparin', 'Sodium Valproate')], { ageYears: 62, gender: 'female' }).length, 0);
});
