/**
 * Prescribing-safety knowledge used by drug-safety.ts.
 *
 * A curated set of well-established, high-value rules drawn from standard references (BNF, product labels,
 * AGS Beers Criteria). It is NOT a complete drug-interaction database: no alert does not mean "safe".
 * The hospital's pharmacist should review this list; extend it here.
 *
 * Names are generic (INN) in lower case. SYNONYMS maps other spellings/names onto them.
 */

export type Severity = 'major' | 'moderate' | 'info';

/** Other names → the generic used below. Applied to normalised text (lower case, single spaces). */
export const SYNONYMS: Array<[RegExp, string]> = [
  [/\bacetaminophen\b/g, 'paracetamol'],
  [/\bamoxycillin\b/g, 'amoxicillin'],
  [/\bacetylsalicylic acid\b/g, 'aspirin'],
  [/\bglyburide\b/g, 'glibenclamide'],
  [/\balbuterol\b/g, 'salbutamol'],
  [/\bfrusemide\b/g, 'furosemide'],
  [/\bco ?trimoxazole\b/g, 'cotrimoxazole'],
  [/\bsulphamethoxazole\b/g, 'sulfamethoxazole'],
  [/\bsodium valproate\b|\bdivalproex\b|\bvalproic acid\b/g, 'valproate'],
  [/\bisosorbide (mono|di)nitrate\b/g, 'isosorbide nitrate'],
  [/\bglyceryl trinitrate\b|\bnitroglycerin\b/g, 'nitroglycerin'],
  [/\bpotassium chloride\b/g, 'potassium chloride'],
  [/\bferrous (sulphate|sulfate|fumarate|gluconate)\b|\biron sucrose\b|\bferric carboxymaltose\b/g, 'iron'],
  [/\bcalcium carbonate\b|\bcalcium citrate\b/g, 'calcium'],
  [/\baluminium hydroxide\b|\baluminum hydroxide\b|\bmagnesium hydroxide\b|\bmagaldrate\b/g, 'antacid'],
  [/\bmycophenolate (mofetil|sodium)\b/g, 'mycophenolate'],
];

/** Groups of generics. A rule can name a group (in CAPITALS) or a single generic. */
export const GROUPS: Record<string, string[]> = {
  NSAID: ['ibuprofen', 'diclofenac', 'aceclofenac', 'naproxen', 'ketorolac', 'mefenamic acid', 'piroxicam', 'etoricoxib', 'celecoxib', 'indomethacin', 'nimesulide', 'ketoprofen', 'flurbiprofen', 'lornoxicam', 'meloxicam'],
  ANTICOAGULANT: ['warfarin', 'acenocoumarol', 'rivaroxaban', 'apixaban', 'dabigatran', 'edoxaban', 'heparin', 'enoxaparin', 'dalteparin', 'fondaparinux'],
  ANTIPLATELET: ['aspirin', 'clopidogrel', 'prasugrel', 'ticagrelor'],
  SSRI_SNRI: ['fluoxetine', 'sertraline', 'escitalopram', 'citalopram', 'paroxetine', 'fluvoxamine', 'venlafaxine', 'desvenlafaxine', 'duloxetine'],
  OPIOID: ['tramadol', 'tapentadol', 'morphine', 'codeine', 'fentanyl', 'oxycodone', 'pethidine', 'buprenorphine', 'methadone'],
  BENZODIAZEPINE: ['alprazolam', 'clonazepam', 'diazepam', 'lorazepam', 'chlordiazepoxide', 'nitrazepam', 'midazolam', 'clobazam', 'etizolam'],
  ACE_INHIBITOR: ['enalapril', 'ramipril', 'lisinopril', 'perindopril', 'captopril', 'trandolapril'],
  ARB: ['losartan', 'telmisartan', 'olmesartan', 'valsartan', 'irbesartan', 'candesartan', 'azilsartan'],
  POTASSIUM_SPARING: ['spironolactone', 'eplerenone', 'amiloride', 'triamterene'],
  POTASSIUM: ['potassium chloride'],
  STATIN_3A4: ['simvastatin', 'lovastatin'],
  STRONG_3A4_INHIBITOR: ['clarithromycin', 'erythromycin', 'itraconazole', 'ketoconazole', 'ritonavir', 'posaconazole', 'voriconazole'],
  NITRATE: ['nitroglycerin', 'isosorbide nitrate', 'nicorandil'],
  PDE5_INHIBITOR: ['sildenafil', 'tadalafil', 'vardenafil'],
  BETA_BLOCKER: ['metoprolol', 'atenolol', 'propranolol', 'bisoprolol', 'carvedilol', 'nebivolol', 'labetalol'],
  RATE_CCB: ['verapamil', 'diltiazem'],
  THIAZIDE: ['hydrochlorothiazide', 'chlorthalidone', 'indapamide'],
  QT_PROLONGING: ['azithromycin', 'clarithromycin', 'erythromycin', 'levofloxacin', 'moxifloxacin', 'ciprofloxacin', 'ondansetron', 'domperidone', 'haloperidol', 'amiodarone', 'hydroxychloroquine', 'chloroquine', 'citalopram', 'escitalopram', 'fluconazole', 'quetiapine'],
  CHELATED_ANTIBIOTIC: ['ciprofloxacin', 'levofloxacin', 'ofloxacin', 'norfloxacin', 'moxifloxacin', 'doxycycline', 'tetracycline', 'minocycline'],
  POLYVALENT_CATION: ['antacid', 'iron', 'calcium', 'zinc', 'sucralfate'],
  CORTICOSTEROID: ['prednisolone', 'methylprednisolone', 'dexamethasone', 'hydrocortisone', 'deflazacort', 'betamethasone'],
  SULFONYLUREA: ['glimepiride', 'gliclazide', 'glibenclamide', 'glipizide'],
  PPI: ['omeprazole', 'pantoprazole', 'rabeprazole', 'esomeprazole', 'lansoprazole'],
  PPI_2C19: ['omeprazole', 'esomeprazole'],
  STATIN: ['atorvastatin', 'rosuvastatin', 'simvastatin', 'lovastatin', 'pravastatin', 'pitavastatin'],
  H1_ANTIHISTAMINE: ['cetirizine', 'levocetirizine', 'fexofenadine', 'loratadine', 'desloratadine', 'chlorpheniramine', 'hydroxyzine', 'ebastine', 'bilastine', 'promethazine', 'diphenhydramine', 'cyproheptadine', 'rupatadine'],
  SEDATING_ANTIHISTAMINE: ['chlorpheniramine', 'hydroxyzine', 'promethazine', 'diphenhydramine', 'cyproheptadine', 'pheniramine'],
  MACROLIDE: ['azithromycin', 'clarithromycin', 'erythromycin', 'roxithromycin'],
  QUINOLONE: ['ciprofloxacin', 'levofloxacin', 'ofloxacin', 'norfloxacin', 'moxifloxacin'],
  TETRACYCLINE: ['doxycycline', 'tetracycline', 'minocycline'],
  TCA: ['amitriptyline', 'imipramine', 'nortriptyline', 'dosulepin', 'clomipramine'],
  XANTHINE_OXIDASE_INHIBITOR: ['allopurinol', 'febuxostat'],
  THIOPURINE: ['azathioprine', 'mercaptopurine'],
  SEROTONERGIC_OTHER: ['tramadol', 'linezolid', 'tapentadol', 'methylene blue', 'pethidine'],
  TERATOGEN: ['isotretinoin', 'methotrexate', 'misoprostol', 'valproate', 'warfarin', 'leflunomide', 'mycophenolate', 'thalidomide', 'ribavirin', 'acitretin'],
};

export interface InteractionRule { a: string; b: string; severity: Severity; title: string; advice: string }

/** Pairs that should not be prescribed together without a deliberate decision. */
export const INTERACTIONS: InteractionRule[] = [
  { a: 'ANTICOAGULANT', b: 'NSAID', severity: 'major', title: 'Bleeding risk', advice: 'An anticoagulant with an NSAID greatly raises the risk of serious bleeding. Prefer paracetamol for pain.' },
  { a: 'ANTICOAGULANT', b: 'ANTIPLATELET', severity: 'major', title: 'Bleeding risk', advice: 'Anticoagulant plus antiplatelet: give together only with a clear indication and a stop date.' },
  { a: 'warfarin', b: 'metronidazole', severity: 'major', title: 'Raised INR', advice: 'Metronidazole strongly increases warfarin effect. Avoid, or reduce warfarin and check INR within 3–5 days.' },
  { a: 'warfarin', b: 'fluconazole', severity: 'major', title: 'Raised INR', advice: 'Fluconazole strongly increases warfarin effect. Avoid, or reduce warfarin and check INR closely.' },
  { a: 'warfarin', b: 'cotrimoxazole', severity: 'major', title: 'Raised INR', advice: 'Co-trimoxazole strongly increases warfarin effect. Choose another antibiotic or monitor INR closely.' },
  { a: 'warfarin', b: 'sulfamethoxazole', severity: 'major', title: 'Raised INR', advice: 'Sulfamethoxazole strongly increases warfarin effect. Choose another antibiotic or monitor INR closely.' },
  { a: 'warfarin', b: 'amiodarone', severity: 'major', title: 'Raised INR', advice: 'Amiodarone increases warfarin effect for months. Reduce warfarin dose and monitor INR.' },
  { a: 'warfarin', b: 'MACROLIDE', severity: 'moderate', title: 'Raised INR', advice: 'Macrolides can raise INR. Check INR during and after the course.' },
  { a: 'warfarin', b: 'QUINOLONE', severity: 'moderate', title: 'Raised INR', advice: 'Quinolones can raise INR. Check INR during the course.' },
  { a: 'ANTIPLATELET', b: 'NSAID', severity: 'moderate', title: 'Bleeding and stomach-ulcer risk', advice: 'NSAIDs with antiplatelets raise GI bleeding risk (and ibuprofen can blunt aspirin\'s heart protection). Consider a PPI or paracetamol.' },
  { a: 'NITRATE', b: 'PDE5_INHIBITOR', severity: 'major', title: 'Severe low blood pressure', advice: 'Nitrates (incl. nicorandil) with sildenafil/tadalafil can cause dangerous hypotension. Contraindicated.' },
  { a: 'OPIOID', b: 'BENZODIAZEPINE', severity: 'major', title: 'Breathing suppression', advice: 'Opioids with benzodiazepines can cause profound sedation and stop breathing. Avoid, or use the lowest doses for the shortest time.' },
  { a: 'SSRI_SNRI', b: 'SEROTONERGIC_OTHER', severity: 'major', title: 'Serotonin syndrome', advice: 'This combination can cause serotonin syndrome (agitation, fever, tremor). Avoid or monitor closely.' },
  { a: 'STATIN_3A4', b: 'STRONG_3A4_INHIBITOR', severity: 'major', title: 'Muscle breakdown (rhabdomyolysis)', advice: 'Simvastatin/lovastatin with this drug is contraindicated. Pause the statin during the course.' },
  { a: 'atorvastatin', b: 'STRONG_3A4_INHIBITOR', severity: 'moderate', title: 'Raised statin level', advice: 'Atorvastatin levels rise with this drug. Use a low atorvastatin dose or pause it during the course.' },
  { a: 'methotrexate', b: 'cotrimoxazole', severity: 'major', title: 'Methotrexate toxicity', advice: 'Trimethoprim/co-trimoxazole with methotrexate can cause fatal bone-marrow suppression. Avoid.' },
  { a: 'methotrexate', b: 'trimethoprim', severity: 'major', title: 'Methotrexate toxicity', advice: 'Trimethoprim with methotrexate can cause fatal bone-marrow suppression. Avoid.' },
  { a: 'methotrexate', b: 'NSAID', severity: 'moderate', title: 'Methotrexate toxicity', advice: 'NSAIDs reduce methotrexate clearance. Monitor blood counts and kidney function.' },
  { a: 'digoxin', b: 'amiodarone', severity: 'major', title: 'Digoxin toxicity', advice: 'Amiodarone roughly doubles digoxin levels. Halve the digoxin dose and monitor.' },
  { a: 'digoxin', b: 'verapamil', severity: 'major', title: 'Digoxin toxicity and slow heart', advice: 'Verapamil raises digoxin levels and slows the heart. Reduce digoxin and monitor.' },
  { a: 'digoxin', b: 'clarithromycin', severity: 'major', title: 'Digoxin toxicity', advice: 'Clarithromycin raises digoxin levels. Choose another antibiotic or monitor digoxin.' },
  { a: 'lithium', b: 'NSAID', severity: 'major', title: 'Lithium toxicity', advice: 'NSAIDs raise lithium levels. Avoid, or check lithium levels within 5 days.' },
  { a: 'lithium', b: 'ACE_INHIBITOR', severity: 'major', title: 'Lithium toxicity', advice: 'ACE inhibitors raise lithium levels. Monitor lithium levels closely.' },
  { a: 'lithium', b: 'ARB', severity: 'major', title: 'Lithium toxicity', advice: 'ARBs raise lithium levels. Monitor lithium levels closely.' },
  { a: 'lithium', b: 'THIAZIDE', severity: 'major', title: 'Lithium toxicity', advice: 'Thiazides raise lithium levels. Avoid or reduce lithium and monitor.' },
  { a: 'ACE_INHIBITOR', b: 'POTASSIUM_SPARING', severity: 'moderate', title: 'High potassium', advice: 'Risk of hyperkalaemia. Check potassium and kidney function within 1 week.' },
  { a: 'ARB', b: 'POTASSIUM_SPARING', severity: 'moderate', title: 'High potassium', advice: 'Risk of hyperkalaemia. Check potassium and kidney function within 1 week.' },
  { a: 'ACE_INHIBITOR', b: 'POTASSIUM', severity: 'moderate', title: 'High potassium', advice: 'Potassium supplements with an ACE inhibitor can cause hyperkalaemia. Check potassium.' },
  { a: 'ARB', b: 'POTASSIUM', severity: 'moderate', title: 'High potassium', advice: 'Potassium supplements with an ARB can cause hyperkalaemia. Check potassium.' },
  { a: 'POTASSIUM_SPARING', b: 'POTASSIUM', severity: 'major', title: 'Dangerous high potassium', advice: 'A potassium-sparing diuretic with potassium supplements can cause life-threatening hyperkalaemia. Avoid.' },
  { a: 'ACE_INHIBITOR', b: 'ARB', severity: 'moderate', title: 'Dual blockade (kidney injury, high potassium)', advice: 'ACE inhibitor plus ARB is not recommended. Use one.' },
  { a: 'BETA_BLOCKER', b: 'RATE_CCB', severity: 'major', title: 'Very slow heart / heart block', advice: 'Beta-blockers with verapamil/diltiazem can cause severe bradycardia or heart block. Avoid unless specialist-advised.' },
  { a: 'XANTHINE_OXIDASE_INHIBITOR', b: 'THIOPURINE', severity: 'major', title: 'Bone-marrow suppression', advice: 'Allopurinol/febuxostat block azathioprine breakdown. Reduce azathioprine to a quarter or avoid.' },
  { a: 'theophylline', b: 'ciprofloxacin', severity: 'major', title: 'Theophylline toxicity', advice: 'Ciprofloxacin raises theophylline levels (seizures, arrhythmia). Avoid or reduce and monitor.' },
  { a: 'theophylline', b: 'clarithromycin', severity: 'major', title: 'Theophylline toxicity', advice: 'Clarithromycin raises theophylline levels. Avoid or monitor levels.' },
  { a: 'theophylline', b: 'erythromycin', severity: 'major', title: 'Theophylline toxicity', advice: 'Erythromycin raises theophylline levels. Avoid or monitor levels.' },
  { a: 'colchicine', b: 'clarithromycin', severity: 'major', title: 'Colchicine toxicity', advice: 'Clarithromycin with colchicine has caused fatal toxicity. Avoid.' },
  { a: 'isotretinoin', b: 'TETRACYCLINE', severity: 'major', title: 'Raised pressure in the skull', advice: 'Isotretinoin with tetracyclines can cause intracranial hypertension. Contraindicated.' },
  { a: 'clopidogrel', b: 'PPI_2C19', severity: 'moderate', title: 'Weaker clopidogrel effect', advice: 'Omeprazole/esomeprazole reduce clopidogrel activation. Prefer pantoprazole.' },
  { a: 'CHELATED_ANTIBIOTIC', b: 'POLYVALENT_CATION', severity: 'moderate', title: 'Antibiotic not absorbed', advice: 'Antacids, iron, calcium or zinc bind this antibiotic. Give the antibiotic 2 hours before or 6 hours after.' },
  { a: 'CORTICOSTEROID', b: 'NSAID', severity: 'moderate', title: 'Stomach bleeding risk', advice: 'Steroid plus NSAID raises GI bleeding risk. Consider a PPI.' },
  { a: 'SULFONYLUREA', b: 'fluconazole', severity: 'moderate', title: 'Low blood sugar', advice: 'Fluconazole increases sulfonylurea effect. Warn about hypoglycaemia; monitor sugar.' },
  { a: 'SULFONYLUREA', b: 'cotrimoxazole', severity: 'moderate', title: 'Low blood sugar', advice: 'Co-trimoxazole increases sulfonylurea effect. Monitor sugar.' },
  { a: 'SULFONYLUREA', b: 'clarithromycin', severity: 'moderate', title: 'Low blood sugar', advice: 'Clarithromycin increases sulfonylurea effect. Monitor sugar.' },
  { a: 'levothyroxine', b: 'POLYVALENT_CATION', severity: 'info', title: 'Thyroxine absorption', advice: 'Give levothyroxine on an empty stomach, 4 hours apart from iron, calcium or antacids.' },
  { a: 'QT_PROLONGING', b: 'QT_PROLONGING', severity: 'moderate', title: 'QT prolongation', advice: 'Two QT-prolonging medicines together raise the risk of dangerous arrhythmia. Avoid in heart disease or low potassium; consider an ECG.' },
];

/** Two different medicines from the same class are usually a mistake (duplicate therapy). */
export const DUPLICATE_CLASSES: Array<{ group: string; label: string }> = [
  { group: 'NSAID', label: 'NSAIDs (painkillers)' },
  { group: 'PPI', label: 'proton-pump inhibitors' },
  { group: 'STATIN', label: 'statins' },
  { group: 'ACE_INHIBITOR', label: 'ACE inhibitors' },
  { group: 'ARB', label: 'ARBs' },
  { group: 'SSRI_SNRI', label: 'antidepressants (SSRI/SNRI)' },
  { group: 'BENZODIAZEPINE', label: 'benzodiazepines' },
  { group: 'OPIOID', label: 'opioids' },
  { group: 'SULFONYLUREA', label: 'sulfonylureas' },
  { group: 'H1_ANTIHISTAMINE', label: 'antihistamines' },
  { group: 'MACROLIDE', label: 'macrolide antibiotics' },
  { group: 'QUINOLONE', label: 'quinolone antibiotics' },
  { group: 'BETA_BLOCKER', label: 'beta-blockers' },
  { group: 'ANTICOAGULANT', label: 'anticoagulants' },
];

/**
 * Usual adult maximum per day (mg, by mouth unless stated). Above this the dose is flagged for review;
 * specialist regimens can exceed some of these deliberately.
 */
export const ADULT_DAILY_MAX_MG: Record<string, number> = {
  paracetamol: 4000, ibuprofen: 2400, diclofenac: 150, aceclofenac: 200, naproxen: 1250, etoricoxib: 120, celecoxib: 400,
  'mefenamic acid': 1500, ketorolac: 40, aspirin: 4000, tramadol: 400, tapentadol: 600, codeine: 240,
  metformin: 3000, glimepiride: 8, glibenclamide: 15, amlodipine: 10, atorvastatin: 80, rosuvastatin: 40,
  losartan: 100, telmisartan: 80, olmesartan: 40, enalapril: 40, ramipril: 10, atenolol: 100, metoprolol: 400, bisoprolol: 20,
  pantoprazole: 80, omeprazole: 80, rabeprazole: 40, esomeprazole: 80, famotidine: 80,
  cetirizine: 20, levocetirizine: 10, montelukast: 10, azithromycin: 1000, amoxicillin: 3000, ciprofloxacin: 1500,
  levofloxacin: 750, ofloxacin: 800, cefixime: 400, cefuroxime: 1000, doxycycline: 200, metronidazole: 2000,
  ondansetron: 24, domperidone: 30, alprazolam: 4, diazepam: 30, zolpidem: 10, sertraline: 200, escitalopram: 20,
  fluoxetine: 80, amitriptyline: 150, pregabalin: 600, gabapentin: 3600, allopurinol: 900, colchicine: 2,
};

/** Generics that must be prescribed once a WEEK (daily dosing has killed patients). */
export const WEEKLY_ONLY = ['methotrexate', 'alendronate', 'risedronate'];

export interface AgeRule { drugs: string; maxAgeExclusive?: number; minAge?: number; severity: Severity; title: string; advice: string }

export const AGE_RULES: AgeRule[] = [
  { drugs: 'aspirin', maxAgeExclusive: 16, severity: 'major', title: 'Aspirin in a child', advice: 'Aspirin under 16 years risks Reye\'s syndrome. Use only for specialist indications (e.g. Kawasaki disease).' },
  { drugs: 'codeine', maxAgeExclusive: 12, severity: 'major', title: 'Codeine in a child', advice: 'Codeine is contraindicated under 12 years (unpredictable, possibly fatal breathing suppression).' },
  { drugs: 'tramadol', maxAgeExclusive: 12, severity: 'major', title: 'Tramadol in a child', advice: 'Tramadol is contraindicated under 12 years.' },
  { drugs: 'nimesulide', maxAgeExclusive: 12, severity: 'major', title: 'Nimesulide in a child', advice: 'Nimesulide is banned for children under 12 in India (liver toxicity).' },
  { drugs: 'QUINOLONE', maxAgeExclusive: 18, severity: 'moderate', title: 'Quinolone in a child', advice: 'Quinolones can harm growing joints; use under 18 only when no alternative.' },
  { drugs: 'TETRACYCLINE', maxAgeExclusive: 8, severity: 'moderate', title: 'Tetracycline in a young child', advice: 'Tetracyclines stain developing teeth under 8 years; avoid unless no alternative.' },
  { drugs: 'SEDATING_ANTIHISTAMINE', minAge: 65, severity: 'moderate', title: 'Older adult: sedating antihistamine', advice: 'Strongly anticholinergic: confusion, falls, urinary retention (Beers). Prefer cetirizine/fexofenadine.' },
  { drugs: 'BENZODIAZEPINE', minAge: 65, severity: 'moderate', title: 'Older adult: benzodiazepine', advice: 'Raises the risk of falls, fractures and confusion (Beers). Use the lowest dose briefly, if at all.' },
  { drugs: 'glibenclamide', minAge: 65, severity: 'moderate', title: 'Older adult: glibenclamide', advice: 'Long-acting: prolonged hypoglycaemia (Beers). Prefer gliclazide or a DPP-4 inhibitor.' },
  { drugs: 'TCA', minAge: 65, severity: 'moderate', title: 'Older adult: tricyclic antidepressant', advice: 'Anticholinergic and sedating (Beers). Prefer an alternative.' },
  { drugs: 'zolpidem', minAge: 65, severity: 'moderate', title: 'Older adult: zolpidem', advice: 'Falls, fractures and confusion (Beers). Avoid if possible.' },
];
