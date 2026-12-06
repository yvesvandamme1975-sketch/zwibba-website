import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { createLegalPolicy } from '../../assets/legal/catalog.mjs';
import { missingContactFields, validateContactDetails } from '../../src/common/contact-details';
import { planConsentChanges, privacyDocumentFor, resolveConsentState } from '../../src/profile/contact-consent';

function policyFixture(now = new Date('2026-12-06'), version = '2026-12-05') {
  const documents: Record<string, string> = {};
  const entries = [];
  for (const locale of ['fr-BE', 'nl-BE', 'fr-CD']) for (const kind of ['terms', 'privacy', 'legal-notice']) {
    const file = `${version}/${kind}.${locale}.md`;
    documents[file] = `# Document de test ${locale} ${kind}`;
    entries.push({ kind, locale, market: locale.slice(-2), file, sha256: createHash('sha256').update(documents[file]).digest('hex') });
  }
  return createLegalPolicy({ manifest: { status: 'published', version, effectiveAt: version, documents: entries }, documents, now });
}

test('a notice published before the consent purposes were described cannot carry a consent', () => {
  const older = policyFixture(new Date('2026-12-06'), '2026-09-08');
  const privacy = older.documents.find(doc => doc.kind === 'privacy' && doc.locale === 'fr-CD')!;
  assert.equal(privacyDocumentFor(older, 'CD'), null);
  assert.throws(() => planConsentChanges({ current: resolveConsentState([]), input: { marketing: true, documentVersion: privacy.version, documentHash: privacy.hash }, market: 'CD', policy: older }), /pour le moment/);
  assert.ok(privacyDocumentFor(policyFixture(new Date('2027-02-01'), '2027-01-15'), 'CD'), 'a later version enables consent');
});

function fieldErrors(run: () => unknown) {
  try { run(); } catch (error: any) { return error.getResponse().fieldErrors ?? { _: error.getResponse().message }; }
  return null;
}

test('Congolese contact keeps the three-part name and needs only first and last name', () => {
  const contact = validateContactDetails({ firstName: '  Jean-Pierre ', lastName: 'Kabila', postName: 'Kabange' }, 'CD');
  assert.equal(contact.firstName, 'Jean-Pierre');
  assert.equal(contact.postName, 'Kabange');
  assert.equal(contact.email, null);
  assert.deepEqual(missingContactFields(contact, 'CD'), []);
  assert.deepEqual(Object.keys(fieldErrors(() => validateContactDetails({ postName: 'Kabange' }, 'CD'))!).sort(), ['firstName', 'lastName']);
});

test('Belgian contact requires e-mail and a four-digit postal code', () => {
  const errors = fieldErrors(() => validateContactDetails({ firstName: 'Anna', lastName: 'Peeters' }, 'BE'))!;
  assert.deepEqual(Object.keys(errors).sort(), ['email', 'postalCode']);
  const contact = validateContactDetails({ firstName: 'Anna', lastName: 'Peeters', email: ' Anna.Peeters@Example.BE ', postalCode: '7100' }, 'BE');
  assert.equal(contact.email, 'anna.peeters@example.be');
  for (const postalCode of ['0999', '710', '71000', '71a0']) {
    assert.ok(fieldErrors(() => validateContactDetails({ firstName: 'Anna', lastName: 'Peeters', email: 'a@b.be', postalCode }, 'BE'))!.postalCode, postalCode);
  }
});

test('a postal code is never stored for a Congolese account', () => {
  assert.equal(validateContactDetails({ firstName: 'A', lastName: 'B', postalCode: '7100' }, 'CD').postalCode, null);
});

test('hostile or malformed input is refused, never cleaned silently', () => {
  const base = { firstName: 'Anna', lastName: 'Peeters' };
  for (const firstName of ['<script>alert(1)</script>', 'Anna\u0000', 'Anna‮evil', '=cmd|calc', 'a'.repeat(61), '123']) {
    assert.ok(fieldErrors(() => validateContactDetails({ ...base, firstName }, 'CD'))!.firstName, JSON.stringify(firstName));
  }
  for (const email of ['anna', 'anna@', 'anna@example', 'a b@example.be', '..@1.2', '-2+3@x.be', '=1+1@x.be', '+a@x.be', '.a@x.be', 'a..b@x.be', 'a.@x.be', 'a@x.1', 'anna@example.be\nbcc:x@y.z', `${'a'.repeat(250)}@example.be`]) {
    assert.ok(fieldErrors(() => validateContactDetails({ ...base, email }, 'CD'))!.email, JSON.stringify(email));
  }
  assert.ok(fieldErrors(() => validateContactDetails({ ...base, firstName: { $ne: null } }, 'CD'))!.firstName);
  assert.ok(fieldErrors(() => validateContactDetails({ ...base, whatsappNumber: '0990000001' }, 'CD'))!.whatsappNumber);
  assert.ok(fieldErrors(() => validateContactDetails({ ...base, preferredLanguage: 'nl' }, 'CD'))!.preferredLanguage);
  assert.ok(fieldErrors(() => validateContactDetails({ ...base, accountType: 'admin' }, 'CD'))!.accountType);
});

test('unknown keys are rejected so no other user column can be written', () => {
  for (const extra of [{ phoneNumber: '+243990000009' }, { countryCode: 'BE' }, { id: 'x' }, { displayName: 'Zwibba officiel' }]) {
    assert.throws(() => validateContactDetails({ firstName: 'A', lastName: 'B', ...extra }, 'CD'), /inconnu/);
  }
  assert.throws(() => validateContactDetails(['A'], 'CD'), /invalides/);
  assert.throws(() => validateContactDetails(null, 'CD'), /invalides/);
});

test('optional fields are normalised and a shop name needs a business account', () => {
  const contact = validateContactDetails({ firstName: 'A', lastName: 'B', whatsappNumber: '+243 990 000 001', preferredLanguage: 'sw', accountType: 'individual', businessName: 'Boutique Katanga', commune: 'Kampemba' }, 'CD');
  assert.equal(contact.whatsappNumber, '+243990000001');
  assert.equal(contact.businessName, null);
  assert.equal(validateContactDetails({ firstName: 'A', lastName: 'B', accountType: 'business', businessName: 'Boutique Katanga & Fils' }, 'CD').businessName, 'Boutique Katanga & Fils');
});

test('consent is off by default and only an explicit boolean with the current notice grants it', () => {
  const policy = policyFixture();
  const privacy = policy.documents.find(doc => doc.kind === 'privacy' && doc.locale === 'fr-CD')!;
  const current = resolveConsentState([]);
  assert.equal(current.marketing.granted, false);
  assert.equal(current.partnerSharing.granted, false);
  assert.deepEqual(planConsentChanges({ current, input: undefined, market: 'CD', policy }), []);
  assert.deepEqual(planConsentChanges({ current, input: { marketing: false, partnerSharing: false }, market: 'CD', policy }), []);
  for (const marketing of ['true', 1, 'on', null]) {
    assert.throws(() => planConsentChanges({ current, input: { marketing, documentVersion: privacy.version, documentHash: privacy.hash }, market: 'CD', policy }), /invalide/);
  }
  assert.throws(() => planConsentChanges({ current, input: { marketing: true }, market: 'CD', policy }), /a changé/);
  assert.throws(() => planConsentChanges({ current, input: { marketing: true, documentVersion: privacy.version, documentHash: 'x' }, market: 'CD', policy }), /a changé/);
  const changes = planConsentChanges({ current, input: { partnerSharing: true, documentVersion: privacy.version, documentHash: privacy.hash }, market: 'CD', policy });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].purpose, 'partner_sharing');
  assert.equal(changes[0].documentHash, privacy.hash);
  assert.match(changes[0].wording, /partenaires commerciaux/);
});

test('each purpose is independent and the newest decision wins, withdrawal included', () => {
  const policy = policyFixture();
  const rows = [
    { purpose: 'marketing', granted: true, policyVersion: '2026-12-05', createdAt: new Date('2026-12-06T10:00:00Z') },
    { purpose: 'partner_sharing', granted: true, policyVersion: '2026-12-05', createdAt: new Date('2026-12-06T10:00:00Z') },
    { purpose: 'partner_sharing', granted: false, policyVersion: '2026-12-05', createdAt: new Date('2026-12-07T10:00:00Z') },
  ];
  const state = resolveConsentState(rows);
  assert.equal(state.marketing.granted, true);
  assert.equal(state.partnerSharing.granted, false);
  // A withdrawal never needs the notice hash.
  const changes = planConsentChanges({ current: state, input: { marketing: false }, market: 'CD', policy });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].granted, false);
});

test('a tie resolves to the withdrawal and a foreign locale never selects another market notice', () => {
  const policy = policyFixture();
  const same = new Date('2026-12-06T10:00:00Z');
  for (const rows of [[true, false], [false, true]]) {
    const state = resolveConsentState(rows.map(granted => ({ purpose: 'marketing', granted, policyVersion: 'v', createdAt: same })));
    assert.equal(state.marketing.granted, false);
  }
  const cd = policy.documents.find(doc => doc.kind === 'privacy' && doc.locale === 'fr-CD')!;
  const be = policy.documents.find(doc => doc.kind === 'privacy' && doc.locale === 'fr-BE')!;
  const none = resolveConsentState([]);
  assert.throws(() => planConsentChanges({ current: none, input: { marketing: true, locale: 'fr-BE', documentVersion: be.version, documentHash: be.hash }, market: 'CD', policy }), /a changé/);
  const change = planConsentChanges({ current: none, input: { marketing: true, locale: 'x'.repeat(5000), documentVersion: cd.version, documentHash: cd.hash }, market: 'CD', policy })[0];
  assert.equal(change.locale, 'fr-CD');
});

test('without a published notice a grant is refused but a withdrawal still works', () => {
  const inactive = createLegalPolicy({ manifest: { status: 'draft', version: 'test-inactive', documents: [] }, documents: {} });
  const none = resolveConsentState([]);
  assert.throws(() => planConsentChanges({ current: none, input: { marketing: true }, market: 'BE', policy: inactive }), /pour le moment/);
  const granted = resolveConsentState([{ purpose: 'marketing', granted: true, policyVersion: 'v', createdAt: new Date() }]);
  assert.equal(planConsentChanges({ current: granted, input: { marketing: false }, market: 'BE', policy: inactive })[0].granted, false);
});
