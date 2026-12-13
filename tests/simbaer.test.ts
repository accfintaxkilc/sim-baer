import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadSimbaerCore() {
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
      documentElement: { classList: { add: () => {}, remove: () => {} } },
      getElementById: () => null,
      addEventListener: () => {},
      createElement: () => ({ className: '', textContent: '', style: {}, remove: () => {} }),
    },
    FileReader: function () {},
    setTimeout,
    console,
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(appScript, sandbox);
  return sandbox.SIMBAER_CORE;
}

const core = loadSimbaerCore();

test('DEFAULT_ACCOUNTS contains only Manajer Keuangan while preserving all staff categories and branches', () => {
  assert.equal(core.DEFAULT_ACCOUNTS.length, 1);
  const mgr = core.DEFAULT_ACCOUNTS[0];
  assert.equal(mgr.username, 'manajer_fin');
  assert.equal(mgr.role, 'Manager');
  assert.equal(mgr.password, 'FinMgr#2026');
  assert.equal(mgr.position, 'Manajer Keuangan');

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

test('createUserAccount, deleteUserAccount, and changeAccountPassword stay synchronized', () => {
  const res1 = core.createUserAccount(core.DEFAULT_ACCOUNTS, {
    fullName: 'Rina Pusat',
    username: 'pusat_fin1',
    password: 'Pusat1#2026',
    position: 'Staf Keuangan Pusat',
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.accounts.length, 2);
  assert.equal(res1.createdUser.role, 'Staff');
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
  assert.equal(res2.createdUser.role, 'Staff');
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

test('Strict Role-Based Access isolates staff reports from other staff and resolves updated user profile', () => {
  const reportsByUser = {
    pusat_fin1: [{ id: 'r1', kind: 'ER', createdBy: 'pusat_fin1', updatedAt: '2026-12-10T10:00:00Z' }],
    cabang_fin1: [{ id: 'r2', kind: 'ER', createdBy: 'cabang_fin1', updatedAt: '2026-12-11T10:00:00Z' }],
  };
  const pusat1 = { username: 'pusat_fin1', role: 'Staff', branches: ['Pare'], position: 'Staf Keuangan Pusat' };
  const mgr = core.DEFAULT_ACCOUNTS[0];

  const staffVisible = core.getVisibleReportsForUser(reportsByUser, pusat1);
  assert.equal(staffVisible.length, 1);
  assert.equal(staffVisible[0].id, 'r1');

  const mgrVisible = core.getVisibleReportsForUser(reportsByUser, mgr);
  assert.equal(mgrVisible.length, 2);

  const customAccounts = [
    { username: 'pusat_fin1', fullName: 'Nadia Kusuma', position: 'Staf Magang Pusat', role: 'Staff' },
  ];
  const resolved = core.resolveUserProfileByUsername(customAccounts, 'pusat_fin1', 'Fallback', 'Fallback Pos');
  assert.equal(resolved.fullName, 'Nadia Kusuma');
  assert.equal(resolved.position, 'Staf Magang Pusat');
});

test('Indonesian date details, BA numbering from accountingPeriod, and updated opening sentence', () => {
  const info = core.formatIndonesianDateDetails('2026-12-12');
  assert.equal(info.dayName, 'Sabtu');
  assert.equal(info.formattedShort, '12 Desember 2026');
  assert.equal(info.terbilang, 'Dua Belas Desember Dua Ribu Dua Puluh Enam');

  const baNum = core.generateBeritaAcaraNumber('Pare', '2026-11', [
    { id: 'x1', kind: 'BA', docNumber: 'BA-FIN/PAR/2026/11/001' },
  ], null);
  assert.equal(baNum, 'BA-FIN/PAR/2026/11/002');

  const periodParsed = core.parseAccountingPeriod('2026-11', '2026-12-12');
  assert.equal(periodParsed.label, 'November 2026');

  const opening = core.buildBAOpeningSentence('2026-12-12', 'Pare');
  assert.ok(opening.includes('Sabtu'));
  assert.ok(opening.includes('bertempat di Pare, kami yang bertanda tangan di bawah ini'));
  assert.ok(!opening.includes('Pare Offline'));
});

test('Error Report numbering increments per year, Location logic maps Head Office=Pare and Branch=remaining without Cabang, and Manager summary aggregates accurately', () => {
  const erNum = core.generateErrorReportNumber([
    { kind: 'ER', docNumber: 'ER-2026-001' },
    { kind: 'ER', docNumber: 'ER-2026-002' },
  ], '2026-12-12');
  assert.equal(erNum, 'ER-2026-003');

  assert.ok(!core.BRANCH_LOCATIONS.includes('Pare'));
  assert.equal(core.BRANCH_LOCATIONS.length, 9);
  assert.equal(core.stripCabangFromLocation('Cabang Bogor'), 'Bogor');
  assert.equal(core.stripCabangFromLocation('Pare / Cabang Bandung'), 'Pare / Bandung');

  const cabangUser = { username: 'cabang_fin1', role: 'Staff', branches: core.BRANCH_LOCATIONS };
  const hoState = core.deriveERLocationState(['HEAD OFFICE'], 'Bogor', cabangUser);
  assert.equal(hoState.locationDetail, 'Pare');

  const brState = core.deriveERLocationState(['BRANCH'], 'Pare', cabangUser);
  assert.equal(brState.locationDetail, 'Bogor');

  const brOnlyStrip = core.deriveERLocationState(['BRANCH'], 'Pare / Bandung', cabangUser);
  assert.equal(brOnlyStrip.locationDetail, 'Bandung');

  const emptyState = core.deriveERLocationState([], 'Bogor', cabangUser);
  assert.deepEqual(Array.from(emptyState.locationTypes), []);
  assert.equal(emptyState.locationDetail, '');

  const summary = core.computeManagerSummary([
    { kind: 'ER', status: 'Process', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'ER', status: 'Done', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
    { kind: 'BA', status: 'Pending', branch: 'Pare', createdBy: 'pusat_fin1', createdByName: 'Staf 1' },
    { kind: 'BA', status: 'Approved', branch: 'Bogor', createdBy: 'cabang_fin1', createdByName: 'Staf 2' },
  ], core.DEFAULT_ACCOUNTS);

  assert.equal(summary.erTotal, 2);
  assert.equal(summary.erProcess, 1);
  assert.equal(summary.erDone, 1);
  assert.equal(summary.baTotal, 2);
  assert.equal(summary.baPending, 1);
  assert.equal(summary.baApproved, 1);
  assert.equal(summary.baByBranch['Pare'].pending, 1);
  assert.equal(summary.baByBranch['Bogor'].approved, 1);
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

test('changeAccountPassword validates old password, minimum length, confirmation, and updates target account only', () => {
  const wrongOld = core.changeAccountPassword(core.DEFAULT_ACCOUNTS, 'manajer_fin', 'wrong', 'NewPass#123', 'NewPass#123');
  assert.equal(wrongOld.ok, false);
  assert.ok(wrongOld.error.includes('Password saat ini'));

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
