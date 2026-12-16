import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function createTestContext() {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  // The main application script is the last inline <script>
  const appScript = scriptMatches[scriptMatches.length - 1][1];

  const storageMap = new Map<string, string>();
  const sandbox: Record<string, any> = {
    window: {},
    localStorage: {
      getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
      setItem: (k: string, v: string) => storageMap.set(k, String(v)),
      removeItem: (k: string) => storageMap.delete(k),
    },
    document: {
      documentElement: { classList: { add: () => {}, remove: () => {} }, lang: 'id' },
      title: '',
      getElementById: () => null,
      addEventListener: () => {},
      createElement: () => ({ className: '', textContent: '', style: {}, remove: () => {} }),
    },
    FileReader: function () {},
    fetch: (...args: any[]) => (globalThis.fetch as any)(...args),
    setTimeout,
    console,
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(appScript, sandbox);
  return { core: sandbox.SIMBAER_CORE, storageMap };
}

const { core, storageMap } = createTestContext();

test('DEFAULT_ACCOUNTS uses Indonesian canonical role Manajer while preserving staff categories and branches', () => {
  assert.equal(core.DEFAULT_ACCOUNTS.length, 1);
  const mgr = core.DEFAULT_ACCOUNTS[0];
  assert.equal(mgr.username, 'manajer_fin');
  assert.equal(mgr.role, 'Manajer');
  assert.equal(mgr.password, 'FinMgr#2026');
  assert.equal(mgr.position, 'Manajer Keuangan');
  assert.equal(core.isManagerRole(mgr), true);
  assert.equal(core.isManagerRole('Manager'), true);
  assert.equal(core.isManagerRole('Staf'), false);

  // All 4 staff position categories remain preserved
  assert.deepEqual(Array.from(core.STAFF_POSITIONS), [
    'Staf Keuangan Pusat',
    'Staf Keuangan Cabang',
    'Staf Magang Pusat',
    'Staf Magang Cabang',
  ]);

  assert.ok(core.ALL_BRANCHES.includes('Pare'));
  assert.ok(!core.ALL_BRANCHES.includes('Pare Offline'));
  assert.ok(!core.ALL_BRANCHES.includes('Pare Online'));
  assert.equal(core.BRANCH_LOCATIONS.length, 9);
  assert.deepEqual(Array.from(core.getDefaultBranchesForPosition('Staf Keuangan Pusat')), ['Pare']);
  assert.deepEqual(Array.from(core.getDefaultBranchesForPosition('Staf Magang Pusat')), ['Pare']);
  assert.equal(core.getDefaultBranchesForPosition('Staf Keuangan Cabang').length, 9);
  assert.equal(core.getDefaultBranchesForPosition('Staf Magang Cabang').length, 9);
  assert.equal(core.getDefaultBranchesForPosition('Manajer Keuangan').length, 10);
});

test('createUserAccount, deleteUserAccount, and changeAccountPassword stay synchronized with Indonesian canonical roles', () => {
  const res1 = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Rina Pusat',
    username: 'pusat_fin1',
    password: 'Pusat1#2026',
    position: 'Staf Keuangan Pusat',
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.accounts.length, 2);
  assert.equal(res1.createdUser.role, 'Staf');
  assert.deepEqual(Array.from(res1.createdUser.branches), ['Pare']);
  assert.equal(res1.createdUser.branchAccessLabel, 'Pare');

  const dup = core.createUserAccount(res1.accounts, {
    fullName: 'Duplikat',
    username: 'PUSAT_FIN1',
    password: 'Password#123',
    position: 'Staf Magang Cabang',
  });
  assert.equal(dup.ok, false);
  assert.ok(dup.error.includes('sudah terdaftar'));

  const res2 = core.createUserAccount(res1.accounts, {
    fullName: 'Budi Cabang',
    username: 'cabang_fin1',
    password: 'Cabang1#2026',
    position: 'Staf Magang Cabang',
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.createdUser.role, 'Staf');
  assert.equal(res2.createdUser.branches.length, 9);

  // Staff updates their own password -> reflected immediately in accounts list for Manager
  const pwdRes = core.changeAccountPassword(res2.accounts, 'pusat_fin1', 'Pusat1#2026', 'StaffNew#2026', 'StaffNew#2026');
  assert.equal(pwdRes.ok, true);
  assert.equal(pwdRes.accounts.find((a: any) => a.username === 'pusat_fin1').password, 'StaffNew#2026');

  // Manager cannot delete self, can delete staff
  const delSelf = core.deleteUserAccount(pwdRes.accounts, 'manajer_fin', 'manajer_fin');
  assert.equal(delSelf.ok, false);

  const delStaff = core.deleteUserAccount(pwdRes.accounts, 'cabang_fin1', 'manajer_fin');
  assert.equal(delStaff.ok, true);
  assert.equal(delStaff.accounts.length, 2);
});

test('Strict Role-Based Access isolates staff reports from other staff and supports both Indonesian and legacy roles', () => {
  const reportsByUser = {
    pusat_fin1: [{ id: 'r1', kind: 'ER', createdBy: 'pusat_fin1', updatedAt: '2026-12-10T10:00:00Z' }],
    cabang_fin1: [{ id: 'r2', kind: 'ER', createdBy: 'cabang_fin1', updatedAt: '2026-12-11T10:00:00Z' }],
  };
  const pusat1 = { username: 'pusat_fin1', role: 'Staf', branches: ['Pare'], position: 'Staf Keuangan Pusat' };
  const mgr = core.DEFAULT_ACCOUNTS[0];

  const staffVisible = core.getVisibleReportsForUser(reportsByUser, pusat1);
  assert.equal(staffVisible.length, 1);
  assert.equal(staffVisible[0].id, 'r1');

  const mgrVisible = core.getVisibleReportsForUser(reportsByUser, mgr);
  assert.equal(mgrVisible.length, 2);

  // Legacy "Manager" role string also resolves full visibility
  const legacyMgrVisible = core.getVisibleReportsForUser(reportsByUser, { username: 'legacy_mgr', role: 'Manager' });
  assert.equal(legacyMgrVisible.length, 2);

  const customAccounts = [
    { username: 'pusat_fin1', fullName: 'Nadia Kusuma', position: 'Staf Magang Pusat', role: 'Staf' },
  ];
  const resolved = core.resolveUserProfileByUsername(customAccounts, 'pusat_fin1', 'Fallback', 'Fallback Pos');
  assert.equal(resolved.fullName, 'Nadia Kusuma');
  assert.equal(resolved.position, 'Staf Magang Pusat');
});

test('Indonesian and English date formatting, BA numbering, and opening sentences work across languages', () => {
  const info = core.formatIndonesianDateDetails('2026-12-12');
  assert.equal(info.dayName, 'Sabtu');
  assert.equal(info.formattedShort, '12 Desember 2026');
  assert.equal(info.terbilang, 'Dua Belas Desember Dua Ribu Dua Puluh Enam');

  const infoEn = core.formatDateByLang('2026-12-12', 'en');
  assert.equal(infoEn.dayName, 'Saturday');
  assert.equal(infoEn.formattedShort, '12 December 2026');

  const baNum = core.generateBeritaAcaraNumber('Pare', '2026-11', [
    { id: 'x1', kind: 'BA', docNumber: 'BA-FIN/PAR/2026/11/001' },
  ], null);
  assert.equal(baNum, 'BA-FIN/PAR/2026/11/002');

  const periodParsedId = core.parseAccountingPeriod('2026-11', '2026-12-12', 'id');
  assert.equal(periodParsedId.label, 'November 2026');
  const periodParsedEn = core.parseAccountingPeriod('2026-12', '2026-12-12', 'en');
  assert.equal(periodParsedEn.label, 'December 2026');

  const openingId = core.buildBAOpeningSentence('2026-12-12', 'Pare', 'id');
  assert.ok(openingId.includes('Sabtu'));
  assert.ok(openingId.includes('kami yang bertanda tangan di bawah ini'));
  assert.ok(!openingId.includes('bertempat di'));
  assert.ok(!openingId.includes('Pare Offline'));

  const openingEn = core.buildBAOpeningSentence('2026-12-12', 'Pare', 'en');
  assert.ok(openingEn.includes('Saturday'));
  assert.ok(!openingEn.includes('located in'));

  const closingEn = core.buildBAClosingSentence('en');
  assert.ok(closingEn.includes('Accountability Report of Work Results'));
  assert.ok(!closingEn.includes('Official Report'));
});

test('ER numbering, location mapping (KANTOR PUSAT/CABANG & legacy HEAD OFFICE/BRANCH), and summary aggregation work cleanly', () => {
  assert.ok(core.LOGO_URL.startsWith('data:image/png;base64,'));
  assert.ok(core.LOGO_URL.length > 10000);

  const erNum = core.generateErrorReportNumber([
    { id: 'e1', kind: 'ER', docNumber: 'ER-2026-12-001' },
    { id: 'e2', kind: 'ER', docNumber: 'ER-2026-12-002' },
    { id: 'e3', kind: 'ER', docNumber: 'ER-2026-11-005' },
  ], '2026-12-12', null);
  assert.equal(erNum, 'ER-2026-12-003');

  const erNov = core.generateErrorReportNumber([
    { id: 'e1', kind: 'ER', docNumber: 'ER-2026-12-001' },
    { id: 'e3', kind: 'ER', docNumber: 'ER-2026-11-005' },
  ], '2026-11-20', null);
  assert.equal(erNov, 'ER-2026-11-006');

  assert.ok(!core.BRANCH_LOCATIONS.includes('Pare'));
  assert.equal(core.BRANCH_LOCATIONS.length, 9);
  assert.equal(core.stripCabangFromLocation('Cabang Bogor'), 'Bogor');
  assert.equal(core.stripCabangFromLocation('Pare / Cabang Bandung'), 'Pare / Bandung');

  const cabangUser = { username: 'cabang_fin1', role: 'Staf', branches: core.BRANCH_LOCATIONS };
  // Canonical Indonesian location types
  const hoState = core.deriveERLocationState(['KANTOR PUSAT'], 'Bogor', cabangUser);
  assert.deepEqual(Array.from(hoState.locationTypes), ['KANTOR PUSAT']);
  assert.equal(hoState.locationDetail, 'Pare');

  const brState = core.deriveERLocationState(['CABANG'], 'Pare', cabangUser);
  assert.deepEqual(Array.from(brState.locationTypes), ['CABANG']);
  assert.equal(brState.locationDetail, 'Bogor');

  // Legacy English location types still normalized cleanly
  const hoLegacy = core.deriveERLocationState(['HEAD OFFICE'], 'Bogor', cabangUser);
  assert.deepEqual(Array.from(hoLegacy.locationTypes), ['KANTOR PUSAT']);
  assert.equal(hoLegacy.locationDetail, 'Pare');

  const brOnlyStrip = core.deriveERLocationState(['BRANCH'], 'Pare / Bandung', cabangUser);
  assert.deepEqual(Array.from(brOnlyStrip.locationTypes), ['CABANG']);
  assert.equal(brOnlyStrip.locationDetail, 'Bandung');

  const emptyState = core.deriveERLocationState([], 'Bogor', cabangUser);
  assert.deepEqual(Array.from(emptyState.locationTypes), []);
  assert.equal(emptyState.locationDetail, '');

  // Mixed canonical Indonesian and legacy English statuses both aggregate cleanly
  const summary = core.computeManagerSummary([
    { kind: 'ER', status: 'Proses', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'ER', status: 'Selesai', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
    { kind: 'ER', status: 'Process', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'ER', status: 'Done', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
    { kind: 'BA', status: 'Menunggu', branch: 'Pare', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'BA', status: 'Disetujui', branch: 'Bogor', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
    { kind: 'BA', status: 'Pending', branch: 'Pare', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'BA', status: 'Approved', branch: 'Bogor', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
  ], core.DEFAULT_ACCOUNTS);

  assert.equal(summary.erTotal, 4);
  assert.equal(summary.erProcess, 2);
  assert.equal(summary.erDone, 2);
  assert.equal(summary.baTotal, 4);
  assert.equal(summary.baPending, 2);
  assert.equal(summary.baApproved, 2);
  assert.equal(summary.baByBranch['Pare'].pending, 2);
  assert.equal(summary.baByBranch['Bogor'].approved, 2);
});

test('Bilingual normalizers and translators cover statuses, ER types, locations, roles, positions, BA categories, and journal badges', () => {
  assert.equal(core.normalizeStatus('Process', 'ER'), 'Proses');
  assert.equal(core.normalizeStatus('Done', 'ER'), 'Selesai');
  assert.equal(core.normalizeStatus('Pending', 'BA'), 'Menunggu');
  assert.equal(core.normalizeStatus('Approved', 'BA'), 'Disetujui');

  assert.equal(core.tStatusBadge('Proses', 'id'), 'PROSES');
  assert.equal(core.tStatusBadge('Proses', 'en'), 'PROCESS');
  assert.equal(core.tStatusBadge('Selesai', 'id'), 'SELESAI');
  assert.equal(core.tStatusBadge('Selesai', 'en'), 'DONE');
  assert.equal(core.tStatusBadge('Menunggu', 'id'), 'MENUNGGU');
  assert.equal(core.tStatusBadge('Menunggu', 'en'), 'PENDING');
  assert.equal(core.tStatusBadge('Disetujui', 'id'), 'DISETUJUI');
  assert.equal(core.tStatusBadge('Disetujui', 'en'), 'APPROVED');

  assert.equal(core.tErType('KOREKSI JURNAL', 'id'), 'KOREKSI JURNAL');
  assert.equal(core.tErType('KOREKSI JURNAL', 'en'), 'JOURNAL CORRECTION');
  assert.equal(core.tErType('SYSTEM ERROR', 'id'), 'KESALAHAN SISTEM');
  assert.equal(core.tErType('SYSTEM ERROR', 'en'), 'SYSTEM ERROR');

  assert.equal(core.tLocationType('KANTOR PUSAT', 'id'), 'KANTOR PUSAT');
  assert.equal(core.tLocationType('KANTOR PUSAT', 'en'), 'HEAD OFFICE');
  assert.equal(core.tLocationType('CABANG', 'id'), 'CABANG');
  assert.equal(core.tLocationType('CABANG', 'en'), 'BRANCH');

  assert.equal(core.tRole('Manajer', 'id'), 'Manajer');
  assert.equal(core.tRole('Manajer', 'en'), 'Manager');
  assert.equal(core.tRole('Staf', 'id'), 'Staf');
  assert.equal(core.tRole('Staf', 'en'), 'Staff');

  assert.equal(core.tPosition('Manajer Keuangan', 'id'), 'Manajer Keuangan');
  assert.equal(core.tPosition('Manajer Keuangan', 'en'), 'Finance Manager');
  assert.equal(core.tPosition('Staf Keuangan Pusat', 'en'), 'Head Office Finance Staff');

  assert.equal(core.tCategory('Neraca', 'id'), 'Neraca');
  assert.equal(core.tCategory('Neraca', 'en'), 'Balance Sheet');
  assert.equal(core.tConformity('Sesuai', 'en'), 'Matched');
  assert.equal(core.tArchiveStatus('Fisik & Digital', 'en'), 'Physical & Digital');

  assert.equal(core.tJournalPos('Debit', 'id', true), 'D');
  assert.equal(core.tJournalPos('Kredit', 'id', true), 'K');
  assert.equal(core.tJournalPos('Debit', 'en', true), 'Dr');
  assert.equal(core.tJournalPos('Kredit', 'en', true), 'Cr');
});

test('Currency input live thousands formatting and split Rp parts work across all inputs', () => {
  assert.equal(core.formatCurrencyInputLive('20000'), '20.000');
  assert.equal(core.formatCurrencyInputLive('020000'), '20.000');
  assert.equal(core.formatCurrencyInputLive('185000000'), '185.000.000');
  assert.equal(core.formatCurrencyInputLive(''), '');
  assert.equal(core.formatCurrencyInputLive('-50000'), '-50.000');

  assert.equal(core.parseCurrencyInput('20.000'), 20000);
  assert.equal(core.parseCurrencyInput('Rp 1.250.000'), 1250000);
  assert.equal(core.parseCurrencyInput('-50.000'), -50000);
  assert.equal(core.parseCurrencyInput(''), 0);

  assert.equal(core.formatThousandsID(20000), '20.000');
  assert.equal(core.formatThousandsID(0), '0');

  const partsPos = core.formatCurrencyPartsIDR(42500000);
  assert.equal(partsPos.prefix, 'Rp');
  assert.equal(partsPos.numberText, '42.500.000');
  assert.equal(partsPos.formatted, 'Rp 42.500.000');

  const partsNeg = core.formatCurrencyPartsIDR(-500000);
  assert.equal(partsNeg.prefix, 'Rp');
  assert.equal(partsNeg.numberText, '-500.000');
  assert.equal(partsNeg.formatted, '-Rp 500.000');

  assert.equal(core.formatCurrencyIDR('20.000'), 'Rp 20.000');
});

test('changeAccountPassword validates old password, minimum length, confirmation, and updates target account only in ID & EN', () => {
  const wrongOld = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'wrong', 'NewPass#123', 'NewPass#123');
  assert.equal(wrongOld.ok, false);
  assert.ok(wrongOld.error.includes('Kata sandi saat ini'));

  const wrongOldEn = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'wrong', 'NewPass#123', 'NewPass#123', 'en');
  assert.equal(wrongOldEn.ok, false);
  assert.ok(wrongOldEn.error.includes('Current password'));

  const tooShort = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'FinMgr#2026', '123', '123');
  assert.equal(tooShort.ok, false);
  assert.ok(tooShort.error.includes('minimal 6'));

  const mismatch = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'FinMgr#2026', 'NewPass#123', 'OtherPass');
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.error.includes('Konfirmasi'));

  const success = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'FinMgr#2026', 'NewMgr#2026', 'NewMgr#2026');
  assert.equal(success.ok, true);
  assert.equal(success.updatedUser.password, 'NewMgr#2026');
});

test('Error Report uses A5 / top-half A4 Portrait (210mm x 148.5mm on 210mm x 297mm) and Berita Acara uses full A4 Portrait', () => {
  const erCfg = core.getPrintPageConfig('ER');
  assert.equal(erCfg.sizeCss, '210mm 297mm');
  assert.equal(erCfg.widthMm, 210);
  assert.equal(erCfg.heightMm, 297);
  assert.equal(erCfg.orientation, 'portrait');
  assert.equal(erCfg.marginCss, '7mm 10mm');
  assert.equal(erCfg.printableWidthMm, 190);
  assert.equal(erCfg.printableHeightMm, 134);
  assert.equal(erCfg.halfPageHeightMm, 148.5);
  assert.equal(erCfg.sheetClass, 'a4-sheet er-print-sheet');
  assert.equal(erCfg.pageName, 'a4Portrait');

  const baCfg = core.getPrintPageConfig('BA');
  assert.equal(baCfg.sizeCss, '210mm 297mm');
  assert.equal(baCfg.widthMm, 210);
  assert.equal(baCfg.heightMm, 297);
  assert.equal(baCfg.orientation, 'portrait');
  assert.equal(baCfg.sheetClass, 'a4-sheet');
  assert.equal(baCfg.pageName, 'a4Portrait');

  // Verify index.html has no conflicting static @page, clears min-h-screen in @media print, and defines .a4-sheet.er-print-sheet
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const styleBlock = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
  assert.equal(/@page\s*\{/.test(styleBlock), false);
  assert.ok(styleBlock.includes('min-height: 0 !important;'));
  assert.ok(styleBlock.includes('.a4-sheet.er-print-sheet'));
  assert.ok(styleBlock.includes('148.5mm'));
  assert.ok(styleBlock.includes('134mm !important'));
  assert.ok(styleBlock.includes('page: a4Portrait;'));
  assert.ok(html.includes('beforeprint'));
});

test('createEmptyBeritaAcara pre-populates all 12 accounts without codes, empty saldo/finding, and supports EN auto-translation', () => {
  const staff = {
    username: 'cabang_test',
    fullName: 'Dewi Cabang',
    position: 'Staf Keuangan Cabang',
    nik: '20260099',
    role: 'Staf',
    branches: ['Bogor'],
  };
  const ba = core.createEmptyBeritaAcara(staff, []);
  assert.equal(ba.createdByNik, '20260099');
  assert.equal(ba.accounts.length, 12);

  const expected = [
    ['Kas', 'Neraca', 'Cash'],
    ['Bank', 'Neraca', 'Bank'],
    ['Persd.', 'Neraca', 'Inventory'],
    ['Piutang Siswa', 'Neraca', 'Student Receivables'],
    ['Uang Muka Biaya', 'Neraca', 'Prepaid Expenses'],
    ['Pendapatan Offline periode', 'Laba/Rugi', 'Offline Period Revenue'],
    ['Pendapatan Online periode', 'Laba/Rugi', 'Online Period Revenue'],
    ['Pendapatan Rombongan', 'Laba/Rugi', 'Group Revenue'],
    ['Listrik Siswa', 'Laba/Rugi', 'Student Electricity'],
    ['Listrik Staf dan Tutor', 'Laba/Rugi', 'Staff and Tutor Electricity'],
    ['Listrik Operasional', 'Laba/Rugi', 'Operational Electricity'],
    ['Laba/Rugi Bersih', 'Laba/Rugi', 'Net Profit/Loss'],
  ];

  ba.accounts.forEach((acc: any, idx: number) => {
    const [idName, cat, enName] = expected[idx];
    assert.equal(acc.codeName, idName);
    assert.equal(acc.category, cat);
    assert.equal(acc.amount, '');
    assert.equal(acc.finding, '');
    assert.equal(core.tAccountName(acc.codeName, 'en'), enName);
    assert.equal(core.tAccountName(enName, 'id'), idName);
  });
});

test('NIK optional only for intern positions, Account Name column/signature layout, and Accountability Report terminology', () => {
  assert.equal(core.isInternPosition('Staf Magang Pusat'), true);
  assert.equal(core.isInternPosition('Staf Magang Cabang'), true);
  assert.equal(core.isInternPosition('Staf Keuangan Cabang'), false);
  assert.equal(core.isInternPosition('Manajer Keuangan'), false);

  const missingStaffNik = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Staff Tanpa NIK',
    username: 'staff_nonik',
    password: 'Password#1',
    position: 'Staf Keuangan Pusat',
    strictNik: true,
  });
  assert.equal(missingStaffNik.ok, false);
  assert.ok(missingStaffNik.error.includes('NIK'));

  const internNoNik = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Magang Tanpa NIK',
    username: 'magang_nonik',
    password: 'Password#1',
    position: 'Staf Magang Cabang',
    strictNik: true,
  });
  assert.equal(internNoNik.ok, true);
  assert.equal(internNoNik.createdUser.nik, '');

  const staffWithNik = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Staff Dengan NIK',
    username: 'staff_nik1',
    password: 'Password#1',
    position: 'Staf Keuangan Cabang',
    nik: 'LC-2026-014',
    strictNik: true,
  });
  assert.equal(staffWithNik.ok, true);
  assert.equal(staffWithNik.createdUser.nik, 'LC-2026-014');

  const resolved = core.resolveUserProfileByUsername(staffWithNik.accounts, 'staff_nik1');
  assert.equal(resolved.nik, 'LC-2026-014');

  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(/Official Report/i.test(html), false);
  assert.equal(/Kode\s*\/\s*Nama Akun/i.test(html), false);
  assert.ok(html.includes('ACCOUNTABILITY REPORT OF WORK RESULTS'));
  assert.ok(html.includes('data-ba-print-title'));
  assert.ok(html.includes('data-ba-sign-position="creator"'));
  assert.ok(html.includes('data-ba-sign-nik="creator"'));
  assert.ok(html.includes('data-ba-sign-position="approver"'));
  assert.ok(html.includes('data-ba-sign-nik="approver"'));
  assert.ok(html.includes('id="profile-nik"'));
});

test('Document Locking locks Approved BA and Done ER and lets Manager unlock back to Revisi', () => {
  assert.equal(core.isReportLocked({ kind: 'BA', status: 'Disetujui' }), true);
  assert.equal(core.isReportLocked({ kind: 'BA', status: 'Approved' }), true);
  assert.equal(core.isReportLocked({ kind: 'BA', status: 'Menunggu' }), false);
  assert.equal(core.isReportLocked({ kind: 'BA', status: 'Revisi' }), false);

  assert.equal(core.isReportLocked({ kind: 'ER', status: 'Selesai' }), true);
  assert.equal(core.isReportLocked({ kind: 'ER', status: 'Done' }), true);
  assert.equal(core.isReportLocked({ kind: 'ER', status: 'Proses' }), false);
  assert.equal(core.isReportLocked({ kind: 'ER', status: 'Revisi' }), false);

  const store = {
    pusat_fin1: [
      { id: 'ba-lock-1', kind: 'BA', docNumber: 'BA-FIN/PAR/2026/12/001', status: 'Disetujui', createdBy: 'pusat_fin1', managerNotes: 'OK' },
      { id: 'er-rev-1', kind: 'ER', docNumber: 'ER-2026-12-001', status: 'Revisi', createdBy: 'pusat_fin1', managerNotes: 'Periksa akun kas' },
    ],
  };

  const staff = { username: 'pusat_fin1', role: 'Staf', fullName: 'Rina Pusat' };
  const mgr = core.DEFAULT_ACCOUNTS[0];

  const denied = core.unlockReportToRevision(store, 'ba-lock-1', 'pusat_fin1', staff);
  assert.equal(denied.ok, false);

  const unlocked = core.unlockReportToRevision(store, 'ba-lock-1', 'pusat_fin1', mgr, 'Buka kunci untuk koreksi kas');
  assert.equal(unlocked.ok, true);
  assert.equal(unlocked.updatedReport.status, 'Revisi');
  assert.equal(unlocked.updatedReport.managerNotes, 'Buka kunci untuk koreksi kas');
  assert.equal(core.isReportLocked(unlocked.updatedReport), false);

  const revStaff = core.getStaffRevisionCounts(unlocked.reportsByUser, staff);
  assert.equal(revStaff.er, 1);
  assert.equal(revStaff.ba, 1);
  assert.equal(revStaff.total, 2);

  const revMgr = core.getStaffRevisionCounts(unlocked.reportsByUser, mgr);
  assert.equal(revMgr.total, 0);
});

test('Error Report Balance Validation checks Debit vs Credit on Correction rows accurately', () => {
  const unbalanced = core.validateErrorReportBalance({
    kind: 'ER',
    rows: [
      {
        errorEntries: [{ pos: 'Debit', amount: 500000 }, { pos: 'Kredit', amount: 250000 }],
        correctionEntries: [{ pos: 'Debit', amount: 500000 }, { pos: 'Kredit', amount: 400000 }],
      },
    ],
  });
  assert.equal(unbalanced.ok, false);
  assert.equal(unbalanced.rows[0].corrDiff, 100000);
  assert.equal(unbalanced.rows[0].corrBalanced, false);
  assert.ok(unbalanced.errorMessagesId[0].includes('belum balance'));
  assert.ok(unbalanced.errorMessagesEn[0].includes('unbalanced'));

  const zeroAmt = core.validateErrorReportBalance({
    kind: 'ER',
    rows: [
      {
        errorEntries: [{ pos: 'Debit', amount: 0 }],
        correctionEntries: [{ pos: 'Debit', amount: 0 }, { pos: 'Kredit', amount: 0 }],
      },
    ],
  });
  assert.equal(zeroAmt.ok, false);

  const balanced = core.validateErrorReportBalance({
    kind: 'ER',
    rows: [
      {
        errorEntries: [{ pos: 'Debit', amount: 500000 }, { pos: 'Kredit', amount: 300000 }],
        correctionEntries: [
          { pos: 'Debit', amount: 500000 },
          { pos: 'Kredit', amount: 200000 },
          { pos: 'Kredit', amount: 300000 },
        ],
      },
    ],
  });
  assert.equal(balanced.ok, true);
  assert.equal(balanced.rows[0].corrDebit, 500000);
  assert.equal(balanced.rows[0].corrCredit, 500000);
  assert.equal(balanced.rows[0].corrBalanced, true);
  assert.equal(balanced.rows[0].errDiff, 200000);
});

test('Monthly Account Matrix aggregates Jan-Dec across branches/categories and exports UTF-8 CSV', () => {
  const reports = [
    {
      id: 'ba-1',
      kind: 'BA',
      branch: 'Pare',
      accountingPeriod: '2026-01',
      accounts: [
        { codeName: 'Cash', category: 'Neraca', amount: 15000000 },
        { codeName: 'Pendapatan Offline periode', category: 'Laba/Rugi', amount: 40000000 },
      ],
    },
    {
      id: 'ba-2',
      kind: 'BA',
      branch: 'Pare',
      accountingPeriod: '2026-02',
      accounts: [
        { codeName: 'Kas', category: 'Neraca', amount: 10000000 },
      ],
    },
    {
      id: 'ba-3',
      kind: 'BA',
      branch: 'Bogor',
      accountingPeriod: '2026-02',
      accounts: [
        { codeName: 'Kas', category: 'Neraca', amount: 5000000 },
      ],
    },
  ];

  // Scoped to Pare only (e.g. Pusat staff)
  const pareOnly = core.computeMonthlyAccountMatrix(reports, {
    branch: 'ALL',
    category: 'Neraca',
    year: '2026',
    allowedBranches: ['Pare'],
  });
  assert.equal(pareOnly.rows.length, 1);
  assert.equal(pareOnly.rows[0].codeName, 'Kas');
  assert.equal(pareOnly.rows[0].months[0], 15000000);
  assert.equal(pareOnly.rows[0].months[1], 10000000);
  assert.equal(pareOnly.rows[0].total, 25000000);
  assert.equal(pareOnly.grandTotal, 25000000);

  // Manager view across all branches & categories
  const allMat = core.computeMonthlyAccountMatrix(reports, {
    branch: 'ALL',
    category: 'ALL',
    year: '2026',
    allowedBranches: core.ALL_BRANCHES,
  });
  assert.equal(allMat.rows.length, 2);
  assert.equal(allMat.rows[0].codeName, 'Kas');
  assert.equal(allMat.rows[0].months[1], 15000000); // 10M Pare + 5M Bogor
  assert.equal(allMat.rows[0].total, 30000000);
  assert.equal(allMat.grandTotal, 70000000);

  // Server matrix overrides local when useServerMatrix=true
  const withServer = core.computeMonthlyAccountMatrix(reports, {
    branch: 'ALL',
    category: 'ALL',
    year: '2026',
    allowedBranches: core.ALL_BRANCHES,
    useServerMatrix: true,
    serverMatrix: [
      {
        year: '2026',
        branch: 'Yogya',
        category: 'Neraca',
        codeName: 'Bank',
        months: [1000, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
    ],
  });
  assert.equal(withServer.rows.length, 1);
  assert.equal(withServer.rows[0].codeName, 'Bank');
  assert.equal(withServer.rows[0].total, 3000);

  const csv = core.matrixRowsToCSV(allMat, 'id');
  assert.ok(csv.startsWith('\uFEFFKategori,Nama Akun,Januari,Februari'));
  assert.ok(csv.includes('Neraca,Kas,15000000,15000000'));
  assert.equal(csv.includes('Total Keseluruhan'), false);
});

test('Upsert-by-ID sync payload isolates staff reports and mergePulledData preserves local passwords', async () => {
  const localAccounts = [
    { username: 'manajer_fin', fullName: 'Manajer Keuangan', role: 'Manajer', position: 'Manajer Keuangan', password: 'SecretMgrPassword', branches: core.ALL_BRANCHES },
    { username: 'pusat_fin1', fullName: 'Rina Pusat', role: 'Staf', position: 'Staf Keuangan Pusat', password: 'StaffPassword1', branches: ['Pare'] },
  ];
  const reportsByUser = {
    pusat_fin1: [
      { id: 'er-1', kind: 'ER', docNumber: 'ER-2026-12-001', status: 'Proses', createdBy: 'pusat_fin1', updatedAt: '2026-12-01T00:00:00Z' },
    ],
    cabang_fin1: [
      { id: 'ba-9', kind: 'BA', docNumber: 'BA-FIN/BGR/2026/12/001', status: 'Menunggu', createdBy: 'cabang_fin1', updatedAt: '2026-12-01T00:00:00Z' },
    ],
  };

  // Staff payload must only include pusat_fin1's reports and include password for cross-device login sync
  const staffPayload = core.buildUpsertSyncPayload({ accounts: localAccounts, reportsByUser }, localAccounts[1]);
  assert.equal(staffPayload.mode, 'upsert');
  assert.equal(staffPayload.isManager, false);
  assert.equal(staffPayload.reports.length, 1);
  assert.equal(staffPayload.reports[0].id, 'er-1');
  assert.equal(staffPayload.accounts.length, 1);
  assert.equal(staffPayload.accounts[0].password, 'StaffPassword1');

  // Manager payload sends all reports
  const mgrPayload = core.buildUpsertSyncPayload({ accounts: localAccounts, reportsByUser }, localAccounts[0]);
  assert.equal(mgrPayload.isManager, true);
  assert.equal(mgrPayload.reports.length, 2);

  // Pull merge brings in manager revision notes + locked approval + matrixBulanan without erasing passwords
  const merged = core.mergePulledData(
    { accounts: localAccounts, reportsByUser },
    {
      accounts: [{ username: 'pusat_fin1', fullName: 'Rina Updated', role: 'Staf', position: 'Staf Keuangan Pusat', nik: 'LC-999' }],
      errorReports: [
        { id: 'er-1', kind: 'ER', docNumber: 'ER-2026-12-001', status: 'Revisi', managerNotes: 'Nominal belum sama', createdBy: 'pusat_fin1', updatedAt: '2026-12-02T00:00:00Z' },
      ],
      beritaAcara: [
        { id: 'ba-10', kind: 'BA', docNumber: 'BA-FIN/PAR/2026/12/002', status: 'Disetujui', branch: 'Pare', accountingPeriod: '2026-12', createdBy: 'pusat_fin1', updatedAt: '2026-12-02T00:00:00Z' },
      ],
      matrixBulanan: [{ year: '2026', branch: 'Pare', category: 'Neraca', codeName: 'Kas', months: [1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }],
    }
  );
  const rinaAcc = merged.accounts.find((a: any) => a.username === 'pusat_fin1');
  assert.equal(rinaAcc.password, 'StaffPassword1');
  assert.equal(rinaAcc.fullName, 'Rina Updated');
  assert.equal(rinaAcc.nik, 'LC-999');
  assert.equal(merged.reportsByUser.pusat_fin1.length, 2);
  assert.equal(merged.reportsByUser.pusat_fin1.find((r: any) => r.id === 'er-1').status, 'Revisi');
  assert.equal(merged.matrixBulanan.length, 1);

  // Verify live pullFromGoogleSheets & syncToGoogleSheets wrappers with mocked global fetch
  const origFetch = globalThis.fetch;
  let capturedGetUrl = '';
  let capturedPostBody = '';
  globalThis.fetch = (async (url: string, opts?: any) => {
    if (!opts || opts.method === 'GET') {
      capturedGetUrl = url;
      return {
        ok: true,
        json: async () => ({
          ok: true,
          syncedAt: '2026-12-13T12:00:00Z',
          errorReports: [{ id: 'er-1', kind: 'ER', docNumber: 'ER-2026-12-001', status: 'Revisi', createdBy: 'pusat_fin1' }],
          beritaAcara: [],
          matrixBulanan: [{ year: '2026', branch: 'Pare', category: 'Neraca', codeName: 'Kas', months: [500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }],
        }),
      } as any;
    }
    capturedPostBody = opts.body;
    return {
      ok: true,
      json: async () => ({ ok: true, syncedAt: '2026-12-13T12:05:00Z', matrixBulanan: [] }),
    } as any;
  }) as any;

  try {
    core.state.currentUser = localAccounts[1];
    core.state.accounts = localAccounts;
    core.state.reportsByUser = reportsByUser;
    const pullRes = await core.pullFromGoogleSheets({ silent: true, url: 'https://script.google.com/macros/s/demo/exec' });
    assert.equal(pullRes.ok, true);
    assert.equal(capturedGetUrl, 'https://script.google.com/macros/s/demo/exec?action=pull');
    assert.equal(pullRes.revCounts.er, 1);

    const syncRes = await core.syncToGoogleSheets({ silent: true, url: 'https://script.google.com/macros/s/demo/exec' });
    assert.equal(syncRes.ok, true);
    const parsedPost = JSON.parse(capturedPostBody);
    assert.equal(parsedPost.mode, 'upsert');
    assert.equal(parsedPost.requestedBy, 'pusat_fin1');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('UI markup and Google Apps Script Code.gs contain all required hooks for 4 updates', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(html.includes('id="btn-open-paraf-modal"'), false);
  assert.equal(html.includes('id="default-paraf-modal"'), false);
  assert.ok(html.includes('data-nav="${item.id}"'));
  assert.ok(html.includes('data-rev-badge='));
  assert.ok(html.includes('data-locked-badge='));
  assert.ok(html.includes('id="btn-editor-unlock"'));
  assert.ok(html.includes('id="matrix-filter-branch"'));
  assert.ok(html.includes('id="matrix-filter-category"'));
  assert.ok(html.includes('id="btn-export-matrix-csv"'));
  assert.ok(html.includes('id="er-overall-balance-badge"'));
  assert.ok(html.includes('Contoh: 010101'));
  assert.equal(/L\("Wajib/.test(html), false);
  assert.equal(html.includes('202601015'), false);

  const gs = fs.readFileSync(path.resolve(process.cwd(), 'google-apps-script', 'Code.gs'), 'utf8');
  assert.ok(gs.includes('upsertErrorReportsSheet_'));
  assert.ok(gs.includes('upsertBeritaAcaraSheet_'));
  assert.ok(gs.includes('isLockedServerStatus_'));
  assert.ok(gs.includes('computeMatrixBulanan_'));
  assert.ok(gs.includes('action === "pull"'));
});

test('countErrorReportsByMonth counts ERs per selected month and renders immediately right of #list-search', () => {
  const reports = [
    { id: 'e1', kind: 'ER', dateReport: '2026-12-05', docNumber: 'ER-2026-12-001' },
    { id: 'e2', kind: 'ER', dateReport: '2026-12-12', docNumber: 'ER-2026-12-002' },
    { id: 'e3', kind: 'ER', dateReport: '2026-11-20', docNumber: 'ER-2026-11-001' },
    { id: 'b1', kind: 'BA', dateReport: '2026-12-12', docNumber: 'BA-FIN/PAR/2026/12/001' },
  ];
  const dec = core.countErrorReportsByMonth(reports, '2026-12', 'id');
  assert.equal(dec.month, '2026-12');
  assert.equal(dec.monthLabel, 'Desember 2026');
  assert.equal(dec.count, 2);

  const nov = core.countErrorReportsByMonth(reports, '2026-11', 'en');
  assert.equal(nov.month, '2026-11');
  assert.equal(nov.monthLabel, 'November 2026');
  assert.equal(nov.count, 1);

  const oct = core.countErrorReportsByMonth(reports, '2026-10', 'id');
  assert.equal(oct.count, 0);

  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const searchIdx = html.indexOf('id="list-search"');
  const boxIdx = html.indexOf('id="er-monthly-count-box"');
  const newBtnIdx = html.indexOf('data-new-report="${kind}"');
  assert.ok(searchIdx > 0 && boxIdx > searchIdx && newBtnIdx > boxIdx);
});

test('Enter row splice (i+1), BA account move up/down, and Neraca-above-Laba/Rugi auto-grouping', () => {
  const initialAccounts = [
    { id: 'a1', codeName: 'Kas', category: 'Neraca', amount: 100 },
    { id: 'a2', codeName: 'Pendapatan Offline periode', category: 'Laba/Rugi', amount: 500 },
    { id: 'a3', codeName: 'Bank', category: 'Neraca', amount: 200 },
    { id: 'a4', codeName: 'Listrik Siswa', category: 'Laba/Rugi', amount: 50 },
  ];

  // Neraca selalu dikelompokkan di atas Laba/Rugi sambil menjaga urutan relatif
  const grouped = core.groupBeritaAcaraAccounts(initialAccounts);
  assert.deepEqual(Array.from(grouped.map((a: any) => a.id)), ['a1', 'a3', 'a2', 'a4']);

  // Sisipkan tepat setelah indeks 0 (Kas) -> muncul di indeks 1 sebelum Bank
  const inserted = core.insertAccountRowAfter(grouped, 0);
  assert.equal(inserted.newIndex, 1);
  assert.equal(inserted.accounts[1].category, 'Neraca');
  assert.equal(inserted.accounts[0].id, 'a1');
  assert.equal(inserted.accounts[2].id, 'a3');

  // Geser Bank ke atas -> bertukar dengan baris sisipan, tidak bisa keluar dari kelompok Neraca ke Laba/Rugi
  const movedUp = core.moveAccountRowInGroup(inserted.accounts, 2, 'up');
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.accounts[1].id, 'a3');

  const boundaryBlocked = core.moveAccountRowInGroup(movedUp.accounts, 2, 'down');
  assert.equal(boundaryBlocked.moved, false);

  // Sisipkan baris transaksi ER tepat di indeks i + 1
  const erRows = [
    { id: 'r1', date: '2026-12-01', transaction: 'Baris 1', errorEntries: [], correctionEntries: [] },
    { id: 'r2', date: '2026-12-02', transaction: 'Baris 2', errorEntries: [], correctionEntries: [] },
  ];
  const erInserted = core.insertErrorReportRowAfter(erRows, 0, '2026-12-12');
  assert.equal(erInserted.newIndex, 1);
  assert.equal(erInserted.rows.length, 3);
  assert.equal(erInserted.rows[0].id, 'r1');
  assert.equal(erInserted.rows[2].id, 'r2');
});

test('Draft vs Send workflow isolates Drafts from Manager, locks Terkirim for Staff, and keeps ER dataStatus informational', () => {
  const staff = {
    username: 'pusat_fin1',
    fullName: 'Rina Pusat',
    position: 'Staf Keuangan Pusat',
    nik: '010101',
    role: 'Staf',
    branches: ['Pare'],
  };
  const mgr = core.DEFAULT_ACCOUNTS[0];

  const erDraft = core.createEmptyErrorReport(staff, []);
  erDraft.description = 'Salah jurnal kas';
  erDraft.dataStatus = 'Selesai'; // Status Data pada form ER hanya bersifat informasional
  erDraft.rows[0].errorEntries = [{ pos: 'Debit', entity: 'PAR', account: 'Kas', amount: 100000 }];
  erDraft.rows[0].correctionEntries = [
    { pos: 'Debit', entity: 'PAR', account: 'Bank', amount: 100000 },
    { pos: 'Kredit', entity: 'PAR', account: 'Kas', amount: 100000 },
  ];

  assert.equal(erDraft.status, 'Draft');
  assert.equal(core.isReportLockedForStaff(erDraft), false);

  const baDraft = core.createEmptyBeritaAcara(staff, []);
  assert.equal(baDraft.status, 'Draft');

  const store: any = { pusat_fin1: [erDraft, baDraft] };

  // Manager tidak melihat Draft & computeManagerSummary mengabaikan Draft
  const mgrVisibleDraft = core.getVisibleReportsForUser(store, mgr);
  assert.equal(mgrVisibleDraft.length, 0);
  const draftSummary = core.computeManagerSummary([erDraft, baDraft], [mgr, staff]);
  assert.equal(draftSummary.erTotal, 0);
  assert.equal(draftSummary.baTotal, 0);

  // Staf mengirim ER -> status menjadi Terkirim, terkunci bagi Staf, dan masuk antrean Manajer
  const submitRes = core.submitReportToManager(store, erDraft, staff, 'id', [mgr, staff], { pusat_fin1: 'data:image/png;base64,PARAF_STAF' });
  assert.equal(submitRes.ok, true);
  assert.equal(submitRes.submittedReport.status, 'Terkirim');
  assert.equal(submitRes.submittedReport.dataStatus, 'Selesai');
  assert.ok(submitRes.submittedReport.submittedAt);
  assert.equal(core.isReportLockedForStaff(submitRes.submittedReport), true);
  assert.equal(core.isReportLocked(submitRes.submittedReport), false);

  const mgrVisibleAfterSend = core.getVisibleReportsForUser(submitRes.reportsByUser, mgr);
  assert.equal(mgrVisibleAfterSend.length, 1);
  assert.equal(mgrVisibleAfterSend[0].id, erDraft.id);

  // Manajer mengembalikan ke Revisi -> kunci Staf terbuka kembali
  const revRes = core.unlockReportToRevision(submitRes.reportsByUser, erDraft.id, 'pusat_fin1', mgr, 'Mohon lengkapi bukti');
  assert.equal(revRes.ok, true);
  assert.equal(revRes.updatedReport.status, 'Revisi');
  assert.equal(core.isReportLockedForStaff(revRes.updatedReport), false);
});

test('Centralized Paraf UI removes inline uploaders inside forms/verify modal and supports cross-device login', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  // Hitung kemunculan data-upload-paraf: hanya boleh ada di Profil Pengguna (bukan di top bar, ER form, BA form, atau Manager Verify modal)
  const matches = html.match(/data-upload-paraf=/g) || [];
  assert.equal(matches.length, 1);
  assert.ok(html.includes('data-go-profile-paraf="true"'));
  assert.ok(html.includes('id="btn-submit-report"'));
  assert.ok(html.includes('id="submit-confirm-modal"'));
  assert.ok(html.includes('id="btn-confirm-submit-report"'));
  assert.ok(html.includes('name="er-data-status"'));
  assert.ok(html.includes('data-ba-group-header="Neraca"'));
  assert.ok(html.includes('data-ba-group-header="Laba/Rugi"'));
  assert.ok(html.includes('data-ba-move-acc="up"'));

  const accounts = [
    ...core.DEFAULT_ACCOUNTS,
    { username: 'Budi_Cabang', password: 'PassWord#99', fullName: 'Budi Cabang', position: 'Staf Keuangan Cabang', role: 'Staf', branches: ['Bogor'] },
  ];
  assert.ok(core.authenticateUser(accounts, '  budi_cabang ', 'PassWord#99'));
  assert.equal(core.authenticateUser(accounts, 'budi_cabang', 'Salah'), null);
});

test('Google Apps Script Code.gs provisions dynamic sheets, syncs passwords, preserves Draft vs Terkirim, and avoids clearContent()', () => {
  const gsPath = path.resolve(process.cwd(), 'google-apps-script', 'Code.gs');
  const gsCode = fs.readFileSync(gsPath, 'utf8');
  assert.equal(/\.clearContent\s*\(/i.test(gsCode), false);
  assert.equal(/pusat_fin1|cabang_fin1/i.test(gsCode), false);

  // Mock Google Apps Script SpreadsheetApp environment
  const sheetsMap = new Map<string, any>();

  function colIdxToLetter(idx1: number): string {
    let n = idx1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function createMockSheet(name: string) {
    const grid: any[][] = [];
    const notes: string[][] = [];
    const sheet: any = {
      _name: name,
      _grid: grid,
      _notes: notes,
      _frozenRows: 0,
      _frozenCols: 0,
      getName: () => name,
      setFrozenRows: (n: number) => { sheet._frozenRows = n; },
      setFrozenColumns: (n: number) => { sheet._frozenCols = n; },
      setColumnWidth: () => sheet,
      getLastRow: () => grid.length,
      getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
      getDataRange: () => sheet.getRange(1, 1, Math.max(1, sheet.getLastRow()), Math.max(1, sheet.getLastColumn())),
      insertRowAfter: (afterRow: number) => {
        grid.splice(afterRow, 0, []);
        notes.splice(afterRow, 0, []);
      },
      deleteColumn: (colPosition: number) => {
        const cIdx = colPosition - 1;
        for (const row of grid) {
          if (cIdx < row.length) row.splice(cIdx, 1);
        }
        for (const nrow of notes) {
          if (cIdx < nrow.length) nrow.splice(cIdx, 1);
        }
      },
      getRange: (row: number, col: number, numRows = 1, numCols = 1) => {
        const rangeObj: any = {
          getValues: () => {
            const out: any[][] = [];
            for (let r = 0; r < numRows; r++) {
              const rowArr = grid[row - 1 + r] || [];
              const slice: any[] = [];
              for (let c = 0; c < numCols; c++) {
                slice.push(rowArr[col - 1 + c] !== undefined ? rowArr[col - 1 + c] : '');
              }
              out.push(slice);
            }
            return out;
          },
          getValue: () => rangeObj.getValues()[0][0],
          getFormula: () => {
            const v = rangeObj.getValues()[0][0];
            return typeof v === 'string' && v.startsWith('=') ? v : '';
          },
          getNotes: () => {
            const out: string[][] = [];
            for (let r = 0; r < numRows; r++) {
              const rowArr = notes[row - 1 + r] || [];
              const slice: string[] = [];
              for (let c = 0; c < numCols; c++) {
                slice.push(rowArr[col - 1 + c] !== undefined ? rowArr[col - 1 + c] : '');
              }
              out.push(slice);
            }
            return out;
          },
          setNote: (txt: string) => {
            const rIdx = row - 1;
            const cIdx = col - 1;
            while (notes.length <= rIdx) notes.push([]);
            notes[rIdx][cIdx] = String(txt || '');
            return rangeObj;
          },
          clearNote: () => {
            const rIdx = row - 1;
            const cIdx = col - 1;
            if (notes[rIdx]) notes[rIdx][cIdx] = '';
            return rangeObj;
          },
          setValues: (vals: any[][]) => {
            for (let r = 0; r < vals.length; r++) {
              const rIdx = row - 1 + r;
              while (grid.length <= rIdx) grid.push([]);
              for (let c = 0; c < vals[r].length; c++) {
                grid[rIdx][col - 1 + c] = vals[r][c];
              }
            }
            return rangeObj;
          },
          setValue: (v: any) => rangeObj.setValues([[v]]),
          setFormula: (f: string) => rangeObj.setValues([[f]]),
          setBackground: () => rangeObj,
          setFontColor: () => rangeObj,
          setFontWeight: () => rangeObj,
          setFontSize: () => rangeObj,
          setHorizontalAlignment: () => rangeObj,
          setVerticalAlignment: () => rangeObj,
          setNumberFormat: () => rangeObj,
          setWrap: () => rangeObj,
        };
        return rangeObj;
      },
      appendRow: (arr: any[]) => {
        grid.push([...arr]);
      },
      deleteRows: (rowPosition: number, howMany: number) => {
        grid.splice(rowPosition - 1, howMany);
        notes.splice(rowPosition - 1, howMany);
      },
    };
    return sheet;
  }

  const ssMock = {
    getSheets: () => Array.from(sheetsMap.values()),
    getSheetByName: (name: string) => sheetsMap.get(name) || null,
    insertSheet: (name: string) => {
      const sh = createMockSheet(name);
      sheetsMap.set(name, sh);
      return sh;
    },
  };

  let capturedWaitMs = 0;
  const gsSandbox: Record<string, any> = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ssMock },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        waitLock: (ms: number) => { capturedWaitMs = ms; },
        hasLock: () => true,
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _text: txt,
        setMimeType() { return this; },
        getContent() { return this._text; },
      }),
    },
    Utilities: {
      formatDate: (d: Date, _tz: string, fmt: string) => {
        if (fmt === 'yyyy-MM-dd') return d.toISOString().slice(0, 10);
        if (fmt === 'yyyy-MM') return d.toISOString().slice(0, 7);
        if (fmt === 'yyyy-MM-dd HH:mm:ss') return d.toISOString().slice(0, 19).replace('T', ' ');
        return d.toISOString();
      },
    },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    JSON,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    parseInt,
    parseFloat,
    isNaN,
    decodeURIComponent,
    console,
  };
  vm.createContext(gsSandbox);
  vm.runInContext(gsCode, gsSandbox);

  // 1. Setup system sheets -> Informasi_User and Log_Aktivitas exist with exact headers & no hardcoded users
  const setupRes = gsSandbox.setupSystemSheets();
  assert.equal(setupRes.ok, true);
  assert.ok(sheetsMap.has('Informasi_User'));
  assert.ok(sheetsMap.has('Log_Aktivitas'));
  assert.equal(sheetsMap.get('Informasi_User').getLastRow(), 1);
  assert.deepEqual(Array.from(sheetsMap.get('Informasi_User')._grid[0]), [
    'Username',
    'Kata Sandi',
    'Nama Lengkap',
    'NIK',
    'Kategori / Posisi',
    'Peran',
    'Cakupan Cabang',
    'Status Akun',
    'Terakhir Sinkron',
  ]);
  assert.deepEqual(Array.from(sheetsMap.get('Log_Aktivitas')._grid[0]), [
    'Waktu (WIB)',
    'Username',
    'Nama / Peran',
    'Aktivitas',
    'Detail / No. Dokumen',
    'Jumlah Data',
    'Keterangan / Perangkat',
  ]);

  // 2. Register user via e.parameter.payload (mobile/Safari compatibility) -> creates BA_siti_fin & ER_siti_fin
  const regOut = gsSandbox.doPost({
    parameter: {
      payload: JSON.stringify({
        action: 'registerUser',
        requestedBy: 'manajer_fin',
        requestedName: 'Manajer Keuangan',
        isManager: true,
        deviceInfo: 'Safari Mobile iOS',
        user: {
          username: 'siti_fin',
          password: 'SitiPassword#2026',
          fullName: 'Siti Keuangan',
          position: 'Staf Keuangan Cabang',
          nik: '010101',
          role: 'Staf',
          branches: ['Bogor'],
        },
      }),
    },
  });
  assert.equal(capturedWaitMs, 20000);
  const regParsed = JSON.parse(regOut.getContent());
  assert.equal(regParsed.ok, true, regParsed.error || '');
  assert.ok(sheetsMap.has('BA_siti_fin'));
  assert.ok(sheetsMap.has('ER_siti_fin'));
  assert.equal(sheetsMap.get('BA_siti_fin')._frozenRows, 1);
  assert.equal(sheetsMap.get('BA_siti_fin')._frozenCols, 3);
  assert.equal(sheetsMap.get('ER_siti_fin')._frozenRows, 1);
  assert.equal(sheetsMap.get('ER_siti_fin')._frozenCols, 2);
  assert.equal(sheetsMap.get('ER_siti_fin')._grid[0][0], 'TOTAL ERROR REPORT');
  assert.equal(sheetsMap.get('ER_siti_fin')._grid[1][0], '=COUNTA(C2:2)');
  assert.equal(sheetsMap.get('ER_siti_fin')._grid[2][0], 'Kali Membuat Error Report');
  assert.equal(sheetsMap.get('ER_siti_fin')._grid[0][1], 'Tanggal Laporan');
  assert.equal(sheetsMap.get('ER_siti_fin')._grid[12][1], 'Tanggal Verifikasi');
  assert.equal(sheetsMap.get('Informasi_User')._grid[1][0], 'siti_fin');
  assert.equal(sheetsMap.get('Informasi_User')._grid[1][1], 'SitiPassword#2026');
  assert.equal(sheetsMap.get('Informasi_User')._grid[1][7], 'Aktif');

  // 3. Staff upserts BA & ER -> check horizontal Jan-Dec =SUM(D...:O...) and ER status separation
  const upsertOut = gsSandbox.doPost({
    postData: {
      contents: JSON.stringify({
        mode: 'upsert',
        requestedBy: 'siti_fin',
        isManager: false,
        accounts: [
          {
            username: 'siti_fin',
            password: 'SitiPassword#2026',
            fullName: 'Siti Keuangan',
            position: 'Staf Keuangan Cabang',
            nik: '010101',
            role: 'Staf',
            branches: ['Bogor'],
          },
        ],
        reports: [
          {
            id: 'ba-siti-1',
            kind: 'BA',
            docNumber: 'BA-FIN/BGR/2026/02/001',
            branch: 'Bogor',
            accountingPeriod: '2026-02',
            dateReport: '2026-02-28',
            status: 'Terkirim',
            submittedAt: '2026-02-28T10:00:00Z',
            createdBy: 'siti_fin',
            createdByName: 'Siti Keuangan',
            createdByNik: '010101',
            accounts: [
              { id: 'acc-1', codeName: 'Kas', category: 'Neraca', amount: 12500000, finding: 'OK', conformity: 'Sesuai' },
              { id: 'acc-2', codeName: 'Pendapatan Offline periode', category: 'Laba/Rugi', amount: 45000000, finding: 'Cek transfer', conformity: 'Perlu Penyesuaian' },
            ],
            branchAnalyses: [{ id: 'ana-1', branch: 'Bogor', revenue: 45000000, expense: 20000000, varianceNote: 'Naik 5%' }],
            recommendations: ['Rekonsiliasi harian'],
            exceptions: [{ id: 'exc-1', item: 'Kas Kecil', reason: 'Selisih bon', pic: 'Siti Keuangan' }],
            archivedDocs: [{ id: 'doc-1', name: 'Rekening Koran', docNo: 'RK-02', location: 'Ordner #1', status: 'Fisik & Digital' }],
          },
          {
            id: 'er-siti-1',
            kind: 'ER',
            docNumber: 'ER-2026-02-001',
            dateReport: '2026-02-15',
            type: 'KOREKSI JURNAL',
            personInCharge: 'Siti Keuangan',
            description: 'Koreksi Kas Bogor',
            dataStatus: 'Selesai',
            status: 'Draft',
            createdBy: 'siti_fin',
            rows: [],
          },
        ],
      }),
    },
  });
  const upsertParsed = JSON.parse(upsertOut.getContent());
  assert.equal(upsertParsed.ok, true, upsertParsed.error || '');

  const baGrid = sheetsMap.get('BA_siti_fin')._grid;
  const kasRowIdx = baGrid.findIndex((r: any[]) => r[0] === '[Akun Neraca]' && r[2] === 'Kas');
  assert.ok(kasRowIdx > 0);
  // Februari is column E (index 4), Total column P (index 15) has =SUM(D...:O...)
  assert.equal(baGrid[kasRowIdx][4], 12500000);
  assert.equal(baGrid[kasRowIdx][15], `=SUM(D${kasRowIdx + 1}:O${kasRowIdx + 1})`);

  // Staff cannot overwrite locked Terkirim BA, while Draft ER remains editable
  const staffLockedRes = JSON.parse(
    gsSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          mode: 'upsert',
          requestedBy: 'siti_fin',
          isManager: false,
          reports: [
            { id: 'ba-siti-1', kind: 'BA', branch: 'Bogor', accountingPeriod: '2026-02', dateReport: '2026-02-28', status: 'Draft', createdBy: 'siti_fin', accounts: [] },
            { id: 'er-siti-1', kind: 'ER', docNumber: 'ER-2026-02-001', dateReport: '2026-02-15', description: 'Draft ER teredit', dataStatus: 'Selesai', status: 'Draft', createdBy: 'siti_fin', rows: [] },
          ],
        }),
      },
    }).getContent()
  );
  assert.equal(staffLockedRes.skippedLockedCount, 1);
  assert.equal(staffLockedRes.upsertedCount, 1);

  // 4. Manager verifies BA -> logged as Verifikasi / Approval Manajer
  const mgrApproveRes = JSON.parse(
    gsSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          mode: 'upsert',
          requestedBy: 'manajer_fin',
          requestedName: 'Manajer Keuangan',
          isManager: true,
          reports: [
            { id: 'ba-siti-1', kind: 'BA', docNumber: 'BA-FIN/BGR/2026/02/001', branch: 'Bogor', accountingPeriod: '2026-02', dateReport: '2026-02-28', status: 'Disetujui', verifiedBy: 'Manajer Keuangan', verifiedAt: '2026-02-28T12:00:00Z', createdBy: 'siti_fin', accounts: [] },
          ],
        }),
      },
    }).getContent()
  );
  assert.equal(mgrApproveRes.ok, true);

  // 5. Delete Draft ER -> succeeds & logs deletion in Log_Aktivitas
  const delRes = JSON.parse(
    gsSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          action: 'deleteReport',
          requestedBy: 'siti_fin',
          isManager: false,
          reportId: 'er-siti-1',
          kind: 'ER',
          owner: 'siti_fin',
        }),
      },
    }).getContent()
  );
  assert.equal(delRes.ok, true);
  assert.equal(delRes.deleted, true);

  const logsGrid = sheetsMap.get('Log_Aktivitas')._grid;
  assert.ok(logsGrid.some((r: any[]) => r[3] === 'Registrasi User Baru' && String(r[6]).includes('Safari Mobile iOS')));
  assert.ok(logsGrid.some((r: any[]) => r[3] === 'Verifikasi / Approval Manajer'));
  assert.ok(logsGrid.some((r: any[]) => r[3] === 'Hapus Dokumen'));

  // 6. Pull returns accounts (including password), BA, and matrixBulanan
  const pullOut = gsSandbox.doGet({ parameter: { action: 'pull' } });
  const pullParsed = JSON.parse(pullOut.getContent());
  assert.equal(pullParsed.ok, true);
  assert.equal(pullParsed.accounts.length, 1);
  assert.equal(pullParsed.accounts[0].password, 'SitiPassword#2026');
  assert.equal(pullParsed.accounts[0].status, 'Aktif');
  assert.equal(pullParsed.errorReports.length, 0);
  assert.equal(pullParsed.beritaAcara.length, 1);
  const pulledBa = pullParsed.beritaAcara[0];
  assert.equal(pulledBa.status, 'Disetujui');
  assert.equal(pulledBa.createdByNik, '010101');
  assert.equal(pulledBa.accounts[1].conformity, 'Perlu Penyesuaian');
  assert.equal(pulledBa.branchAnalyses[0].branch, 'Bogor');
  assert.equal(pulledBa.branchAnalyses[0].revenue, 45000000);
  assert.equal(pulledBa.exceptions[0].item, 'Kas Kecil');
  assert.equal(pulledBa.archivedDocs[0].docNo, 'RK-02');
  assert.ok(pullParsed.matrixBulanan.some((m: any) => m.codeName === 'Kas' && m.months[1] === 12500000));

  // 7. doGet handles internal errors gracefully and returns valid JSON { ok: false, error }
  const brokenPullOut = gsSandbox.doGet({
    parameter: {
      get action() {
        throw new Error('Simulasi gangguan jaringan');
      },
    },
  });
  const brokenPullParsed = JSON.parse(brokenPullOut.getContent());
  assert.equal(brokenPullParsed.ok, false);
  assert.ok(String(brokenPullParsed.error).includes('Simulasi gangguan jaringan'));
});

test('Profile Position locks for non-managers, Login screen has password eye toggle and landscape PC/Tablet + portrait Mobile layout', () => {
  const accounts = [
    ...core.DEFAULT_ACCOUNTS,
    { username: 'staff_lock_test', password: 'Pass#1234', fullName: 'Staff Awal', position: 'Staf Keuangan Cabang', role: 'Staf', nik: '010101', branches: ['Bogor'] },
  ];
  const staff = accounts.find((a: any) => a.username === 'staff_lock_test');
  const mgr = accounts.find((a: any) => a.username === 'manajer_fin');

  // Non-manager cannot change position even if payload requests another position
  const staffRes = core.updateUserProfileInfo(accounts, staff, {
    fullName: 'Staff Baru',
    position: 'Manajer Keuangan',
    nik: '020202',
  }, 'id');
  assert.equal(staffRes.ok, true);
  assert.equal(staffRes.positionLocked, true);
  assert.equal(staffRes.updatedUser.fullName, 'Staff Baru');
  assert.equal(staffRes.updatedUser.nik, '020202');
  assert.equal(staffRes.updatedUser.position, 'Staf Keuangan Cabang');

  // Manager can update profile freely
  const mgrRes = core.updateUserProfileInfo(accounts, mgr, {
    fullName: 'Manajer Utama',
    position: 'Manajer Keuangan',
    nik: '000001',
  }, 'id');
  assert.equal(mgrRes.ok, true);
  assert.equal(mgrRes.positionLocked, false);
  assert.equal(mgrRes.updatedUser.fullName, 'Manajer Utama');

  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('id="btn-toggle-login-password"'));
  assert.ok(html.includes('id="login-brand-panel"'));
  assert.ok(html.includes('id="login-form-panel"'));
  assert.ok(html.includes('grid-cols-1 md:grid-cols-12'));
  assert.ok(html.includes('id="profile-position-lock-badge"'));
});

test('loadAccounts and mergePulledData self-heal manajer_fin when localStorage or remote pull lacks a password', () => {
  // 1. Polluted localStorage with empty password for manajer_fin
  storageMap.set(
    'simbaer_accounts_v3',
    JSON.stringify([{ username: 'manajer_fin', fullName: 'Manajer Keuangan', role: 'Manajer', password: '' }])
  );
  const healedEmpty = core.loadAccounts();
  assert.ok(core.authenticateUser(healedEmpty, 'manajer_fin', 'FinMgr#2026'));

  // 2. Polluted localStorage missing manajer_fin completely
  storageMap.set(
    'simbaer_accounts_v3',
    JSON.stringify([{ username: 'staf_cabang', fullName: 'Staf Cabang', role: 'Staf', password: 'Pass#1234', branches: ['Bogor'] }])
  );
  const healedMissing = core.loadAccounts();
  assert.ok(core.authenticateUser(healedMissing, 'manajer_fin', 'FinMgr#2026'));
  assert.ok(core.authenticateUser(healedMissing, 'staf_cabang', 'Pass#1234'));

  // 3. Remote pull returns manajer_fin without password -> must not wipe FinMgr#2026
  const merged = core.mergePulledData(
    { accounts: [], reportsByUser: {} },
    { accounts: [{ 'Nama Pengguna': 'manajer_fin', 'Nama Lengkap': 'Manajer Keuangan', Peran: 'Manajer', 'Kata Sandi': '' }] }
  );
  assert.ok(core.authenticateUser(merged.accounts, 'manajer_fin', 'FinMgr#2026'));
});

test('loadAccounts performs one-time stale password recovery for manajer_fin while preserving subsequent user password changes', () => {
  // Simulate stale non-empty password left in preview localStorage from prior session before snapshot restore
  storageMap.delete('simbaer_accounts_healed_v4');
  storageMap.set(
    'simbaer_accounts_v3',
    JSON.stringify([
      { username: 'manajer_fin', fullName: 'Manajer Keuangan', role: 'Manajer', password: 'StaleOldPassword#99' },
      { username: 'staf_bogor', fullName: 'Staf Bogor', role: 'Staf', password: 'StaffPass#1', branches: ['Bogor'] },
    ])
  );

  const recovered = core.loadAccounts();
  assert.ok(core.authenticateUser(recovered, 'manajer_fin', 'FinMgr#2026'));
  // Supports invisible zero-width characters / whitespace when copy-pasting credentials
  assert.ok(core.authenticateUser(recovered, ' manajer_fin\u200B', '\uFEFFFinMgr#2026 '));
  // Staff account preserved
  assert.ok(core.authenticateUser(recovered, 'staf_bogor', 'StaffPass#1'));
  assert.equal(storageMap.get('simbaer_accounts_healed_v4'), '1');

  // After user intentionally updates manager password via Profil Pengguna, loadAccounts must keep the new password
  const pwdUpdate = core.changeAccountPassword(recovered, 'manajer_fin', 'FinMgr#2026', 'NewPreviewMgr#2026', 'NewPreviewMgr#2026');
  assert.equal(pwdUpdate.ok, true);
  core.saveAccounts(pwdUpdate.accounts);

  const reloaded = core.loadAccounts();
  assert.ok(core.authenticateUser(reloaded, 'manajer_fin', 'NewPreviewMgr#2026'));
  assert.equal(core.authenticateUser(reloaded, 'manajer_fin', 'FinMgr#2026'), null);
});

test('manajer_fin retains Manajer role even if localStorage or remote pull has role Staf', () => {
  storageMap.set('simbaer_accounts_healed_v4', '1');
  storageMap.set(
    'simbaer_accounts_v3',
    JSON.stringify([
      { username: 'manajer_fin', fullName: 'Manajer Keuangan', role: 'Staf', position: 'Staf Keuangan Pusat', password: 'FinMgr#2026', branches: ['Pare'] },
    ])
  );
  const healed = core.loadAccounts();
  const mgr = healed.find((a: any) => a.username === 'manajer_fin');
  assert.equal(mgr.role, 'Manajer');
  assert.equal(core.isManagerRole(mgr), true);
  assert.equal(mgr.position, 'Manajer Keuangan');
  assert.equal(mgr.branchAccessLabel, 'Semua Cabang');

  const merged = core.mergePulledData(
    { accounts: healed, reportsByUser: {} },
    { accounts: [{ 'Nama Pengguna': 'manajer_fin', Peran: 'Staf', 'Kategori / Posisi': 'Staf Keuangan Cabang' }] }
  );
  const mgrMerged = merged.accounts.find((a: any) => a.username === 'manajer_fin');
  assert.equal(mgrMerged.role, 'Manajer');
  assert.equal(core.isManagerRole(mgrMerged), true);
  assert.equal(mgrMerged.position, 'Manajer Keuangan');
});

test('Auto WhatsApp redirect on Kirim ke Manajer formats concise approval greeting for 6281770440786 and UI has aesthetic animation hooks', () => {
  assert.equal(core.MANAGER_WHATSAPP_NUMBER, '6281770440786');

  // Module-aware approval greetings in ID & EN
  assert.equal(core.getWhatsAppApprovalGreeting('ER', 'id'), 'Mohon persetujuannya untuk Error Report');
  assert.equal(core.getWhatsAppApprovalGreeting('BA', 'id'), 'Mohon persetujuannya untuk Berita Acara');
  assert.equal(core.getWhatsAppApprovalGreeting('ER', 'en'), 'Please approve this Error Report');
  assert.equal(core.getWhatsAppApprovalGreeting('BA', 'en'), 'Please approve this Accountability Report');

  const staff = {
    username: 'pusat_fin1',
    fullName: 'Rina Pusat',
    position: 'Staf Keuangan Pusat',
    nik: '010101',
    role: 'Staf',
    branches: ['Pare'],
  };

  const erReport = {
    kind: 'ER',
    docNumber: 'ER-2026-12-007',
    locationDetail: 'Pare',
    description: 'Koreksi salah posting kas kecil bulan Desember pada jurnal operasional harian cabang yang cukup panjang deskripsinya',
    createdBy: 'pusat_fin1',
    createdByName: 'Rina Pusat',
  };
  const erMsg = core.buildManagerWhatsAppMessage(erReport, staff, 'id', [staff]);
  assert.ok(erMsg.startsWith('Mohon persetujuannya untuk Error Report'));
  assert.ok(erMsg.includes('Pengaju: Rina Pusat'));
  assert.ok(erMsg.includes('No. Dokumen: ER-2026-12-007'));
  assert.ok(erMsg.includes('Ket.: Pare - '));
  assert.ok(erMsg.length < 200);

  const baReport = {
    kind: 'BA',
    docNumber: 'BA-FIN/BGR/2026/12/003',
    branch: 'Bogor',
    accountingPeriod: '2026-12',
    accounts: [{ codeName: 'Kas' }, { codeName: 'Bank' }],
    createdBy: 'pusat_fin1',
    createdByName: 'Rina Pusat',
  };
  const baUrl = core.buildManagerWhatsAppUrl(baReport, staff, 'id', [staff]);
  assert.ok(baUrl.startsWith('https://wa.me/6281770440786?text='));
  const decodedBa = decodeURIComponent(baUrl.split('?text=')[1]);
  assert.ok(decodedBa.startsWith('Mohon persetujuannya untuk Berita Acara'));
  assert.ok(decodedBa.includes('Pengaju: Rina Pusat'));
  assert.ok(decodedBa.includes('No. Dokumen: BA-FIN/BGR/2026/12/003'));
  assert.ok(decodedBa.includes('Ket.: BAHK Cab. Bogor (Desember 2026, 2 akun)'));

  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  // Auto-redirect triggered on #btn-confirm-submit-report without window.open or window.alert
  assert.ok(html.includes('openWhatsAppUrl(waUrl)'));
  assert.ok(html.includes('id="wa-redirect-banner"'));
  assert.ok(html.includes('id="btn-whatsapp-fallback-link"'));
  assert.ok(html.includes('id="btn-dismiss-wa-banner"'));
  assert.equal(/\bwindow\.open\s*\(/.test(html), false);
  assert.equal(/\bwindow\.alert\s*\(/.test(html), false);

  // Aesthetic & interactive polish CSS hooks + reduced motion support
  for (const hook of [
    'sim-surface-card',
    'sim-card-hover',
    'sim-btn',
    'sim-nav-btn',
    'sim-view-enter',
    'sim-modal-backdrop',
    'sim-modal-panel',
    'sim-toast-enter',
    'sim-input',
    'prefers-reduced-motion',
  ]) {
    assert.ok(html.includes(hook), `Missing UI polish hook: ${hook}`);
  }
});

test('Top bar replaces quick-create buttons with icon-only notification bell and surfaces Manager approval & notes automatically', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(html.includes('id="btn-top-new-er"'), false);
  assert.equal(html.includes('id="btn-top-new-ba"'), false);
  assert.ok(html.includes('id="btn-notifications"'));
  assert.ok(html.includes('id="notification-panel"'));
  assert.ok(html.includes('id="btn-mark-all-notifs-read"'));
  assert.ok(html.includes('data-notif-open='));

  const staff = {
    username: 'pusat_fin1',
    fullName: 'Rina Pusat',
    position: 'Staf Keuangan Pusat',
    role: 'Staf',
    branches: ['Pare'],
  };
  const reportsStore = {
    pusat_fin1: [
      {
        id: 'ba-ok-1',
        kind: 'BA',
        docNumber: 'BA-FIN/PAR/2026/12/001',
        status: 'Disetujui',
        managerNotes: 'Laporan lengkap dan disetujui.',
        verifiedBy: 'Manajer Keuangan',
        verifiedAt: '2026-12-15T10:00:00Z',
        createdBy: 'pusat_fin1',
      },
      {
        id: 'er-rev-1',
        kind: 'ER',
        docNumber: 'ER-2026-12-002',
        status: 'Revisi',
        managerNotes: 'Lampirkan bukti transfer',
        verifiedBy: 'Manajer Keuangan',
        verifiedAt: '2026-12-15T11:00:00Z',
        createdBy: 'pusat_fin1',
      },
      {
        id: 'er-draft-1',
        kind: 'ER',
        docNumber: 'ER-2026-12-003',
        status: 'Draft',
        managerNotes: '',
        createdBy: 'pusat_fin1',
      },
    ],
    cabang_fin1: [
      {
        id: 'ba-other-1',
        kind: 'BA',
        docNumber: 'BA-FIN/BGR/2026/12/009',
        status: 'Disetujui',
        managerNotes: 'Approved cabang lain',
        verifiedBy: 'Manajer Keuangan',
        verifiedAt: '2026-12-15T12:00:00Z',
        createdBy: 'cabang_fin1',
      },
    ],
  };

  // Staff only gets notifications for their own reports that Manager approved/verified or left notes on
  const notif1 = core.computeUserNotifications(reportsStore, staff, {}, 'id');
  assert.equal(notif1.totalCount, 2);
  assert.equal(notif1.unreadCount, 2);
  assert.equal(notif1.items[0].id, 'er-rev-1'); // sorted newest first
  assert.equal(notif1.items[1].id, 'ba-ok-1');
  assert.equal(notif1.items[1].isApproved, true);
  assert.equal(notif1.items[1].hasNotes, true);

  // Marking single notification as read decreases unreadCount to 1
  const readOne = core.markNotificationSignatureRead({}, 'pusat_fin1', notif1.items[0].signature);
  const notif2 = core.computeUserNotifications(reportsStore, staff, readOne, 'id');
  assert.equal(notif2.unreadCount, 1);

  // If Manager updates notes on the same doc, a new signature is produced so it becomes unread again
  reportsStore.pusat_fin1[1].managerNotes = 'Lampirkan bukti transfer terbaru';
  reportsStore.pusat_fin1[1].verifiedAt = '2026-12-15T13:00:00Z';
  const notif3 = core.computeUserNotifications(reportsStore, staff, readOne, 'id');
  assert.equal(notif3.unreadCount, 2);

  // Marking all read clears unread badge
  const readAll = core.markAllNotificationsRead(readOne, 'pusat_fin1', notif3.items);
  const notif4 = core.computeUserNotifications(reportsStore, staff, readAll, 'id');
  assert.equal(notif4.unreadCount, 0);
});

test('Notification date+time formatting (no [object Object]), 2-col profile, ER filter sync, Neraca-first matrix, and BA Budget vs Realization', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const codeGs = fs.readFileSync(path.resolve(process.cwd(), 'google-apps-script/Code.gs'), 'utf8');

  // 1. Notification timestamp: never [object Object], renders date + HH:mm in bottom-right
  const dtId = core.formatNotificationDateTime('2026-12-16T11:18:00.000Z', '2026-12-16', 'id');
  assert.equal(typeof dtId, 'string');
  assert.equal(dtId.includes('[object Object]'), false);
  assert.match(dtId, /\d{2}:\d{2}/);
  assert.match(dtId, /2026/);

  const dtFallback = core.formatNotificationDateTime('', '2026-12-16', 'id');
  assert.equal(typeof dtFallback, 'string');
  assert.equal(dtFallback.includes('[object Object]'), false);
  assert.match(dtFallback, /16\s+\w+\s+2026/);

  const notifCheck = core.computeUserNotifications({
    pusat_fin1: [
      {
        id: 'er-ts-1',
        kind: 'ER',
        docNumber: 'ER-2026-12-099',
        status: 'Selesai',
        managerNotes: 'Sudah diperiksa.',
        verifiedBy: 'Manajer Keuangan',
        verifiedAt: '2026-12-16T08:45:00.000Z',
        createdBy: 'pusat_fin1',
      },
    ],
  }, { username: 'pusat_fin1', role: 'Staf' }, {}, 'id');
  assert.equal(notifCheck.items[0].dateTimeLabel.includes('[object Object]'), false);
  assert.match(notifCheck.items[0].dateTimeLabel, /\d{2}:\d{2}/);
  assert.ok(html.includes('data-notif-time'));

  // 2. Two-column user profile layout for tablet (md:) and PC (lg:)
  assert.ok(html.includes('id="profile-two-col-grid"'));
  assert.ok(html.includes('id="profile-col-left"'));
  assert.ok(html.includes('id="profile-col-right"'));
  assert.ok(html.includes('md:grid-cols-12'));

  // 3. Error Report module synchronizes rows & count with active month and search filters
  const erSample = [
    { id: 'er-1', kind: 'ER', docNumber: 'ER-2026-11-001', dateReport: '2026-11-10', description: 'Kas selisih', locationDetail: 'Pare', type: 'Jurnal', dataSource: 'Accurate', status: 'Proses', createdBy: 'pusat_fin1', rows: [] },
    { id: 'er-2', kind: 'ER', docNumber: 'ER-2026-12-001', dateReport: '2026-12-05', description: 'Pajak masukan', locationDetail: 'Bogor', type: 'Pajak', dataSource: 'Accurate', status: 'Selesai', createdBy: 'pusat_fin1', rows: [] },
    { id: 'er-3', kind: 'ER', docNumber: 'ER-2026-12-002', dateReport: '2026-12-14', description: 'Biaya kirim', locationDetail: 'Pare', type: 'Jurnal', dataSource: 'Manual', status: 'Proses', createdBy: 'pusat_fin1', rows: [] },
  ];
  const filteredDec = core.filterErrorReports(erSample, { month: '2026-12', search: '' });
  assert.equal(filteredDec.length, 2);
  const filteredDecBogor = core.filterErrorReports(erSample, { month: '2026-12', search: 'Bogor' });
  assert.equal(filteredDecBogor.length, 1);
  assert.equal(filteredDecBogor[0].id, 'er-2');
  const filteredAll = core.filterErrorReports(erSample, { month: 'ALL', search: '' });
  assert.equal(filteredAll.length, 3);
  assert.ok(html.includes('id="clear-month-er"'));
  assert.ok(html.includes('id="er-month-count"'));

  // 4. Monthly Account Matrix groups Neraca first (including custom Neraca accounts) then Laba/Rugi
  const matrixSample = core.computeMonthlyAccountMatrix(
    [
      {
        id: 'ba-m-1',
        kind: 'BA',
        branch: 'Pare',
        accountingPeriod: '2026-12',
        dateReport: '2026-12-15',
        accounts: [
          { codeName: 'Pendapatan Usaha', category: 'Laba/Rugi', amount: 50000000 },
          { codeName: 'Akun Neraca Kustom Z', category: 'Neraca', amount: 7500000 },
          { codeName: 'Kas & Setara Kas', category: 'Neraca', amount: 12000000 },
          { codeName: 'Beban Operasional Kustom', category: 'Laba/Rugi', amount: 3000000 },
        ],
      },
    ],
    { year: '2026', category: 'ALL', branch: 'ALL', allowedBranches: ['Pare'] }
  );
  const catsInOrder = matrixSample.rows.map((r: any) => r.category);
  const firstLRIndex = catsInOrder.indexOf('Laba/Rugi');
  const lastNeracaIndex = catsInOrder.lastIndexOf('Neraca');
  assert.ok(lastNeracaIndex >= 0);
  assert.ok(firstLRIndex > lastNeracaIndex, 'All Neraca rows including custom ones must appear before Laba/Rugi rows');
  assert.equal(matrixSample.categorySubtotals.Neraca.total, 19500000);
  assert.equal(matrixSample.categorySubtotals['Laba/Rugi'].total, 53000000);
  assert.ok(html.includes('data-matrix-group-header="Neraca"'));
  assert.ok(html.includes('data-matrix-group-header="Laba/Rugi"'));
  assert.equal(html.includes('data-matrix-subtotal="Neraca"'), false);
  assert.equal(html.includes('data-matrix-subtotal="Laba/Rugi"'), false);
  assert.equal(html.includes('Total Keseluruhan'), false);

  // 5. Berita Acara Poin 3: Variance = Anggaran - Realisasi, matching green/red colors, Net Profit/Loss %, dynamic label, & no colons
  const metricsOverBudget = core.computeBranchAnalysisMetrics({
    revenue: 100000000,
    expense: 40000000, // 60M net => 60% (>50% -> green, Laba Bersih)
    budget: 100000000,
    realization: 110000000, // variance = -10M => negative (red)
  });
  assert.equal(metricsOverBudget.net, 60000000);
  assert.equal(metricsOverBudget.isProfit, true);
  assert.equal(Math.round(metricsOverBudget.netMarginPct), 60);
  assert.equal(metricsOverBudget.netTone, 'green');
  assert.equal(metricsOverBudget.variance, -10000000);
  assert.equal(metricsOverBudget.varianceStatus, 'negative');
  assert.equal(Math.round(metricsOverBudget.achievementPct), 110);
  assert.equal(core.formatAchievementPct(metricsOverBudget.achievementPct, 'id'), '110,0%');
  const varRedStyle = core.getBranchVarianceStyle(metricsOverBudget.varianceStatus);
  assert.ok(varRedStyle.text.includes('rose'));
  assert.ok(varRedStyle.badge.includes('rose'));
  assert.ok(varRedStyle.printText.includes('rose'));

  const metricsUnderBudget = core.computeBranchAnalysisMetrics({
    revenue: 100000000,
    expense: 75000000, // 25M net => 25% (==25% -> blue, Laba Bersih)
    budget: 100000000,
    realization: 85000000, // variance = +15M => positive (green)
  });
  assert.equal(metricsUnderBudget.netTone, 'blue');
  assert.equal(metricsUnderBudget.isProfit, true);
  assert.equal(metricsUnderBudget.variance, 15000000);
  assert.equal(metricsUnderBudget.varianceStatus, 'positive');
  const varGreenStyle = core.getBranchVarianceStyle(metricsUnderBudget.varianceStatus);
  assert.ok(varGreenStyle.text.includes('emerald'));
  assert.ok(varGreenStyle.badge.includes('emerald'));
  assert.ok(varGreenStyle.printText.includes('emerald'));

  const metricsLowProfit = core.computeBranchAnalysisMetrics({
    revenue: 100000000,
    expense: 85000000, // 15M net => 15% (<25% -> orange, Laba Bersih)
    budget: 50000000,
    realization: 40000000,
  });
  assert.equal(metricsLowProfit.netTone, 'orange');
  assert.equal(metricsLowProfit.isProfit, true);
  assert.ok(core.getBranchNetStyle(metricsLowProfit.netTone).text.includes('orange'));

  const metricsLoss = core.computeBranchAnalysisMetrics({
    revenue: 80000000,
    expense: 100000000, // -20M net => -25% (<0 -> red, Rugi Bersih)
    budget: 0,
    realization: 3000000,
  });
  assert.equal(metricsLoss.isProfit, false);
  assert.equal(metricsLoss.netTone, 'red');
  assert.equal(metricsLoss.achievementPct, null);
  assert.equal(core.formatAchievementPct(metricsLoss.achievementPct, 'id'), '-');
  assert.ok(core.getBranchNetStyle(metricsLoss.netTone).text.includes('rose'));

  assert.ok(html.includes('id="ba-col-net-label-'));
  assert.ok(html.includes('id="ba-col-net-pct-'));
  assert.ok(html.includes('L("Laba Bersih", "Net Profit")'));
  assert.ok(html.includes('L("Rugi Bersih", "Net Loss")'));
  assert.ok(html.includes('L("Variansi", "Variance")'));
  assert.ok(html.includes('L("Ketercapaian", "Achievement")'));
  assert.equal(html.includes('L("Variansi:", "Variance:")'), false);
  assert.equal(html.includes('L("Ketercapaian:", "Achievement:")'), false);
  assert.equal(html.includes('L("Laba/Rugi Bersih:", "Net Profit/Loss:")'), false);
  assert.equal(html.includes('L("Laba / Rugi:", "Profit / Loss:")'), false);
  assert.ok(html.includes('data-ba-col-field="budget"'));
  assert.ok(html.includes('data-ba-col-field="realization"'));
  assert.ok(html.includes('id="ba-col-variance-'));
  assert.ok(html.includes('id="ba-col-achievement-'));
  assert.ok(html.includes('data-ba-print-budget'));
  assert.ok(html.includes('data-ba-print-realization'));
  assert.ok(html.includes('data-ba-print-variance'));
  assert.ok(html.includes('data-ba-print-achievement'));
  assert.ok(html.includes('data-ba-print-net-label'));
  assert.ok(html.includes('data-ba-print-net-pct'));

  assert.ok(codeGs.includes('const variance = bud - real;'));
  assert.ok(codeGs.includes('Anggaran: '));
  assert.ok(codeGs.includes('Realisasi: '));
  assert.ok(codeGs.includes('Ketercapaian: '));
});

test('Manager account (manajer_fin) can lock/unlock and edit users with icon-only directory buttons (Edit, Lock, Delete)', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const codeGs = fs.readFileSync(path.resolve(process.cwd(), 'google-apps-script/Code.gs'), 'utf8');

  // 1. Setup manager + staff account
  const created = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Rina Staf Pusat',
    username: 'pusat_fin1',
    password: 'Password#1',
    position: 'Staf Keuangan Pusat',
    nik: '010203',
    branches: ['Pare'],
    strictNik: true,
  }, 'id');
  assert.equal(created.ok, true);

  // 2. Manager cannot lock self
  const lockSelf = core.toggleUserLockAccount(created.accounts, 'manajer_fin', 'manajer_fin', 'id');
  assert.equal(lockSelf.ok, false);

  // 3. Manager locks staff user
  const lockedRes = core.toggleUserLockAccount(created.accounts, 'pusat_fin1', 'manajer_fin', 'id');
  assert.equal(lockedRes.ok, true);
  assert.equal(lockedRes.locked, true);
  assert.equal(lockedRes.updatedUser.status, 'Terkunci');
  assert.equal(core.isAccountLocked(lockedRes.updatedUser), true);

  // Locked user cannot log in via checkUserCredentials or authenticateUser
  const credLockedId = core.checkUserCredentials(lockedRes.accounts, 'pusat_fin1', 'Password#1', 'id');
  assert.equal(credLockedId.ok, false);
  assert.equal(credLockedId.reason, 'locked');
  assert.ok(credLockedId.error.includes('dikunci'));
  assert.equal(core.authenticateUser(lockedRes.accounts, 'pusat_fin1', 'Password#1'), null);

  const credLockedEn = core.checkUserCredentials(lockedRes.accounts, 'pusat_fin1', 'Password#1', 'en');
  assert.equal(credLockedEn.ok, false);
  assert.equal(credLockedEn.reason, 'locked');
  assert.ok(credLockedEn.error.toLowerCase().includes('locked'));

  // Preserved across mergePulledData and loadAccounts
  const merged = core.mergePulledData(
    { accounts: core.DEFAULT_ACCOUNTS, reportsByUser: {} },
    {
      accounts: [
        { username: 'manajer_fin', status: 'Terkunci', role: 'Manajer' }, // default manager stays active
        { username: 'pusat_fin1', fullName: 'Rina Staf Pusat', password: 'Password#1', position: 'Staf Keuangan Pusat', role: 'Staf', branchAccessLabel: 'Pare', status: 'Terkunci' },
      ],
    }
  );
  const pulledMgr = merged.accounts.find((a: any) => a.username === 'manajer_fin');
  const pulledStaff = merged.accounts.find((a: any) => a.username === 'pusat_fin1');
  assert.equal(core.isAccountLocked(pulledMgr), false);
  assert.equal(core.isAccountLocked(pulledStaff), true);

  // 4. Manager unlocks staff user
  const unlockedRes = core.toggleUserLockAccount(lockedRes.accounts, 'pusat_fin1', 'manajer_fin', 'id');
  assert.equal(unlockedRes.ok, true);
  assert.equal(unlockedRes.locked, false);
  assert.equal(unlockedRes.updatedUser.status, 'Aktif');
  assert.ok(core.authenticateUser(unlockedRes.accounts, 'pusat_fin1', 'Password#1'));

  // 5. Manager edits staff user details (name, password, position, NIK, branches, status)
  const editedRes = core.updateManagedUserAccount(
    unlockedRes.accounts,
    'pusat_fin1',
    {
      fullName: 'Rina Cabang Update',
      password: 'NewPass#2026',
      position: 'Staf Keuangan Cabang',
      nik: '090909',
      branches: ['Bogor', 'Yogya'],
      status: 'Aktif',
      strictNik: true,
    },
    'manajer_fin',
    'id'
  );
  assert.equal(editedRes.ok, true);
  assert.equal(editedRes.updatedUser.fullName, 'Rina Cabang Update');
  assert.equal(editedRes.updatedUser.password, 'NewPass#2026');
  assert.equal(editedRes.updatedUser.position, 'Staf Keuangan Cabang');
  assert.equal(editedRes.updatedUser.nik, '090909');
  assert.deepEqual(Array.from(editedRes.updatedUser.branches), ['Bogor', 'Yogya']);
  assert.ok(core.authenticateUser(editedRes.accounts, 'pusat_fin1', 'NewPass#2026'));

  // Cannot demote sole remaining manager
  const demoteSelf = core.updateManagedUserAccount(
    editedRes.accounts,
    'manajer_fin',
    { fullName: 'Manajer Keuangan', password: 'FinMgr#2026', position: 'Staf Keuangan Pusat', strictNik: false },
    'manajer_fin',
    'id'
  );
  assert.equal(demoteSelf.ok, true);
  assert.equal(demoteSelf.updatedUser.position, 'Manajer Keuangan');

  // 6. UI markup & Google Apps Script verification: icon-only buttons & Edit Modal
  assert.ok(html.includes('data-edit-user="'));
  assert.ok(html.includes('data-toggle-lock-user="'));
  assert.ok(html.includes('data-delete-user="'));
  assert.ok(html.includes('id="edit-user-modal"'));
  assert.ok(html.includes('id="edit-user-form"'));
  assert.ok(html.includes('id="edit-user-status"'));
  // Ensure delete button uses icon-only markup (no visible ">Hapus</button>" or ">Delete</button>" text)
  const delBtnMatch = html.match(/data-delete-user="[\s\S]*?<\/button>/);
  assert.ok(delBtnMatch);
  assert.ok(delBtnMatch[0].includes('<svg'));
  assert.equal(delBtnMatch[0].includes('L("Hapus", "Delete")'), false);

  assert.ok(codeGs.includes('action === "deleteUser"'));
  assert.ok(codeGs.includes('Status Akun'));
});




