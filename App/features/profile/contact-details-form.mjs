import { renderInAppBrand } from '../../components/in-app-brand.mjs';
import { contactFieldsFor } from '../../utils/contact-details.mjs';
import { escapeAttribute, escapeHtml } from '../../utils/rendering.mjs';

function renderField(field, value, error) {
  const id = `contact-${field.name}`;
  const label = `${field.label}${field.required ? '' : ' (facultatif)'}`;
  const invalid = error ? ' app-review__field--invalid' : '';
  const describedBy = error ? ` aria-invalid="true" aria-describedby="${id}-error"` : '';
  const control = field.options
    ? `<select id="${id}" name="${escapeAttribute(field.name)}"${describedBy}>
            <option value="">Non précisé</option>
            ${field.options
              .map(([optionValue, optionLabel]) =>
                `<option value="${escapeAttribute(optionValue)}"${optionValue === value ? ' selected' : ''}>${escapeHtml(optionLabel)}</option>`)
              .join('')}
          </select>`
    : `<input
            id="${id}"
            name="${escapeAttribute(field.name)}"
            type="${escapeAttribute(field.type || 'text')}"
            value="${escapeAttribute(value)}"
            maxlength="${escapeAttribute(field.maxLength)}"
            ${field.autocomplete ? `autocomplete="${escapeAttribute(field.autocomplete)}"` : ''}
            ${field.inputMode ? `inputmode="${escapeAttribute(field.inputMode)}"` : ''}
            ${field.placeholder ? `placeholder="${escapeAttribute(field.placeholder)}"` : ''}
            ${field.required ? 'required' : ''}${describedBy}
          />`;

  return `
        <label class="app-review__field app-review__field--full${invalid}" for="${id}">
          <span>${escapeHtml(label)}</span>
          ${control}
          ${error ? `<small class="app-review__field-hint" id="${id}-error">${escapeHtml(error)}</small>` : ''}
        </label>`;
}

function renderConsents(profile, consentValues) {
  const document = profile?.consentDocument ?? null;
  const current = profile?.consents ?? {};
  const marketing = consentValues ? consentValues.marketing === true : current.marketing?.granted === true;
  const partnerSharing = consentValues ? consentValues.partnerSharing === true : current.partnerSharing?.granted === true;

  // Without a published notice a new consent cannot be recorded. Existing
  // consents stay withdrawable.
  if (!document && !marketing && !partnerSharing) {
    return '';
  }

  const wording = profile?.consentWording ?? {};
  const disabled = document ? '' : ' disabled';
  const box = (name, checked, text) => text ? `
          <label class="app-legal__consent app-contact__consent">
            <input type="checkbox" name="${name}" value="true"${checked ? ' checked' : ''}${checked ? '' : disabled} />
            <span>${escapeHtml(text)}</span>
          </label>` : '';

  return `
        <fieldset class="app-contact__consents">
          <legend>Vos choix (facultatifs)</legend>
          <input type="hidden" name="consentsShown" value="true" />
          <input type="hidden" name="consentDocumentVersion" value="${escapeAttribute(document?.version ?? '')}" />
          <input type="hidden" name="consentDocumentHash" value="${escapeAttribute(document?.hash ?? '')}" />
          ${box('consentMarketing', marketing, wording.marketing)}
          ${box('consentPartnerSharing', partnerSharing, wording.partnerSharing)}
          <p class="app-legal__hint">
            Ces deux cases sont indépendantes et ne conditionnent pas l’accès à Zwibba. Vous pouvez les décocher à tout moment dans votre profil.
            ${document?.url ? `<a class="app-flow__link" href="${escapeAttribute(document.url)}" target="_blank" rel="noopener noreferrer">Notice de confidentialité</a>` : ''}
          </p>
        </fieldset>`;
}

export function renderContactDetailsForm({
  busy = false,
  consentValues = null,
  errorMessage = '',
  fieldErrors = {},
  message = '',
  profile = null,
  values = null,
} = {}) {
  const saved = profile?.contact ?? {};
  const fields = contactFieldsFor(profile?.countryCode);

  return `
      <form class="app-contact__form" data-form="profile-contact" novalidate>
        ${fields
          .map((field) => renderField(field, String((values ?? saved)[field.name] ?? ''), fieldErrors[field.name] || ''))
          .join('')}
        <p class="app-legal__hint app-contact__notice">
          Ces coordonnées servent à gérer votre compte et à vous contacter au sujet du service. Elles restent privées. Vous pouvez les corriger ici à tout moment et exercer vos droits à hello@aivesconsulting.com.
        </p>
        ${renderConsents(profile, consentValues)}
        ${
          message
            ? `<div class="app-publish__status is-verified" data-profile-contact-message role="status"><strong>Coordonnées enregistrées</strong><span>${escapeHtml(message)}</span></div>`
            : ''
        }
        ${
          errorMessage
            ? `<div class="app-review__error-summary" data-profile-contact-error role="alert"><strong>Impossible d’enregistrer vos coordonnées</strong><ul class="app-review__errors"><li>${escapeHtml(errorMessage)}</li></ul></div>`
            : ''
        }
        <div class="app-flow__actions">
          <button class="app-flow__button" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Enregistrement…' : 'Enregistrer mes coordonnées'}</button>
        </div>
      </form>`;
}

// Shown in place of the account screens until the required details are saved.
export function renderContactDetailsScreen(options = {}) {
  return `
    <section class="app-flow app-screen">
      <header class="app-flow__header">
        <div class="app-flow__meta">
          ${renderInAppBrand({ compact: true, countryCode: options.profile?.countryCode })}
        </div>
        <div>
          <p class="app-flow__eyebrow">Compte</p>
          <h2 class="app-flow__title">Vos coordonnées</h2>
        </div>
      </header>
      <div class="app-auth__card">
        <strong>Une dernière étape</strong>
        <p>Ces informations restent privées : elles ne sont jamais affichées sur vos annonces ni sur votre profil public.</p>
      </div>
      ${renderContactDetailsForm(options)}
      <div class="app-flow__actions">
        <button class="app-flow__button app-flow__button--secondary" type="button" data-action="logout">Déconnexion</button>
      </div>
    </section>`;
}
