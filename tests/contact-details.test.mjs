import assert from 'node:assert/strict';
import test from 'node:test';

import { renderContactDetailsForm, renderContactDetailsScreen } from '../App/features/profile/contact-details-form.mjs';
import { renderProfileScreen } from '../App/features/profile/profile-screen.mjs';
import { createProfileService } from '../App/services/profile-service.mjs';
import { contactFieldsFor, requiresContactDetails, resolveContactForSubmit } from '../App/utils/contact-details.mjs';

const document = { version: '2026-12-05', hash: 'abc', url: 'https://zwibba.com/legal/fr-CD/privacy/' };
const wording = { marketing: 'J’accepte de recevoir des offres.', partnerSharing: 'J’accepte la transmission à des partenaires.' };
const baseProfile = (overrides = {}) => ({
  countryCode: 'CD', contact: {}, contactComplete: false, consentDocument: document, consentWording: wording,
  consents: { marketing: { granted: false }, partnerSharing: { granted: false } }, ...overrides,
});
const form = (entries) => { const data = new FormData(); for (const [k, v] of Object.entries(entries)) data.set(k, v); return data; };

test('Congo asks for the post-nom and commune; Belgium for e-mail and postal code', () => {
  const cd = contactFieldsFor('CD');
  assert.deepEqual(cd.filter(f => f.required).map(f => f.name), ['firstName', 'lastName']);
  assert.ok(cd.some(f => f.name === 'postName'));
  assert.ok(cd.some(f => f.name === 'commune'));
  assert.ok(!cd.some(f => f.name === 'postalCode'));
  const be = contactFieldsFor('BE');
  assert.deepEqual(be.filter(f => f.required).map(f => f.name), ['firstName', 'lastName', 'email', 'postalCode']);
  assert.ok(!be.some(f => f.name === 'postName'));
  assert.deepEqual(contactFieldsFor(undefined).map(f => f.name), cd.map(f => f.name), 'unknown market falls back to Congo');
});

test('only an explicit incomplete answer from the server gates the account', () => {
  assert.equal(requiresContactDetails({ contactComplete: false }), true);
  assert.equal(requiresContactDetails({ contactComplete: true }), false);
  assert.equal(requiresContactDetails({}), false, 'an older API never locks anyone out');
  assert.equal(requiresContactDetails(null), false);
});

test('submit keeps typed values, flags required fields and never grants consent by default', () => {
  const missing = resolveContactForSubmit({ countryCode: 'BE', formData: form({ firstName: ' Anna ', lastName: '', email: 'anna', postalCode: '71' }) });
  assert.equal(missing.ok, false);
  assert.deepEqual(Object.keys(missing.fieldErrors).sort(), ['email', 'lastName', 'postalCode']);
  assert.equal(missing.contact.firstName, 'Anna');
  assert.equal(missing.consents, undefined, 'no consent payload when no checkbox was shown');

  const ok = resolveContactForSubmit({ countryCode: 'CD', formData: form({ firstName: 'Jean', lastName: 'Kabila', postName: 'Kabange',
    consentsShown: 'true', consentDocumentVersion: '2026-12-05', consentDocumentHash: 'abc', consentPartnerSharing: 'true' }) });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.consents, { documentHash: 'abc', documentVersion: '2026-12-05', marketing: false, partnerSharing: true });
});

test('consent boxes are separate, unticked by default and reflect the saved choice', () => {
  const html = renderContactDetailsForm({ profile: baseProfile() });
  assert.match(html, /data-form="profile-contact"/);
  assert.equal(html.match(/type="checkbox"/g).length, 2);
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked/);
  assert.doesNotMatch(html, /type="checkbox"[^>]*required/);
  assert.match(html, /name="consentDocumentHash" value="abc"/);
  assert.match(html, /href="https:\/\/zwibba\.com\/legal\/fr-CD\/privacy\/"/);
  const granted = renderContactDetailsForm({ profile: baseProfile({ consents: { marketing: { granted: true }, partnerSharing: { granted: false } } }) });
  assert.match(granted, /name="consentMarketing" value="true" checked/);
  assert.doesNotMatch(granted, /name="consentPartnerSharing" value="true" checked/);
});

test('without a published notice no new consent can be ticked, but a granted one stays withdrawable', () => {
  const withoutNotice = renderContactDetailsForm({ profile: baseProfile({ consentDocument: null }) });
  assert.doesNotMatch(withoutNotice, /checkbox|partenaires|offres/);
  assert.match(withoutNotice, /gérer votre compte et à vous contacter au sujet du service/);
  const html = renderContactDetailsForm({ profile: baseProfile({ consentDocument: null, consents: { marketing: { granted: true }, partnerSharing: { granted: false } } }) });
  assert.match(html, /name="consentMarketing" value="true" checked \/>/);
  assert.match(html, /name="consentPartnerSharing" value="true" disabled/);
});

test('values and messages are escaped; typed values win over saved ones after an error', () => {
  const html = renderContactDetailsForm({
    profile: baseProfile({ contact: { firstName: 'Saved' } }),
    values: { firstName: '"><script>x</script>' },
    fieldErrors: { firstName: '<b>non</b>' }, errorMessage: '<i>refus</i>',
  });
  assert.doesNotMatch(html, /<script>|<b>non|<i>refus/);
  assert.match(html, /value="&quot;&gt;&lt;script&gt;/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /Saved/);
});

test('the gate screen states that details are private and offers a way out', () => {
  const html = renderContactDetailsScreen({ profile: baseProfile({ countryCode: 'BE' }) });
  assert.match(html, /Vos coordonnées/);
  assert.match(html, /restent privées/);
  assert.match(html, /name="postalCode"/);
  assert.match(html, /data-action="logout"/);
});

test('the profile shows the private contact section; the locked profile does not', () => {
  const session = { phoneNumber: '+243990000001', sessionToken: 't' };
  const html = renderProfileScreen({ session, state: 'ready', listings: [], profile: baseProfile({ id: 'u', phoneNumber: '+243990000001' }), contactForm: {} });
  assert.match(html, /Mes coordonnées/);
  assert.match(html, /data-form="profile-contact"/);
  assert.ok(html.indexOf('data-form="profile-identity"') < html.indexOf('data-form="profile-contact"'));
  assert.doesNotMatch(renderProfileScreen({ session: null, state: 'locked' }), /profile-contact/);
});

test('saveContact posts contact and consents with the session and surfaces field errors', async () => {
  const calls = [];
  const service = createProfileService({ apiBaseUrl: 'https://api.test', fetchFn: async (url, init) => {
    calls.push([url, init]);
    return calls.length === 1
      ? new Response(JSON.stringify({ contactComplete: true }), { status: 201 })
      : new Response(JSON.stringify({ message: 'Le nom est obligatoire.', fieldErrors: { lastName: 'Le nom est obligatoire.' } }), { status: 400 });
  } });
  const session = { sessionToken: 'tok' };
  await service.saveContact({ session, contact: { firstName: 'A' }, consents: { marketing: true } });
  assert.equal(calls[0][0], 'https://api.test/profile/contact');
  assert.equal(calls[0][1].headers.authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(calls[0][1].body), { contact: { firstName: 'A' }, consents: { marketing: true } });
  await assert.rejects(service.saveContact({ session, contact: {} }), error => {
    assert.deepEqual(error.fieldErrors, { lastName: 'Le nom est obligatoire.' });
    assert.equal(JSON.parse(calls[1][1].body).consents, undefined);
    return true;
  });
});
