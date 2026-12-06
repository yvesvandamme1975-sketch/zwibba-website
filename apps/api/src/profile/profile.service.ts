import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type { LegalPolicy } from '../../assets/legal/catalog.mjs';
import type { SessionRecord } from '../auth/auth.service';
import { LEGAL_POLICY } from '../auth/legal-policy';
import { resolvePhoneCountry } from '../auth/phone-country';
import {
  CONTACT_FIELD_NAMES,
  type ContactFieldName,
  missingContactFields,
  validateContactDetails,
} from '../common/contact-details';
import { normalizeDisplayName } from '../common/display-name';
import { loadEnv } from '../config/env';
import { PrismaService } from '../database/prisma.service';
import { normalizeLocationLabel } from '../locations/location-normalization';
import { listingLifecycleStatuses, resolveLifecycleStatus } from '../listings/listing-lifecycle';
import {
  CONSENT_WORDING,
  type ConsentInput,
  type ConsentRow,
  planConsentChanges,
  privacyDocumentFor,
  resolveConsentState,
} from './contact-consent';

// Everything a public seller page may read from a user. Private contact
// details are deliberately absent: adding a column never exposes it here.
const PUBLIC_SELLER_SELECT = {
  createdAt: true,
  displayName: true,
  id: true,
  phoneNumber: true,
} as const;

type ProfileUser = {
  area: string | null;
  createdAt: Date;
  displayName: string | null;
  id: string;
  phoneNumber: string;
} & Partial<Record<ContactFieldName, string | null>>;

type PublicSellerListing = {
  area: string;
  categoryId: string;
  draftId: string;
  id: string;
  lifecycleStatus?: string | null;
  moderationStatus: string;
  ownerPhoneNumber: string;
  priceAmount: number;
  priceCdf: number;
  priceCurrency?: string | null;
  slug: string;
  storyImageUrl?: string | null;
  title: string;
  updatedAt?: Date;
};

type PublicSellerDraftPhoto = {
  createdAt?: Date;
  publicUrl: string;
  sourcePresetId?: string;
  uploadStatus: string;
};

type PublicSellerReview = {
  buyer?: {
    displayName?: string | null;
  } | null;
  comment: string | null;
  createdAt: Date;
  id: string;
  rating: number;
  sellerReply?: string | null;
  sellerReplyAt?: Date | null;
};

const categoryLabels: Record<string, string> = {
  agriculture: 'Agriculture',
  beauty: 'Beauté',
  construction: 'Bricolage / Construction',
  education: 'École / Université',
  emploi: 'Emplois',
  electronics: 'Électronique',
  fashion: 'Mode',
  food: 'Alimentation',
  health: 'Santé',
  home_garden: 'Maison',
  music: 'Musique',
  phones_tablets: 'Téléphones & Tablettes',
  real_estate: 'Immobilier',
  services: 'Services',
  sports_leisure: 'Sports et loisirs',
  vehicles: 'Véhicules',
};

function getCategoryLabel(categoryId: string) {
  return categoryLabels[categoryId] ?? 'Annonces';
}

function getListingImageUrls(photos: PublicSellerDraftPhoto[] = []) {
  return [...photos]
    .filter((photo) => photo.uploadStatus === 'uploaded' && photo.publicUrl)
    .sort((left, right) => {
      const leftRank = left.sourcePresetId === 'capture' ? 0 : 1;
      const rightRank = right.sourcePresetId === 'capture' ? 0 : 1;

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      const leftTime = left.createdAt instanceof Date ? left.createdAt.getTime() : 0;
      const rightTime = right.createdAt instanceof Date ? right.createdAt.getTime() : 0;

      return leftTime - rightTime;
    })
    .map((photo) => photo.publicUrl);
}

function isPublicListing(listing: PublicSellerListing) {
  return (
    listing.moderationStatus === 'approved' &&
    resolveLifecycleStatus(listing) === listingLifecycleStatuses.active
  );
}

@Injectable()
export class ProfileService {
  private readonly env = loadEnv();

  constructor(
    @Inject(PrismaService) private readonly prismaService: PrismaService,
    @Inject(LEGAL_POLICY) private readonly legalPolicy: LegalPolicy,
  ) {}

  async getProfile(session: SessionRecord) {
    const user = await this.prismaService.user.findUnique({
      where: {
        phoneNumber: session.phoneNumber,
      },
    });

    if (!user) {
      throw new NotFoundException('Profil introuvable.');
    }

    return this.toProfileResponse(user);
  }

  async updateProfile({
    area,
    session,
  }: {
    area: string;
    session: SessionRecord;
  }) {
    const normalizedArea = normalizeLocationLabel(area);

    if (!normalizedArea) {
      throw new BadRequestException('Choisissez une zone pour votre profil.');
    }

    const location = await this.prismaService.locationOption.findUnique({
      where: {
        countryCode_type_normalizedLabel: {
          countryCode: resolvePhoneCountry(session.phoneNumber) ?? 'CD',
          normalizedLabel: normalizedArea,
          type: 'city',
        },
      },
    });

    if (!location || location.status !== 'active') {
      throw new BadRequestException('Zone de profil invalide.');
    }

    const user = await this.prismaService.user.update({
      where: {
        phoneNumber: session.phoneNumber,
      },
      data: {
        area: location.label,
      },
    });

    return this.toProfileResponse(user);
  }

  // Saves the private contact details and, in the same transaction, appends
  // one evidence row per consent decision that actually changed.
  async updateContact({
    consents,
    contact,
    session,
  }: {
    consents?: ConsentInput;
    contact: unknown;
    session: SessionRecord;
  }) {
    const market = resolvePhoneCountry(session.phoneNumber) ?? 'CD';
    // A consent decision alone is a valid request: withdrawing must never
    // depend on the contact details being complete or valid.
    const values = contact === undefined || contact === null
      ? null
      : validateContactDetails(contact, market);

    if (!values && (consents === undefined || consents === null)) {
      throw new BadRequestException({ code: 'CONTACT_INVALID', message: 'Coordonnées invalides.' });
    }

    const user = await this.prismaService.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { phoneNumber: session.phoneNumber } });

      if (!existing) {
        throw new NotFoundException('Profil introuvable.');
      }

      // Writing the user row first takes its lock: two concurrent requests are
      // serialised, so the second one reads the consent the first one committed.
      const current = await tx.user.update({
        data: values ? { ...values, contactUpdatedAt: new Date() } : { updatedAt: new Date() },
        where: { phoneNumber: session.phoneNumber },
      });

      const rows = (await tx.contactConsent.findMany({
        orderBy: { createdAt: 'desc' },
        where: { userId: current.id },
      })) as ConsentRow[];
      const changes = planConsentChanges({
        current: resolveConsentState(rows),
        input: consents,
        market,
        policy: this.legalPolicy,
      });
      for (const change of changes) {
        await tx.contactConsent.create({ data: { ...change, source: 'profile', userId: current.id } });
      }

      return current;
    });

    return this.toProfileResponse(user);
  }

  async updateIdentity({
    displayName,
    session,
  }: {
    displayName: string;
    session: SessionRecord;
  }) {
    const normalizedDisplayName = normalizeDisplayName(displayName);

    const user = await this.prismaService.user.update({
      where: {
        phoneNumber: session.phoneNumber,
      },
      data: {
        displayName: normalizedDisplayName,
      },
    });

    return this.toProfileResponse(user);
  }

  async getPublicSeller(sellerId: string) {
    const user = await this.prismaService.user.findUnique({
      select: PUBLIC_SELLER_SELECT,
      where: {
        id: sellerId,
      },
    });

    if (!user) {
      throw new NotFoundException('Vendeur introuvable.');
    }

    const listings = ((await this.prismaService.listing?.findMany?.({
      where: {
        moderationStatus: 'approved',
        ownerPhoneNumber: user.phoneNumber,
      },
    })) ?? []) as PublicSellerListing[];

    const visibleListings = listings
      .filter(isPublicListing)
      .sort((left, right) => {
        const leftTime = left.updatedAt instanceof Date
          ? left.updatedAt.getTime()
          : 0;
        const rightTime = right.updatedAt instanceof Date
          ? right.updatedAt.getTime()
          : 0;

        return rightTime - leftTime;
      });

    const items = await Promise.all(
      visibleListings.map(async (listing) => {
        const draft = await this.prismaService.draft?.findUnique?.({
          include: {
            photos: true,
          },
          where: {
            id: listing.draftId,
          },
        });
        const images = getListingImageUrls((draft?.photos ?? []) as PublicSellerDraftPhoto[]);

        return {
          categoryId: listing.categoryId,
          categoryLabel: getCategoryLabel(listing.categoryId),
          id: listing.id,
          locationLabel: listing.area,
          priceAmount: listing.priceAmount ?? listing.priceCdf,
          priceCdf: listing.priceCdf,
          priceCurrency: listing.priceCurrency ?? 'CDF',
          primaryImageUrl: images[0] ?? null,
          slug: listing.slug,
          storyImageUrl: listing.storyImageUrl ?? null,
          title: listing.title,
        };
      }),
    );

    const rating = await this.getSellerRatingAggregate(user.phoneNumber);
    const reviews = (((await this.prismaService.review?.findMany?.({
      include: {
        buyer: { select: { displayName: true } },
      },
      orderBy: {
        createdAt: 'desc',
      },
      where: {
        sellerPhoneNumber: user.phoneNumber,
      },
    })) ?? []) as PublicSellerReview[]).map((review) => ({
      buyer: {
        displayName: review.buyer?.displayName ?? 'Acheteur Zwibba',
      },
      comment: review.comment,
      createdAt: review.createdAt,
      id: review.id,
      rating: review.rating,
      sellerReply: review.sellerReply ?? null,
      sellerReplyAt: review.sellerReplyAt ?? null,
    }));

    return {
      listings: items,
      reviews,
      seller: {
        displayName: user.displayName ?? 'Vendeur Zwibba',
        id: user.id,
        ...rating,
        memberSince: user.createdAt,
      },
    };
  }

  private async getSellerRatingAggregate(sellerPhoneNumber: string) {
    const aggregate = await this.prismaService.review?.aggregate?.({
      _avg: {
        rating: true,
      },
      _count: {
        _all: true,
      },
      where: {
        sellerPhoneNumber,
      },
    });

    const ratingCount = aggregate?._count?._all ?? 0;

    return {
      ratingAverage: ratingCount > 0 ? aggregate?._avg?.rating ?? null : null,
      ratingCount,
    };
  }

  private async toProfileResponse(user: ProfileUser) {
    const market = resolvePhoneCountry(user.phoneNumber) ?? 'CD';
    const contact = Object.fromEntries(
      CONTACT_FIELD_NAMES.map((name) => [name, user[name] ?? null]),
    ) as Record<ContactFieldName, string | null>;
    const missing = missingContactFields(contact, market);
    const rows = ((await this.prismaService.contactConsent?.findMany?.({
      orderBy: { createdAt: 'desc' },
      where: { userId: user.id },
    })) ?? []) as ConsentRow[];
    const document = privacyDocumentFor(this.legalPolicy, market);

    return {
      area: user.area ?? '',
      consentDocument: document
        ? {
            hash: document.hash,
            locale: document.locale,
            url: new URL(document.path, this.env.appBaseUrl).href,
            version: document.version,
          }
        : null,
      consentWording: {
        marketing: CONSENT_WORDING.marketing.fr,
        partnerSharing: CONSENT_WORDING.partner_sharing.fr,
      },
      consents: resolveConsentState(rows),
      contact,
      contactComplete: missing.length === 0,
      countryCode: market,
      displayName: user.displayName ?? null,
      id: user.id,
      memberSince: user.createdAt,
      missingContactFields: missing,
      phoneNumber: user.phoneNumber,
    };
  }
}
