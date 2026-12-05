import { escapeAttribute, escapeHtml } from '../utils/rendering.mjs';

const ICONS = {
  whatsapp:
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.96.51 3.79 1.41 5.39L2 22l4.83-1.27a9.9 9.9 0 0 0 5.21 1.48h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.84 9.84 0 0 0 12.04 2Zm0 1.82c2.16 0 4.18.84 5.71 2.37a8.02 8.02 0 0 1 2.37 5.71c0 4.45-3.62 8.08-8.08 8.08a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-2.86.75.76-2.79-.19-.31a8.04 8.04 0 0 1-1.23-4.32c0-4.45 3.63-8.08 8.08-8.08Zm-2.6 4.04c-.13 0-.34.05-.52.24-.18.19-.69.67-.69 1.64s.71 1.9.81 2.03c.1.13 1.39 2.21 3.43 3.01 1.7.67 2.04.54 2.41.5.37-.03 1.19-.48 1.36-.95.17-.47.17-.87.12-.95-.05-.08-.18-.13-.37-.23-.19-.1-1.19-.59-1.37-.65-.18-.07-.32-.1-.45.1-.13.19-.51.65-.63.78-.12.13-.23.15-.42.05-.19-.1-.81-.3-1.54-.95-.57-.51-.95-1.13-1.07-1.32-.12-.19-.01-.29.09-.39.09-.09.19-.23.29-.34.1-.12.13-.2.19-.33.06-.13.03-.24-.02-.34-.05-.1-.45-1.08-.61-1.48-.16-.39-.32-.34-.45-.34Z"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.9h2.54V9.85c0-2.52 1.49-3.91 3.78-3.91 1.1 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.88h2.78l-.44 2.9h-2.34V22c4.78-.76 8.44-4.92 8.44-9.94Z"/></svg>',
  tiktok:
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1Z"/></svg>',
  link:
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M9.5 13.5a3 3 0 0 0 4.24 0l3-3a3 3 0 0 0-4.24-4.24l-1 1M14.5 10.5a3 3 0 0 0-4.24 0l-3 3a3 3 0 0 0 4.24 4.24l1-1"/></svg>',
};

function option(action, iconKey, label, dataCtx, disabled = false) {
  return `<button class="app-share-menu__option" type="button" data-action="${escapeAttribute(action)}" ${dataCtx} ${disabled ? 'disabled' : ''}>
    <span class="app-share-menu__icon app-share-menu__icon--${escapeAttribute(iconKey)}">${ICONS[iconKey]}</span>
    <span class="app-share-menu__label">${escapeHtml(label)}</span>
  </button>`;
}

// Instagram entries were removed on 2026-12-05 (client feedback: too confusing).
// The system share sheet still offers Instagram when the phone supports it.
export function renderShareMenu(menu = null) {
  if (!menu) return '';
  const social = menu.destination === 'tiktok';
  const previewUrl = social ? menu.shareImageUrl : menu.primaryImageUrl;
  const dataCtx = [
    `data-listing-url="${escapeAttribute(menu.url || '')}"`,
    `data-share-slug="${escapeAttribute(menu.slug || '')}"`,
    `data-share-title="${escapeAttribute(menu.title || '')}"`,
  ].join(' ');
  const button = (action, icon, label) => option(action, icon, label, dataCtx, menu.busy);
  const imageHint = menu.imageStatus === 'preparing'
    ? 'Préparation de l’image… Le lien reste disponible.'
    : menu.imageStatus === 'ready'
      ? menu.canShareImage
        ? 'Image prête. Partagez-la avec une application ou enregistrez-la dans vos fichiers.'
        : 'Image prête. Enregistrez-la dans vos fichiers pour la publier dans votre application.'
      : 'L’image est indisponible pour le moment. Vous pouvez partager le lien.';
  const imageOptions = social ? [
    menu.imageStatus === 'ready' && menu.canShareImage ? button('share-native-image', 'link', 'Partager l’image…') : '',
    menu.imageStatus === 'ready' ? button('download-story-image', 'link', 'Enregistrer l’image') : '',
    menu.imageStatus === 'unavailable' && menu.shareImageUrl ? button('retry-share-image', 'link', 'Réessayer de préparer l’image') : '',
    button('copy-share-caption', 'link', 'Copier la légende'),
  ].join('') : '';
  return `
    <div class="app-share-menu" data-action="close-share-menu" role="presentation">
      <div class="app-share-menu__sheet" data-action="share-menu-sheet" role="dialog" aria-modal="true" aria-label="Partager l’annonce" tabindex="-1">
        <span class="app-share-menu__handle" aria-hidden="true"></span>
        <h2 class="app-share-menu__title">Partager</h2>
        ${previewUrl ? `<img class="app-share-menu__photo${social ? ' app-share-menu__photo--branded' : ''}" src="${escapeAttribute(previewUrl)}" alt="" />` : ''}
        <p class="app-share-menu__listing">${escapeHtml(menu.title || 'Annonce Zwibba')}</p>
        <div class="app-share-menu__options">
          ${menu.canShareLink ? button('share-native-link', 'link', 'Partager le lien') : ''}
          ${button('share-tiktok', 'tiktok', 'TikTok')}
          ${imageOptions}
          ${button('copy-listing-link', 'link', 'Copier le lien')}
        </div>
        <p class="app-share-menu__hint">${escapeHtml(social ? imageHint : 'Partagez le lien de cette annonce. L’aperçu dépend de l’application choisie.')}</p>
        <p class="app-share-menu__status" role="status" aria-live="polite">${escapeHtml(menu.message || '')}</p>
        ${menu.manualText ? `<label class="app-share-menu__manual">Texte à copier<textarea class="app-share-menu__text" data-share-manual readonly rows="3">${escapeHtml(menu.manualText)}</textarea></label>` : ''}
        <button class="app-share-menu__cancel" type="button" data-action="close-share-menu">Fermer</button>
      </div>
    </div>`;
}
