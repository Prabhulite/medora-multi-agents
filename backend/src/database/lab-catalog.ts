/**
 * Ready-made laboratory catalog: common tests with their parameters, units, adult reference ranges and a typical
 * private-lab price (INR). Loaded by `npm run db:seed:lab-catalog`; it only adds what is missing and never overwrites
 * a hospital's own prices or edits.
 *
 * Reference ranges are typical adult values in conventional units. Every laboratory should confirm them against its
 * own analysers and kits (Laboratory → Test catalog → Edit). Where men and women differ, `range` shows both and
 * low/high cover the wider span so the High / Low flag stays conservative.
 */
export interface CatalogParameter { name: string; unit: string | null; low: number | null; high: number | null; range: string | null }
export interface CatalogTest { code: string; name: string; category: string; price: number; tat: number; parameters: CatalogParameter[] }

const p = (name: string, unit: string | null, low: number | null, high: number | null, range: string | null = null): CatalogParameter => ({ name, unit, low, high, range });
/** Result read as text (Positive / Negative, Reactive, etc.). */
const t = (name: string, range: string | null = null, unit: string | null = null): CatalogParameter => ({ name, unit, low: null, high: null, range });
const test = (code: string, name: string, category: string, price: number, tat: number, parameters: CatalogParameter[]): CatalogTest => ({ code, name, category, price, tat, parameters });

// ---- Shared parameter groups ----
const CBC = [
  p('Haemoglobin', 'g/dL', 12, 17, 'M 13.0 - 17.0; F 12.0 - 15.0'),
  p('Total RBC count', 'million/µL', 3.8, 5.8, 'M 4.5 - 5.5; F 3.8 - 4.8'),
  p('Haematocrit (PCV)', '%', 36, 50, 'M 40 - 50; F 36 - 46'),
  p('MCV', 'fL', 83, 101), p('MCH', 'pg', 27, 32), p('MCHC', 'g/dL', 31.5, 34.5), p('RDW-CV', '%', 11.6, 14),
  p('Total WBC count', 'cells/µL', 4000, 11000),
  p('Neutrophils', '%', 40, 80), p('Lymphocytes', '%', 20, 40), p('Monocytes', '%', 2, 10), p('Eosinophils', '%', 1, 6), p('Basophils', '%', 0, 2),
  p('Platelet count', 'lakh/µL', 1.5, 4.1), p('MPV', 'fL', 7.5, 11.5),
];
const LIPID = [
  p('Total cholesterol', 'mg/dL', null, 200, 'Desirable < 200'), p('Triglycerides', 'mg/dL', null, 150, 'Normal < 150'),
  p('HDL cholesterol', 'mg/dL', 40, null, '> 40'), p('LDL cholesterol', 'mg/dL', null, 100, 'Optimal < 100'),
  p('VLDL cholesterol', 'mg/dL', null, 30, '< 30'), p('Non-HDL cholesterol', 'mg/dL', null, 130, '< 130'),
  p('Total cholesterol / HDL ratio', null, null, 5, '< 5.0'), p('LDL / HDL ratio', null, null, 3.5, '< 3.5'),
];
const LFT = [
  p('Total bilirubin', 'mg/dL', 0.2, 1.2), p('Direct bilirubin', 'mg/dL', 0, 0.3), p('Indirect bilirubin', 'mg/dL', 0.2, 0.9),
  p('SGOT (AST)', 'U/L', 0, 40), p('SGPT (ALT)', 'U/L', 0, 41), p('Alkaline phosphatase', 'U/L', 40, 129), p('GGT', 'U/L', 0, 60),
  p('Total protein', 'g/dL', 6.4, 8.3), p('Albumin', 'g/dL', 3.5, 5.2), p('Globulin', 'g/dL', 2.3, 3.5), p('A/G ratio', null, 1.1, 2.2),
];
const RFT = [
  p('Blood urea', 'mg/dL', 15, 40), p('Blood urea nitrogen (BUN)', 'mg/dL', 7, 20), p('Serum creatinine', 'mg/dL', 0.5, 1.3, 'M 0.7 - 1.3; F 0.5 - 1.1'),
  p('Uric acid', 'mg/dL', 2.4, 7.2, 'M 3.4 - 7.2; F 2.4 - 6.0'), p('Sodium', 'mmol/L', 135, 145), p('Potassium', 'mmol/L', 3.5, 5.1), p('Chloride', 'mmol/L', 98, 107),
  p('Calcium', 'mg/dL', 8.6, 10.2), p('Phosphorus', 'mg/dL', 2.5, 4.5), p('eGFR', 'mL/min/1.73m²', 90, null, '≥ 90'),
];
const ELECTROLYTES = [p('Sodium', 'mmol/L', 135, 145), p('Potassium', 'mmol/L', 3.5, 5.1), p('Chloride', 'mmol/L', 98, 107), p('Bicarbonate', 'mmol/L', 22, 29)];
const THYROID = [p('T3 (total)', 'ng/dL', 80, 200), p('T4 (total)', 'µg/dL', 5.1, 14.1), p('TSH', 'µIU/mL', 0.27, 4.2)];
const FREE_THYROID = [p('Free T3', 'pg/mL', 2, 4.4), p('Free T4', 'ng/dL', 0.93, 1.7), p('TSH', 'µIU/mL', 0.27, 4.2)];
const URINE_ROUTINE = [
  t('Colour', 'Pale yellow'), t('Appearance', 'Clear'), p('Specific gravity', null, 1.005, 1.03), p('pH', null, 4.5, 8),
  t('Protein', 'Nil'), t('Glucose', 'Nil'), t('Ketone bodies', 'Negative'), t('Bilirubin', 'Negative'), t('Urobilinogen', 'Normal'),
  t('Blood', 'Negative'), t('Nitrite', 'Negative'), t('Leucocyte esterase', 'Negative'),
  p('Pus cells', '/hpf', 0, 5), p('Epithelial cells', '/hpf', 0, 5), p('RBCs', '/hpf', 0, 2), t('Casts', 'Nil'), t('Crystals', 'Nil'), t('Bacteria', 'Nil'),
];
const STOOL_ROUTINE = [
  t('Colour', 'Brown'), t('Consistency', 'Formed'), t('Mucus', 'Absent'), t('Blood', 'Absent'), t('Reaction (pH)', 'Alkaline'),
  t('Occult blood', 'Negative'), p('Pus cells', '/hpf', 0, 2), p('RBCs', '/hpf', 0, 0), t('Ova', 'Not seen'), t('Cysts', 'Not seen'), t('Trophozoites', 'Not seen'),
];
const CULTURE = [t('Organism isolated', 'No growth'), t('Colony count'), t('Antibiotic sensitivity'), t('Remarks')];
const ABG = [
  p('pH', null, 7.35, 7.45), p('pCO2', 'mmHg', 35, 45), p('pO2', 'mmHg', 80, 100), p('HCO3', 'mmol/L', 22, 26), p('Base excess', 'mmol/L', -2, 2),
  p('SaO2', '%', 95, 100), p('Lactate', 'mmol/L', 0.5, 2.2), p('Sodium', 'mmol/L', 135, 145), p('Potassium', 'mmol/L', 3.5, 5.1),
];
const FLUID = [t('Appearance', 'Clear'), p('Total cell count', 'cells/µL', null, null), p('Neutrophils', '%', null, null), p('Lymphocytes', '%', null, null), p('Protein', 'g/dL', null, null), p('Glucose', 'mg/dL', null, null), p('LDH', 'U/L', null, null), t('Gram stain'), t('AFB stain')];
const COAG = [p('Prothrombin time (PT)', 'seconds', 11, 13.5), p('Control', 'seconds', null, null), p('INR', null, 0.8, 1.2)];

export const LAB_CATALOG: CatalogTest[] = [
  // ---------------- Haematology ----------------
  test('CBC', 'Complete Blood Count', 'Haematology', 350, 6, CBC),
  test('HB', 'Haemoglobin', 'Haematology', 100, 4, [CBC[0]]),
  test('CBC-ESR', 'CBC with ESR', 'Haematology', 450, 6, [...CBC, p('ESR', 'mm/hr', 0, 20, 'M 0 - 15; F 0 - 20')]),
  test('ESR', 'Erythrocyte Sedimentation Rate (ESR)', 'Haematology', 100, 4, [p('ESR', 'mm/hr', 0, 20, 'M 0 - 15; F 0 - 20')]),
  test('PLT', 'Platelet Count', 'Haematology', 150, 4, [p('Platelet count', 'lakh/µL', 1.5, 4.1)]),
  test('TC-DC', 'Total & Differential Count', 'Haematology', 200, 4, CBC.slice(7, 13)),
  test('AEC', 'Absolute Eosinophil Count', 'Haematology', 200, 6, [p('Absolute eosinophil count', 'cells/µL', 40, 440)]),
  test('RETIC', 'Reticulocyte Count', 'Haematology', 250, 12, [p('Reticulocyte count', '%', 0.5, 2.5)]),
  test('PS', 'Peripheral Smear Study', 'Haematology', 300, 24, [t('RBC morphology'), t('WBC morphology'), t('Platelets'), t('Parasites', 'Not seen'), t('Impression')]),
  test('MP-SMEAR', 'Malaria Parasite (Smear)', 'Haematology', 200, 4, [t('Malaria parasite', 'Not seen'), t('Species')]),
  test('MP-RDT', 'Malaria Antigen (Rapid, Pf/Pv)', 'Haematology', 450, 2, [t('P. falciparum antigen', 'Negative'), t('P. vivax antigen', 'Negative')]),
  test('BT-CT', 'Bleeding Time & Clotting Time', 'Haematology', 150, 2, [p('Bleeding time', 'minutes', 1, 5), p('Clotting time', 'minutes', 4, 9)]),
  test('PT-INR', 'Prothrombin Time with INR', 'Coagulation', 400, 6, COAG),
  test('APTT', 'Activated Partial Thromboplastin Time (aPTT)', 'Coagulation', 500, 6, [p('aPTT', 'seconds', 25, 35), p('Control', 'seconds', null, null)]),
  test('COAG-PROFILE', 'Coagulation Profile (PT, INR, aPTT)', 'Coagulation', 850, 6, [...COAG, p('aPTT', 'seconds', 25, 35)]),
  test('FIBRINOGEN', 'Fibrinogen', 'Coagulation', 800, 12, [p('Fibrinogen', 'mg/dL', 200, 400)]),
  test('D-DIMER', 'D-Dimer', 'Coagulation', 1200, 6, [p('D-Dimer', 'µg/mL FEU', null, 0.5, '< 0.5')]),
  test('SICKLING', 'Sickling Test', 'Haematology', 250, 24, [t('Sickling', 'Negative')]),
  test('HB-ELECTRO', 'Haemoglobin Electrophoresis (HPLC)', 'Haematology', 1200, 72, [p('HbA', '%', 95, 98), p('HbA2', '%', 2, 3.5), p('HbF', '%', 0, 2), t('Abnormal haemoglobin', 'Not detected'), t('Interpretation')]),
  test('G6PD', 'G6PD (Quantitative)', 'Haematology', 800, 24, [p('G6PD', 'U/g Hb', 6.4, 18.7)]),
  test('ABO-RH', 'Blood Group & Rh Type', 'Blood Bank', 150, 2, [t('ABO group'), t('Rh (D) type')]),
  test('COOMBS-D', 'Direct Coombs Test (DCT)', 'Blood Bank', 400, 6, [t('Direct Coombs test', 'Negative')]),
  test('COOMBS-I', 'Indirect Coombs Test (ICT)', 'Blood Bank', 500, 6, [t('Indirect Coombs test', 'Negative')]),
  test('CROSSMATCH', 'Blood Crossmatch', 'Blood Bank', 400, 2, [t('Crossmatch result', 'Compatible'), t('Units crossmatched')]),

  // ---------------- Diabetes ----------------
  test('FBS', 'Fasting Blood Sugar', 'Diabetes', 80, 2, [p('Fasting glucose', 'mg/dL', 70, 100, '70 - 100')]),
  test('PPBS', 'Post-Prandial Blood Sugar (2 hr)', 'Diabetes', 80, 2, [p('Post-prandial glucose', 'mg/dL', 70, 140, '< 140')]),
  test('RBS', 'Random Blood Sugar', 'Diabetes', 80, 1, [p('Random glucose', 'mg/dL', 70, 140, '70 - 140')]),
  test('FBS-PPBS', 'Fasting & Post-Prandial Blood Sugar', 'Diabetes', 150, 4, [p('Fasting glucose', 'mg/dL', 70, 100), p('Post-prandial glucose', 'mg/dL', 70, 140)]),
  test('HBA1C', 'Glycated Haemoglobin (HbA1c)', 'Diabetes', 500, 6, [p('HbA1c', '%', 4, 5.6, 'Normal < 5.7; Prediabetes 5.7 - 6.4; Diabetes ≥ 6.5'), p('Estimated average glucose', 'mg/dL', null, 117)]),
  test('GTT', 'Glucose Tolerance Test (75 g OGTT)', 'Diabetes', 300, 4, [p('Fasting glucose', 'mg/dL', 70, 100), p('1 hour glucose', 'mg/dL', null, 180), p('2 hour glucose', 'mg/dL', null, 140)]),
  test('GCT', 'Glucose Challenge Test (Pregnancy, 50 g)', 'Diabetes', 150, 2, [p('1 hour glucose', 'mg/dL', null, 140, '< 140')]),
  test('INSULIN-F', 'Insulin (Fasting)', 'Diabetes', 800, 24, [p('Fasting insulin', 'µIU/mL', 2.6, 24.9)]),
  test('C-PEPTIDE', 'C-Peptide', 'Diabetes', 1200, 24, [p('C-Peptide', 'ng/mL', 1.1, 4.4)]),
  test('MICROALB', 'Urine Microalbumin (ACR)', 'Diabetes', 600, 12, [p('Urine microalbumin', 'mg/L', null, 30), p('Urine creatinine', 'mg/dL', null, null), p('Albumin / creatinine ratio', 'mg/g', null, 30, '< 30')]),

  // ---------------- Biochemistry: profiles ----------------
  test('LFT', 'Liver Function Test', 'Biochemistry', 600, 6, LFT),
  test('RFT', 'Renal Function Test', 'Biochemistry', 600, 6, RFT),
  test('KFT-MINI', 'Urea & Creatinine', 'Biochemistry', 250, 4, [RFT[0], RFT[2]]),
  test('LIPID', 'Lipid Profile', 'Biochemistry', 500, 6, LIPID),
  test('ELECTRO', 'Serum Electrolytes (Na, K, Cl)', 'Biochemistry', 400, 4, ELECTROLYTES.slice(0, 3)),
  test('ELECTRO-BICARB', 'Serum Electrolytes with Bicarbonate', 'Biochemistry', 500, 4, ELECTROLYTES),
  test('BMP', 'Basic Metabolic Panel', 'Biochemistry', 700, 6, [p('Glucose', 'mg/dL', 70, 140), RFT[0], RFT[2], ...ELECTROLYTES, RFT[7]]),
  test('CMP', 'Comprehensive Metabolic Panel', 'Biochemistry', 1100, 6, [p('Glucose', 'mg/dL', 70, 140), RFT[0], RFT[2], ...ELECTROLYTES, RFT[7], ...LFT.slice(0, 1), LFT[3], LFT[4], LFT[5], LFT[7], LFT[8]]),
  test('PANCREAS', 'Amylase & Lipase', 'Biochemistry', 900, 6, [p('Amylase', 'U/L', 28, 100), p('Lipase', 'U/L', 13, 60)]),
  test('BONE', 'Bone Profile (Calcium, Phosphorus, ALP)', 'Biochemistry', 450, 6, [RFT[7], RFT[8], LFT[5]]),
  // Single analytes
  test('UREA', 'Blood Urea', 'Biochemistry', 120, 4, [RFT[0]]),
  test('CREAT', 'Serum Creatinine', 'Biochemistry', 150, 4, [RFT[2]]),
  test('URIC', 'Serum Uric Acid', 'Biochemistry', 150, 4, [RFT[3]]),
  test('BILI', 'Serum Bilirubin (Total, Direct, Indirect)', 'Biochemistry', 200, 4, LFT.slice(0, 3)),
  test('SGOT', 'SGOT (AST)', 'Biochemistry', 150, 4, [LFT[3]]),
  test('SGPT', 'SGPT (ALT)', 'Biochemistry', 150, 4, [LFT[4]]),
  test('ALP', 'Alkaline Phosphatase', 'Biochemistry', 150, 4, [LFT[5]]),
  test('GGT', 'Gamma GT (GGT)', 'Biochemistry', 250, 4, [LFT[6]]),
  test('PROTEIN', 'Total Protein, Albumin & Globulin', 'Biochemistry', 250, 4, LFT.slice(7)),
  test('ALBUMIN', 'Serum Albumin', 'Biochemistry', 150, 4, [LFT[8]]),
  test('CALCIUM', 'Serum Calcium', 'Biochemistry', 150, 4, [RFT[7]]),
  test('ICA', 'Ionised Calcium', 'Biochemistry', 350, 4, [p('Ionised calcium', 'mmol/L', 1.12, 1.32)]),
  test('PHOS', 'Serum Phosphorus', 'Biochemistry', 150, 4, [RFT[8]]),
  test('MG', 'Serum Magnesium', 'Biochemistry', 300, 4, [p('Magnesium', 'mg/dL', 1.6, 2.6)]),
  test('NA', 'Serum Sodium', 'Biochemistry', 150, 2, [ELECTROLYTES[0]]),
  test('K', 'Serum Potassium', 'Biochemistry', 150, 2, [ELECTROLYTES[1]]),
  test('AMYLASE', 'Serum Amylase', 'Biochemistry', 450, 4, [p('Amylase', 'U/L', 28, 100)]),
  test('LIPASE', 'Serum Lipase', 'Biochemistry', 550, 4, [p('Lipase', 'U/L', 13, 60)]),
  test('LDH', 'Lactate Dehydrogenase (LDH)', 'Biochemistry', 400, 6, [p('LDH', 'U/L', 135, 225)]),
  test('CPK', 'Creatine Kinase (CPK) Total', 'Biochemistry', 450, 6, [p('CPK total', 'U/L', 26, 190)]),
  test('AMMONIA', 'Serum Ammonia', 'Biochemistry', 900, 4, [p('Ammonia', 'µmol/L', 11, 51)]),
  test('LACTATE', 'Serum Lactate', 'Biochemistry', 600, 2, [p('Lactate', 'mmol/L', 0.5, 2.2)]),
  test('OSMO', 'Serum Osmolality', 'Biochemistry', 600, 6, [p('Osmolality', 'mOsm/kg', 275, 295)]),
  test('ABG', 'Arterial Blood Gas (ABG)', 'Critical Care', 1200, 1, ABG),
  test('VBG', 'Venous Blood Gas (VBG)', 'Critical Care', 900, 1, [p('pH', null, 7.31, 7.41), p('pCO2', 'mmHg', 41, 51), p('HCO3', 'mmol/L', 22, 29), p('Lactate', 'mmol/L', 0.5, 2.2)]),

  // ---------------- Iron, vitamins ----------------
  test('IRON', 'Iron Studies (Iron, TIBC, Transferrin saturation)', 'Biochemistry', 700, 12, [p('Serum iron', 'µg/dL', 50, 170, 'M 65 - 175; F 50 - 170'), p('TIBC', 'µg/dL', 250, 450), p('Transferrin saturation', '%', 20, 50)]),
  test('FERRITIN', 'Serum Ferritin', 'Biochemistry', 700, 12, [p('Ferritin', 'ng/mL', 13, 400, 'M 30 - 400; F 13 - 150')]),
  test('VIT-D', 'Vitamin D (25-OH)', 'Vitamins', 1200, 24, [p('25-OH Vitamin D', 'ng/mL', 30, 100, 'Deficient < 20; Insufficient 20 - 29; Sufficient 30 - 100')]),
  test('VIT-B12', 'Vitamin B12', 'Vitamins', 900, 24, [p('Vitamin B12', 'pg/mL', 197, 771)]),
  test('FOLATE', 'Folic Acid (Serum Folate)', 'Vitamins', 900, 24, [p('Folate', 'ng/mL', 3.9, 26.8)]),

  // ---------------- Thyroid & hormones ----------------
  test('TFT', 'Thyroid Profile (T3, T4, TSH)', 'Thyroid', 500, 12, THYROID),
  test('FTFT', 'Free Thyroid Profile (FT3, FT4, TSH)', 'Thyroid', 650, 12, FREE_THYROID),
  test('TSH', 'TSH', 'Thyroid', 300, 12, [THYROID[2]]),
  test('FT4', 'Free T4', 'Thyroid', 350, 12, [FREE_THYROID[1]]),
  test('ANTI-TPO', 'Anti-TPO Antibodies', 'Thyroid', 1100, 24, [p('Anti-TPO', 'IU/mL', null, 34, '< 34')]),
  test('PRL', 'Prolactin', 'Hormones', 600, 24, [p('Prolactin', 'ng/mL', 4, 23, 'M 4 - 15; F 4.8 - 23.3')]),
  test('LH', 'Luteinising Hormone (LH)', 'Hormones', 600, 24, [p('LH', 'mIU/mL', null, null, 'Varies with cycle phase')]),
  test('FSH', 'Follicle Stimulating Hormone (FSH)', 'Hormones', 600, 24, [p('FSH', 'mIU/mL', null, null, 'Varies with cycle phase')]),
  test('LH-FSH-PRL', 'LH, FSH & Prolactin', 'Hormones', 1500, 24, [p('LH', 'mIU/mL', null, null, 'Varies with cycle phase'), p('FSH', 'mIU/mL', null, null, 'Varies with cycle phase'), p('Prolactin', 'ng/mL', 4, 23)]),
  test('E2', 'Estradiol (E2)', 'Hormones', 700, 24, [p('Estradiol', 'pg/mL', null, null, 'Varies with cycle phase')]),
  test('PROG', 'Progesterone', 'Hormones', 700, 24, [p('Progesterone', 'ng/mL', null, null, 'Varies with cycle phase')]),
  test('TESTO', 'Testosterone (Total)', 'Hormones', 800, 24, [p('Testosterone', 'ng/dL', 249, 836, 'M 249 - 836; F 8 - 48')]),
  test('AMH', 'Anti-Mullerian Hormone (AMH)', 'Hormones', 1800, 48, [p('AMH', 'ng/mL', 1, 4, 'Age-dependent')]),
  test('CORTISOL', 'Cortisol (Morning)', 'Hormones', 700, 24, [p('Cortisol (8 AM)', 'µg/dL', 6.2, 19.4)]),
  test('PTH', 'Parathyroid Hormone (Intact PTH)', 'Hormones', 1300, 24, [p('PTH', 'pg/mL', 15, 65)]),
  test('BHCG', 'Beta hCG (Quantitative)', 'Hormones', 700, 6, [p('Beta hCG', 'mIU/mL', null, 5, 'Non-pregnant < 5')]),
  test('UPT', 'Urine Pregnancy Test', 'Clinical Pathology', 100, 1, [t('Urine pregnancy test', 'Negative')]),

  // ---------------- Cardiac ----------------
  test('TROP-I', 'Troponin I', 'Cardiac', 900, 2, [p('Troponin I', 'ng/mL', null, 0.04, '< 0.04')]),
  test('TROP-T', 'Troponin T (hs)', 'Cardiac', 1100, 2, [p('hs-Troponin T', 'ng/L', null, 14, '< 14')]),
  test('CKMB', 'CK-MB', 'Cardiac', 600, 4, [p('CK-MB', 'U/L', null, 25, '< 25')]),
  test('CARDIAC', 'Cardiac Profile (Trop I, CK-MB, CPK, LDH)', 'Cardiac', 1800, 4, [p('Troponin I', 'ng/mL', null, 0.04), p('CK-MB', 'U/L', null, 25), p('CPK total', 'U/L', 26, 190), p('LDH', 'U/L', 135, 225)]),
  test('NTPROBNP', 'NT-proBNP', 'Cardiac', 2200, 6, [p('NT-proBNP', 'pg/mL', null, 125, '< 125 (age < 75)')]),
  test('HSCRP', 'hs-CRP', 'Cardiac', 600, 12, [p('hs-CRP', 'mg/L', null, 1, 'Low risk < 1; Average 1 - 3; High > 3')]),
  test('HOMOCYS', 'Homocysteine', 'Cardiac', 1100, 24, [p('Homocysteine', 'µmol/L', 5, 15)]),

  // ---------------- Inflammation ----------------
  test('CRP', 'C-Reactive Protein (CRP)', 'Immunology', 400, 4, [p('CRP', 'mg/L', null, 6, '< 6')]),
  test('PCT', 'Procalcitonin', 'Immunology', 1800, 6, [p('Procalcitonin', 'ng/mL', null, 0.5, '< 0.5')]),
  test('RA', 'Rheumatoid Factor (RA)', 'Immunology', 400, 6, [p('RA factor', 'IU/mL', null, 14, '< 14')]),
  test('ASO', 'ASO Titre', 'Immunology', 450, 6, [p('ASO', 'IU/mL', null, 200, '< 200')]),
  test('ANA', 'ANA (IFA)', 'Immunology', 1200, 48, [t('ANA', 'Negative'), t('Pattern'), t('Titre')]),
  test('ANA-ELISA', 'ANA (ELISA)', 'Immunology', 900, 24, [p('ANA', 'index', null, 1, '< 1.0 Negative')]),
  test('ANTI-CCP', 'Anti-CCP Antibodies', 'Immunology', 1400, 24, [p('Anti-CCP', 'U/mL', null, 17, '< 17')]),
  test('ANTI-DSDNA', 'Anti-dsDNA', 'Immunology', 1400, 48, [p('Anti-dsDNA', 'IU/mL', null, 25, '< 25')]),
  test('HLA-B27', 'HLA-B27', 'Immunology', 2200, 72, [t('HLA-B27', 'Negative')]),
  test('C3-C4', 'Complement C3 & C4', 'Immunology', 1400, 24, [p('C3', 'mg/dL', 90, 180), p('C4', 'mg/dL', 10, 40)]),
  test('IGE', 'Total IgE', 'Immunology', 800, 24, [p('Total IgE', 'IU/mL', null, 100, '< 100')]),

  // ---------------- Infectious disease / serology ----------------
  test('WIDAL', 'Widal Test (Slide)', 'Serology', 200, 4, [t('S. Typhi O', '< 1:80'), t('S. Typhi H', '< 1:160'), t('S. Paratyphi AH', '< 1:160'), t('S. Paratyphi BH', '< 1:160')]),
  test('TYPHIDOT', 'Typhoid IgM (Rapid)', 'Serology', 600, 2, [t('Typhoid IgM', 'Negative')]),
  test('DENGUE-NS1', 'Dengue NS1 Antigen', 'Serology', 600, 4, [t('Dengue NS1 antigen', 'Negative')]),
  test('DENGUE-IGG-IGM', 'Dengue IgG & IgM', 'Serology', 900, 6, [t('Dengue IgM', 'Negative'), t('Dengue IgG', 'Negative')]),
  test('DENGUE-PANEL', 'Dengue Panel (NS1, IgM, IgG)', 'Serology', 1300, 6, [t('Dengue NS1 antigen', 'Negative'), t('Dengue IgM', 'Negative'), t('Dengue IgG', 'Negative')]),
  test('CHIK-IGM', 'Chikungunya IgM', 'Serology', 900, 12, [t('Chikungunya IgM', 'Negative')]),
  test('LEPTO-IGM', 'Leptospira IgM', 'Serology', 900, 12, [t('Leptospira IgM', 'Negative')]),
  test('SCRUB-IGM', 'Scrub Typhus IgM', 'Serology', 1000, 12, [t('Scrub typhus IgM', 'Negative')]),
  test('HIV', 'HIV 1 & 2 Antibodies', 'Serology', 400, 4, [t('HIV 1 & 2 antibodies', 'Non-reactive')]),
  test('HBSAG', 'HBsAg (Hepatitis B)', 'Serology', 350, 4, [t('HBsAg', 'Non-reactive')]),
  test('HCV', 'Anti-HCV (Hepatitis C)', 'Serology', 600, 4, [t('Anti-HCV', 'Non-reactive')]),
  test('VDRL', 'VDRL (Syphilis)', 'Serology', 200, 4, [t('VDRL', 'Non-reactive'), t('Titre')]),
  test('VIRAL-MARKERS', 'Viral Markers (HIV, HBsAg, HCV, VDRL)', 'Serology', 1200, 6, [t('HIV 1 & 2 antibodies', 'Non-reactive'), t('HBsAg', 'Non-reactive'), t('Anti-HCV', 'Non-reactive'), t('VDRL', 'Non-reactive')]),
  test('HAV-IGM', 'Hepatitis A IgM', 'Serology', 900, 12, [t('HAV IgM', 'Negative')]),
  test('HEV-IGM', 'Hepatitis E IgM', 'Serology', 1000, 12, [t('HEV IgM', 'Negative')]),
  test('HBV-PROFILE', 'Hepatitis B Profile (Anti-HBs, HBeAg, Anti-HBc)', 'Serology', 2200, 24, [t('Anti-HBs'), t('HBeAg', 'Negative'), t('Anti-HBc total', 'Negative')]),
  test('TORCH', 'TORCH Panel (IgG & IgM)', 'Serology', 2500, 48, [t('Toxoplasma IgG'), t('Toxoplasma IgM', 'Negative'), t('Rubella IgG'), t('Rubella IgM', 'Negative'), t('CMV IgG'), t('CMV IgM', 'Negative'), t('HSV 1&2 IgG'), t('HSV 1&2 IgM', 'Negative')]),
  test('H-PYLORI', 'H. pylori Antibody', 'Serology', 900, 24, [t('H. pylori IgG', 'Negative')]),
  test('COVID-RAT', 'COVID-19 Rapid Antigen', 'Serology', 300, 1, [t('SARS-CoV-2 antigen', 'Negative')]),
  test('COVID-RTPCR', 'COVID-19 RT-PCR', 'Molecular', 700, 24, [t('SARS-CoV-2 RNA', 'Not detected'), t('Ct value')]),
  test('MANTOUX', 'Mantoux Test (TST)', 'Serology', 200, 72, [p('Induration', 'mm', null, 10, '< 10 mm Negative')]),
  test('TB-GOLD', 'TB Interferon Gamma Release Assay (IGRA)', 'Serology', 2500, 72, [t('IGRA result', 'Negative')]),
  test('CBNAAT', 'TB GeneXpert (CBNAAT)', 'Molecular', 2500, 24, [t('MTB', 'Not detected'), t('Rifampicin resistance')]),

  // ---------------- Clinical pathology: urine, stool, fluids ----------------
  test('URINE-RE', 'Urine Routine & Microscopy', 'Clinical Pathology', 150, 2, URINE_ROUTINE),
  test('URINE-SUGAR', 'Urine Sugar', 'Clinical Pathology', 60, 1, [t('Urine sugar', 'Nil')]),
  test('URINE-ALB', 'Urine Albumin', 'Clinical Pathology', 60, 1, [t('Urine albumin', 'Nil')]),
  test('URINE-KETONE', 'Urine Ketone Bodies', 'Clinical Pathology', 80, 1, [t('Ketone bodies', 'Negative')]),
  test('URINE-BSBP', 'Urine Bile Salts & Bile Pigments', 'Clinical Pathology', 100, 2, [t('Bile salts', 'Negative'), t('Bile pigments', 'Negative')]),
  test('URINE-24P', '24-hour Urine Protein', 'Clinical Pathology', 400, 24, [p('Urine volume', 'mL/24 hr', null, null), p('Urine protein', 'mg/24 hr', null, 150, '< 150')]),
  test('URINE-PCR', 'Urine Protein / Creatinine Ratio', 'Clinical Pathology', 400, 12, [p('Urine protein', 'mg/dL', null, null), p('Urine creatinine', 'mg/dL', null, null), p('Protein / creatinine ratio', 'mg/mg', null, 0.2, '< 0.2')]),
  test('URINE-ELECTRO', 'Urine Electrolytes', 'Clinical Pathology', 500, 6, [p('Urine sodium', 'mmol/L', null, null), p('Urine potassium', 'mmol/L', null, null), p('Urine chloride', 'mmol/L', null, null)]),
  test('STOOL-RE', 'Stool Routine & Microscopy', 'Clinical Pathology', 150, 4, STOOL_ROUTINE),
  test('STOOL-OB', 'Stool Occult Blood', 'Clinical Pathology', 150, 4, [t('Occult blood', 'Negative')]),
  test('STOOL-RS', 'Stool Reducing Substances', 'Clinical Pathology', 150, 4, [t('Reducing substances', 'Negative')]),
  test('SEMEN', 'Semen Analysis', 'Clinical Pathology', 500, 6, [p('Volume', 'mL', 1.5, null, '≥ 1.5'), p('Sperm count', 'million/mL', 15, null, '≥ 15'), p('Total motility', '%', 40, null, '≥ 40'), p('Progressive motility', '%', 32, null, '≥ 32'), p('Normal morphology', '%', 4, null, '≥ 4'), p('pH', null, 7.2, 8), t('Liquefaction time', '< 60 min'), p('Pus cells', '/hpf', null, 5)]),
  test('CSF', 'CSF Analysis', 'Body Fluids', 900, 6, [t('Appearance', 'Clear, colourless'), p('Total cell count', 'cells/µL', 0, 5), p('Lymphocytes', '%', null, null), p('Neutrophils', '%', null, null), p('Protein', 'mg/dL', 15, 45), p('Glucose', 'mg/dL', 40, 70), p('Chloride', 'mmol/L', 118, 132), t('Gram stain'), t('AFB stain')]),
  test('PLEURAL', 'Pleural Fluid Analysis', 'Body Fluids', 900, 6, FLUID),
  test('ASCITIC', 'Ascitic Fluid Analysis', 'Body Fluids', 900, 6, [...FLUID, p('SAAG', 'g/dL', null, null)]),
  test('SYNOVIAL', 'Synovial Fluid Analysis', 'Body Fluids', 900, 6, [...FLUID, t('Crystals', 'Not seen')]),

  // ---------------- Microbiology ----------------
  test('URINE-CS', 'Urine Culture & Sensitivity', 'Microbiology', 600, 72, CULTURE),
  test('BLOOD-CS', 'Blood Culture & Sensitivity', 'Microbiology', 900, 120, CULTURE),
  test('SPUTUM-CS', 'Sputum Culture & Sensitivity', 'Microbiology', 650, 72, CULTURE),
  test('PUS-CS', 'Pus / Wound Culture & Sensitivity', 'Microbiology', 650, 72, CULTURE),
  test('STOOL-CS', 'Stool Culture & Sensitivity', 'Microbiology', 650, 72, CULTURE),
  test('THROAT-CS', 'Throat Swab Culture', 'Microbiology', 600, 72, CULTURE),
  test('FLUID-CS', 'Body Fluid Culture & Sensitivity', 'Microbiology', 800, 72, CULTURE),
  test('GRAM', 'Gram Stain', 'Microbiology', 200, 4, [t('Gram stain findings')]),
  test('AFB', 'Sputum AFB (ZN Stain)', 'Microbiology', 200, 24, [t('AFB', 'Not seen'), t('Grade')]),
  test('KOH', 'KOH Mount (Fungus)', 'Microbiology', 200, 4, [t('Fungal elements', 'Not seen')]),

  // ---------------- Tumour markers ----------------
  test('PSA', 'PSA (Total)', 'Tumour Markers', 700, 24, [p('Total PSA', 'ng/mL', null, 4, '< 4.0')]),
  test('CEA', 'CEA', 'Tumour Markers', 800, 24, [p('CEA', 'ng/mL', null, 5, '< 5.0 (smokers < 6.5)')]),
  test('AFP', 'Alpha Fetoprotein (AFP)', 'Tumour Markers', 800, 24, [p('AFP', 'ng/mL', null, 8, '< 8.0')]),
  test('CA125', 'CA-125', 'Tumour Markers', 1000, 24, [p('CA-125', 'U/mL', null, 35, '< 35')]),
  test('CA199', 'CA 19-9', 'Tumour Markers', 1100, 24, [p('CA 19-9', 'U/mL', null, 37, '< 37')]),
  test('CA153', 'CA 15-3', 'Tumour Markers', 1100, 24, [p('CA 15-3', 'U/mL', null, 30, '< 30')]),

  // ---------------- Drug levels & toxicology ----------------
  test('DIGOXIN', 'Digoxin Level', 'Drug Levels', 1100, 12, [p('Digoxin', 'ng/mL', 0.8, 2)]),
  test('PHENYTOIN', 'Phenytoin Level', 'Drug Levels', 1100, 12, [p('Phenytoin', 'µg/mL', 10, 20)]),
  test('VALPROATE', 'Valproic Acid Level', 'Drug Levels', 1100, 12, [p('Valproic acid', 'µg/mL', 50, 100)]),
  test('CARBAMAZ', 'Carbamazepine Level', 'Drug Levels', 1100, 12, [p('Carbamazepine', 'µg/mL', 4, 12)]),
  test('LITHIUM', 'Lithium Level', 'Drug Levels', 800, 12, [p('Lithium', 'mmol/L', 0.6, 1.2)]),
  test('CHE', 'Serum Cholinesterase', 'Toxicology', 900, 6, [p('Cholinesterase', 'U/L', 5320, 12920)]),

  // ---------------- Health packages ----------------
  test('MASTER-BASIC', 'Basic Health Check (CBC, FBS, Lipid, LFT, RFT, Urine)', 'Health Packages', 1800, 12,
    [...CBC.slice(0, 1), CBC[7], CBC[13], p('Fasting glucose', 'mg/dL', 70, 100), ...LIPID.slice(0, 4), LFT[0], LFT[3], LFT[4], RFT[0], RFT[2], RFT[3], t('Urine protein', 'Nil'), t('Urine glucose', 'Nil')]),
  test('DIABETIC-PROFILE', 'Diabetic Profile (FBS, PPBS, HbA1c, Creatinine, Urine microalbumin)', 'Health Packages', 1100, 12,
    [p('Fasting glucose', 'mg/dL', 70, 100), p('Post-prandial glucose', 'mg/dL', 70, 140), p('HbA1c', '%', 4, 5.6), RFT[2], p('Urine microalbumin', 'mg/L', null, 30)]),
  test('ANC-PROFILE', 'Antenatal Profile (CBC, Blood group, RBS, Viral markers, Urine, TSH)', 'Health Packages', 1800, 12,
    [CBC[0], CBC[7], CBC[13], t('ABO group'), t('Rh (D) type'), p('Random glucose', 'mg/dL', 70, 140), t('HIV 1 & 2 antibodies', 'Non-reactive'), t('HBsAg', 'Non-reactive'), t('Anti-HCV', 'Non-reactive'), t('VDRL', 'Non-reactive'), t('Urine protein', 'Nil'), t('Urine glucose', 'Nil'), THYROID[2]]),
  test('FEVER-PANEL', 'Fever Panel (CBC, MP, Widal, Dengue NS1, Urine)', 'Health Packages', 1300, 6,
    [CBC[0], CBC[7], CBC[13], t('Malaria parasite', 'Not seen'), t('S. Typhi O', '< 1:80'), t('S. Typhi H', '< 1:160'), t('Dengue NS1 antigen', 'Negative'), p('Urine pus cells', '/hpf', 0, 5)]),
  test('PRE-OP', 'Pre-operative Profile (CBC, BT/CT, PT-INR, RBS, Creatinine, Viral markers, Blood group)', 'Health Packages', 1800, 6,
    [CBC[0], CBC[7], CBC[13], p('Bleeding time', 'minutes', 1, 5), p('Clotting time', 'minutes', 4, 9), p('PT', 'seconds', 11, 13.5), p('INR', null, 0.8, 1.2), p('Random glucose', 'mg/dL', 70, 140), RFT[2], t('HIV 1 & 2 antibodies', 'Non-reactive'), t('HBsAg', 'Non-reactive'), t('Anti-HCV', 'Non-reactive'), t('ABO group'), t('Rh (D) type')]),
];
