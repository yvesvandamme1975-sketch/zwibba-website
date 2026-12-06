import assert from 'node:assert/strict';
import test from 'node:test';

import { renderShareMenu } from '../App/components/share-menu.mjs';

test('renderShareMenu returns nothing when closed', () => {
  assert.equal(renderShareMenu(null), '');
});

test('share menu offers media destinations and keeps native link and copy fallback', () => {
  const html = renderShareMenu({slug: 'mon-annonce', title: 'Belle annonce', url: '/annonce/mon-annonce/', canShareLink: true});
  assert.match(html, /data-action="share-native-link"/);
  assert.doesNotMatch(html, /Partager avec une application/);
  assert.match(html, /data-action="copy-listing-link"/);
  assert.match(html, /data-action="close-share-menu"/);
  assert.doesNotMatch(html, /Instagram|data-action="share-instagram"/);
  assert.match(html, /data-action="share-tiktok"/);
});

test('listing share sheet is link-only: no story mode even when a story mode is requested', () => {
  for (const mode of ['post', 'story', undefined]) {
    const html = renderShareMenu({ url: '/annonce/x/', mode, canShareLink: true, imageStatus: 'ready', canShareImage: true, storyImageUrl: 'https://cdn/story.png' });
    assert.doesNotMatch(html, /share-mode-(?:post|story)/);
    assert.doesNotMatch(html, /En story|en story/);
    assert.doesNotMatch(html, /data-action="(?:share-native-image|download-story-image|retry-share-image|copy-share-caption)"/);
    assert.match(html, /data-action="share-native-link"/);
    assert.match(html, /data-action="copy-listing-link"/);
    assert.match(html, /Partagez le lien de cette annonce/);
  }
});

test('share menu exposes native link independently of file support and honest status', () => {
  const html = renderShareMenu({ title: '<Vélo>', canShareLink: true, imageStatus: 'preparing', message: 'Préparation…' });
  assert.match(html, /data-action="share-native-link"/);
  assert.match(html, /&lt;Vélo&gt;/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /L.image story est téléchargée|Le lien de l.annonce est partagé/);
  assert.doesNotMatch(html, /data-action="share-native-image"/);
});

test('image preparation state never leaks into the link-only sheet', () => {
  for (const imageStatus of ['preparing', 'unavailable', 'ready']) {
    const html = renderShareMenu({ imageStatus, storyImageUrl: 'https://cdn/image.png', canShareImage: true });
    assert.doesNotMatch(html, /Préparation de l.image|Image prête|indisponible pour le moment/);
    assert.doesNotMatch(html, /Copier la légende|Enregistrer l.image|Partager l.image/);
  }
});

test('manual clipboard fallback is selectable and escaped, busy actions disabled', () => {
  const html = renderShareMenu({ busy: true, manualText: '</textarea><script>bad</script>' });
  assert.match(html, /readonly/);
  assert.match(html, /&lt;\/textarea&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /data-action="copy-listing-link"[^>]*disabled/);
});

test('no context exposes an Instagram entry or a story mode, even when story is requested', () => {
  for (const menu of [{canShareLink:true},{canShareLink:true,storyEnabled:true},{storyEnabled:true,mode:'story',imageStatus:'ready',canShareImage:true}]) {
    const html=renderShareMenu(menu);
    assert.doesNotMatch(html,/Instagram|share-instagram|share-mode-story|En story/);
    assert.match(html,/data-action="share-tiktok"/);
    assert.match(html,/data-action="copy-listing-link"/);
  }
});

test('selected social destination exposes branded preview, files and caption with an honest fallback', () => {
  const html=renderShareMenu({destination:'tiktok',shareImageUrl:'https://cdn.example/branded.jpg',imageStatus:'ready',canShareImage:true});
  assert.match(html,/app-share-menu__photo--branded/);
  assert.match(html,/src="https:\/\/cdn.example\/branded.jpg"/);
  assert.match(html,/data-action="share-native-image"/);
  assert.match(html,/data-action="download-story-image"/);
  assert.match(html,/data-action="copy-share-caption"/);
  assert.match(html,/TikTok/);
  assert.doesNotMatch(html,/share-mode-story|En story/);
});
