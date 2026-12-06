// Private contact details asked per market. The API stays authoritative: this
// module only shapes the form and catches obvious mistakes before a request.

const LANGUAGE_OPTIONS = {
  BE: [['fr', 'Français'], ['nl', 'Nederlands']],
  CD: [['fr', 'Français'], ['ln', 'Lingala'], ['sw', 'Swahili'], ['lua', 'Tshiluba'], ['kg', 'Kikongo']],
};

const ACCOUNT_TYPE_OPTIONS = [['individual', 'Particulier'], ['business', 'Commerçant ou entreprise']];

export function resolveContactMarket(countryCode) {
  return countryCode === 'BE' ? 'BE' : 'CD';
}

export function contactFieldsFor(countryCode) {
  const market = resolveContactMarket(countryCode);
  const belgium = market === 'BE';

  return [
    { name: 'firstName', label: 'Prénom', required: true, autocomplete: 'given-name', maxLength: 60 },
    { name: 'lastName', label: 'Nom', required: true, autocomplete: 'family-name', maxLength: 60 },
    ...(belgium ? [] : [
      { name: 'postName', label: 'Post-nom', required: false, autocomplete: 'additional-name', maxLength: 60 },
    ]),
    { name: 'email', label: 'Adresse e-mail', required: belgium, type: 'email', autocomplete: 'email', inputMode: 'email', maxLength: 254 },
    ...(belgium
      ? [{ name: 'postalCode', label: 'Code postal', required: true, autocomplete: 'postal-code', inputMode: 'numeric', maxLength: 4 }]
      : [{ name: 'commune', label: 'Commune', required: false, autocomplete: 'address-level3', maxLength: 60 }]),
    { name: 'whatsappNumber', label: 'Numéro WhatsApp, s’il est différent', required: false, type: 'tel', autocomplete: 'tel', inputMode: 'tel', maxLength: 20,
      placeholder: belgium ? '+32470000000' : '+243990000000' },
    { name: 'preferredLanguage', label: 'Langue préférée', required: false, options: LANGUAGE_OPTIONS[market] },
    { name: 'accountType', label: 'Type de compte', required: false, options: ACCOUNT_TYPE_OPTIONS },
    { name: 'businessName', label: 'Nom de la boutique (commerçants)', required: false, autocomplete: 'organization', maxLength: 80 },
  ];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readText(formData, name) {
  return String(formData.get(name) ?? '').replace(/\s+/g, ' ').trim();
}

// Returns the values as typed (to refill the form) plus the request payload.
export function resolveContactForSubmit({ formData, countryCode } = {}) {
  const market = resolveContactMarket(countryCode);
  const contact = {};
  const fieldErrors = {};

  for (const field of contactFieldsFor(market)) {
    const value = readText(formData, field.name);
    contact[field.name] = value;
    if (field.required && !value) fieldErrors[field.name] = `${field.label} : champ obligatoire.`;
  }

  if (contact.email && !EMAIL_PATTERN.test(contact.email)) {
    fieldErrors.email = 'L’adresse e-mail est invalide.';
  }
  if (market === 'BE' && contact.postalCode && !/^[1-9]\d{3}$/.test(contact.postalCode)) {
    fieldErrors.postalCode = 'Le code postal belge doit contenir 4 chiffres.';
  }

  // Checkboxes exist only when the server published the notice they refer to.
  const consents = formData.get('consentsShown') === 'true'
    ? {
        documentHash: String(formData.get('consentDocumentHash') ?? ''),
        documentVersion: String(formData.get('consentDocumentVersion') ?? ''),
        marketing: formData.get('consentMarketing') === 'true',
        partnerSharing: formData.get('consentPartnerSharing') === 'true',
      }
    : undefined;

  return { ok: Object.keys(fieldErrors).length === 0, consents, contact, fieldErrors };
}

// Only an explicit server answer gates the account: an older API that does not
// report completeness never locks anyone out.
export function requiresContactDetails(profile) {
  return Boolean(profile && profile.contactComplete === false);
}
