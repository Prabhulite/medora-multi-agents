import { createHash } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Starter medicine catalog so doctors can prescribe from day one: commonly used OPD and ward medicines by generic
 * name and strength, in every common form. Pharmacy staff can add brands or deactivate items afterwards.
 * Codes are derived from name + strength + form, and INSERT IGNORE keeps any medicine already present untouched,
 * so running this on a database that already has a catalog adds only what is missing.
 */
type Row = [generic: string, strength: string, form: string];

const UNIT: Record<string, string> = {
  tablet: 'tab', capsule: 'cap', syrup: 'bottle', suspension: 'bottle', drops: 'bottle', injection: 'vial', infusion: 'bag',
  ointment: 'tube', cream: 'tube', gel: 'tube', lotion: 'bottle', inhaler: 'inhaler', respules: 'respule', sachet: 'sachet',
  spray: 'bottle', suppository: 'supp', solution: 'bottle', powder: 'pack', 'eye drops': 'bottle', 'ear drops': 'bottle', 'nasal drops': 'bottle',
};

const MEDICINES: Row[] = [
  // Pain, fever, inflammation
  ['Paracetamol', '500 mg', 'tablet'], ['Paracetamol', '650 mg', 'tablet'], ['Paracetamol', '120 mg/5 ml', 'syrup'], ['Paracetamol', '250 mg/5 ml', 'syrup'],
  ['Paracetamol', '100 mg/ml', 'drops'], ['Paracetamol', '1 g/100 ml', 'infusion'], ['Ibuprofen', '400 mg', 'tablet'], ['Ibuprofen', '100 mg/5 ml', 'suspension'],
  ['Ibuprofen + Paracetamol', '400 mg + 325 mg', 'tablet'], ['Diclofenac Sodium', '50 mg', 'tablet'], ['Diclofenac Sodium', '75 mg/ml', 'injection'],
  ['Diclofenac', '1%', 'gel'], ['Aceclofenac', '100 mg', 'tablet'], ['Aceclofenac + Paracetamol', '100 mg + 325 mg', 'tablet'],
  ['Aceclofenac + Paracetamol + Serratiopeptidase', '100 mg + 325 mg + 15 mg', 'tablet'], ['Mefenamic Acid', '250 mg', 'tablet'], ['Mefenamic Acid', '500 mg', 'tablet'],
  ['Naproxen', '250 mg', 'tablet'], ['Etoricoxib', '90 mg', 'tablet'], ['Tramadol', '50 mg', 'capsule'], ['Tramadol', '50 mg/ml', 'injection'],
  ['Tramadol + Paracetamol', '37.5 mg + 325 mg', 'tablet'], ['Ketorolac', '10 mg', 'tablet'], ['Ketorolac', '30 mg/ml', 'injection'],
  ['Thiocolchicoside', '4 mg', 'capsule'], ['Chlorzoxazone + Paracetamol', '250 mg + 500 mg', 'tablet'], ['Pregabalin', '75 mg', 'capsule'],
  ['Gabapentin', '300 mg', 'capsule'], ['Colchicine', '0.5 mg', 'tablet'], ['Febuxostat', '40 mg', 'tablet'], ['Allopurinol', '100 mg', 'tablet'],
  // Antibiotics
  ['Amoxicillin', '250 mg', 'capsule'], ['Amoxicillin', '500 mg', 'capsule'], ['Amoxicillin', '125 mg/5 ml', 'suspension'],
  ['Amoxicillin + Clavulanic Acid', '625 mg', 'tablet'], ['Amoxicillin + Clavulanic Acid', '1 g', 'tablet'], ['Amoxicillin + Clavulanic Acid', '228.5 mg/5 ml', 'suspension'],
  ['Amoxicillin + Clavulanic Acid', '1.2 g', 'injection'], ['Azithromycin', '250 mg', 'tablet'], ['Azithromycin', '500 mg', 'tablet'], ['Azithromycin', '200 mg/5 ml', 'suspension'],
  ['Clarithromycin', '500 mg', 'tablet'], ['Cefixime', '200 mg', 'tablet'], ['Cefixime', '100 mg/5 ml', 'suspension'], ['Cefuroxime Axetil', '500 mg', 'tablet'],
  ['Cefpodoxime Proxetil', '200 mg', 'tablet'], ['Cefadroxil', '500 mg', 'capsule'], ['Cephalexin', '500 mg', 'capsule'], ['Ceftriaxone', '1 g', 'injection'],
  ['Cefotaxime', '1 g', 'injection'], ['Cefoperazone + Sulbactam', '1.5 g', 'injection'], ['Piperacillin + Tazobactam', '4.5 g', 'injection'],
  ['Meropenem', '1 g', 'injection'], ['Ciprofloxacin', '500 mg', 'tablet'], ['Ciprofloxacin', '200 mg/100 ml', 'infusion'], ['Ofloxacin', '200 mg', 'tablet'],
  ['Ofloxacin + Ornidazole', '200 mg + 500 mg', 'tablet'], ['Levofloxacin', '500 mg', 'tablet'], ['Levofloxacin', '500 mg/100 ml', 'infusion'],
  ['Doxycycline', '100 mg', 'capsule'], ['Metronidazole', '400 mg', 'tablet'], ['Metronidazole', '500 mg/100 ml', 'infusion'], ['Tinidazole', '500 mg', 'tablet'],
  ['Nitrofurantoin', '100 mg', 'capsule'], ['Cotrimoxazole', '960 mg', 'tablet'], ['Linezolid', '600 mg', 'tablet'], ['Amikacin', '500 mg', 'injection'],
  ['Gentamicin', '80 mg', 'injection'], ['Vancomycin', '1 g', 'injection'], ['Clindamycin', '300 mg', 'capsule'], ['Faropenem', '200 mg', 'tablet'],
  // Antifungal, antiviral, antiparasitic, antimalarial
  ['Fluconazole', '150 mg', 'tablet'], ['Itraconazole', '100 mg', 'capsule'], ['Terbinafine', '250 mg', 'tablet'], ['Clotrimazole', '1%', 'cream'],
  ['Ketoconazole', '2%', 'cream'], ['Luliconazole', '1%', 'cream'], ['Acyclovir', '400 mg', 'tablet'], ['Acyclovir', '800 mg', 'tablet'], ['Valacyclovir', '500 mg', 'tablet'],
  ['Oseltamivir', '75 mg', 'capsule'], ['Albendazole', '400 mg', 'tablet'], ['Albendazole', '200 mg/5 ml', 'suspension'], ['Ivermectin', '12 mg', 'tablet'],
  ['Chloroquine', '250 mg', 'tablet'], ['Hydroxychloroquine', '200 mg', 'tablet'], ['Artesunate', '60 mg', 'injection'], ['Artemether + Lumefantrine', '80 mg + 480 mg', 'tablet'],
  ['Primaquine', '7.5 mg', 'tablet'],
  // Stomach and digestion
  ['Pantoprazole', '40 mg', 'tablet'], ['Pantoprazole', '40 mg', 'injection'], ['Pantoprazole + Domperidone', '40 mg + 30 mg', 'capsule'], ['Omeprazole', '20 mg', 'capsule'],
  ['Rabeprazole', '20 mg', 'tablet'], ['Esomeprazole', '40 mg', 'tablet'], ['Famotidine', '20 mg', 'tablet'], ['Ranitidine', '50 mg/2 ml', 'injection'],
  ['Domperidone', '10 mg', 'tablet'], ['Domperidone', '1 mg/ml', 'suspension'], ['Ondansetron', '4 mg', 'tablet'], ['Ondansetron', '2 mg/ml', 'injection'],
  ['Ondansetron', '2 mg/5 ml', 'syrup'], ['Metoclopramide', '10 mg', 'tablet'], ['Metoclopramide', '5 mg/ml', 'injection'], ['Antacid (Aluminium + Magnesium Hydroxide)', '170 ml', 'suspension'],
  ['Sucralfate', '1 g/10 ml', 'suspension'], ['Dicyclomine', '20 mg', 'tablet'], ['Dicyclomine', '10 mg/ml', 'injection'], ['Drotaverine', '40 mg', 'tablet'],
  ['Hyoscine Butylbromide', '10 mg', 'tablet'], ['Hyoscine Butylbromide', '20 mg/ml', 'injection'], ['Loperamide', '2 mg', 'capsule'], ['Racecadotril', '100 mg', 'capsule'],
  ['Oral Rehydration Salts', '21 g', 'sachet'], ['Zinc Sulphate', '20 mg', 'tablet'], ['Lactulose', '10 g/15 ml', 'solution'], ['Bisacodyl', '5 mg', 'tablet'],
  ['Isabgol (Psyllium Husk)', '3.5 g', 'powder'], ['Liquid Paraffin + Milk of Magnesia', '170 ml', 'suspension'], ['Probiotic (Lactic Acid Bacillus)', '60 million spores', 'capsule'],
  ['Saccharomyces Boulardii', '250 mg', 'sachet'], ['Ursodeoxycholic Acid', '300 mg', 'tablet'], ['Simethicone', '40 mg/ml', 'drops'],
  // Allergy, cough and cold, respiratory
  ['Cetirizine', '10 mg', 'tablet'], ['Cetirizine', '5 mg/5 ml', 'syrup'], ['Levocetirizine', '5 mg', 'tablet'], ['Fexofenadine', '120 mg', 'tablet'], ['Fexofenadine', '180 mg', 'tablet'],
  ['Montelukast + Levocetirizine', '10 mg + 5 mg', 'tablet'], ['Chlorpheniramine Maleate', '4 mg', 'tablet'], ['Pheniramine Maleate', '22.75 mg/ml', 'injection'],
  ['Hydroxyzine', '25 mg', 'tablet'], ['Dextromethorphan + Chlorpheniramine', '100 ml', 'syrup'], ['Ambroxol + Guaifenesin + Terbutaline', '100 ml', 'syrup'],
  ['Phenylephrine + Chlorpheniramine + Paracetamol', '5 mg + 2 mg + 325 mg', 'tablet'], ['Salbutamol', '2 mg', 'tablet'], ['Salbutamol', '100 mcg', 'inhaler'],
  ['Salbutamol', '2.5 mg/2.5 ml', 'respules'], ['Ipratropium + Levosalbutamol', '500 mcg + 1.25 mg', 'respules'], ['Budesonide', '0.5 mg/2 ml', 'respules'],
  ['Budesonide + Formoterol', '200 mcg + 6 mcg', 'inhaler'], ['Fluticasone + Salmeterol', '250 mcg + 50 mcg', 'inhaler'], ['Tiotropium', '18 mcg', 'inhaler'],
  ['Theophylline + Etofylline', '23 mg + 77 mg', 'tablet'], ['Doxofylline', '400 mg', 'tablet'], ['Montelukast', '10 mg', 'tablet'], ['Xylometazoline', '0.1%', 'nasal drops'],
  ['Sodium Chloride', '0.65%', 'nasal drops'], ['Fluticasone', '50 mcg', 'spray'],
  // Heart, blood pressure, cholesterol, blood
  ['Amlodipine', '5 mg', 'tablet'], ['Amlodipine', '10 mg', 'tablet'], ['Telmisartan', '40 mg', 'tablet'], ['Telmisartan', '80 mg', 'tablet'],
  ['Telmisartan + Amlodipine', '40 mg + 5 mg', 'tablet'], ['Telmisartan + Hydrochlorothiazide', '40 mg + 12.5 mg', 'tablet'], ['Losartan', '50 mg', 'tablet'],
  ['Olmesartan', '20 mg', 'tablet'], ['Enalapril', '5 mg', 'tablet'], ['Ramipril', '5 mg', 'tablet'], ['Metoprolol Succinate', '25 mg', 'tablet'], ['Metoprolol Succinate', '50 mg', 'tablet'],
  ['Atenolol', '50 mg', 'tablet'], ['Bisoprolol', '5 mg', 'tablet'], ['Carvedilol', '6.25 mg', 'tablet'], ['Cilnidipine', '10 mg', 'tablet'], ['Nifedipine', '10 mg', 'capsule'],
  ['Labetalol', '100 mg', 'tablet'], ['Hydrochlorothiazide', '12.5 mg', 'tablet'], ['Furosemide', '40 mg', 'tablet'], ['Furosemide', '10 mg/ml', 'injection'],
  ['Torsemide', '10 mg', 'tablet'], ['Spironolactone', '25 mg', 'tablet'], ['Atorvastatin', '10 mg', 'tablet'], ['Atorvastatin', '20 mg', 'tablet'], ['Atorvastatin', '40 mg', 'tablet'],
  ['Rosuvastatin', '10 mg', 'tablet'], ['Rosuvastatin', '20 mg', 'tablet'], ['Fenofibrate', '160 mg', 'tablet'], ['Aspirin', '75 mg', 'tablet'], ['Aspirin', '150 mg', 'tablet'],
  ['Clopidogrel', '75 mg', 'tablet'], ['Aspirin + Clopidogrel', '75 mg + 75 mg', 'capsule'], ['Isosorbide Mononitrate', '20 mg', 'tablet'], ['Isosorbide Dinitrate', '5 mg', 'tablet'],
  ['Nitroglycerin', '2.6 mg', 'tablet'], ['Ranolazine', '500 mg', 'tablet'], ['Digoxin', '0.25 mg', 'tablet'], ['Amiodarone', '200 mg', 'tablet'], ['Warfarin', '5 mg', 'tablet'],
  ['Apixaban', '5 mg', 'tablet'], ['Rivaroxaban', '10 mg', 'tablet'], ['Enoxaparin', '40 mg/0.4 ml', 'injection'], ['Heparin', '5000 IU/ml', 'injection'],
  ['Tranexamic Acid', '500 mg', 'tablet'], ['Tranexamic Acid', '500 mg/5 ml', 'injection'],
  // Diabetes and thyroid
  ['Metformin', '500 mg', 'tablet'], ['Metformin SR', '1000 mg', 'tablet'], ['Glimepiride', '1 mg', 'tablet'], ['Glimepiride', '2 mg', 'tablet'],
  ['Glimepiride + Metformin', '1 mg + 500 mg', 'tablet'], ['Glimepiride + Metformin', '2 mg + 500 mg', 'tablet'], ['Gliclazide', '80 mg', 'tablet'],
  ['Sitagliptin', '100 mg', 'tablet'], ['Sitagliptin + Metformin', '50 mg + 500 mg', 'tablet'], ['Vildagliptin', '50 mg', 'tablet'], ['Teneligliptin', '20 mg', 'tablet'],
  ['Dapagliflozin', '10 mg', 'tablet'], ['Empagliflozin', '10 mg', 'tablet'], ['Pioglitazone', '15 mg', 'tablet'], ['Voglibose', '0.3 mg', 'tablet'],
  ['Insulin Regular (Human)', '40 IU/ml', 'injection'], ['Insulin Isophane (NPH)', '40 IU/ml', 'injection'], ['Insulin Premix 30/70', '40 IU/ml', 'injection'],
  ['Insulin Glargine', '100 IU/ml', 'injection'], ['Levothyroxine', '25 mcg', 'tablet'], ['Levothyroxine', '50 mcg', 'tablet'], ['Levothyroxine', '100 mcg', 'tablet'],
  ['Carbimazole', '5 mg', 'tablet'],
  // Steroids
  ['Prednisolone', '5 mg', 'tablet'], ['Prednisolone', '10 mg', 'tablet'], ['Methylprednisolone', '4 mg', 'tablet'], ['Methylprednisolone', '500 mg', 'injection'],
  ['Dexamethasone', '0.5 mg', 'tablet'], ['Dexamethasone', '4 mg/ml', 'injection'], ['Hydrocortisone', '100 mg', 'injection'], ['Deflazacort', '6 mg', 'tablet'],
  // Brain, nerves, mental health, sleep
  ['Amitriptyline', '10 mg', 'tablet'], ['Escitalopram', '10 mg', 'tablet'], ['Sertraline', '50 mg', 'tablet'], ['Fluoxetine', '20 mg', 'capsule'],
  ['Alprazolam', '0.25 mg', 'tablet'], ['Clonazepam', '0.5 mg', 'tablet'], ['Lorazepam', '2 mg/ml', 'injection'], ['Diazepam', '5 mg', 'tablet'], ['Diazepam', '10 mg/2 ml', 'injection'],
  ['Zolpidem', '5 mg', 'tablet'], ['Olanzapine', '5 mg', 'tablet'], ['Risperidone', '2 mg', 'tablet'], ['Haloperidol', '5 mg/ml', 'injection'], ['Quetiapine', '25 mg', 'tablet'],
  ['Phenytoin', '100 mg', 'tablet'], ['Phenytoin', '50 mg/ml', 'injection'], ['Sodium Valproate', '500 mg', 'tablet'], ['Levetiracetam', '500 mg', 'tablet'],
  ['Levetiracetam', '500 mg/5 ml', 'injection'], ['Carbamazepine', '200 mg', 'tablet'], ['Betahistine', '16 mg', 'tablet'], ['Cinnarizine', '25 mg', 'tablet'],
  ['Prochlorperazine', '5 mg', 'tablet'], ['Flunarizine', '10 mg', 'tablet'], ['Sumatriptan', '50 mg', 'tablet'], ['Methylcobalamin', '1500 mcg', 'tablet'],
  ['Methylcobalamin', '500 mcg/ml', 'injection'], ['Citicoline', '500 mg', 'tablet'], ['Donepezil', '5 mg', 'tablet'], ['Trihexyphenidyl', '2 mg', 'tablet'],
  // Vitamins, minerals, supplements
  ['Vitamin B Complex', '-', 'tablet'], ['Vitamin B Complex', '-', 'injection'], ['Multivitamin + Multimineral', '-', 'capsule'], ['Multivitamin', '200 ml', 'syrup'],
  ['Folic Acid', '5 mg', 'tablet'], ['Ferrous Ascorbate + Folic Acid', '100 mg + 1.5 mg', 'tablet'], ['Iron Sucrose', '100 mg/5 ml', 'injection'],
  ['Calcium Carbonate + Vitamin D3', '500 mg + 250 IU', 'tablet'], ['Cholecalciferol (Vitamin D3)', '60000 IU', 'capsule'], ['Vitamin C (Ascorbic Acid)', '500 mg', 'tablet'],
  ['Thiamine (Vitamin B1)', '100 mg/ml', 'injection'], ['Potassium Chloride', '15%', 'solution'], ['Potassium Chloride', '150 mg/ml', 'injection'],
  ['Magnesium Sulphate', '50%', 'injection'], ['Calcium Gluconate', '10%', 'injection'],
  // Urology, gynaecology, obstetrics
  ['Tamsulosin', '0.4 mg', 'capsule'], ['Tamsulosin + Dutasteride', '0.4 mg + 0.5 mg', 'capsule'], ['Finasteride', '5 mg', 'tablet'], ['Alkaliser (Disodium Hydrogen Citrate)', '100 ml', 'syrup'],
  ['Oxybutynin', '5 mg', 'tablet'], ['Progesterone (Natural Micronised)', '200 mg', 'capsule'], ['Dydrogesterone', '10 mg', 'tablet'], ['Norethisterone', '5 mg', 'tablet'],
  ['Clomiphene Citrate', '50 mg', 'tablet'], ['Oxytocin', '5 IU/ml', 'injection'], ['Misoprostol', '200 mcg', 'tablet'], ['Methylergometrine', '0.2 mg/ml', 'injection'],
  ['Clotrimazole', '100 mg', 'suppository'], ['Doxylamine + Pyridoxine', '10 mg + 10 mg', 'tablet'],
  // Skin
  ['Mupirocin', '2%', 'ointment'], ['Fusidic Acid', '2%', 'cream'], ['Silver Sulfadiazine', '1%', 'cream'], ['Betamethasone Valerate', '0.1%', 'cream'],
  ['Clobetasol Propionate', '0.05%', 'cream'], ['Hydrocortisone', '1%', 'cream'], ['Permethrin', '5%', 'cream'], ['Calamine', '100 ml', 'lotion'],
  ['Povidone Iodine', '5%', 'ointment'], ['Povidone Iodine', '5%', 'solution'], ['Lidocaine', '2%', 'gel'], ['Adapalene', '0.1%', 'gel'], ['Clindamycin', '1%', 'gel'],
  // Eye and ear
  ['Moxifloxacin', '0.5%', 'eye drops'], ['Ciprofloxacin', '0.3%', 'eye drops'], ['Tobramycin', '0.3%', 'eye drops'], ['Carboxymethylcellulose', '0.5%', 'eye drops'],
  ['Prednisolone Acetate', '1%', 'eye drops'], ['Olopatadine', '0.1%', 'eye drops'], ['Timolol', '0.5%', 'eye drops'], ['Ofloxacin', '0.3%', 'ear drops'],
  ['Clotrimazole + Lidocaine', '1% + 2%', 'ear drops'], ['Wax Softener (Paradichlorobenzene + Benzocaine)', '10 ml', 'ear drops'],
  // IV fluids
  ['Sodium Chloride (Normal Saline)', '0.9% 500 ml', 'infusion'], ['Ringer Lactate', '500 ml', 'infusion'], ['Dextrose', '5% 500 ml', 'infusion'],
  ['Dextrose Normal Saline', '5% + 0.9% 500 ml', 'infusion'], ['Dextrose', '25% 25 ml', 'injection'], ['Mannitol', '20% 100 ml', 'infusion'], ['Sodium Bicarbonate', '7.5% 10 ml', 'injection'],
  ['Water for Injection', '10 ml', 'injection'],
  // Emergency and anaesthesia
  ['Adrenaline', '1 mg/ml', 'injection'], ['Atropine', '0.6 mg/ml', 'injection'], ['Noradrenaline', '2 mg/2 ml', 'injection'], ['Dopamine', '200 mg/5 ml', 'injection'],
  ['Dobutamine', '250 mg/20 ml', 'injection'], ['Lignocaine', '2%', 'injection'], ['Bupivacaine', '0.5%', 'injection'], ['Midazolam', '1 mg/ml', 'injection'],
  ['Propofol', '1% 20 ml', 'injection'], ['Ketamine', '50 mg/ml', 'injection'], ['Morphine', '10 mg/ml', 'injection'], ['Fentanyl', '50 mcg/ml', 'injection'],
  ['Naloxone', '0.4 mg/ml', 'injection'], ['Neostigmine', '0.5 mg/ml', 'injection'], ['Promethazine', '25 mg/ml', 'injection'], ['Chlorpheniramine', '10 mg/ml', 'injection'],
  ['Tetanus Toxoid', '0.5 ml', 'injection'], ['Anti Rabies Vaccine', '1 dose', 'injection'], ['Vitamin K (Phytomenadione)', '10 mg/ml', 'injection'],
];

/** Readable prefix plus a fingerprint of the full name, strength and form, so long names never collide. */
function code(generic: string, strength: string, form: string) {
  const prefix = generic.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 16);
  const fingerprint = createHash('sha1').update(`${generic}|${strength}|${form}`.toLowerCase()).digest('hex').slice(0, 8).toUpperCase();
  return `RX-${prefix}-${fingerprint}`;
}

const title = (value: string) => value.replace(/\b\w/g, (c) => c.toUpperCase());

export class EssentialMedicineCatalog1797310000000 implements MigrationInterface {
  name = 'EssentialMedicineCatalog1797310000000';

  async up(q: QueryRunner): Promise<void> {
    const seen = new Set<string>();
    for (const [generic, strength, form] of MEDICINES) {
      const medicineCode = code(generic, strength, form);
      if (seen.has(medicineCode)) throw new Error(`Duplicate catalog code ${medicineCode}`);
      seen.add(medicineCode);
      const brand = `${generic}${strength && strength !== '-' ? ` ${strength}` : ''} ${title(form)}`.slice(0, 160);
      await q.query(
        'INSERT IGNORE INTO medications (medicine_code, generic_name, brand_name, form, strength, unit, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [medicineCode, generic, brand, form, strength === '-' ? null : strength, UNIT[form] ?? null],
      );
    }
  }

  async down(q: QueryRunner): Promise<void> {
    // Remove only catalog rows that were never used, so prescriptions and stock keep their medicines.
    await q.query(`DELETE m FROM medications m
      WHERE m.medicine_code LIKE 'RX-%'
        AND NOT EXISTS (SELECT 1 FROM prescriptions p WHERE p.medication_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM inventory_batches b WHERE b.medication_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.medication_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM ward_medicine_request_lines w WHERE w.medication_id = m.id)`);
  }
}

export const ESSENTIAL_MEDICINE_COUNT = MEDICINES.length;
