import 'reflect-metadata';

import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import request from 'supertest';

import { createLegalPolicy } from '../../assets/legal/catalog.mjs';
import { AuthService } from '../../src/auth/auth.service';
import { LEGAL_POLICY } from '../../src/auth/legal-policy';
import { SessionAuthGuard } from '../../src/auth/session-auth.guard';
import { PrismaService } from '../../src/database/prisma.service';
import { ProfileController } from '../../src/profile/profile.controller';
import { ProfileService } from '../../src/profile/profile.service';
import { SellersController } from '../../src/profile/sellers.controller';

process.env.APP_BASE_URL ??= 'https://zwibba.example';

function policyFixture() {
  const documents: Record<string, string> = {};
  const entries = [];
  for (const locale of ['fr-BE', 'nl-BE', 'fr-CD']) for (const kind of ['terms', 'privacy', 'legal-notice']) {
    const file = `2026-12-05/${kind}.${locale}.md`;
    documents[file] = `# Document de test ${locale} ${kind}`;
    entries.push({ kind, locale, market: locale.slice(-2), file, sha256: createHash('sha256').update(documents[file]).digest('hex') });
  }
  return createLegalPolicy({ manifest: { status: 'published', version: '2026-12-05', effectiveAt: '2026-12-05', documents: entries }, documents, now: new Date('2026-12-06') });
}

const SESSIONS: Record<string, string> = { 'token-cd': '+243990000001', 'token-be': '+32470000001' };

class MemoryPrisma {
  users: any[] = [
    { id: 'user-cd', phoneNumber: '+243990000001', area: 'Lubumbashi', displayName: 'Boutique Katanga', createdAt: new Date('2026-06-23T12:00:00Z') },
    { id: 'user-be', phoneNumber: '+32470000001', area: '', displayName: null, createdAt: new Date('2026-06-23T12:00:00Z') },
  ];
  consents: any[] = [];
  clock = Date.parse('2026-12-06T10:00:00Z');
  failConsentWrite = false;
  user = {
    findUnique: async ({ where }: any) => this.users.find(user => user.phoneNumber === where.phoneNumber || user.id === where.id) ?? null,
    update: async ({ where, data }: any) => {
      const user = this.users.find(item => item.phoneNumber === where.phoneNumber);
      Object.assign(user, data);
      return user;
    },
  };
  contactConsent = {
    findMany: async ({ where }: any) => this.consents.filter(row => row.userId === where.userId).sort((a, b) => b.createdAt - a.createdAt),
    create: async ({ data }: any) => {
      if (this.failConsentWrite) throw new Error('write failed');
      const row = { id: `consent-${this.consents.length}`, ...data, createdAt: new Date(this.clock += 1000) };
      this.consents.push(row);
      return row;
    },
  };
  listing = { findMany: async () => [] };
  review = { findMany: async () => [], aggregate: async () => ({ _avg: { rating: null }, _count: { _all: 0 } }) };
  // Mirrors Prisma: every write of a failed transaction is rolled back.
  async $transaction(run: any) {
    const snapshot = structuredClone({ users: this.users, consents: this.consents });
    try { return await run(this); } catch (error) { Object.assign(this, snapshot); throw error; }
  }
}

async function createApp(policy = policyFixture()) {
  const prisma = new MemoryPrisma();
  const authService = {
    requireSessionToken: async (token?: string) => {
      const phoneNumber = token ? SESSIONS[token] : undefined;
      if (!phoneNumber) throw new UnauthorizedException('Session inconnue.');
      return { canSyncDrafts: true, phoneNumber, sessionToken: token };
    },
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [ProfileController, SellersController],
    providers: [ProfileService, SessionAuthGuard,
      { provide: PrismaService, useValue: prisma },
      { provide: AuthService, useValue: authService },
      { provide: LEGAL_POLICY, useValue: policy }],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return { app, prisma, http: () => request(app.getHttpServer()) };
}

const PRIVATE_VALUES = ['Kabila', 'Kabange', 'Jean-Pierre', 'jp@example.cd', 'Kampemba', '+243810000002', '+243990000001'];

test('contact endpoints require a session', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  await http().post('/profile/contact').send({ contact: { firstName: 'A', lastName: 'B' } }).expect(401);
  await http().post('/profile/contact').set('authorization', 'Bearer forged').send({ contact: { firstName: 'A', lastName: 'B' } }).expect(401);
  assert.equal(prisma.users[0].firstName, undefined);
});

test('a Congolese seller saves the three-part name; the profile reports completeness', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  const before = await http().get('/profile').set('authorization', 'Bearer token-cd').expect(200);
  assert.equal(before.body.countryCode, 'CD');
  assert.equal(before.body.contactComplete, false);
  assert.deepEqual(before.body.missingContactFields, ['firstName', 'lastName']);
  assert.equal(before.body.consents.marketing.granted, false);
  assert.equal(before.body.consents.partnerSharing.granted, false);
  assert.match(before.body.consentDocument.url, /^https:\/\/zwibba\.example\/legal\/fr-CD\/privacy\/$/);

  const saved = await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact: { firstName: 'Jean-Pierre', lastName: 'Kabila', postName: 'Kabange', commune: 'Kampemba' } }).expect(201);
  assert.equal(saved.body.contactComplete, true);
  assert.equal(saved.body.contact.postName, 'Kabange');
  assert.equal(saved.body.displayName, 'Boutique Katanga', 'the public name is untouched');
  assert.ok(prisma.users[0].contactUpdatedAt instanceof Date);
  assert.equal(prisma.consents.length, 0, 'saving contact details never creates a consent');
});

test('the market comes from the verified phone number, not from the request body', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  const refused = await http().post('/profile/contact').set('authorization', 'Bearer token-be')
    .send({ contact: { firstName: 'Anna', lastName: 'Peeters' } }).expect(400);
  assert.deepEqual(Object.keys(refused.body.fieldErrors).sort(), ['email', 'postalCode']);
  await http().post('/profile/contact').set('authorization', 'Bearer token-be')
    .send({ contact: { firstName: 'Anna', lastName: 'Peeters', countryCode: 'CD' } }).expect(400);
  await http().post('/profile/contact').set('authorization', 'Bearer token-be')
    .send({ contact: { firstName: 'Anna', lastName: 'Peeters', phoneNumber: '+243990000001' } }).expect(400);
  assert.equal(prisma.users[1].firstName, undefined);
  assert.equal(prisma.users[1].phoneNumber, '+32470000001');
});

test('one account can never write another account', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  await http().post('/profile/contact').set('authorization', 'Bearer token-be')
    .send({ contact: { firstName: 'Anna', lastName: 'Peeters', email: 'anna@example.be', postalCode: '7100' } }).expect(201);
  assert.equal(prisma.users[0].firstName, undefined);
  assert.equal(prisma.users[1].email, 'anna@example.be');
});

test('consent is recorded as append-only evidence and can be withdrawn', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  const contact = { firstName: 'Jean-Pierre', lastName: 'Kabila' };
  const profile = await http().get('/profile').set('authorization', 'Bearer token-cd').expect(200);
  const { hash: documentHash, version: documentVersion } = profile.body.consentDocument;

  await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact, consents: { marketing: true, partnerSharing: true, documentVersion, documentHash: 'stale' } }).expect(409);
  assert.equal(prisma.consents.length, 0);
  assert.equal(prisma.users[0].firstName, undefined, 'a refused consent saves nothing');

  const granted = await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact, consents: { marketing: false, partnerSharing: true, documentVersion, documentHash } }).expect(201);
  assert.equal(granted.body.consents.partnerSharing.granted, true);
  assert.equal(granted.body.consents.marketing.granted, false);
  assert.equal(prisma.consents.length, 1);
  assert.deepEqual({ ...prisma.consents[0], id: undefined, createdAt: undefined, wording: undefined }, {
    id: undefined, createdAt: undefined, wording: undefined, userId: 'user-cd', purpose: 'partner_sharing', granted: true,
    policyVersion: '2026-12-05', documentHash, locale: 'fr-CD', market: 'CD', source: 'profile',
  });
  assert.match(prisma.consents[0].wording, /contre rémunération/);

  // Re-saving the same choice writes no duplicate evidence.
  await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact, consents: { partnerSharing: true, documentVersion, documentHash } }).expect(201);
  assert.equal(prisma.consents.length, 1);

  const withdrawn = await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact, consents: { partnerSharing: false } }).expect(201);
  assert.equal(withdrawn.body.consents.partnerSharing.granted, false);
  assert.equal(prisma.consents.length, 2, 'the grant row is kept; a withdrawal row is added');
  assert.equal(prisma.consents[0].granted, true);
  assert.equal(prisma.consents[1].granted, false);
});

test('a consent can be withdrawn alone, even when the contact details are incomplete', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  prisma.consents.push({ id: 'old', userId: 'user-be', purpose: 'partner_sharing', granted: true, policyVersion: '2026-12-05', createdAt: new Date('2026-12-06T09:00:00Z') });
  const withdrawn = await http().post('/profile/contact').set('authorization', 'Bearer token-be')
    .send({ consents: { partnerSharing: false } }).expect(201);
  assert.equal(withdrawn.body.consents.partnerSharing.granted, false);
  assert.equal(withdrawn.body.contactComplete, false);
  assert.equal(prisma.users[1].firstName, undefined, 'no contact field is written');
  assert.equal(prisma.consents.length, 2);
  await http().post('/profile/contact').set('authorization', 'Bearer token-be').send({}).expect(400);
});

test('contact and consent commit together or not at all', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  const profile = await http().get('/profile').set('authorization', 'Bearer token-cd').expect(200);
  const { hash: documentHash, version: documentVersion } = profile.body.consentDocument;
  prisma.failConsentWrite = true;
  await http().post('/profile/contact').set('authorization', 'Bearer token-cd')
    .send({ contact: { firstName: 'Jean-Pierre', lastName: 'Kabila' }, consents: { marketing: true, documentVersion, documentHash } }).expect(500);
  assert.equal(prisma.users[0].firstName, undefined);
  assert.equal(prisma.consents.length, 0);
});

test('the public seller page never exposes private contact details', async (t) => {
  const { app, http, prisma } = await createApp();
  t.after(() => app.close());
  const profile = await http().get('/profile').set('authorization', 'Bearer token-cd').expect(200);
  const { hash: documentHash, version: documentVersion } = profile.body.consentDocument;
  await http().post('/profile/contact').set('authorization', 'Bearer token-cd').send({
    contact: { firstName: 'Jean-Pierre', lastName: 'Kabila', postName: 'Kabange', email: 'jp@example.cd', commune: 'Kampemba', whatsappNumber: '+243810000002', accountType: 'business', businessName: 'Maison Kabange' },
    consents: { marketing: true, partnerSharing: true, documentVersion, documentHash },
  }).expect(201);
  assert.equal(prisma.users[0].email, 'jp@example.cd');

  const publicSeller = await http().get('/sellers/user-cd').expect(200);
  assert.deepEqual(Object.keys(publicSeller.body.seller).sort(), ['displayName', 'id', 'memberSince', 'ratingAverage', 'ratingCount']);
  const serialized = JSON.stringify(publicSeller.body);
  for (const value of [...PRIVATE_VALUES, 'Maison Kabange', 'consent', 'partner']) {
    assert.equal(serialized.includes(value), false, `public seller leaks ${value}`);
  }
});
