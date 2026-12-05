import assert from 'node:assert/strict';
import test from 'node:test';

import { assertExportPurpose, buildConsentedContactsCsv } from '../../src/profile/contact-export';

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const users = [
  { id: 'a', phoneNumber: '+243990000001', lastName: 'Kabila', postName: 'Kabange', firstName: 'Jean', countryCode: 'CD', area: 'Lubumbashi' },
  { id: 'b', phoneNumber: '+32470000001', lastName: 'Peeters', firstName: 'Anna', email: 'anna@example.be', countryCode: 'BE', postalCode: '7100' },
  { id: 'c', phoneNumber: '+243990000003', lastName: '=HYPERLINK("http://evil")', firstName: 'Line\nbreak, "quoted"', countryCode: 'CD' },
  { id: 'd', phoneNumber: '+243990000004', lastName: 'Sans', firstName: 'Accord', countryCode: 'CD' },
];
const consents = [
  { userId: 'a', purpose: 'partner_sharing', granted: true, policyVersion: '2026-12-05', createdAt: at(6) },
  { userId: 'a', purpose: 'marketing', granted: false, policyVersion: '2026-12-05', createdAt: at(6) },
  { userId: 'b', purpose: 'partner_sharing', granted: true, policyVersion: '2026-12-05', createdAt: at(6) },
  { userId: 'b', purpose: 'partner_sharing', granted: false, policyVersion: '2026-12-05', createdAt: at(8) },
  { userId: 'b', purpose: 'marketing', granted: true, policyVersion: '2026-12-05', createdAt: at(7) },
  { userId: 'c', purpose: 'partner_sharing', granted: true, policyVersion: '2026-12-05', createdAt: at(6) },
];

test('only contacts whose latest decision is a grant for that purpose are exported', () => {
  const partner = buildConsentedContactsCsv({ consents, purpose: 'partner_sharing', users });
  assert.equal(partner.count, 2);
  assert.match(partner.csv, /Kabila,Kabange,Jean,\+243990000001/);
  assert.doesNotMatch(partner.csv, /Peeters/, 'a withdrawn consent leaves the export');
  assert.doesNotMatch(partner.csv, /Sans/, 'no decision means no export');

  const marketing = buildConsentedContactsCsv({ consents, purpose: 'marketing', users });
  assert.equal(marketing.count, 1);
  assert.match(marketing.csv, /Peeters,,Anna,\+32470000001,,anna@example\.be/);
  assert.doesNotMatch(marketing.csv, /Kabila/, 'consent to one purpose never covers the other');
});

test('the export can be limited to one market and refuses an unknown purpose', () => {
  assert.equal(buildConsentedContactsCsv({ consents, purpose: 'marketing', users, countryCode: 'CD' }).count, 0);
  assert.throws(() => assertExportPurpose('all'), /Unknown purpose/);
  assert.throws(() => assertExportPurpose(undefined), /Unknown purpose/);
});

test('cells are escaped against CSV breakage and spreadsheet formulas', () => {
  const { csv } = buildConsentedContactsCsv({ consents, purpose: 'partner_sharing', users });
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil""\)"/);
  assert.match(csv, /"Line\nbreak, ""quoted"""/);
  assert.equal(csv.split('\n')[0], 'lastName,postName,firstName,phoneNumber,email,city,countryCode,consentAt,consentPolicyVersion');
});

test('a partner only receives what the consent wording lists; marketing keeps the full contact', () => {
  const rich = [{ ...users[0], whatsappNumber: '+243810000002', commune: 'Kampemba', businessName: 'Maison Kabange', accountType: 'business', preferredLanguage: 'sw', postalCode: null }];
  const partner = buildConsentedContactsCsv({ consents, purpose: 'partner_sharing', users: rich }).csv;
  for (const hidden of ['+243810000002', 'Kampemba', 'Maison Kabange', 'business', 'whatsappNumber', 'commune', 'accountType']) {
    assert.equal(partner.includes(hidden), false, hidden);
  }
  const own = buildConsentedContactsCsv({ consents: [{ userId: 'a', purpose: 'marketing', granted: true, policyVersion: 'v', createdAt: at(9) }], purpose: 'marketing', users: rich }).csv;
  assert.match(own, /\+243810000002/);
  assert.match(own, /Kampemba/);
});

test('on an exact timestamp tie the withdrawal wins, whatever the row order', () => {
  const tie = [
    { userId: 'a', purpose: 'partner_sharing', granted: true, policyVersion: 'v', createdAt: at(6) },
    { userId: 'a', purpose: 'partner_sharing', granted: false, policyVersion: 'v', createdAt: at(6) },
  ];
  assert.equal(buildConsentedContactsCsv({ consents: tie, purpose: 'partner_sharing', users }).count, 0);
  assert.equal(buildConsentedContactsCsv({ consents: [...tie].reverse(), purpose: 'partner_sharing', users }).count, 0);
});
